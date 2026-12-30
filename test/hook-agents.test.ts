import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { main, runHook, runStatusline } from "../src/hook/cli.ts";
import { useTempCache } from "./temp-cache.ts";

// What each agent's hook must print so approvals and flow are never affected; null for
// the plugin agents, whose plugin shows the hook's output as the current step.
const NEUTRAL: Record<string, string | null> = {
  grok: "",
  copilot: "",
  cursor: "{}",
  amp: null,
  opencode: null,
};

interface Fixture {
  turn: { payload: Record<string, unknown>; shows: string }[];
}

async function fixture(agent: string): Promise<Fixture> {
  return JSON.parse(await readFile(new URL(`./fixtures/hook/agents/${agent}.json`, import.meta.url), "utf8"));
}

let cacheRoot: string;
let tempCache: Awaited<ReturnType<typeof useTempCache>>;
const saved: Record<string, string | undefined> = {};

beforeEach(async () => {
  tempCache = await useTempCache("emojitap-agents-");
  cacheRoot = tempCache.root;
  for (const name of ["GROK_HOOK_EVENT", "EMOJITAP_EVENT"]) saved[name] = process.env[name];
  delete process.env.GROK_HOOK_EVENT;
  delete process.env.EMOJITAP_EVENT;
});

afterEach(async () => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await tempCache.restore();
});

/** The session id each fixture's payloads carry, under that agent's own field name. */
function sessionOf(payload: Record<string, unknown>): string {
  const thread = payload.thread as { id: string } | undefined;
  return String(
    payload.sessionId ?? payload.session_id ?? payload.conversation_id ?? payload.sessionID ?? thread?.id,
  );
}

for (const agent of Object.keys(NEUTRAL)) {
  test(`${agent}: a documented turn prints the neutral output and moves the status line step by step`, async () => {
    for (const { payload, shows } of (await fixture(agent)).turn) {
      const hook = await runHook(agent, JSON.stringify(payload));
      const line = await runStatusline(JSON.stringify({ session_id: sessionOf(payload) }), undefined, agent);
      const event = `${payload.hookEventName ?? payload.hook_event_name ?? payload.event}`;

      assert.equal(hook.code, 0, event);
      assert.match(line.output, new RegExp(`^\\S+ ${shows}$`), event);
      assert.equal(hook.output, NEUTRAL[agent] ?? line.output, event);
    }
  });
}

test("grok, copilot and cursor: a session-end event clears that session's step", async () => {
  const ends: [string, Record<string, unknown>, Record<string, unknown>][] = [
    ["grok", { hookEventName: "Stop", sessionId: "g" }, { hookEventName: "SessionEnd", sessionId: "g" }],
    [
      "copilot",
      { hook_event_name: "Stop", session_id: "c" },
      { hook_event_name: "SessionEnd", session_id: "c" },
    ],
    [
      "cursor",
      { hook_event_name: "stop", conversation_id: "u", status: "completed" },
      { hook_event_name: "sessionEnd", conversation_id: "u", session_id: "u", reason: "completed" },
    ],
  ];
  for (const [agent, stop, end] of ends) {
    await runHook(agent, JSON.stringify(stop));
    const before = (await readdirNames()).length;
    assert.equal((await runHook(agent, JSON.stringify(end))).output, NEUTRAL[agent]);
    assert.equal((await readdirNames()).length, before - 1, agent);
  }
});

function readdirNames(): Promise<string[]> {
  return readdir(path.join(cacheRoot, "emojitap"));
}

test("a status line whose payload names no known session shows that agent's latest step", async () => {
  await runHook(
    "cursor",
    JSON.stringify({
      hook_event_name: "preToolUse",
      conversation_id: "conv-1",
      tool_name: "Read",
      tool_input: {},
    }),
  );
  // Cursor documents no status-line payload; an id its hooks never sent still finds the step.
  const unknown = await runStatusline(JSON.stringify({ session_id: "other-id" }), undefined, "cursor");
  assert.match(unknown.output, / reading$/);
  // Another agent's latest step never leaks across.
  const grok = await runStatusline("{}", undefined, "grok");
  assert.match(grok.output, / queued$/);
});

