import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const workflow = readFileSync(".github/workflows/footfall.yml", "utf8");
const block = workflow.split("run: |\n")[1]?.split("\n\n  footfall:")[0] ?? "";
const script = block
  .split("\n")
  .map((line) => line.replace(/^ {10}/, ""))
  .join("\n");

function runGuard(lastCount: string | null): number {
  const dir = mkdtempSync(join(tmpdir(), "guard-"));
  const gh = `#!/bin/sh
case "$*" in
  *--jq\\ .private*) echo false ;;
  *contents/clones.json*) exit 1 ;;
  *commits/footfall*) ${lastCount ? `echo "${lastCount}"` : "exit 1"} ;;
esac
`;
  writeFileSync(join(dir, "gh"), gh);
  chmodSync(join(dir, "gh"), 0o755);
  const out = join(dir, "out");
  writeFileSync(out, "");
  const result = spawnSync("bash", ["-e", "-c", script], {
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, REPOSITORY: "o/r", GITHUB_OUTPUT: out },
  });
  return result.status ?? -1;
}

const daysAgo = (n: number) => new Date(Date.now() - n * 864e5).toISOString();

test("a missing ledger within the grace period passes", () => {
  assert.equal(runGuard(daysAgo(1)), 0);
});

test("a missing ledger with no stored count yet passes", () => {
  assert.equal(runGuard(null), 0);
});

test("a missing ledger past the grace period fails", () => {
  assert.equal(runGuard(daysAgo(5)), 1);
});
