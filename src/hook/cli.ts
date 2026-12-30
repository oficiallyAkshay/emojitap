#!/usr/bin/env node
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Decider } from "../types.ts";
import { VERSION } from "../version.ts";
import { isOtherAgent, runAgentHook, runAgentStatusline, text } from "./agents.ts";
import { loadGlyphs } from "./data.ts";
import { isModelDecider, selectDecider, settingsProblem } from "./decider-select.ts";
import { eventState, isAgent } from "./events.ts";
import {
  acquirePickLock,
  cachePick,
  clearAgentMarks,
  clearSessionState,
  dequeuePick,
  enqueuePick,
  markAgent,
  type Pick,
  pruneStaleSessions,
  readCachedPick,
  readSessionState,
  runningAgents,
  type SessionState,
  STATE_LOCK_HOLD_MS,
  startCall,
  updateSessionState,
} from "./session-state.ts";
import { statusDisplay } from "./status.ts";
import { decidePick, type FailureReason, failureNotice, pickKey, placeholderDecider } from "./step.ts";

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

/** The tool's input when it is an object; anything else is no input. */
function toolInputOf(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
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
): Promise<Record<string, unknown>> {
  // No session id means no session file to read or write: never create one for "".
  if (!sessionId) return {};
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
  const delta = typeof input.delta === "string" ? input.delta : undefined;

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
    if (delta === undefined) return state;

    // A reply shows the pending pick (the newest one decided since the last reply), else
    // the last pick shown, else no prefix at all: a reply before any tool call must show
    // no glyph, not a generic "running" one (confirmed live, 2026-10-11).
    const taken = dequeuePick(state);
    shown = taken.shown ?? null;
    return { ...taken.state, lastPrefixedMessageId: messageId };
  });

  if (alreadyPrefixed || delta === undefined || !shown) return {};
  // A chunk that opens a markdown block (heading, list item, quote, numbered item, code
  // fence) only stays one when it starts a line, so it goes on its own line after the prefix.
  const opensBlock = /^\s{0,3}(#|[-*+]\s|>|\d+[.)]\s|```|~~~)/.test(delta);
  return {
    hookSpecificOutput: {
      hookEventName: "MessageDisplay",
      displayContent: `${shown.glyph}${opensBlock ? "\n" : " "}${delta}`,
    },
  };
}

export async function runHook(
  agent: string,
  raw: string,
  dataDir?: string,
  spawnPick: typeof spawn = spawn,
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
    const output = await handleMessageDisplay(sessionId, input);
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
  const agentId = text(input.agent_id);
  if (agentId !== undefined && SUBAGENT_STEP_EVENTS.has(eventName)) {
    if (sessionId && (eventName === "SubagentStart" || eventName === "SubagentStop")) {
      await markAgent(sessionId, agentId, eventName === "SubagentStart" ? "start" : "stop");
    }
    const { status } = sessionId ? await readSessionState(sessionId) : {};
    return { code: 0, output: await titleOutput(status, sessionId, dataDir) };
  }

  // A new prompt from the main agent: a subagent still marked started has lost its stop.
  if (eventName === "UserPromptSubmit" && agentId === undefined && sessionId) {
    await clearAgentMarks(sessionId).catch(() => undefined);
  }

  const state = eventState(agent, eventName);
  if (!state) {
    return { code: 0, output: JSON.stringify({}) };
  }
  const toolName = typeof input.tool_name === "string" ? input.tool_name : undefined;
  const toolInput = toolInputOf(input.tool_input);

  // A Claude Code "running" event (UserPromptSubmit before the first tool, PreToolUse,
  // PostToolUse) shows the current step's fun pick instead of a generic status label
  // (owner ruling 2026-10-11): a step-start event writes an immediate kind-based
  // placeholder — the zero-deadline keywords decider, so it never touches the network
  // even when a model decider is configured — and PostToolUse shows the real pick once
  // resolved, either deciding it itself (the default keywords decider, same fast path as
  // before) or passing through whatever hooks.json's async PreToolUse `pick` command (a
  // model decider) has already written to the session file by then. Any other state
  // (queued/waiting/blocked/stopped/failed/done) keeps its own status display.
  if (eventName === "PreToolUse" && sessionId && isModelDecider(process.env.EMOJITAP_DECIDER)) {
    // A cached pick or a recorded failure is all the pick process would find: skip the spawn.
    const key = pickKey(toolName, toolInput);
    const cached = (await readSessionState(sessionId)).deciderFailed
      ? undefined
      : await readCachedPick(sessionId, key);
    if (cached) {
      if (agentId === undefined) {
        const call = text(input.tool_use_id) ?? "";
        await updateSessionState(sessionId, (s) => enqueuePick(s, { call, pick: cached }), { create: false });
      }
    } else if (!(await readSessionState(sessionId)).deciderFailed) {
      startModelPick(raw, process.env.EMOJITAP_DECIDER, spawnPick);
    }
  }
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
  // (a model decider) and always no-ops for the zero-deadline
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
      const started = eventName === "PreToolUse" ? startCall(kept, text(input.tool_use_id)) : kept;
      const finished = isStepEnd
        ? enqueuePick(started, { call: text(input.tool_use_id), pick, completed: true })
        : pick
          ? enqueuePick(started, { pick, completed: true })
          : started;
      return { ...finished, ...(status ? { status } : {}) };
    });
  }

  const title = await titleOutput(status, sessionId, dataDir);
  return {
    code: 0,
    output: notice ? JSON.stringify({ ...JSON.parse(title), systemMessage: notice }) : title,
  };
}

