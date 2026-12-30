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
