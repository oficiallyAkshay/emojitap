import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

const file = readFileSync(".github/workflows/repo-health.yml", "utf8");

describe("repo-health workflow", () => {
  test("runs weekly and by hand", () => {
    assert.match(file, /schedule: \[\{cron: "\d+ \d+ \* \* 1"\}\]/);
    assert.match(file, /workflow_dispatch:/);
  });
  test("pins every action to a full commit", () => {
    const uses = [...file.matchAll(/uses: (\S+)/g)].map((m) => m[1]);
    assert.ok(uses.length > 0);
    for (const u of uses) assert.match(u, /@[0-9a-f]{40}$/);
  });
});
