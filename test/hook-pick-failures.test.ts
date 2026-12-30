import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { runPick } from "../src/hook/cli.ts";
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

test("a 402 gives one notice and no retry on the next step", async () => {
  await startSession();
  const model = stub(402);
  await runPick(pickInput("1", "Read"), dataDir);
  await runPick(pickInput("2", "Edit"), dataDir);
  await runPick(pickInput("3", "Grep"), dataDir);
  assert.equal(model.asked, 1);
  assert.equal(notices.filter((n) => n.includes("out of credit")).length, 1);
});

test("a refused key gives one notice and no retry", async () => {
  await startSession();
  const model = stub(401);
  await runPick(pickInput("1", "Read"), dataDir);
  await runPick(pickInput("2", "Edit"), dataDir);
  assert.equal(model.asked, 1);
  assert.equal(notices.filter((n) => n.includes("key was refused")).length, 1);
});

test("an unknown EMOJITAP_DECIDER gives one notice and falls back to keywords", async () => {
  process.env.EMOJITAP_DECIDER = "opnai-style";
  const picked = await selectDecider();
  await selectDecider();
  assert.equal(picked.name, "keywords");
  assert.equal(notices.filter((n) => n.includes("opnai-style")).length, 1);
});
