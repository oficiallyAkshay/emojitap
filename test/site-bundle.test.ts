import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

// scripts/build-site.mjs writes these; check-dist fails when they are stale. These tests
// check the copy the page loads still works in a browser and matches the library.
const LIB = "site/vendor/emojitap";

test("the site's library copy imports nothing outside its own folder", () => {
  for (const file of readdirSync(LIB)) {
    const src = readFileSync(`${LIB}/${file}`, "utf8");
    for (const [, spec] of src.matchAll(/(?:from|import)\s*["']([^"']+)["']/g)) {
      assert.match(spec, /^\.\/[\w-]+\.js$/, `${file} imports ${spec}`);
    }
  }
});

test("the site's library copy picks the same emoji as the library from the site's data", async () => {
  const site = await import(`../${LIB}/index.js`);
  const lib = await import("../src/index.ts");
  const D = JSON.parse(readFileSync("site/data/emojitap-data.json", "utf8"));
  assert.equal(site.VERSION, lib.VERSION);
  for (const text of ["tests passed, ship it", "the build broke", "deploying to prod"]) {
    const cfg = (T: typeof lib) => ({
      mode: "fun" as const,
      surface: D.slack,
      vocab: D.vocab,
      exclude: D.exclude,
      decider: T.keywords({ keywords: D.keywords }),
    });
    assert.deepEqual(await site.react({ text }, [], cfg(site)), await lib.react({ text }, [], cfg(lib)));
  }
});
