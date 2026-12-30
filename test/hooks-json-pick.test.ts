import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const hooksFile = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../plugins/emojitap/hooks/hooks.json",
);

function pickCommand(): string {
  const config = JSON.parse(readFileSync(hooksFile, "utf8"));
  const hooks = config.hooks.PreToolUse[0].hooks as { command: string }[];
  const entry = hooks.find((h) => / pick\b/.test(h.command));
  assert.ok(entry, "PreToolUse has a pick entry");
  return entry.command;
}

function runWith(decider: string | undefined): boolean {
  const root = mkdtempSync(path.join(os.tmpdir(), "emojitap-hooks-"));
  mkdirSync(path.join(root, "bin"));
  const marker = path.join(root, "ran");
  const stub = path.join(root, "bin", "emojitap");
  writeFileSync(stub, `#!/bin/sh\necho "$@" > "${marker}"\n`);
  chmodSync(stub, 0o755);
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, CLAUDE_PLUGIN_ROOT: root };
  if (decider !== undefined) env.EMOJITAP_DECIDER = decider;
  spawnSync("sh", ["-c", pickCommand()], { env, input: "{}" });
  return existsSync(marker);
}

test("the pick command does not run when EMOJITAP_DECIDER is unset or keywords", () => {
  assert.equal(runWith(undefined), false);
  assert.equal(runWith("keywords"), false);
});

test("the pick command runs for the decider and openai-style deciders", () => {
  assert.equal(runWith("decider"), true);
  assert.equal(runWith("openai-style"), true);
});
