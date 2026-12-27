import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { addedHoles } from "../scripts/osv-diff.mjs";

const report = (...pairs: [string, string][]) => ({
  results: [
    {
      packages: pairs.map(([name, id]) => ({
        package: { name, version: "1.0.0" },
        vulnerabilities: [{ id }],
      })),
    },
  ],
});

describe("osv-diff", () => {
  test("a hole the base already has is not added", () => {
    const old = report(["left-pad", "GHSA-aaaa"]);
    assert.deepEqual(addedHoles(old, old), []);
  });

  test("a new hole in head is listed", () => {
    const base = report(["left-pad", "GHSA-aaaa"]);
    const head = report(["left-pad", "GHSA-aaaa"], ["right-pad", "GHSA-bbbb"]);
    assert.deepEqual(addedHoles(base, head), ["right-pad#GHSA-bbbb"]);
  });

  test("a clean scan has an empty results list", () => {
    assert.deepEqual(addedHoles({ results: [] }, { results: [] }), []);
  });

  test("a report with no results list throws", () => {
    assert.throws(() => addedHoles({}, { results: [] }), /not an osv-scanner report/);
  });

  test("the command exits 1 on an added hole and 2 on a missing file", () => {
    const dir = mkdtempSync(join(tmpdir(), "osv-"));
    const base = join(dir, "base.json");
    const head = join(dir, "head.json");
    writeFileSync(base, JSON.stringify({ results: [] }));
    writeFileSync(head, JSON.stringify(report(["right-pad", "GHSA-bbbb"])));
    const run = (a: string, b: string) =>
      spawnSync(process.execPath, ["scripts/osv-diff.mjs", a, b], { encoding: "utf8" });
    assert.equal(run(base, head).status, 1);
    assert.equal(run(base, base).status, 0);
    assert.equal(run(base, join(dir, "missing.json")).status, 2);
  });
});
