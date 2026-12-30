import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("the ruleset file requires ci and repo-checks", () => {
  const ruleset = JSON.parse(readFileSync(".github/rulesets/main.json", "utf8"));
  const rule = ruleset.rules.find((r: { type: string }) => r.type === "required_status_checks");
  const contexts = rule.parameters.required_status_checks.map((c: { context: string }) => c.context);
  assert.ok(contexts.includes("ci"), "ci is required");
  assert.ok(contexts.includes("repo-checks"), "repo-checks is required");
});
