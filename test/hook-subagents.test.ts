import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { handleMessageDisplay, runHook, runPick, runStatusline } from "../src/hook/cli.ts";
import {
  cachePick,
  markAgent,
  readCachedPick,
  readSessionState,
  runningAgents,
  writeSessionState,
} from "../src/hook/session-state.ts";
import { useTempCache } from "./temp-cache.ts";

// The swarm size the owner runs one session at.
const SWARM = 40;
const CLI = fileURLToPath(new URL("../dist/hook/cli.js", import.meta.url));
const GLYPHS = {
  hourglass_flowing_sand: "⏳",
  checkered_flag: "🏁",
  raised_hand: "✋",
  book: "📖",
  computer: "💻",
  mag: "🔍",
  busts_in_silhouette: "👥",
  thinking_face: "🤔",
};

let dataDir: string;
let cacheRoot: string;
let tempCache: Awaited<ReturnType<typeof useTempCache>>;
const saved = {
  decider: process.env.EMOJITAP_DECIDER,
  url: process.env.EMOJITAP_DECIDER_URL,
  model: process.env.EMOJITAP_DECIDER_MODEL,
  fetch: globalThis.fetch,
};

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "emojitap-data-"));
  await writeFile(path.join(dataDir, "glyphs.json"), JSON.stringify({ glyphs: GLYPHS }));
  await writeFile(path.join(dataDir, "vocab.json"), JSON.stringify({ names: Object.keys(GLYPHS) }));
  tempCache = await useTempCache();
  cacheRoot = tempCache.root;
  process.env.EMOJITAP_DECIDER_URL = "http://localhost:9/v1";
  process.env.EMOJITAP_DECIDER_MODEL = "stub";
});

afterEach(async () => {
  for (const [name, value] of [
    ["EMOJITAP_DECIDER", saved.decider],
    ["EMOJITAP_DECIDER_URL", saved.url],
    ["EMOJITAP_DECIDER_MODEL", saved.model],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  globalThis.fetch = saved.fetch;
  await rm(dataDir, { recursive: true, force: true });
  await tempCache.restore();
});

const hook = async (event: Record<string, unknown>) => {
  const { output } = await runHook("claude", JSON.stringify({ session_id: "s", ...event }), dataDir);
  return title(output);
};
const title = (output: string) => JSON.parse(output).terminalSequence?.slice(4, -1) as string | undefined;
const sub = (i: number) => ({ agent_id: `agent-${i}`, agent_type: "general-purpose" });

/** Runs `node <args>` and resolves its stdout. */
function node(args: string[], stdin: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.execPath,
      ["--experimental-strip-types", "--no-warnings", ...args],
      { env: { ...process.env, XDG_CACHE_HOME: cacheRoot } },
      (err, out) => (err ? reject(err) : resolve(out)),
    );
    child.stdin?.end(stdin);
  });
}

test("the captured subagent turn shows the main step and the live count of running agents", async () => {
  const { events } = JSON.parse(
    await readFile(new URL("./fixtures/hook/subagent-turn.json", import.meta.url), "utf8"),
  ) as { events: Record<string, unknown>[] };
  const titles: (string | undefined)[] = [];
  for (const event of events) {
    const { output } = await runHook("claude", JSON.stringify(event), dataDir);
    titles.push(title(output));
  }
  const at = (name: string, agent?: string) =>
    titles.filter((_, i) => events[i]?.hook_event_name === name && (agent ? events[i]?.agent_id : true));
  // Each start adds one; the main loop's step stays the Agent call's while they run.
  assert.deepEqual(at("SubagentStart"), ["👥 delegating · 👥 1", "👥 delegating · 👥 2"]);
  // The main turn ends while both run in the background (captured live): the title says so.
  assert.deepEqual(at("Stop").slice(0, 1), ["🏁 done · 👥 2"]);
  // A subagent's own tool calls (sleep, then a read) never move the main line.
  assert.deepEqual(at("PreToolUse", "sub"), [
    "👥 delegating · 👥 2",
    "👥 delegating · 👥 2",
    "🏁 done · 👥 2",
    "🏁 done · 👥 2",
  ]);
  assert.deepEqual(at("SubagentStop"), ["🏁 done · 👥 1", "🏁 done"]);
  assert.equal(await runningAgents("subagent-capture"), 0);
});

test("40 agents' hooks, run as 40 processes at once, lose no start and no stop", async () => {
  const run = (event: Record<string, unknown>) =>
    node([CLI, "hook", "claude"], JSON.stringify({ session_id: "swarm", ...event }));
  await run({ hook_event_name: "UserPromptSubmit" });
  await Promise.all(
    Array.from({ length: SWARM }, (_, i) => run({ hook_event_name: "SubagentStart", ...sub(i) })),
  );
  assert.equal(await runningAgents("swarm"), SWARM);
  // Stops land while the other agents keep calling tools and the main agent moves on.
  await Promise.all([
    ...Array.from({ length: SWARM }, (_, i) => run({ hook_event_name: "SubagentStop", ...sub(i) })),
    ...Array.from({ length: SWARM }, (_, i) =>
      run({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: "a.ts" }, ...sub(i) }),
    ),
    run({
      hook_event_name: "PreToolUse",
      tool_name: "Grep",
      tool_input: { pattern: "x" },
      tool_use_id: "t1",
    }),
  ]);
  assert.equal(await runningAgents("swarm"), 0);
  assert.equal((await readSessionState("swarm")).status?.label, "searching");
});

