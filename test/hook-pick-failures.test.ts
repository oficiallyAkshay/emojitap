import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { runHook, runPick, runStatusline } from "../src/hook/cli.ts";
import { selectDecider } from "../src/hook/decider-select.ts";
import { writeSessionState } from "../src/hook/session-state.ts";
import { decidePick, pickKey } from "../src/hook/step.ts";
import { useTempCache } from "./temp-cache.ts";

const GLYPHS = { book: "📖", mag: "🔍", thinking_face: "🤔" };
let dataDir: string;
let tempCache: Awaited<ReturnType<typeof useTempCache>>;
const saved = {
  decider: process.env.EMOJITAP_DECIDER,
  url: process.env.EMOJITAP_DECIDER_URL,
  key: process.env.EMOJITAP_DECIDER_API_KEY,
  model: process.env.EMOJITAP_DECIDER_MODEL,
  fetch: globalThis.fetch,
  stderr: process.stderr.write,
};
let notices: string[];

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "emojitap-data-"));
  await writeFile(path.join(dataDir, "glyphs.json"), JSON.stringify({ glyphs: GLYPHS }));
  await writeFile(path.join(dataDir, "vocab.json"), JSON.stringify({ names: Object.keys(GLYPHS) }));
  tempCache = await useTempCache();
  process.env.EMOJITAP_DECIDER_URL = "http://localhost:9/v1";
  process.env.EMOJITAP_DECIDER_MODEL = "m";
  process.env.EMOJITAP_DECIDER_API_KEY = "k";
  notices = [];
  process.stderr.write = ((chunk: string) => {
    notices.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
});

afterEach(async () => {
  process.stderr.write = saved.stderr;
  globalThis.fetch = saved.fetch;
  for (const [name, value] of [
    ["EMOJITAP_DECIDER", saved.decider],
    ["EMOJITAP_DECIDER_URL", saved.url],
    ["EMOJITAP_DECIDER_API_KEY", saved.key],
    ["EMOJITAP_DECIDER_MODEL", saved.model],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await rm(dataDir, { recursive: true, force: true });
  await tempCache.restore();
});

const pickInput = (id: string, tool: string) =>
  JSON.stringify({ session_id: "s", tool_use_id: id, tool_name: tool, tool_input: {} });

async function startSession() {
  await writeSessionState("s", {});
}

function stub(status: number, answer = "book") {
  process.env.EMOJITAP_DECIDER = "openai-style";
  const seen = { asked: 0 };
  globalThis.fetch = (async () => {
    seen.asked++;
    if (status !== 200) return new Response("{}", { status });
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answer }) } }] }));
  }) as typeof fetch;
  return seen;
}

test("two MCP tools get separate pick keys", () => {
  assert.notEqual(pickKey("mcp__a__list_events", {}), pickKey("mcp__b__create_event", {}));
});

test("two MCP tools each ask the model once", async () => {
  await startSession();
  const model = stub(200);
  await runPick(pickInput("1", "mcp__a__list_events"), dataDir);
  await runPick(pickInput("2", "mcp__b__create_event"), dataDir);
  assert.equal(model.asked, 2);
});

const syncInput = (event: string) =>
  JSON.stringify({ session_id: "s", hook_event_name: event, tool_name: "Read", tool_input: {} });

async function messages(...events: string[]): Promise<(string | undefined)[]> {
  const out: (string | undefined)[] = [];
  for (const event of events) {
    const { output } = await runHook("claude", syncInput(event), dataDir);
    out.push(JSON.parse(output).systemMessage);
  }
  return out;
}

test("a 402 shows one system message on the next sync event and no retry", async () => {
  await startSession();
  const model = stub(402);
  await runPick(pickInput("1", "Read"), dataDir);
  await runPick(pickInput("2", "Edit"), dataDir);
  assert.equal(model.asked, 1);
  const [first, second] = await messages("PostToolUse", "PostToolUse");
  assert.match(first ?? "", /out of credit/);
  assert.equal(second, undefined);
  assert.equal(notices.length, 0);
});

test("a refused key shows one system message", async () => {
  await startSession();
  stub(401);
  await runPick(pickInput("1", "Read"), dataDir);
  const [first, second] = await messages("UserPromptSubmit", "PostToolUse");
  assert.match(first ?? "", /key was refused/);
  assert.equal(second, undefined);
});

