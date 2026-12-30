import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";

test("no trace log or enrich.json is tracked", () => {
  const files = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n");
  const stray = files.filter((f) => /(^|\/)node_trace[^/]*\.log$/.test(f) || f === "enrich.json");
  assert.deepEqual(stray, []);
});