test("40 picks cached at once lose none and never leave half a file", async () => {
  await writeSessionState("crowd", {});
  const cache = (step: string) =>
    cachePick("crowd", step, { name: step, glyph: step, label: "x".repeat(4096) });
  // 40 agents each on its own step, and 40 on one step, all writing at once.
  await Promise.all([
    ...Array.from({ length: SWARM }, (_, i) => cache(`step-${i}`)),
    ...Array.from({ length: SWARM }, () => cache("shared")),
  ]);
  for (let i = 0; i < SWARM; i++)
    assert.equal((await readCachedPick("crowd", `step-${i}`))?.name, `step-${i}`);
  assert.equal((await readCachedPick("crowd", "shared"))?.name, "shared");
});

test("a repeated start counts once, and a stop that lands first still cancels its start", async () => {
  await markAgent("s", "a", "start");
  await markAgent("s", "a", "start");
  await markAgent("s", "b", "stop");
  await markAgent("s", "b", "start");
  assert.equal(await runningAgents("s"), 1);
});

test("a start mark with no stop counts as zero again on the main agent's next prompt", async () => {
  await hook({ hook_event_name: "SubagentStart", ...sub(1) });
  assert.equal(await runningAgents("s"), 1);
  await hook({ hook_event_name: "UserPromptSubmit", prompt: "next" });
  assert.equal(await runningAgents("s"), 0);
});

test("SessionEnd forgets every agent and every cached pick of the session", async () => {
  await hook({ hook_event_name: "SubagentStart", ...sub(1) });
  slowModel("book");
  await runPick(pickFor(1, READ), dataDir);
  await hook({ hook_event_name: "SessionEnd" });
  assert.equal(await runningAgents("s"), 0);
  assert.equal(await readCachedPick("s", "read Read ts"), undefined);
});

test("a subagent that needs you still shows on the title", async () => {
  await hook({ hook_event_name: "SubagentStart", ...sub(1) });
  assert.equal(await hook({ hook_event_name: "Notification", ...sub(1) }), "✋ needs you · 👥 1");
});

test("the status line shows the main step and the running count", async () => {
  await hook({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: "a.ts" } });
  await hook({ hook_event_name: "SubagentStart", ...sub(1) });
  await hook({ hook_event_name: "SubagentStart", ...sub(2) });
  const { output } = await runStatusline(JSON.stringify({ session_id: "s" }), dataDir);
  assert.equal(output, "📖 reading · 👥 2");
});

test("a subagent's step never prefixes the main agent's reply", async () => {
  await hook({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: "a.ts" } });
  await hook({ hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: "a.ts" } });
  await hook({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "ls" }, ...sub(1) });
  const shown = await handleMessageDisplay("s", { message_id: "m1", delta: "Read it." }, dataDir);
  assert.deepEqual(shown, {
    hookSpecificOutput: { hookEventName: "MessageDisplay", displayContent: "📖 Read it." },
  });
});

/** A model decider whose answers the test releases, counting calls and the most in flight at once. */
function slowModel(answer: string) {
  process.env.EMOJITAP_DECIDER = "openai-style";
  const seen = { asked: 0, inFlight: 0, mostInFlight: 0 };
  globalThis.fetch = (async () => {
    seen.asked++;
    seen.mostInFlight = Math.max(seen.mostInFlight, ++seen.inFlight);
    await new Promise((resolve) => setTimeout(resolve, 50));
    seen.inFlight--;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answer }) } }] }));
  }) as typeof fetch;
  return seen;
}

const pickFor = (i: number, step: Record<string, unknown>, agent = true) =>
  JSON.stringify({ session_id: "s", tool_use_id: `t${i}`, ...step, ...(agent ? sub(i) : {}) });
const READ = { tool_name: "Read", tool_input: { file_path: "/repo/a.ts" } };

test("40 agents reading .ts files cost one model call, with at most one in flight", async () => {
  await hook({ hook_event_name: "SessionStart" });
  const model = slowModel("book");
  const outputs = await Promise.all(
    Array.from({ length: SWARM }, (_, i) => runPick(pickFor(i, READ), dataDir, true)),
  );
  assert.equal(model.asked, 1);
  assert.equal(model.mostInFlight, 1);
  for (const { output } of outputs) assert.equal(JSON.parse(output).glyph, "📖");
});

test("a step any agent already took is never asked again, whichever agent takes it next", async () => {
  await hook({ hook_event_name: "SessionStart" });
  const model = slowModel("book");
  await runPick(pickFor(1, READ), dataDir);
  await runPick(pickFor(2, READ, false), dataDir);
  await runPick(pickFor(3, { tool_name: "Read", tool_input: { file_path: "/repo/b.ts" } }), dataDir);
  assert.equal(model.asked, 1);
});

test("a subagent's model pick is cached but never shown as the main step", async () => {
  await hook({ hook_event_name: "PreToolUse", tool_name: "Grep", tool_input: { pattern: "x" } });
  slowModel("book");
  await runPick(pickFor(1, READ), dataDir);
  const state = await readSessionState("s");
  assert.equal(state.status?.label, "searching");
  assert.equal(state.pendingPick, undefined);
  assert.equal((await readCachedPick("s", "read Read ts"))?.glyph, "📖");
});

test("a main pick that lands after the main agent moved on is dropped", async () => {
  await hook({
    hook_event_name: "PreToolUse",
    tool_name: "Read",
    tool_input: { file_path: "a.ts" },
    tool_use_id: "t1",
  });
  slowModel("computer");
  const pick = runPick(pickFor(1, READ, false), dataDir);
  await hook({
    hook_event_name: "PreToolUse",
    tool_name: "Grep",
    tool_input: { pattern: "x" },
    tool_use_id: "t2",
  });
  await pick;
  const state = await readSessionState("s");
  assert.equal(state.status?.label, "searching");
  assert.equal(state.pendingPick, undefined);
});
