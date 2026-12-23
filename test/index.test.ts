import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { VERSION } from "../src/index.ts";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const json = (file: string) => JSON.parse(read(file)).version;
const quoted = (file: string, re: RegExp) => read(file).match(re)?.[1];

test("exports a version", () => {
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
});

test("every file that states the version states the one in package.json", () => {
  const expected = json("package.json");
  assert.deepEqual(
    {
      "src/index.ts": VERSION,
      "pyproject.toml": quoted("pyproject.toml", /^version = "([^"]+)"/m),
      "python/emojitap/__init__.py": quoted("python/emojitap/__init__.py", /^__version__ = "([^"]+)"/m),
      "plugins/emojitap/.claude-plugin/plugin.json": json("plugins/emojitap/.claude-plugin/plugin.json"),
      "mods/emojitap/.claude-plugin/plugin.json": json("mods/emojitap/.claude-plugin/plugin.json"),
    },
    {
      "src/index.ts": expected,
      "pyproject.toml": expected,
      "python/emojitap/__init__.py": expected,
      "plugins/emojitap/.claude-plugin/plugin.json": expected,
      "mods/emojitap/.claude-plugin/plugin.json": expected,
    },
  );
});
