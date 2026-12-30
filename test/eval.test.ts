import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { buildPrompt, buildRows, glyphFor, parseVerdicts } from "../eval/judge.mjs";
import {
  buildCodingCombos,
  buildErrandCombos,
  buildSet,
  genericPhrase,
  mulberry32,
  seededShuffle,
} from "../eval/make-set.mjs";
import { failureCounts, scoreComparison, sideWinner, switchDecision } from "../eval/score.mjs";

describe("eval/make-set.mjs", () => {
  test("buildSet is deterministic", () => {
    const first = buildSet();
    const second = buildSet();
    assert.deepEqual(first, second);
  });

  test("builds exactly 200 unique entries with sequential ids", () => {
    const { entries } = buildSet();
    assert.equal(entries.length, 200);
    assert.deepEqual(
      entries.map((e) => e.id),
      Array.from({ length: 200 }, (_, i) => i + 1),
    );
    assert.equal(new Set(entries.map((e) => e.text)).size, 200);
  });

  test("every entry has a valid category and layer", () => {
    const { entries } = buildSet();
    for (const e of entries) {
      assert.ok(["phrase", "errand", "coding"].includes(e.category), e.category);
      assert.ok(["step", "errand"].includes(e.layer), e.layer);
      assert.equal(e.layer === "errand", e.category === "errand");
    }
  });

  test("no entry carries a private pronoun or named service", () => {
    const { entries } = buildSet();
    const leaky = /\bhis\b|\bhe\b|Google Drive|Notion|Splitwise/i;
    for (const e of entries) assert.doesNotMatch(e.text, leaky, e.text);
  });

  test("genericPhrase rewrites every pronoun/service case and passes through everything else", () => {
    assert.equal(genericPhrase("tidying his inbox"), "tidying an inbox");
    assert.equal(genericPhrase("searching Google Drive"), "searching a cloud drive");
    assert.equal(genericPhrase("searching email"), "searching email");
  });

  test("coding entries reproduce src/hook/cli.ts's tool-plus-detail text shape", () => {
    const { entries } = buildSet();
    for (const e of entries.filter((e) => e.category === "coding")) {
      assert.match(e.text, /^[A-Za-z_]+ [\w.-]+$/);
      assert.ok(typeof e.kind === "string" && e.kind.length > 0);
    }
  });

  test("mulberry32 is a deterministic, repeatable generator in [0, 1)", () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const seqA = Array.from({ length: 5 }, () => a());
    const seqB = Array.from({ length: 5 }, () => b());
    assert.deepEqual(seqA, seqB);
    for (const v of seqA) assert.ok(v >= 0 && v < 1);
  });

  test("seededShuffle is a permutation, not a copy with dropped elements", () => {
    const items = Array.from({ length: 30 }, (_, i) => i);
    const shuffled = seededShuffle(items, mulberry32(7));
    assert.equal(shuffled.length, items.length);
    assert.deepEqual(
      [...shuffled].sort((a, b) => a - b),
      items,
    );
  });

  test("errand and coding template pools are each large enough for the set's needs", () => {
    assert.ok(buildErrandCombos().length >= 59);
    assert.ok(buildCodingCombos().length >= 59);
  });
});

describe("eval/judge.mjs", () => {
  const picks = [
    { id: 1, baseline: "book", keywords: "book", emojitap_decider: "open_book" },
    { id: 2, baseline: null, keywords: "mag", emojitap_decider: "mag" }, // baseline null: never a judge row
    { id: 3, baseline: "x", keywords: null, emojitap_decider: null }, // both emojitap_decider-side null: never a judge row
  ];

  test("buildRows skips any entry where either side is null, and emits both orders for the rest", () => {
    const rows = buildRows(picks, [["emojitap_decider", "baseline"]]);
    assert.equal(rows.length, 2); // entry 1 only, straight + flipped
    assert.deepEqual(
      rows.map((r) => r.entryId),
      [1, 1],
    );
    assert.deepEqual(
      rows.map((r) => r.order),
      ["straight", "flipped"],
    );
    assert.deepEqual(
      rows.map((r) => [r.nameA, r.nameB]),
      [
        ["open_book", "book"],
        ["book", "open_book"],
      ],
    );
  });

  test("glyphFor renders a character plus name, and 'none' for a null pick", () => {
    assert.equal(glyphFor({ book: "\u{1F4D6}" }, "book"), "\u{1F4D6} book");
    assert.equal(glyphFor({}, "book"), "? book");
    assert.equal(glyphFor({}, null), "(none)");
  });

  test("buildPrompt embeds the rubric and one numbered row per batch entry", () => {
    const rows = [{ text: "reading a file", nameA: "open_book", nameB: "eyes" }];
    const prompt = buildPrompt({ open_book: "\u{1F4D6}", eyes: "\u{1F440}" }, rows);
    assert.match(prompt, /1\. action: "reading a file"; A = .* open_book; B = .* eyes/);
    assert.match(prompt, /strict JSON array/);
  });

  test("parseVerdicts accepts a bare JSON array and rejects a mismatched count", () => {
    const parsed = parseVerdicts('garbage before [{"row":1,"winner":"A"}] garbage after', 1);
    assert.deepEqual(parsed, [{ row: 1, winner: "A" }]);
    assert.throws(() => parseVerdicts("[]", 1));
    assert.throws(() => parseVerdicts("not json at all", 1));
  });

  test("parseVerdicts rejects a verdict that is not A, B or tie", () => {
    assert.throws(() => parseVerdicts('[{"row":1,"winner":"C"}]', 1), /not A, B or tie/);
    assert.throws(() => parseVerdicts('[{"row":1,"winner":"a"}]', 1), /not A, B or tie/);
    assert.throws(() => parseVerdicts('[{"row":1}]', 1), /not A, B or tie/);
    assert.throws(() => parseVerdicts("[null]", 1));
    assert.equal(parseVerdicts('[{"row":1,"winner":"tie"}]', 1)[0].winner, "tie");
  });
});

