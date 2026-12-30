import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { funOps, funOptions, parseSurface, react, statusOps } from "../src/core.ts";
import type { DecideRequest, DecideResult, Decider, State, Surface } from "../src/types.ts";
import { surfaceNames } from "./surfaces.ts";

// Two-slot surface: status and fun reactions live side by side. "blocked" is deliberately
// null-mapped (no reaction shown for it).
const twoSlot: Surface = {
  name: "fixture-two-slot",
  accepts: "any",
  status: {
    queued: "hourglass_flowing_sand",
    running: "running",
    waiting_on_you: "eyes",
    waiting_on_others: "speech_balloon",
    blocked: null,
    stopped: "octagonal_sign",
    failed: "x",
    done: "white_check_mark",
  },
  fun: true,
  slots: 2,
};

// One-slot surface: status and fun reactions share the single slot and replace each other.
const oneSlot: Surface = { ...twoSlot, name: "fixture-one-slot", slots: 1 };

const ALL_STATES: State[] = [
  "queued",
  "running",
  "waiting_on_you",
  "waiting_on_others",
  "blocked",
  "stopped",
  "failed",
  "done",
];

function fakeDecider(decide: (req: DecideRequest) => Promise<DecideResult> | DecideResult): Decider {
  return {
    name: "fixture",
    defaultDeadlineMs: 5000,
    decide: async (req) => decide(req),
  };
}

describe("statusOps", () => {
  for (const state of ALL_STATES) {
    test(`transition to ${state} sets the table's emoji for that state`, () => {
      const target = twoSlot.status[state];
      const ops = statusOps(state, [], twoSlot);
      assert.deepEqual(ops, { add: target === null ? [] : [target], remove: [] });
    });
  }

  test("a null-mapped state removes the old status emoji and adds nothing", () => {
    const ops = statusOps("blocked", ["running"], twoSlot);
    assert.deepEqual(ops, { add: [], remove: ["running"] });
  });

  test("add comes before remove: the new status emoji and the old one are both present", () => {
    const ops = statusOps("done", ["running"], twoSlot);
    assert.deepEqual(ops.add, ["white_check_mark"]);
    assert.deepEqual(ops.remove, ["running"]);
  });

  test("two-slot isolation: a status change never removes the fun pick", () => {
    const ops = statusOps("waiting_on_you", ["running", "tada"], twoSlot);
    assert.deepEqual(ops, { add: ["eyes"], remove: ["running"] });
  });

  test("done, failed and stopped clear the fun slot on a two-slot surface", () => {
    for (const state of ["done", "failed", "stopped"] as const) {
      const ops = statusOps(state, ["running", "tada"], twoSlot);
      assert.deepEqual(ops.remove.sort(), ["running", "tada"].sort());
      assert.deepEqual(ops.add, [twoSlot.status[state]]);
    }
  });

  test("a non-terminal transition on a two-slot surface leaves an unrelated fun pick alone", () => {
    const ops = statusOps("queued", ["running", "tada"], twoSlot);
    assert.ok(!ops.remove.includes("tada"));
    assert.ok(!ops.add.includes("tada"));
  });

  test("one-slot replace: a running fun pick is displaced by the done status emoji", () => {
    const ops = statusOps("done", ["tada"], oneSlot);
    assert.deepEqual(ops, { add: ["white_check_mark"], remove: ["tada"] });
  });

  test("already showing the target emoji is a no-op", () => {
    const ops = statusOps("running", ["running"], twoSlot);
    assert.deepEqual(ops, { add: [], remove: [] });
  });

  test("caller statusMap override replaces the surface's default for that state", () => {
    const ops = statusOps("blocked", [], twoSlot, { statusMap: { blocked: "warning" } });
    assert.deepEqual(ops, { add: ["warning"], remove: [] });
  });

  test("opts.slots overrides the surface's own slot count: 1 clears every other emoji on a two-slot surface", () => {
    const ops = statusOps("waiting_on_you", ["running", "tada"], twoSlot, { slots: 1 });
    assert.deepEqual(ops.add, ["eyes"]);
    assert.deepEqual(ops.remove.sort(), ["running", "tada"].sort());
  });

  test("opts.slots: 1 with a null-mapped state removes everything on the message", () => {
    const ops = statusOps("blocked", ["running", "tada"], twoSlot, { slots: 1 });
    assert.deepEqual(ops, { add: [], remove: ["running", "tada"] });
  });

  test("documents that current is caller-filtered: a bystander emoji unrelated to any state is left alone", () => {
    // core has no notion of "a human's emoji" — it trusts current is already the bot's own
    // reactions. An entry that is neither a status emoji nor the target survives untouched here
    // only because it isn't in the status-emoji set; filtering humans out is the adapter's job.
    const ops = statusOps("queued", ["thumbsup"], twoSlot);
    assert.deepEqual(ops, { add: ["hourglass_flowing_sand"], remove: [] });
  });
});