test("an ignored tool keeps the step already shown instead of blanking it", async () => {
  const session = { hookEventName: "PreToolUse", sessionId: "keep" };
  await runHook("grok", JSON.stringify({ ...session, toolName: "Read", toolInput: {} }));
  await runHook("grok", JSON.stringify({ ...session, toolName: "ToolSearch", toolInput: {} }));
  const line = await runStatusline(JSON.stringify({ session_id: "keep" }), undefined, "grok");
  assert.match(line.output, / reading$/);
});

test("a payload with no session id or an unmapped event still prints the neutral output", async () => {
  for (const [agent, neutral] of Object.entries(NEUTRAL)) {
    assert.deepEqual(await runHook(agent, "not json"), { code: 0, output: neutral ?? "" }, agent);
    assert.deepEqual(
      await runHook(
        agent,
        JSON.stringify({ hook_event_name: "Unmapped", event: "unmapped", sessionId: "s" }),
      ),
      { code: 0, output: neutral ?? "" },
      agent,
    );
  }
});

test("Claude Code and Cursor hooks stay silent under Grok, which also runs their config files", async () => {
  process.env.GROK_HOOK_EVENT = "PreToolUse";
  const payload = { hook_event_name: "PreToolUse", session_id: "dup", tool_name: "Read", tool_input: {} };
  assert.deepEqual(await runHook("claude", JSON.stringify(payload)), { code: 0, output: "" });
  assert.deepEqual(await runHook("cursor", JSON.stringify({ ...payload, conversation_id: "dup" })), {
    code: 0,
    output: "",
  });
  const line = await runStatusline(JSON.stringify({ session_id: "dup" }), undefined, "claude");
  assert.match(line.output, / queued$/, "no state was written");
});

test("main reads the event from EMOJITAP_EVENT, the channel Amp's plugin uses", async () => {
  process.env.EMOJITAP_EVENT = JSON.stringify({
    event: "agent.end",
    status: "done",
    thread: { id: "T-env" },
  });
  const writes: string[] = [];
  const write = process.stdout.write;
  process.stdout.write = ((chunk: string) => writes.push(chunk)) as typeof process.stdout.write;
  try {
    assert.equal(await main(["hook", "amp"]), 0);
  } finally {
    process.stdout.write = write;
  }
  assert.match(writes.join(""), / done$/);
});

test("statusline rejects an unknown agent", async () => {
  assert.deepEqual(await runStatusline("{}", undefined, "nonsense"), { code: 1, output: "" });
});

test("amp and opencode: a session-end event deletes the session file and the agent's latest file", async () => {
  const cases: [string, Record<string, unknown>, Record<string, unknown>][] = [
    [
      "amp",
      { event: "agent.end", status: "done", thread: { id: "t" } },
      { event: "session.end", thread: { id: "t" } },
    ],
    ["opencode", { event: "prompt", sessionID: "o" }, { event: "session.end", sessionID: "o" }],
  ];
  for (const [agent, turn, end] of cases) {
    await runHook(agent, JSON.stringify(turn));
    assert.equal((await readdirNames()).length, 2, `${agent} leaves a session file and a latest file`);
    assert.equal((await runHook(agent, JSON.stringify(end))).output, "");
    assert.deepEqual(await readdirNames(), [], agent);
  }
});

test("an opencode event with no session id still updates the latest step and writes no session file", async () => {
  await runHook("opencode", JSON.stringify({ event: "prompt", sessionID: "o" }));
  await runHook("opencode", JSON.stringify({ event: "session.execution.succeeded" }));
  assert.equal((await readdirNames()).length, 2, "one session file and one latest file");
  const line = await runStatusline("{}", undefined, "opencode");
  assert.match(line.output, / done$/);
});
