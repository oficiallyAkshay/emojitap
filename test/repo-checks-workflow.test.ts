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
  test("runs the scanner's own pull request workflow, for a pull request only", () => {
    assert.match(
      file,
      /osv-scanner:\n {4}if: \$\{\{ github\.event_name == 'pull_request' \}\}\n[\s\S]*?uses: google\/osv-scanner-action\/\.github\/workflows\/osv-scanner-reusable-pr\.yml@[0-9a-f]{40}/,
    );
  });
});