describe("funOps", () => {
  test("replaces the fun bucket only, leaving the status emoji on a two-slot surface", () => {
    const ops = funOps("rocket", ["running", "tada"], twoSlot);
    assert.deepEqual(ops, { add: ["rocket"], remove: ["tada"] });
  });

  test("a null pick is a true no-op", () => {
    const ops = funOps(null, ["running", "tada"], twoSlot);
    assert.deepEqual(ops, { add: [], remove: [] });
  });

  test("a pick that is actually a status emoji is treated as null", () => {
    const ops = funOps("running", ["running"], twoSlot);
    assert.deepEqual(ops, { add: [], remove: [] });
  });

  test("a pick on the exclude list is treated as null", () => {
    const ops = funOps("rocket", ["tada"], twoSlot, { exclude: ["rocket"] });
    assert.deepEqual(ops, { add: [], remove: [] });
  });

  test("one-slot replace: a new fun pick displaces whatever was in the slot, status included", () => {
    const ops = funOps("tada", ["running"], twoSlot, { slots: 1 });
    assert.deepEqual(ops, { add: ["tada"], remove: ["running"] });
  });

  test("already showing the pick is a no-op", () => {
    const ops = funOps("tada", ["running", "tada"], twoSlot);
    assert.deepEqual(ops, { add: [], remove: [] });
  });

  test("documents that current is caller-filtered: an unrelated bystander emoji in the fun bucket is swept up by a new pick", () => {
    // If the adapter failed to filter a human's reaction out of current, funOps would treat it
    // as the old fun pick and remove it — exactly why that filtering is the caller's job, not
    // core's.
    const ops = funOps("rocket", ["thumbsup"], twoSlot);
    assert.deepEqual(ops, { add: ["rocket"], remove: ["thumbsup"] });
  });
});

describe("funOptions", () => {
  const vocab = ["tada", "rocket", "running", "eyes", "ok_hand"];

  test("drops status emoji, the caller's exclude list (look-alikes folded in), and narrows to accepts", () => {
    const surface: Surface = { ...twoSlot, accepts: ["tada", "rocket", "party"] };
    // "ok_hand" stands in for a look-alike here: the caller merges data/lookalikes.json into
    // exclude before calling, since core never reads data files itself.
    const options = funOptions(surface, vocab, { exclude: ["ok_hand"] });
    assert.deepEqual(options.sort(), ["rocket", "tada"]);
  });

  test("refuses a surface whose accepts is a typo such as 'all'", () => {
    const bad = { ...twoSlot, accepts: "all" } as unknown as Surface;
    assert.throws(() => funOptions(bad, vocab), /invalid surface: accepts/);
  });

  test('never offers a status emoji even when accepts is "any"', () => {
    const options = funOptions(twoSlot, vocab);
    assert.ok(!options.includes("running"));
    assert.ok(!options.includes("eyes"));
  });

  test("a statusMap override changes which emoji are off-limits", () => {
    const options = funOptions(twoSlot, vocab, { statusMap: { blocked: "tada" } });
    assert.ok(!options.includes("tada"));
  });

  test("a surface with fun=false offers nothing", () => {
    const options = funOptions({ ...twoSlot, fun: false }, vocab);
    assert.deepEqual(options, []);
  });
});