test("an unknown EMOJITAP_DECIDER shows one system message naming it and the known deciders", async () => {
  await startSession();
  process.env.EMOJITAP_DECIDER = "opnai-style";
  const [first, second] = await messages("PostToolUse", "PostToolUse");
  assert.match(first ?? "", /opnai-style/);
  assert.match(first ?? "", /keywords, decider, openai-style/);
  assert.equal(second, undefined);
  assert.equal((await selectDecider()).name, "keywords");
});

test("a missing key shows one system message and the decider is not called", async () => {
  await startSession();
  process.env.EMOJITAP_DECIDER = "decider";
  delete process.env.EMOJITAP_DECIDER_API_KEY;
  let asked = 0;
  globalThis.fetch = (async () => {
    asked++;
    return new Response("{}");
  }) as typeof fetch;
  await runPick(pickInput("1", "Read"), dataDir);
  await runPick(pickInput("2", "Edit"), dataDir);
  const [first, second] = await messages("PostToolUse", "PostToolUse");
  assert.match(first ?? "", /EMOJITAP_DECIDER_API_KEY is missing/);
  assert.equal(second, undefined);
  assert.equal(asked, 0);
});

test("a missing URL for openai-style shows one system message", async () => {
  await startSession();
  process.env.EMOJITAP_DECIDER = "openai-style";
  delete process.env.EMOJITAP_DECIDER_URL;
  const [first] = await messages("PostToolUse");
  assert.match(first ?? "", /EMOJITAP_DECIDER_URL/);
});

test("a late pick for step 1 never replaces step 2's pick on the reply", async () => {
  await startSession();
  process.env.EMOJITAP_DECIDER = "openai-style";
  const hookIn = (event: string, id: string, tool: string) =>
    JSON.stringify({
      session_id: "s",
      hook_event_name: event,
      tool_use_id: id,
      tool_name: tool,
      tool_input: {},
    });
  let answer = "book";
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answer }) } }] }),
    )) as typeof fetch;
  await runHook("claude", hookIn("PreToolUse", "t1", "Read"), dataDir);
  await runHook("claude", hookIn("PreToolUse", "t2", "Grep"), dataDir);
  answer = "mag";
  await runPick(pickInput("t2", "Grep"), dataDir);
  answer = "book";
  await runPick(pickInput("t1", "Read"), dataDir);
  const reply = await runHook(
    "claude",
    JSON.stringify({ session_id: "s", hook_event_name: "MessageDisplay", message_id: "m1", delta: "hi" }),
    dataDir,
  );
  assert.match(reply.output, /🔍 hi/);
});

test("two model picks landing out of order: the reply uses the pick of the tool that finished last", async () => {
  await startSession();
  process.env.EMOJITAP_DECIDER = "openai-style";
  const hookIn = (event: string, id: string, tool: string) =>
    JSON.stringify({
      session_id: "s",
      hook_event_name: event,
      tool_use_id: id,
      tool_name: tool,
      tool_input: {},
    });
  let answer = "book";
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answer }) } }] }),
    )) as typeof fetch;
  // Two parallel tools start; the Grep (t2) finishes first, the Read (t1) last.
  await runHook("claude", hookIn("PreToolUse", "t1", "Read"), dataDir);
  await runHook("claude", hookIn("PreToolUse", "t2", "Grep"), dataDir);
  answer = "mag";
  await runPick(pickInput("t2", "Grep"), dataDir);
  await runHook("claude", hookIn("PostToolUse", "t2", "Grep"), dataDir);
  // The Read's pick lands after the Grep finished, before the Read does.
  answer = "book";
  await runPick(pickInput("t1", "Read"), dataDir);
  await runHook("claude", hookIn("PostToolUse", "t1", "Read"), dataDir);
  const reply = await runHook(
    "claude",
    JSON.stringify({ session_id: "s", hook_event_name: "MessageDisplay", message_id: "m1", delta: "hi" }),
    dataDir,
  );
  assert.match(reply.output, /📖 hi/);
});

test("a 402 still prefixes a reply after a tool call and the status line names out_of_credit", async () => {
  await startSession();
  stub(402);
  await runPick(pickInput("1", "Read"), dataDir);
  await runHook("claude", syncInput("PostToolUse"), dataDir);
  const reply = await runHook(
    "claude",
    JSON.stringify({ session_id: "s", hook_event_name: "MessageDisplay", message_id: "m1", delta: "hi" }),
    dataDir,
  );
  assert.match(reply.output, /📖 hi/);
  const line = await runStatusline(JSON.stringify({ session_id: "s" }), dataDir);
  assert.match(line.output, /out_of_credit/);
});

