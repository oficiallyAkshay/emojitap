import assert from "node:assert/strict";
import { test } from "node:test";
import { loadGlyphs } from "../src/hook/data.ts";
import { TERMINAL_SURFACE } from "../src/hook/status.ts";

// deciders/keywords.ts's DEFAULT_KINDS isn't exported, so its values (including the
// shell-program table it folds in) are mirrored here; keep this list in sync if it changes.
const KEYWORDS_KIND_NAMES = [
  "book",
  "pencil2",
  "memo",
  "computer",
  "mag",
  "open_file_folder",
  "test_tube",
  "globe_with_meridians",
  "twisted_rightwards_arrows",
  "package",
  "thinking_face",
  "busts_in_silhouette",
  "clipboard",
];

test("every name the hook or the keywords decider can emit has a real glyph in the shipped data", async () => {
  const glyphs = await loadGlyphs();
  const statusNames = Object.values(TERMINAL_SURFACE.status).filter((name): name is string => name !== null);
  const emittableNames = [...statusNames, ...KEYWORDS_KIND_NAMES];

  assert.ok(emittableNames.length > 0);
  for (const name of emittableNames) {
    assert.ok(
      typeof glyphs[name] === "string" && glyphs[name].length > 0,
      `data/glyphs.json has no glyph for "${name}"`,
    );
  }
});