describe("react", () => {
  test("status mode defers to statusOps", async () => {
    const ops = await react({ state: "done" }, ["running"], { surface: twoSlot, mode: "status" });
    assert.deepEqual(ops, { add: ["white_check_mark"], remove: ["running"] });
  });

  test("status mode with no state is a no-op", async () => {
    const ops = await react({}, ["running"], { surface: twoSlot, mode: "status" });
    assert.deepEqual(ops, { add: [], remove: [] });
  });

  test("status mode honors a statusMap override", async () => {
    const ops = await react({ state: "blocked" }, [], {
      surface: twoSlot,
      mode: "status",
      statusMap: { blocked: "warning" },
    });
    assert.deepEqual(ops, { add: ["warning"], remove: [] });
  });

  test("status mode forwards cfg.slots to statusOps: 1 clears a fun pick on a two-slot surface", async () => {
    const ops = await react({ state: "waiting_on_you" }, ["running", "tada"], {
      surface: twoSlot,
      mode: "status",
      slots: 1,
    });
    assert.deepEqual(ops.add, ["eyes"]);
    assert.deepEqual(ops.remove.sort(), ["running", "tada"].sort());
  });

  test("fun mode with no decider is a no-op", async () => {
    const ops = await react({ text: "reading files" }, ["tada"], { surface: twoSlot, mode: "fun" });
    assert.deepEqual(ops, { add: [], remove: [] });
  });

  test("fun mode applies a valid decider answer", async () => {
    const decider = fakeDecider((req) => ({ answer: req.options[0] }));
    const ops = await react({ text: "reading files" }, [], {
      surface: twoSlot,
      mode: "fun",
      decider,
      vocab: ["rocket", "tada"],
    });
    assert.deepEqual(ops, { add: ["rocket"], remove: [] });
  });

  test("invalid decider answer (not in options) becomes keep: no change", async () => {
    const decider = fakeDecider(() => ({ answer: "not-a-real-option" }));
    const ops = await react({ text: "reading files" }, ["tada"], {
      surface: twoSlot,
      mode: "fun",
      decider,
      vocab: ["rocket"],
    });
    assert.deepEqual(ops, { add: [], remove: [] });
  });

  test("a decider that throws becomes keep: no change", async () => {
    const decider = fakeDecider(() => {
      throw new Error("boom");
    });
    const ops = await react({ text: "reading files" }, ["tada"], {
      surface: twoSlot,
      mode: "fun",
      decider,
      vocab: ["rocket"],
    });
    assert.deepEqual(ops, { add: [], remove: [] });
  });

  test("status, look-alike and excluded emoji are never offered as fun options", async () => {
    let seenOptions: string[] = [];
    const decider = fakeDecider((req) => {
      seenOptions = req.options;
      return { answer: "keep", reason: "chosen" };
    });
    await react({ text: "reading files" }, [], {
      surface: twoSlot,
      mode: "fun",
      decider,
      vocab: ["rocket", "running", "ok_hand"],
      exclude: ["ok_hand"],
    });
    assert.ok(!seenOptions.includes("running"));
    assert.ok(!seenOptions.includes("ok_hand"));
    assert.ok(seenOptions.includes("rocket"));
  });

  test("shipped look-alikes drop the glyph twin of a showing status emoji", async () => {
    const read = (f: string) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), "utf8"));
    const slack = read("surfaces/slack.json");
    let seenOptions: string[] = [];
    const decider = fakeDecider((req) => {
      seenOptions = req.options;
      return { answer: "hand", reason: "chosen" };
    });
    const ops = await react({ text: "waiting" }, ["raised_hand"], {
      surface: slack,
      mode: "fun",
      decider,
      vocab: [...read("vocab.json").names, "hand"],
      exclude: read("lookalikes.json").names,
    });
    assert.ok(!seenOptions.includes("hand"));
    assert.ok(!ops.add.includes("hand"));
  });

  test('"keep" is only offered when a fun pick is already showing', async () => {
    const seen: string[][] = [];
    const decider = fakeDecider((req) => {
      seen.push(req.options);
      return { answer: "keep", reason: "chosen" };
    });
    await react({ text: "x" }, [], { surface: twoSlot, mode: "fun", decider, vocab: ["rocket"] });
    await react({ text: "x" }, ["tada"], { surface: twoSlot, mode: "fun", decider, vocab: ["rocket"] });
    assert.ok(!seen[0].includes("keep"));
    assert.ok(seen[1].includes("keep"));
  });

  test("choosing keep when a fun pick is showing leaves it in place", async () => {
    const decider = fakeDecider(() => ({ answer: "keep", reason: "chosen" }));
    const ops = await react({ text: "x" }, ["tada"], {
      surface: twoSlot,
      mode: "fun",
      decider,
      vocab: ["rocket"],
    });
    assert.deepEqual(ops, { add: [], remove: [] });
  });

  test("deadlineMs defaults to the decider's own, and can be overridden", async () => {
    const seen: number[] = [];
    const decider = fakeDecider((req) => {
      seen.push(req.deadlineMs);
      return { answer: "keep", reason: "chosen" };
    });
    await react({ text: "x" }, [], { surface: twoSlot, mode: "fun", decider, vocab: ["rocket"] });
    await react({ text: "x" }, [], {
      surface: twoSlot,
      mode: "fun",
      decider,
      vocab: ["rocket"],
      deadlineMs: 42,
    });
    assert.deepEqual(seen, [decider.defaultDeadlineMs, 42]);
  });

  test("passes event.kind through to the decider for the keywords decider to use", async () => {
    let seenKind: string | undefined;
    const decider = fakeDecider((req) => {
      seenKind = req.kind;
      return { answer: "keep", reason: "chosen" };
    });
    await react({ text: "editing a file", kind: "edit" }, [], {
      surface: twoSlot,
      mode: "fun",
      decider,
      vocab: ["rocket"],
    });
    assert.equal(seenKind, "edit");
  });

  test("fun mode with no vocab skips the decider", async () => {
    let calls = 0;
    const decider = fakeDecider(() => {
      calls++;
      return { answer: "keep", reason: "chosen" };
    });
    const ops = await react({ text: "reading files" }, [], { surface: twoSlot, mode: "fun", decider });
    assert.equal(calls, 0);
    assert.deepEqual(ops, { add: [], remove: [] });
  });

  test("fun mode with no event.text falls back to an empty context string", async () => {
    let seenContext: string | undefined;
    const decider = fakeDecider((req) => {
      seenContext = req.context;
      return { answer: "keep", reason: "chosen" };
    });
    await react({}, [], { surface: twoSlot, mode: "fun", decider, vocab: ["rocket"] });
    assert.equal(seenContext, "");
  });
});

describe("parseSurface", () => {
  const good = JSON.parse(readFileSync(new URL("../data/surfaces/imessage.json", import.meta.url), "utf8"));
  test("accepts every shipped surface", () => {
    const shipped = surfaceNames(new URL("../data/surfaces/", import.meta.url));
    assert.ok(shipped.includes("terminal"));
    for (const n of shipped) {
      const s = JSON.parse(readFileSync(new URL(`../data/surfaces/${n}.json`, import.meta.url), "utf8"));
      assert.equal(parseSurface(s).name, n);
    }
  });
  test("rejects malformed surfaces", () => {
    const bad: unknown[] = [
      null,
      [],
      { ...good, name: 3 },
      { ...good, accepts: "some" },
      { ...good, accepts: [1] },
      { ...good, status: undefined },
      { ...good, status: { ...good.status, done: 5 } },
      { ...good, fun: "yes" },
      { ...good, slots: 3 },
      { ...good, glyphs: { a: 1 } },
    ];
    for (const b of bad) assert.throws(() => parseSurface(b), /invalid surface/);
  });
});
