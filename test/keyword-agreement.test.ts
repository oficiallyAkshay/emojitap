import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { pickKey as modPickKey } from "../mods/emojitap/hooks/redact.ts";
import { stepFor } from "../mods/emojitap/hooks/step.ts";
import { keywords } from "../src/deciders/keywords.ts";
import { pickKey, redactStep } from "../src/hook/redact.ts";

type Case = { tool: string; input: Record<string, unknown>; key: string; kind: string; emoji: string };
const spec = JSON.parse(readFileSync(new URL("../spec/keyword-agreement.json", import.meta.url), "utf8")) as {
  cases: Case[];
};
const glyphs = JSON.parse(readFileSync(new URL("../data/glyphs.json", import.meta.url), "utf8"))
  .glyphs as Record<string, string>;
const OPTIONS = Object.values(
  JSON.parse(readFileSync(new URL("../data/kinds.json", import.meta.url), "utf8")).glyphs as Record<
    string,
    string
  >,
);

for (const c of spec.cases) {
  test(`library and mod agree on ${c.tool} ${c.kind}`, async () => {
    assert.equal(redactStep(c.tool, c.input).kind, c.kind);
    assert.equal(pickKey(c.tool, c.input), c.key);
    assert.equal(modPickKey(c.tool, c.input), c.key);
    const out = await keywords({ keywords: {} }).decide({
      question: "pick",
      options: OPTIONS,
      context: "",
      deadlineMs: 1,
      kind: c.kind,
    });
    assert.deepEqual(out, { answer: c.emoji });
    const step = stepFor(c.tool, c.input);
    assert.equal(step?.glyph, glyphs[c.emoji]);
  });
}
