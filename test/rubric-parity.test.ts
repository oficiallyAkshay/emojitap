import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { RUBRIC } from "../src/deciders/prompt.ts";

// The Python port keeps its own copy of the rubric. Read the string literals of its RUBRIC
// assignment and join them the way Python does, then compare with the TypeScript text.
function pythonRubric(): string {
  const src = readFileSync(new URL("../python/emojitap/deciders/prompt.py", import.meta.url), "utf8");
  const block = src.match(/^RUBRIC\s*=\s*\(([\s\S]*?)^\)/m);
  assert.ok(block, "python RUBRIC assignment not found");
  const parts = [...block[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`));
  assert.ok(parts.length > 0, "python RUBRIC holds no string literal");
  return parts.join("");
}

test("the TypeScript and Python rubric are the same text", () => {
  assert.equal(pythonRubric(), RUBRIC);
});
