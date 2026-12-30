import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

const file = readFileSync(".github/workflows/ci.yml", "utf8");
const node = file.slice(file.indexOf("\n  node:"), file.indexOf("\n  ci:"));

describe("ci workflow npm cache", () => {
  test("saves the npm download cache on main only", () => {
    const saves = file.match(/actions\/cache\/save@/g) ?? [];
    assert.equal(saves.length, 1);
    assert.match(
      node,
      /actions\/cache\/save@[0-9a-f]{40}[^\n]*\n\s+if: \$\{\{ github\.ref == 'refs\/heads\/main' &&/,
    );
  });
  test("pull requests restore the cache without a save", () => {
    assert.match(node, /actions\/cache\/restore@[0-9a-f]{40}/);
    assert.doesNotMatch(node, /cache: npm/);
  });
  test("runs npm ci in the node job after the restore", () => {
    assert.ok(node.indexOf("cache/restore") < node.indexOf("run: npm ci"));
  });
});