/**
 * Starts `emojitap pick` for a step, detached, only when a model decider is configured:
 * under the default keywords decider no pick process starts at all.
 */
export function startModelPick(
  raw: string,
  decider: string | undefined,
  spawnPick: typeof spawn = spawn,
): boolean {
  if (!isModelDecider(decider)) return false;
  try {
    const child = spawnPick(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), "pick"], {
      detached: true,
      stdio: ["pipe", "ignore", "ignore"],
    });
    child.on("error", () => undefined);
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(raw);
    child.unref();
    return true;
  } catch {
    // A pick that cannot start leaves the keywords placeholder, as a failed pick would.
    return false;
  }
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
  const sessionId = text(input.session_id) ?? "";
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

  const toolName = text(input.tool_name);
  const toolInput = toolInputOf(input.tool_input);
  const key = pickKey(toolName, toolInput);
  const pick =
    (await readCachedPick(sessionId, key)) ??
    (await decideOnce(sessionId, key, decider, toolName, toolInput, dataDir));
  if (!pick) return { code: 0, output: "" };

  if (input.agent_id === undefined) {
    const call = text(input.tool_use_id) ?? "";
    await updateSessionState(sessionId, (state) => enqueuePick(state, { call, pick }), { create: false });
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

const shownEvents = new Set(["SessionStart", "UserPromptSubmit"]);

function eventNameOf(raw: string): string {
  try {
    const name = (JSON.parse(raw) as { hook_event_name?: unknown }).hook_event_name;
    return typeof name === "string" ? name : "";
  } catch {
    return "";
  }
}

async function run(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === "hook") {
    // Amp's plugin shell has no stdin, so its plugin passes the event in EMOJITAP_EVENT
    // (an environment variable, unlike an argument, is not readable by other users).
    const event = process.env.EMOJITAP_EVENT ?? (await readStdin());
    try {
      const { code, output } = await runHook(rest[0] ?? "", event);
      if (output) process.stdout.write(output);
      return code;
    } catch (err) {
      // SessionStart and UserPromptSubmit show a systemMessage; stderr alone is not shown to the user.
      if (shownEvents.has(eventNameOf(event))) {
        const line = (err instanceof Error ? err.message : String(err)).split("\n")[0];
        process.stdout.write(
          JSON.stringify({ systemMessage: line.startsWith("emojitap:") ? line : `emojitap: ${line}` }),
        );
      }
      throw err;
    }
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
    process.stdout.write(`${VERSION}\n`);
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
