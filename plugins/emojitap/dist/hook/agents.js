import { eventState } from "./events.js";
import { clearSessionState, pruneStaleSessions, readSessionState, updateSessionState, } from "./session-state.js";
import { statusDisplay } from "./status.js";
import { decidePick, placeholderDecider } from "./step.js";
export const text = (value) => (typeof value === "string" ? value : undefined);
const record = (value) => value && typeof value === "object" ? value : undefined;
/** "stop" + "completed" → "stop:completed": an outcome the agent reports as a field, not an event name. */
const withOutcome = (event, outcome) => typeof outcome === "string" ? `${text(event)}:${outcome}` : text(event);
/** The snake_case, Claude-shaped payload Copilot sends for PascalCase-configured hooks. */
const readSnakeCase = (input, sessionKey) => ({
    event: text(input.hook_event_name),
    sessionId: text(input[sessionKey]),
    toolName: text(input.tool_name),
    toolInput: record(input.tool_input),
});
/** Amp's and OpenCode's plugins forward { event, status?, tool?, input? } plus their session id. */
const readPluginEvent = (input, sessionId) => ({
    event: withOutcome(input.event, input.status),
    sessionId: text(sessionId),
    toolName: text(input.tool),
    toolInput: record(input.input),
});
const ADAPTERS = {
    // Exit 0 with no decision lets a tool run as it otherwise would, and passive events
    // ignore stdout: https://docs.x.ai/build/features/hooks
    grok: {
        read: (input) => ({
            event: text(input.hookEventName),
            sessionId: text(input.sessionId),
            toolName: text(input.toolName),
            toolInput: record(input.toolInput),
        }),
        sessionEnd: "SessionEnd",
        neutral: "",
    },
    // "{} or empty stdout → proceeds with default behavior":
    // https://docs.github.com/en/copilot/reference/hooks-reference
    copilot: { read: (input) => readSnakeCase(input, "session_id"), sessionEnd: "SessionEnd", neutral: "" },
    // conversation_id is the one id every Cursor hook carries; `{}` sets no permission,
    // and preToolUse fails open on anything it cannot read: https://cursor.com/docs/agent/hooks
    cursor: {
        read: (input) => ({
            ...readSnakeCase(input, "conversation_id"),
            event: input.hook_event_name === "stop" ? withOutcome("stop", input.status) : text(input.hook_event_name),
        }),
        sessionEnd: "sessionEnd",
        neutral: "{}",
    },
    amp: {
        read: (input) => readPluginEvent(input, record(input.thread)?.id),
        sessionEnd: "session.end",
        neutral: null,
    },
    opencode: {
        read: (input) => readPluginEvent(input, input.sessionID),
        sessionEnd: "session.end",
        neutral: null,
    },
};
export function isOtherAgent(agent) {
    return agent !== "claude";
}
/** The session file a status line falls back to when its own payload names no session emojitap has seen. */
function latestKey(agent) {
    return `emojitap:latest:${agent}`;
}
/** A running step shows its tool's pick (or the thinking pick); any other state shows its status emoji. */
async function display(state, event, dataDir) {
    const shown = state === "running"
        ? await decidePick(placeholderDecider, event.toolName, event.toolInput, false, dataDir)
        : await statusDisplay(state, dataDir);
    return shown ? { glyph: shown.glyph, label: shown.label } : undefined;
}
export async function runAgentHook(agent, input, dataDir) {
    const adapter = ADAPTERS[agent];
    const event = adapter.read(input);
    const state = event.event === undefined ? undefined : eventState(agent, event.event);
    let shown;
    if (event.event && /^session[._]?start$/i.test(event.event))
        await pruneStaleSessions().catch(() => undefined);
    if (event.sessionId && event.event === adapter.sessionEnd) {
        await clearSessionState(event.sessionId);
        // A plugin agent's latest-step file is the only status its plugin can fall back to, so it ends with the session.
        if (adapter.neutral === null)
            await clearSessionState(latestKey(agent));
    }
    else if (state) {
        const next = await display(state, event, dataDir);
        if (event.sessionId) {
            // An ignored tool or a missing glyph keeps whatever the session already shows.
            const saved = await updateSessionState(event.sessionId, (prior) => ({
                ...prior,
                status: next ?? prior.status,
            }));
            shown = saved.status;
        }
        // An event with no session id still moves the latest step, but writes no session file.
        if (next)
            await updateSessionState(latestKey(agent), (prior) => ({ ...prior, status: next }));
    }
    const output = adapter.neutral ?? (shown ? `${shown.glyph} ${shown.label}` : "");
    return { code: 0, output };
}
/** Prints the current step for an agent's status-line command or plugin. */
export async function runAgentStatusline(agent, input, dataDir) {
    // Grok documents session_id; Copilot and Cursor document only "session JSON", so the
    // names their hooks use are tried too, then the agent's latest session.
    const sessionId = text(input.session_id) ?? text(input.sessionId) ?? text(input.conversation_id);
    const own = sessionId ? (await readSessionState(sessionId)).status : undefined;
    const status = own ?? (await readSessionState(latestKey(agent))).status ?? (await statusDisplay("queued", dataDir));
    return { code: 0, output: status ? `${status.glyph} ${status.label}` : "" };
}