describe("eval/score.mjs", () => {
  const entries = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }];
  // A/B here are the comparison's two contestant keys, as scoreComparison takes them.
  const picksForComparison = [
    { id: 1, A: "open_book", B: "eyes" }, // judged, orders agree -> A wins
    { id: 2, A: "open_book", B: "eyes" }, // judged, orders disagree -> tie
    { id: 3, A: "open_book", B: "eyes" }, // judge timed out on both orders -> timeout
    { id: 4, A: null, B: "eyes" }, // A made no pick -> B wins, no judge call
    { id: 5, A: null, B: null }, // neither picked -> tie, no judge call
  ];

  // Entry 1: "open_book" (A's pick) wins in both orders -> decided for A.
  // Entry 2: the two orders pick different emoji ("open_book", then "eyes") -> tie (position bias).
  // Entry 3: the judge timed out on both orders -> judgeTimeouts, not a tie.
  const verdicts = [
    { comparison: "A_vs_B", entryId: 1, order: "straight", nameA: "open_book", nameB: "eyes", winner: "A" },
    { comparison: "A_vs_B", entryId: 1, order: "flipped", nameA: "eyes", nameB: "open_book", winner: "B" },
    { comparison: "A_vs_B", entryId: 2, order: "straight", nameA: "open_book", nameB: "eyes", winner: "A" },
    { comparison: "A_vs_B", entryId: 2, order: "flipped", nameA: "eyes", nameB: "open_book", winner: "A" },
    {
      comparison: "A_vs_B",
      entryId: 3,
      order: "straight",
      nameA: "open_book",
      nameB: "eyes",
      winner: "timeout",
    },
    {
      comparison: "A_vs_B",
      entryId: 3,
      order: "flipped",
      nameA: "eyes",
      nameB: "open_book",
      winner: "timeout",
    },
  ];

  test("sideWinner maps a raw A/B/tie/timeout verdict back to the comparison's left/right label", () => {
    const straight = { order: "straight", nameA: "open_book", nameB: "eyes" };
    const flipped = { order: "flipped", nameA: "eyes", nameB: "open_book" };
    assert.equal(sideWinner({ ...straight, winner: "A" }, "left", "right"), "left");
    assert.equal(sideWinner({ ...straight, winner: "B" }, "left", "right"), "right");
    assert.equal(sideWinner({ ...flipped, winner: "A" }, "left", "right"), "right");
    assert.equal(sideWinner({ ...flipped, winner: "B" }, "left", "right"), "left");
    assert.equal(sideWinner({ ...straight, winner: "tie" }, "left", "right"), "tie");
    assert.equal(sideWinner({ ...straight, winner: "timeout" }, "left", "right"), "timeout");
    assert.throws(() => sideWinner({ ...straight, winner: "C" }, "left", "right"), /winner/);
    assert.throws(() => sideWinner({ ...straight }, "left", "right"), /winner/);
  });

  test("scoreComparison: agreeing orders decide, disagreeing orders tie, missing/timeout verdicts count separately, and nulls never need a judge call", () => {
    const result = scoreComparison("A", "B", entries, picksForComparison, verdicts);
    assert.equal(result.winsLeft, 1); // entry 1
    assert.equal(result.winsRight, 1); // entry 4 (null vs real pick)
    assert.equal(result.ties, 2); // entry 2 (disagreement) + entry 5 (both null)
    assert.equal(result.judgeTimeouts, 1); // entry 3
    assert.equal(result.decided, 2);
    assert.equal(result.total, 5);
  });

  test("failureCounts tallies every non-picked/chosen reason", () => {
    const p = [
      { id: 1, x_reason: "picked" },
      { id: 2, x_reason: "chosen" },
      { id: 3, x_reason: "decider-timeout" },
      { id: 4, x_reason: "decider-timeout" },
      { id: 5, x_reason: "invalid" },
    ];
    assert.deepEqual(failureCounts(p, "x"), { "decider-timeout": 2, invalid: 1 });
  });

  test("switchDecision requires at least one decided comparison and wins >= losses", () => {
    assert.equal(switchDecision({ decided: 0, winsLeft: 0, winsRight: 0 }), false);
    assert.equal(switchDecision({ decided: 3, winsLeft: 2, winsRight: 1 }), true);
    assert.equal(switchDecision({ decided: 3, winsLeft: 1, winsRight: 2 }), false);
    assert.equal(switchDecision({ decided: 2, winsLeft: 1, winsRight: 1 }), true);
  });
});
