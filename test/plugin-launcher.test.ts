import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { isSessionFile } from "../src/hook/session-state.ts";

const launcher = path.resolve("plugins/emojitap/bin/emojitap");

async function run(args: string[], decider?: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "emojitap-launch-"));
  const marker = path.join(dir, "spawned");
  const fakeNode = path.join(dir, "node");
  await writeFile(fakeNode, `#!/bin/sh\necho spawned >> "${marker}"\n`);
  await chmod(fakeNode, 0o755);
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${dir}:${process.env.PATH}` };
  delete env.EMOJITAP_DECIDER;
  if (decider) env.EMOJITAP_DECIDER = decider;
  spawnSync("/bin/sh", [launcher, ...args], { env, input: "{}" });
  return readFile(marker, "utf8").catch(() => "");
}

test("pick starts no process under the default decider", async () => {
  assert.equal(await run(["pick"]), "");
});

test("pick still starts under a model decider and for --print", async () => {
  assert.notEqual(await run(["pick"], "decider"), "");
  assert.notEqual(await run(["pick"], "openai-style"), "");
  assert.notEqual(await run(["pick", "--print"]), "");
});

test("footer refreshes only on its own session file", () => {
  const stem = (id: string) => `${createHash("sha256").update(id).digest("hex")}.json`;
  assert.equal(isSessionFile(stem("a"), "a"), true);
  assert.equal(isSessionFile(stem("b"), "a"), false);
  assert.equal(isSessionFile(null, "a"), true);
});
