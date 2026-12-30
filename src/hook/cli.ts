#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { VERSION } from "../index.ts";
import type { Decider } from "../types.ts";
import { isOtherAgent, runAgentHook, runAgentStatusline } from "./agents.ts";
import { loadGlyphs } from "./data.ts";
import { selectDecider, settingsProblem } from "./decider-select.ts";
import { eventState, isAgent } from "./events.ts";
import {
  acquirePickLock,
  cachePick,
  clearSessionState,
  markAgent,
  type Pick,
  pruneStaleSessions,
  readCachedPick,
  readSessionState,
  runningAgents,
  type SessionState,
  STATE_LOCK_HOLD_MS,
  updateSessionState,
} from "./session-state.ts";
import { statusDisplay } from "./status.ts";
import { decidePick, failureNotice, type FailureReason, type PermanentFailure, pickKey, placeholderDecider } from "./step.ts";

/** True once any pick has ever been decided this session, shown or still pending. */
function hasAnyPick(state: { pendingPick?: Pick; lastPick?: Pick }): boolean {
  return Boolean(state.pendingPick || state.lastPick);
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const SUBAGENT_STEP_EVENTS = new Set([
  "SubagentStart",
  "SubagentStop",
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
]);

const asString = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

/**
 * What the title and status line show: the main agent's step, then how many subagents are
 * running, "🔍 searching · 👥 12". The count is left off while none run.
 */
async function display(status: { glyph: string; label: string }, sessionId: string, dataDir?: string) {
  const running = sessionId ? await runningAgents(sessionId) : 0;
  const agents = running > 0 ? (await loadGlyphs(dataDir)).busts_in_silhouette : undefined;
  return agents
    ? `${status.glyph} ${status.label} · ${agents} ${running}`
    : `${status.glyph} ${status.label}`;
}

async function titleOutput(status: SessionState["status"], sessionId: string, dataDir?: string) {
  return JSON.stringify(
    status ? { terminalSequence: `\u001b]0;${await display(status, sessionId, dataDir)}\u0007` } : {},
  );
}

function emptyInput(raw: string): Record<string, unknown> {
  try {
    const input: unknown = JSON.parse(raw);
    return input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export async function handleMessageDisplay(
  sessionId: string,
  input: Record<string, unknown>,
  _dataDir?: string,
): Promise<Record<string, unknown>> {
  // message_id is the chunk-boundary field, confirmed by capturing real MessageDisplay
  // payloads across a multi-tool turn (test/fixtures/hook/message-display-*.json):
  // every message in a turn shares one prompt_id, but each gets its own message_id,
  // with index/final marking chunks of the SAME message. Gating on prompt_id (as this
  // hook used to) meant only the turn's first message ever got prefixed.
  const messageId =
    typeof input.message_id === "string"
      ? input.message_id
      : typeof input.prompt_id === "string"
        ? input.prompt_id
        : sessionId;
  // The chunk's text field, confirmed by capturing a real MessageDisplay payload:
  // `claude -p` sends the whole reply as a single final chunk under "delta", never
  // "text"/"content"/"chunk".
  const text = typeof input.delta === "string" ? input.delta : undefined;

  let alreadyPrefixed = false;
  let shown: { glyph: string } | null | undefined;
  // Read, take the pending pick, and write back as one atomic step: a later step's
  // PostToolUse can set its pick concurrently with this call (see updateSessionState
  // in session-state.ts), and an interleaved read-modify-write would lose one side.
  await updateSessionState(sessionId, async (state) => {
    if (state.lastPrefixedMessageId === messageId) {
      alreadyPrefixed = true;
      return state;
    }
    if (text === undefined) return state;

    // A reply shows the pending pick (the newest one decided since the last reply), else
    // the last pick shown, else no prefix at all: a reply before any tool call must show
    // no glyph, not a generic "running" one (confirmed live, 2026-10-11).
    const lastPick = state.pendingPick ?? state.lastPick;
    shown = lastPick ?? null;
    return {
      ...state,
      lastPrefixedMessageId: messageId,
      ...(lastPick ? { lastPick } : {}),
      pendingPick: undefined,
    };
  });

  if (alreadyPrefixed || text === undefined || !shown) return {};
  return {
    hookSpecificOutput: {
      hookEventName: "MessageDisplay",
      displayContent: `${shown.glyph} ${text}`,
    },
  };
}

export async function runHook(
  agent: string,
  raw: string,
  dataDir?: string,
): Promise<{ code: number; output: string }> {
  if (!isAgent(agent)) {
    return { code: 1, output: "" };
  }
  // Grok Build also runs the hooks in .claude/settings.json and .cursor/hooks.json
  // (https://docs.x.ai/build/features/hooks); its own `hook grok` entry already counts
  // the event, so a Claude Code or Cursor copy running under Grok stays silent.
  if ((agent === "claude" || agent === "cursor") && process.env.GROK_HOOK_EVENT) {
    return { code: 0, output: "" };
  }
  const input = emptyInput(raw);
  if (isOtherAgent(agent)) return runAgentHook(agent, input, dataDir);

  const eventName = typeof input.hook_event_name === "string" ? input.hook_event_name : "";
  const sessionId = typeof input.session_id === "string" ? input.session_id : "";

  if (eventName === "MessageDisplay") {
    const output = await handleMessageDisplay(sessionId, input, dataDir);
    return { code: 0, output: JSON.stringify(output) };
  }
  if (eventName === "SessionStart") await pruneStaleSessions().catch(() => undefined);
  if (eventName === "SessionEnd") {
    if (sessionId) await clearSessionState(sessionId);
    return { code: 0, output: JSON.stringify({}) };
  }

  // A subagent's steps (each event carries its agent_id, captured live 2026-10-11) never
  // move the main agent's step: they only mark the agent started or stopped, and every one
  // redraws the title with the running count. Nothing here writes the session file, so 40
  // agents' hooks never queue on its lock. Its other events (one that needs you) still count.
  const agentId = asString(input.agent_id);
  if (agentId !== undefined && SUBAGENT_STEP_EVENTS.has(eventName)) {
    if (sessionId && (eventName === "SubagentStart" || eventName === "SubagentStop")) {
      await markAgent(sessionId, agentId, eventName === "SubagentStart" ? "start" : "stop");
    }
    const { status } = sessionId ? await readSessionState(sessionId) : {};
    return { code: 0, output: await titleOutput(status, sessionId, dataDir) };
  }

  const state = eventState(agent, eventName);
  if (!state) {
    return { code: 0, output: JSON.stringify({}) };
  }
  const toolName = typeof input.tool_name === "string" ? input.tool_name : undefined;
  const toolInput = input.tool_input as Record<string, unknown> | undefined;

  // A Claude Code "running" event (UserPromptSubmit before the first tool, PreToolUse,
  // PostToolUse) shows the current step's fun pick instead of a generic status label
  // (owner ruling 2026-10-11): a step-start event writes an immediate kind-based
  // placeholder — the zero-deadline keywords decider, so it never touches the network
  // even when a model decider is configured — and PostToolUse shows the real pick once
  // resolved, either deciding it itself (the default keywords decider, same fast path as
  // before) or passing through whatever hooks.json's async PreToolUse `pick` command (a
  // model decider) has already written to the session file by then. Any other state
  // (queued/waiting/blocked/stopped/failed/done) keeps its own status display.
  const isStepStart = eventName === "UserPromptSubmit" || eventName === "PreToolUse";
  const isStepEnd = eventName === "PostToolUse";
  const stateDisplay = isStepStart || isStepEnd ? undefined : await statusDisplay(state, dataDir);

  // Seeds the pick synchronously, inside the hook Claude Code already waits on, once
  // the tool has actually finished — successfully (PostToolUse) or not
  // (PostToolUseFailure) — rather than when it starts (PreToolUse), so the pending pick is always the most recently completed step's, even when a slower tool starts
  // before a faster one but finishes after it. Queuing at start order (the pre-fix
  // design) instead showed a reply that followed several tools the FIRST-completed
  // tool's emoji, never the one that had actually just finished: confirmed live
  // (2026-10-11), "search the web for X, then search this folder for Y" ran the (fast)
  // folder search before the (slow, 5s) web search finished, and the combined reply
  // showed the folder search's emoji instead of the web search that had in fact
  // completed last. A failed tool still gets its kind-based emoji the same way a
  // successful one does — a command that fails has still finished, and still
  // deserves its own step glyph (confirmed live, 2026-10-11: dropping this left a
  // failed `ls` with no prefix at all instead of the folder glyph). No race against
  // the async `pick` command (plugins/emojitap/hooks/hooks.json's PreToolUse entry),
  // which handles only a slower, network-backed decider
  // (EMOJITAP_DECIDER=decider|openai-style) and always no-ops for the zero-deadline
  // default this fast path handles, regardless of which event fires it.
  const decider =
    eventName === "PostToolUse" || eventName === "PostToolUseFailure" ? await selectDecider() : undefined;
  const seedsPick = decider !== undefined && decider.defaultDeadlineMs === 0;
  // A model decider that failed for good this session still gets a reply prefix, from the
  // keywords pick.
  const failedReason = sessionId ? (await readSessionState(sessionId)).deciderFailed : undefined;
  const seedsFallback = !seedsPick && decider !== undefined && failedReason !== undefined;

  let notice: string | undefined;
  let status: { glyph: string; label: string } | undefined = stateDisplay
    ? { glyph: stateDisplay.glyph, label: stateDisplay.label }
    : undefined;

  if (sessionId && (stateDisplay || seedsPick || seedsFallback || isStepStart || isStepEnd)) {
    // One atomic read-decide-write: see the comment on updateSessionState's only
    // other caller group, handleMessageDisplay, for why this can't be a plain
    // read-then-write pair.
    await updateSessionState(sessionId, async (recorded) => {
      const problem = settingsProblem();
      const prior = problem ? withFailure(recorded, "settings", problem.message) : recorded;
      const placeholder = isStepStart
        ? await decidePick(placeholderDecider, toolName, toolInput, hasAnyPick(prior), dataDir)
        : undefined;
      const pick =
        (seedsPick || seedsFallback) && decider
          ? await decidePick(
              seedsFallback ? placeholderDecider : decider,
              toolName,
              toolInput,
              hasAnyPick(prior),
              dataDir,
            )
          : undefined;

      if (isStepStart || isStepEnd) {
        // A step-start event shows its fresh placeholder; a step-end event shows the
        // pick it just resolved. Either falling through (an ignored tool, a missing
        // glyph, or — at step end — a model decider still in flight) keeps whatever
        // the session file already holds, so the display never regresses to nothing.
        const step = isStepStart ? placeholder : pick;
        const label =
          step && seedsFallback && prior.deciderFailed
            ? `${step.label} (${prior.deciderFailed})`
            : step?.label;
        status = step && label ? { glyph: step.glyph, label } : prior.status;
      }

      // A recorded failure is shown once, on the next event Claude Code lets answer with a message.
      const showsNotice = eventName === "PostToolUse" || eventName === "UserPromptSubmit";
      notice = showsNotice ? prior.notice : undefined;
      const kept = { ...prior };
      if (showsNotice) delete kept.notice;
      return {
        ...kept,
        ...(status ? { status } : {}),
        ...(pick ? { pendingPick: pick } : {}),
        ...(eventName === "PreToolUse" ? { call: asString(input.tool_use_id) } : {}),
      };
    });
  }

  const title = await titleOutput(status, sessionId, dataDir);
  return {
    code: 0,
    output: notice ? JSON.stringify({ ...JSON.parse(title), systemMessage: notice }) : title,
  };
}

/** The state with a decider failure recorded, once: a failure already recorded stays as it was. */
function withFailure(
  state: SessionState,
  reason: SessionState["deciderFailed"],
  message: string,
): SessionState {
  return state.deciderFailed ? state : { ...state, deciderFailed: reason, notice: message };
}

/**
 * Decides a model pick for one step and writes it to the session file. With `print`
 * (`emojitap pick --print`, the Claude Code mod's call) it also prints the pick as one
 * line of JSON, so a caller with no access to the session file can show it.
 *
 * A pick is reused for every later call on the same step (pickKey) in the session, by
 * any agent, and at most one model call per step is in flight: the rest wait for it. A
 * subagent's pick is only cached; only the main agent's step shows on the title and
 * prefixes a reply. The pick is written only into a session file the hook plugin already
 * keeps, so the mod alone, or a pick that lands after SessionEnd, leaves no file behind.
 */
export async function runPick(
  raw: string,
  dataDir?: string,
  print = false,
): Promise<{ code: number; output: string }> {
  const input = emptyInput(raw);
  const sessionId = asString(input.session_id) ?? "";
  if (!sessionId) return { code: 0, output: "" };

  const problem = settingsProblem();
  if (problem) {
    await updateSessionState(sessionId, (state) => withFailure(state, "settings", problem.message), {
      create: false,
    });
    return { code: 0, output: "" };
  }
  const decider = await selectDecider();
  // A zero-deadline decider (the default keywords decider) is exactly the one
  // runHook's PostToolUse fast path already ran synchronously with an identical,
  // deterministic input; running it again here would only set a redundant pick.
  if (decider.defaultDeadlineMs === 0) return { code: 0, output: "" };

  // A decider that failed for good this session is not asked again.
  if ((await readSessionState(sessionId)).deciderFailed) return { code: 0, output: "" };

  const toolName = asString(input.tool_name);
  const toolInput = input.tool_input as Record<string, unknown> | undefined;
  const key = pickKey(toolName, toolInput);
  const pick =
    (await readCachedPick(sessionId, key)) ??
    (await decideOnce(sessionId, key, decider, toolName, toolInput, dataDir));
  if (!pick) return { code: 0, output: "" };

  if (input.agent_id === undefined) {
    const call = asString(input.tool_use_id) ?? "";
    await updateSessionState(sessionId, (state) => showPick(state, call, pick), { create: false });
  }
  return { code: 0, output: print ? `${JSON.stringify(pick)}\n` : "" };
}

/** Decides a step's pick under its lock and caches it; a caller that waited reuses the holder's. */
async function decideOnce(
  sessionId: string,
  key: string,
  decider: Decider,
  toolName: string | undefined,
  toolInput: Record<string, unknown> | undefined,
  dataDir?: string,
): Promise<Pick | undefined> {
  // Held through the model call, which ends at the decider's deadline, and one state write.
  const release = await acquirePickLock(sessionId, key, decider.defaultDeadlineMs + STATE_LOCK_HOLD_MS);
  if (!release) return undefined;
  try {
    const cached = await readCachedPick(sessionId, key);
    if (cached) return cached;
    const prior = await readSessionState(sessionId);
    let failure: FailureReason | undefined;
    const pick = await decidePick(decider, toolName, toolInput, hasAnyPick(prior), dataDir, (r) => {
      failure = r;
    });
    if (failure) {
      const reason: FailureReason = failure;
      const permanent = reason === "out_of_credit" || reason === "rejected";
      const fallback = await statusDisplay("queued", dataDir);
      await updateSessionState(
        sessionId,
        (state) => {
          const next = permanent ? withFailure(state, reason, failureNotice(reason)) : state;
          // The reason shows on the status line, so a decider that keeps failing is not silent.
          const shown = state.status ?? fallback;
          if (!shown) return next;
          const label = `${shown.label.replace(/ \(decider [a-z_]+\)$/, "")} (decider ${reason})`;
          return { ...next, status: { glyph: shown.glyph, label } };
        },
        { create: false },
      );
    }
    if (pick) await cachePick(sessionId, key, pick);
    return pick;
  } finally {
    await release();
  }
}

/**
 * Sets the main agent's pick for its reply, once per call, and shows it on the title
 * and status line, unless the main agent has moved on to another call: a late pick for
 * an earlier step is dropped, so it never overwrites a newer one. No event fires here
 * to redraw the title, so the next hook event that runs (ordinarily this step's own
 * PostToolUse) picks it up from the session file.
 */
function showPick(state: SessionState, call: string, pick: Pick): SessionState {
  if (call && state.queuedCall === call) return state;
  const isCurrent = !state.call || state.call === call;
  return {
    ...state,
    ...(isCurrent ? { status: { glyph: pick.glyph, label: pick.label } } : {}),
    ...(isCurrent ? { pendingPick: pick } : {}),
    queuedCall: call,
  };
}

export async function runStatusline(
  raw: string,
  dataDir?: string,
  agent = "claude",
): Promise<{ code: number; output: string }> {
  if (!isAgent(agent)) return { code: 1, output: "" };
  const input = emptyInput(raw);
  if (isOtherAgent(agent)) return runAgentStatusline(agent, input, dataDir);
  const sessionId = typeof input.session_id === "string" ? input.session_id : "";
  const state = sessionId ? await readSessionState(sessionId) : {};
  const status = state.status ?? (await statusDisplay("queued", dataDir));
  if (!status) return { code: 0, output: "" };
  return { code: 0, output: await display(status, sessionId, dataDir) };
}

/** Runs one command; a failure prints one line to stderr and exits 0, so a hook never errors a tool call. */
export async function main(argv: string[]): Promise<number> {
  try {
    return await run(argv);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`emojitap: ${message.split("\n")[0]}\n`);
    return 0;
  }
}

async function run(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === "hook") {
    // Amp's plugin shell has no stdin, so its plugin passes the event in EMOJITAP_EVENT
    // (an environment variable, unlike an argument, is not readable by other users).
    const event = process.env.EMOJITAP_EVENT ?? (await readStdin());
    const { code, output } = await runHook(rest[0] ?? "", event);
    if (output) process.stdout.write(output);
    return code;
  }
  if (command === "pick") {
    const { code, output } = await runPick(await readStdin(), undefined, rest.includes("--print"));
    if (output) process.stdout.write(output);
    return code;
  }
  if (command === "statusline") {
    const { code, output } = await runStatusline(await readStdin(), undefined, rest[0]);
    if (output) process.stdout.write(output);
    return code;
  }
  if (command === undefined || command === "--help" || command === "help") {
    process.stdout.write(USAGE);
    return 0;
  }
  if (command === "--version") {
    process.stdout.write(`${packageVersion()}\n`);
    return 0;
  }
  process.stderr.write(`emojitap: unknown command "${command}"\n${USAGE}`);
  return 1;
}

const USAGE = `Usage: emojitap <command>

Commands:
  hook <agent>          read an agent hook event on stdin and apply its emoji
  pick [--print]        read a step on stdin and pick one emoji for it
  statusline [agent]    read the status line input on stdin and print the current emoji
  --help, help          print this list
  --version             print the version
`;

/** The package version: the VERSION export of the library. */
function packageVersion(): string {
  return VERSION;
}

/** True when Node started this file, by its own path or through a symlink (an npm bin link). */
function isMainModule(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
