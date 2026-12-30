import type { State } from "../types.ts";
import { type Agent, eventState } from "./events.ts";
import {
  clearSessionState,
  pruneStaleSessions,
  readSessionState,
  updateSessionState,
} from "./session-state.ts";
import { statusDisplay } from "./status.ts";
import { decidePick, placeholderDecider } from "./step.ts";

/** Every agent but Claude Code, whose hook (reply prefixes, async model picks) stays in cli.ts. */
export type OtherAgent = Exclude<Agent, "claude">;

interface AgentEvent {
  event?: string;
  sessionId?: string;
  toolName?: string;
  toolInput?: Record<string, unknown>;
}

interface Adapter {
  /** Pulls the event, session and tool out of the agent's own payload. */
  read(input: Record<string, unknown>): AgentEvent;
  /** The event that ends a session and clears its file. */
  sessionEnd?: string;
  /**
   * What the hook prints so approvals and flow are never affected, or null for a plugin
   * agent, whose plugin shows the hook's output (the current step) as its status item.
   */
  neutral: string | null;
}

type Payload = Record<string, unknown>;

export const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const record = (value: unknown): Payload | undefined =>
  value && typeof value === "object" ? (value as Payload) : undefined;
/** "stop" + "completed" → "stop:completed": an outcome the agent reports as a field, not an event name. */
const withOutcome = (event: unknown, outcome: unknown): string | undefined =>
  typeof outcome === "string" ? `${text(event)}:${outcome}` : text(event);

/** The snake_case, Claude-shaped payload Copilot sends for PascalCase-configured hooks. */
const readSnakeCase = (input: Payload, sessionKey: string): AgentEvent => ({
  event: text(input.hook_event_name),
  sessionId: text(input[sessionKey]),
  toolName: text(input.tool_name),
  toolInput: record(input.tool_input),
});

/** Amp's and OpenCode's plugins forward { event, status?, tool?, input? } plus their session id. */
const readPluginEvent = (input: Payload, sessionId: unknown): AgentEvent => ({
  event: withOutcome(input.event, input.status),
  sessionId: text(sessionId),
  toolName: text(input.tool),
  toolInput: record(input.input),
});

const ADAPTERS: Record<OtherAgent, Adapter> = {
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
      event:
        input.hook_event_name === "stop" ? withOutcome("stop", input.status) : text(input.hook_event_name),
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

export function isOtherAgent(agent: Agent): agent is OtherAgent {
  return agent !== "claude";
}

/** The session file a status line falls back to when its own payload names no session emojitap has seen. */
function latestKey(agent: OtherAgent): string {
  return `emojitap:latest:${agent}`;
}

type Shown = { glyph: string; label: string };

/** A running step shows its tool's pick (or the thinking pick); any other state shows its status emoji. */
async function display(state: State, event: AgentEvent, dataDir?: string): Promise<Shown | undefined> {
  const shown =
    state === "running"
      ? await decidePick(placeholderDecider, event.toolName, event.toolInput, false, dataDir)
      : await statusDisplay(state, dataDir);
  return shown ? { glyph: shown.glyph, label: shown.label } : undefined;
}

export async function runAgentHook(
  agent: OtherAgent,
  input: Payload,
  dataDir?: string,
): Promise<{ code: number; output: string }> {
  const adapter = ADAPTERS[agent];
  const event = adapter.read(input);
  const state = event.event === undefined ? undefined : eventState(agent, event.event);
  let shown: Shown | undefined;

  if (event.event && /^session[._]?start$/i.test(event.event))
    await pruneStaleSessions().catch(() => undefined);
  if (event.sessionId && event.event === adapter.sessionEnd) {
    await clearSessionState(event.sessionId);
    // A plugin agent's latest-step file is the only status its plugin can fall back to, so it ends with the session.
    if (adapter.neutral === null) await clearSessionState(latestKey(agent));
  } else if (state) {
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
    if (next) await updateSessionState(latestKey(agent), (prior) => ({ ...prior, status: next }));
  }

  const output = adapter.neutral ?? (shown ? `${shown.glyph} ${shown.label}` : "");
  return { code: 0, output };
}

/** Prints the current step for an agent's status-line command or plugin. */
export async function runAgentStatusline(
  agent: OtherAgent,
  input: Payload,
  dataDir?: string,
): Promise<{ code: number; output: string }> {
  // Grok documents session_id; Copilot and Cursor document only "session JSON", so the
  // names their hooks use are tried too, then the agent's latest session.
  const sessionId = text(input.session_id) ?? text(input.sessionId) ?? text(input.conversation_id);
  const own = sessionId ? (await readSessionState(sessionId)).status : undefined;
  const status =
    own ?? (await readSessionState(latestKey(agent))).status ?? (await statusDisplay("queued", dataDir));
  return { code: 0, output: status ? `${status.glyph} ${status.label}` : "" };
}
