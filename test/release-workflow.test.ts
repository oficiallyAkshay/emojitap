import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

const file = readFileSync(".github/workflows/release.yml", "utf8");
const step = file.match(/- name: Refuse unless the run is on a release tag\n\s+run: \|\n((?:\s{10}.*\n)+)/);

function dryRun(ref: string) {
  assert.ok(step, "the check job has a ref step");
  return spawnSync("sh", ["-c", step[1]], { env: { GITHUB_REF: ref }, encoding: "utf8" });
}

describe("release workflow ref check", () => {
  test("the ref step is the first step of the check job", () => {
    const check = file.slice(file.indexOf("  check:"), file.indexOf("  build:"));
    assert.ok(
      check.indexOf("Refuse unless the run is on a release tag") <
        check.indexOf("Refuse unless the dispatched commit"),
    );
  });
  test("fails from a branch ref", () => {
    for (const ref of ["refs/heads/main", "refs/heads/evil", "refs/pull/1/merge", ""]) {
      assert.equal(dryRun(ref).status, 1, ref);
    }
  });
  test("passes from a release tag", () => {
    assert.equal(dryRun("refs/tags/v1.2.3").status, 0);
  });
});
