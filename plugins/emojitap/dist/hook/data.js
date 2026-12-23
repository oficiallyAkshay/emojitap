import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
// This file lives at src/hook/data.ts, built to dist/hook/data.js; data/ sits two
// directories up from dist/hook, at the package root, and ships alongside dist/ per
// package.json's "files" list.
const DEFAULT_DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "data");
export async function loadVocabNames(dataDir = DEFAULT_DATA_DIR) {
    const raw = await readFile(path.join(dataDir, "vocab.json"), "utf8");
    return JSON.parse(raw).names;
}
export async function loadGlyphs(dataDir = DEFAULT_DATA_DIR) {
    const raw = await readFile(path.join(dataDir, "glyphs.json"), "utf8");
    // data/glyphs.json wraps the map as { count, glyphs } so a stale count can be
    // caught by inspection; unwrap it here rather than at every call site.
    return JSON.parse(raw).glyphs;
}
/** Name -> Emojibase subgroup, for the decider's two-step pick over a large vocabulary. */
export async function loadSubgroups(dataDir = DEFAULT_DATA_DIR) {
    const raw = await readFile(path.join(dataDir, "subgroups.json"), "utf8");
    return JSON.parse(raw).subgroups;
}
