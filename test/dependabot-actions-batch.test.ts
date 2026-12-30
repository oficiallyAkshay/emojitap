import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

const file = readFileSync(".github/dependabot.yml", "utf8");
const block = file.split(/\n {2}- package-ecosystem: /).find((b) => b.startsWith('"github-actions"'));

describe("dependabot action pins", () => {
  test("moves every action pin, the Spillproof step included, in one weekly grouped pull request", () => {
    assert.ok(block, "github-actions ecosystem is configured");
    assert.match(block, /interval: "weekly"/);
    assert.match(block, /groups:\n {6}actions:\n {8}patterns: \["\*"\]/);
  });
  test("holds a new release for a week so quick releases fold into one bump", () => {
    assert.ok(block);
    assert.match(block, /cooldown:\n {6}default-days: 7/);
  });
});
