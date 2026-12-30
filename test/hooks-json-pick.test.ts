import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const hooksFile = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../plugins/emojitap/hooks/hooks.json",
);

test("the shipped hook config starts no pick process", () => {
  const config = JSON.parse(readFileSync(hooksFile, "utf8"));
  const commands: string[] = Object.values<{ hooks: { command: string }[] }[]>(config.hooks).flatMap(
    (groups) => groups.flatMap((g) => g.hooks.map((h) => h.command)),
  );
  assert.ok(commands.length > 0);
  for (const command of commands) {
    assert.doesNotMatch(command, / pick\b/, `no pick entry: ${command}`);
    assert.match(command, /emojitap hook claude$/);
  }
});