test("a decider that throws shows its reason in the status line", async () => {
  await writeSessionState("s", { status: { glyph: "🤔", label: "working" } });
  process.env.EMOJITAP_DECIDER = "openai-style";
  globalThis.fetch = (async () => {
    throw new Error("network down");
  }) as typeof fetch;
  await runPick(pickInput("1", "Read"), dataDir);
  const { output } = await runStatusline(JSON.stringify({ session_id: "s" }), dataDir);
  assert.match(output, /decider error/);
});

test("decidePick reports a throwing decider as an error", async () => {
  const reasons: string[] = [];
  const pick = await decidePick(
    {
      defaultDeadlineMs: 0,
      decide: async () => {
        throw new Error("boom");
      },
    },
    "Read",
    {},
    false,
    dataDir,
    (r) => reasons.push(r),
  );
  assert.equal(pick, undefined);
  assert.deepEqual(reasons, ["error"]);
});

test("a decider answering a status emoji gets no prefix", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "emojitap-data-"));
  try {
    // A vocab name that shares a status glyph must not pass as a step pick.
    const glyphs = { ...GLYPHS, gear: "⚙️", cog: "⚙️" };
    await writeFile(path.join(dir, "glyphs.json"), JSON.stringify({ glyphs }));
    await writeFile(path.join(dir, "vocab.json"), JSON.stringify({ names: Object.keys(glyphs) }));
    for (const answer of ["gear", "cog"]) {
      const pick = await decidePick(
        { defaultDeadlineMs: 0, decide: async () => ({ answer }) },
        "Read",
        {},
        false,
        dir,
      );
      assert.equal(pick, undefined, answer);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a plain-http remote URL still writes the status and title, with one notice", async () => {
  await startSession();
  process.env.EMOJITAP_DECIDER = "openai-style";
  process.env.EMOJITAP_DECIDER_URL = "http://models.example.test/v1";
  const run = (event: string) => runHook("claude", syncInput(event), dataDir);
  const first = await run("PostToolUse");
  const firstOut = JSON.parse(first.output);
  assert.match(firstOut.terminalSequence ?? "", /\]0;\S+ /);
  assert.match(firstOut.systemMessage ?? "", /must use https/);
  const second = JSON.parse((await run("PostToolUse")).output);
  assert.equal(second.systemMessage, undefined);
  assert.ok(second.terminalSequence);
});

test("a 404 shows one notice and the decider is asked once", async () => {
  await startSession();
  const model = stub(404);
  await runPick(pickInput("1", "Read"), dataDir);
  await runPick(pickInput("2", "Edit"), dataDir);
  assert.equal(model.asked, 1);
  const [first, second] = await messages("PostToolUse", "PostToolUse");
  assert.match(first ?? "", /key was refused/);
  assert.equal(second, undefined);
});

test("an answer outside the options gives no pick and no failure", async () => {
  const off = { name: "off", defaultDeadlineMs: 0, decide: async () => ({ answer: "zzz" }) };
  const failures: string[] = [];
  const pick = await decidePick(off, "Read", {}, false, dataDir, (r) => failures.push(r));
  assert.equal(pick, undefined);
  assert.deepEqual(failures, []);
});

test("a non-object tool_input is treated as no input", async () => {
  const { output } = await runHook(
    "claude",
    JSON.stringify({ session_id: "s", hook_event_name: "PostToolUse", tool_name: "Read", tool_input: "x" }),
    dataDir,
  );
  assert.ok(JSON.parse(output).terminalSequence);
});

test("a failing decider writes one stderr line naming the failure kind", async () => {
  const slow = {
    name: "slow",
    limit: Infinity,
    defaultDeadlineMs: 0,
    decide: async () => ({ answer: "keep", reason: "timeout" }),
  };
  const lines: string[] = [];
  const original = process.stderr.write;
  process.stderr.write = ((chunk: string | Uint8Array) => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    await decidePick(slow as never, "Read", {}, false, dataDir);
  } finally {
    process.stderr.write = original;
  }
  assert.deepEqual(lines, ["emojitap: decider slow failed (timeout)\n"]);
});
