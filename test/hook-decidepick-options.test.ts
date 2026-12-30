import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { decidePick } from "../src/hook/step.ts";
import type { Decider } from "../src/types.ts";

const GLYPHS = { raised_hand: "✋", hand: "✋", tada: "🎉", gear: "⚙️" };

async function withData<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "emojitap-data-"));
  await writeFile(path.join(dir, "glyphs.json"), JSON.stringify({ glyphs: GLYPHS }));
  await writeFile(path.join(dir, "vocab.json"), JSON.stringify({ names: Object.keys(GLYPHS) }));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function stub(answer: string, seen?: string[][]): Decider {
  return {
    name: "stub",
    limit: Number.POSITIVE_INFINITY,
    defaultDeadlineMs: 0,
    decide: async (req) => {
      seen?.push(req.options);
      return { answer, reason: "chosen" };
    },
  };
}

test("decidePick never offers a glyph twin of a status emoji", () =>
  withData(async (dir) => {
    const seen: string[][] = [];
    await decidePick(stub("tada", seen), "Read", { file_path: "a.ts" }, false, dir);
    assert.deepEqual(seen[0], ["tada"]);
  }));

test("decidePick keeps when the decider answers a status glyph", () =>
  withData(async (dir) => {
    assert.equal(await decidePick(stub("hand"), "Read", { file_path: "a.ts" }, false, dir), undefined);
    assert.equal(await decidePick(stub("gear"), "Read", { file_path: "a.ts" }, false, dir), undefined);
    const ok = await decidePick(stub("tada"), "Read", { file_path: "a.ts" }, false, dir);
    assert.equal(ok?.name, "tada");
  }));

test("decidePick reads no vocabulary file when the keywords decider answers", () =>
  withData(async (dir) => {
    const { keywords, KINDS } = await import("../src/deciders/keywords.ts");
    const glyphs = Object.fromEntries(Object.values(KINDS.glyphs).map((name) => [name, "x"]));
    await writeFile(path.join(dir, "glyphs.json"), JSON.stringify({ glyphs }));
    await rm(path.join(dir, "vocab.json"));
    const pick = await decidePick(keywords({ keywords: {} }), "Read", { file_path: "a.ts" }, false, dir);
    assert.equal(pick?.name, KINDS.glyphs.read);
  }));
