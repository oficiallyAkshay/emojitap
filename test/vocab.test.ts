import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { surfaceNames } from "./surfaces.ts";

const DATA = join(import.meta.dirname, "..", "data");
const readJson = (...parts: string[]) => JSON.parse(readFileSync(join(DATA, ...parts), "utf8"));

const vocab = readJson("vocab.json");
const blocklist = readJson("blocklist.json");
const lookalikes = readJson("lookalikes.json");
const glyphs = readJson("glyphs.json");
const keywords = readJson("keywords.json");
const subgroups = readJson("subgroups.json");
const maintainerPicks = readJson("maintainer-picks.json");
// Every file of data/surfaces, found by folder: a new surface needs no edit here.
const surfaces: Record<string, { accepts: "any" | string[]; status: Record<string, string | null> }> =
  Object.fromEntries(surfaceNames(join(DATA, "surfaces")).map((n) => [n, readJson("surfaces", `${n}.json`)]));
// A surface that accepts any name (the terminal) has no reaction list to check against or to keep twins out of.
const reactionSurfaces = Object.entries(surfaces).filter(([, s]) => s.accepts !== "any");

test("every file parses and its count matches its own array/object length", () => {
  assert.equal(blocklist.names.length, blocklist.count);
  assert.equal(lookalikes.names.length, lookalikes.count);
  assert.equal(Object.keys(glyphs.glyphs).length, glyphs.count);
  assert.equal(Object.keys(keywords.keywords).length, keywords.count);
  assert.equal(Object.keys(subgroups.subgroups).length, subgroups.count);
  assert.equal(Object.keys(maintainerPicks.picks).length, maintainerPicks.count);
  assert.equal(vocab.names.length, vocab.counts.total);
  assert.deepEqual(
    vocab.rows.map((r: string[]) => r.length),
    vocab.counts.rows,
  );
  assert.deepEqual(vocab.rows.flat(), vocab.names);
});

test("no blocklisted name appears in vocab", () => {
  const block = new Set(blocklist.names);
  for (const name of vocab.names) assert.ok(!block.has(name), `${name} is blocklisted`);
});

test("no look-alike appears in vocab", () => {
  const look = new Set(lookalikes.names);
  for (const name of vocab.names) assert.ok(!look.has(name), `${name} is a status look-alike`);
});

test("every surface status emoji is in that surface's accepts, or null", () => {
  for (const [surfaceName, surface] of reactionSurfaces) {
    const accepts = new Set(surface.accepts);
    for (const [state, name] of Object.entries(surface.status)) {
      if (name === null) continue;
      assert.ok(
        accepts.has(name),
        `${surfaceName}.status.${state} = ${name} is not in ${surfaceName}.accepts`,
      );
    }
  }
});

test("every vocab name has a glyph, keywords and a subgroup", () => {
  for (const name of vocab.names) {
    assert.ok(name in glyphs.glyphs, `${name} has no glyph`);
    assert.ok(name in keywords.keywords, `${name} has no keywords`);
    assert.ok(name in subgroups.subgroups, `${name} has no subgroup`);
  }
});

test("every surface accepts name and status emoji has a glyph", () => {
  for (const surface of Object.values(surfaces)) {
    if (surface.accepts !== "any")
      for (const name of surface.accepts) assert.ok(name in glyphs.glyphs, `${name} has no glyph`);
    for (const name of Object.values(surface.status)) {
      if (name !== null) assert.ok((name as string) in glyphs.glyphs, `${name} has no glyph`);
    }
  }
});

test("vocab names are unique and non-empty", () => {
  assert.ok(vocab.names.length > 0);
  assert.equal(new Set(vocab.names).size, vocab.names.length);
});

test("removed_maintainer_picks are exactly the maintainer picks absent from vocab", () => {
  const vocabNames = new Set(vocab.names);
  const expected = Object.keys(maintainerPicks.picks)
    .filter((name) => !vocabNames.has(name))
    .sort();
  assert.deepEqual([...vocab.removed_maintainer_picks].sort(), expected);
});

// Owner ruling 2026-10-11: Unicode's emoji frequency page restricts
// republishing and is not a Unicode Data File, so vocab.json must carry no
// trace of fetching it, quoting it or ranking by it.
test("vocab.json carries no Unicode frequency page ranking, quotes or fetch", () => {
  assert.ok(!("unicode_frequency" in vocab.source));
  assert.ok(!("licence_confirmed" in vocab.source));
  const serialized = JSON.stringify(vocab);
  assert.ok(!serialized.includes("unicode.org"));
});

// Subgroups that are a glyph, marker or punctuation mark rather than a
// depicted action or object (contract: a fun pick must read as something
// happening). small_red_triangle was a live bug report for this gap. "arrow"
// is not excluded: an arrow depicts an action (arrow_down for downloading,
// arrow_up for uploading, arrow_right for sending).
test("vocab excludes non-action symbol subgroups", () => {
  const excludedSubgroups = new Set([
    "geometric",
    "av-symbol",
    "other-symbol",
    "alphanum",
    "keycap",
    "math",
    "punctuation",
    "currency",
    "warning",
  ]);
  for (const name of vocab.names) {
    if (name === "twisted_rightwards_arrows") continue; // explicit av-symbol carve-out: the git/version-control read
    assert.ok(!excludedSubgroups.has(subgroups.subgroups[name]), `${name} is in an excluded symbol subgroup`);
  }
  assert.ok(!vocab.names.includes("small_red_triangle"));
});

test("the only av-symbol name in vocab is the explicit git/version-control carve-out", () => {
  const avSymbolNames = vocab.names.filter((name: string) => subgroups.subgroups[name] === "av-symbol");
  assert.deepEqual(avSymbolNames, ["twisted_rightwards_arrows"]);
});

test("committed provenance names no path or person, only the maintainer", () => {
  for (const file of [maintainerPicks, blocklist, lookalikes]) {
    assert.ok(!("path" in file.source), "source.path leaks an absolute filesystem path");
    assert.match(
      file.source.description,
      /\bmaintainer\b/i,
      "description should name 'the maintainer', not an individual",
    );
  }
});

const stripVs16 = (s: string) => s.replaceAll("️", "");

test("no vocab name draws the same glyph as a status emoji of a shipped surface", () => {
  const statusGlyphs = new Set<string>();
  const statusNames = new Set<string>();
  for (const [, surface] of reactionSurfaces) {
    for (const name of Object.values(surface.status)) {
      if (name === null) continue;
      statusNames.add(name as string);
      statusGlyphs.add(stripVs16(glyphs.glyphs[name as string]));
    }
  }
  for (const name of vocab.names) {
    if (statusNames.has(name)) continue; // a surface's own status names are filtered per surface
    const g = glyphs.glyphs[name];
    assert.ok(!g || !statusGlyphs.has(stripVs16(g)), `${name} is a glyph twin of a status emoji`);
  }
  assert.ok(lookalikes.names.includes("hand"), "hand twins raised_hand");
});
