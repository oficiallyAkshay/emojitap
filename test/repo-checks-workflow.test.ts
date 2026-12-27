import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

const file = readFileSync(".github/workflows/repo-checks.yml", "utf8");

describe("repo-checks workflow", () => {
  test("runs on pull requests and on pushes to main", () => {
    assert.match(file, /^on:\n {2}pull_request:\n {2}push:\n {4}branches: \[main\]\n/m);
  });
  test("keys the concurrency group on the commit for a push", () => {
    assert.match(
      file,
      /group: repo-checks-\$\{\{ github\.event_name == 'pull_request' && github\.ref \|\| github\.sha \}\}/,
    );
    assert.match(file, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
  });
  test("runs the leak guard step with the full history", () => {
    assert.match(
      file,
      /name: spillproof\n {8}if: \$\{\{ !cancelled\(\) \}\}\n {8}uses: oficiallyAkshay\/spillproof@/,
    );
    assert.match(file, /fetch-depth: 0/);
  });
  test("runs the base-branch hole scan only for a pull request", () => {
    for (const name of ["Check out the base branch", "Scan the base branch for holes", "osv-scanner"]) {
      const at = file.indexOf(`name: ${name}`);
      assert.ok(at > 0, name);
      assert.match(
        file.slice(at, at + 120),
        /if: \$\{\{ !cancelled\(\) && github\.event_name == 'pull_request' \}\}/,
        name,
      );
    }
  });
});
