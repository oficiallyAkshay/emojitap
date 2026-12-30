import assert from "node:assert/strict";
import type { spawn } from "node:child_process";
import { test } from "node:test";
import { startModelPick } from "../src/hook/cli.ts";

function counter(): { calls: number; fn: typeof spawn } {
  const state = { calls: 0, fn: undefined as unknown as typeof spawn };
  state.fn = (() => {
    state.calls += 1;
    return { on() {}, unref() {}, stdin: { on() {}, end() {} } };
  }) as unknown as typeof spawn;
  return state;
}

test("a PreToolUse in default mode spawns no process", () => {
  for (const decider of [undefined, "", "keywords"]) {
    const spy = counter();
    assert.equal(startModelPick("{}", decider, spy.fn), false);
    assert.equal(spy.calls, 0);
  }
});

test("a model decider still starts one pick process", () => {
  for (const decider of ["decider", "openai-style"]) {
    const spy = counter();
    assert.equal(startModelPick("{}", decider, spy.fn), true);
    assert.equal(spy.calls, 1);
  }
});

test("runHook starts no pick process for a cached pick or a failed session", async () => {
  const { runHook } = await import("../src/hook/cli.ts");
  const { cachePick, updateSessionState } = await import("../src/hook/session-state.ts");
  const { pickKey } = await import("../src/hook/step.ts");
  const os = await import("node:os");
  const fs = await import("node:fs");
  const path = await import("node:path");
  const old = { d: process.env.EMOJITAP_DECIDER, c: process.env.XDG_CACHE_HOME, h: process.env.HOME };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tap-"));
  process.env.XDG_CACHE_HOME = tmp;
  process.env.HOME = tmp;
  process.env.EMOJITAP_DECIDER = "decider";
  try {
    const event = (id: string, session: string) =>
      JSON.stringify({
        hook_event_name: "PreToolUse",
        session_id: session,
        tool_name: "Read",
        tool_input: { file_path: "a.ts" },
        tool_use_id: id,
      });
    // cached
    await updateSessionState("s1", (s) => ({ ...s, status: { glyph: "a", label: "b" } }));
    await cachePick("s1", pickKey("Read", { file_path: "a.ts" }), { name: "n", glyph: "x", label: "y" });
    const spyA = counter();
    await runHook("claude", event("t1", "s1"), undefined, spyA.fn);
    assert.equal(spyA.calls, 0);
    // failed
    await updateSessionState("s2", (s) => ({ ...s, deciderFailed: "rejected" }));
    const spyB = counter();
    await runHook("claude", event("t2", "s2"), undefined, spyB.fn);
    assert.equal(spyB.calls, 0);
    // neither: spawns
    await updateSessionState("s3", (s) => ({ ...s, status: { glyph: "a", label: "b" } }));
    const spyC = counter();
    await runHook("claude", event("t3", "s3"), undefined, spyC.fn);
    assert.equal(spyC.calls, 1);
  } finally {
    for (const [k, v] of [
      ["EMOJITAP_DECIDER", old.d],
      ["XDG_CACHE_HOME", old.c],
      ["HOME", old.h],
    ] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
