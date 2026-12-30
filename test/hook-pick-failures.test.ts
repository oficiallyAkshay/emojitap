import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { runHook, runPick, runStatusline } from "../src/hook/cli.ts";
import { selectDecider } from "../src/hook/decider-select.ts";
import { writeSessionState } from "../src/hook/session-state.ts";
import { pickKey } from "../src/hook/step.ts";

const GLYPHS = { book: "📖", mag: "🔍", thinking_face: "🤔" };
let dataDir: string;
let cacheRoot: string;
const saved = {
  cache: process.env.XDG_CACHE_HOME,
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
  cacheRoot = await mkdtemp(path.join(os.tmpdir(), "emojitap-cache-"));
  process.env.XDG_CACHE_HOME = cacheRoot;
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
    ["XDG_CACHE_HOME", saved.cache],
    ["EMOJITAP_DECIDER", saved.decider],
    ["EMOJITAP_DECIDER_URL", saved.url],
    ["EMOJITAP_DECIDER_API_KEY", saved.key],
    ["EMOJITAP_DECIDER_MODEL", saved.model],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await rm(dataDir, { recursive: true, force: true });
  await rm(cacheRoot, { recursive: true, force: true });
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
