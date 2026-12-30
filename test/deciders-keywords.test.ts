import assert from "node:assert/strict";
import { test } from "node:test";
import { keywords } from "../src/deciders/keywords.ts";

function request(
  overrides: Partial<{
    question: string;
    options: string[];
    context: string;
    deadlineMs: number;
    kind: string;
  }>,
) {
  return { question: "pick one", options: [], context: "", deadlineMs: 1000, ...overrides };
}

test("default kinds table maps a coding step kind to its emoji", async () => {
  const decider = keywords({ keywords: {} });
  const result = await decider.decide(request({ options: ["pencil2", "memo"], kind: "edit" }));
  assert.deepEqual(result, { answer: "pencil2" });
});

test("default kinds table maps delegate and plan to their emoji", async () => {
  const decider = keywords({ keywords: {} });
  const delegate = await decider.decide(request({ options: ["busts_in_silhouette"], kind: "delegate" }));
  assert.deepEqual(delegate, { answer: "busts_in_silhouette" });

  const plan = await decider.decide(request({ options: ["clipboard"], kind: "plan" }));
  assert.deepEqual(plan, { answer: "clipboard" });
});

test("a kind with a subtype falls back to the base kind when the program isn't in the table", async () => {
  const decider = keywords({ keywords: {} });
  const result = await decider.decide(request({ options: ["computer", "mag"], kind: "shell:vim" }));
  assert.deepEqual(result, { answer: "computer" });
});

test("a kind with no matching base at all falls through to keyword matching, not a crash", async () => {
  const decider = keywords({ keywords: { rocket: ["shipped"] } });
  const result = await decider.decide(
    request({ options: ["rocket"], context: "just shipped it", kind: "bogus:nothing" }),
  );
  assert.deepEqual(result, { answer: "rocket" });
});

test("a kind takes 'read' bare, resolving to 'book' (vocab's real name, not 'open_book')", async () => {
  const decider = keywords({ keywords: {} });
  const result = await decider.decide(request({ options: ["book", "pencil2"], kind: "read" }));
  assert.deepEqual(result, { answer: "book" });
});

test("a shell step resolves by program name, never its arguments", async () => {
  const decider = keywords({ keywords: {} });
  const cases: Array<[string, string]> = [
    ["shell:grep", "mag"],
    ["shell:rg", "mag"],
    ["shell:ag", "mag"],
    ["shell:ack", "mag"],
    ["shell:find", "mag"],
    ["shell:fd", "mag"],
    ["shell:ls", "open_file_folder"],
    ["shell:tree", "open_file_folder"],
    ["shell:cat", "book"],
    ["shell:head", "book"],
    ["shell:tail", "book"],
    ["shell:less", "book"],
    ["shell:git", "twisted_rightwards_arrows"],
    ["shell:npm", "package"],
    ["shell:pnpm", "package"],
    ["shell:yarn", "package"],
    ["shell:pip", "package"],
    ["shell:uv", "package"],
    ["shell:cargo", "package"],
    ["shell:go", "package"],
    ["shell:pytest", "test_tube"],
    ["shell:jest", "test_tube"],
    ["shell:vitest", "test_tube"],
    ["shell:curl", "globe_with_meridians"],
    ["shell:wget", "globe_with_meridians"],
  ];
  for (const [kind, glyph] of cases) {
    const result = await decider.decide(request({ options: [glyph, "computer"], kind }));
    assert.deepEqual(result, { answer: glyph }, `kind ${kind}`);
  }
});

test("npm stays 'package' even for an 'npm test' invocation: the program name is the only input", async () => {
  const decider = keywords({ keywords: {} });
  const result = await decider.decide(request({ options: ["package", "test_tube"], kind: "shell:npm" }));
  assert.deepEqual(result, { answer: "package" });
});

test("a kind takes the kind field, not the step text in context", async () => {
  const decider = keywords({ keywords: {} });
  const result = await decider.decide(
    request({ options: ["pencil2", "memo"], context: "edit", kind: "write" }),
  );
  assert.deepEqual(result, { answer: "memo" });
});

test("an option with no configured keywords is skipped, not a crash", async () => {
  const decider = keywords({ keywords: { rocket: ["shipped"] } });
  const result = await decider.decide(
    request({ options: ["tada", "rocket"], context: "just shipped the release" }),
  );
  assert.deepEqual(result, { answer: "rocket" });
});

test("chat text matches the first option by popularity order, not first configured", async () => {
  const decider = keywords({
    // Both options' keyword lists match; the config lists "tada" first, but
    // popularity order (req.options) should still decide the winner.
    keywords: { tada: ["shipped"], rocket: ["shipped"] },
  });
  const result = await decider.decide(
    request({ options: ["rocket", "tada"], context: "just shipped the release" }),
  );
  assert.deepEqual(result, { answer: "rocket" });
});

test("keyword matching is whole-word: 'test' does not match inside 'testing'", async () => {
  const decider = keywords({ keywords: { test_tube: ["test"] } });
  const result = await decider.decide(request({ options: ["test_tube"], context: "testing the feature" }));
  assert.deepEqual(result, { answer: "keep", reason: "chosen" });
});

test("a multi-word keyword phrase matches as a literal phrase", async () => {
  const decider = keywords({ keywords: { rocket: ["opened a pr"] } });
  const result = await decider.decide(
    request({ options: ["rocket"], context: "just opened a PR for review" }),
  );
  assert.deepEqual(result, { answer: "rocket" });
});

test("no match falls back to keep/chosen", async () => {
  const decider = keywords({ keywords: { tada: ["ship"] } });
  const result = await decider.decide(request({ options: ["tada"], context: "waiting on review" }));
  assert.deepEqual(result, { answer: "keep", reason: "chosen" });
});

test("a custom kinds table overrides the default", async () => {
  const decider = keywords({ keywords: {}, kinds: { read: "eyes" } });
  const result = await decider.decide(request({ options: ["eyes", "open_book"], kind: "read" }));
  assert.deepEqual(result, { answer: "eyes" });
});

test("limit is unbounded and the deadline needs no budget", () => {
  const decider = keywords({ keywords: {} });
  assert.equal(decider.limit, Number.POSITIVE_INFINITY);
  assert.equal(decider.defaultDeadlineMs, 0);
  assert.equal(decider.name, "keywords");
});

test("src/deciders/kinds.ts is generated from data/kinds.json", async () => {
  const { readFile } = await import("node:fs/promises");
  // @ts-expect-error: a plain .mjs script with no type declarations
  const { render } = await import("../scripts/gen-kinds.mjs");
  assert.equal(
    await readFile("src/deciders/kinds.ts", "utf8"),
    render(),
    "stale: node scripts/gen-kinds.mjs",
  );
});

// Enrich feature keywords-decider: the private module always asked a model; this decider needs no network.
test("keywords-decider: picks from the step text with no network call", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (() => {
    throw new Error("the keywords decider must not reach the network");
  }) as typeof fetch;
  try {
    const decider = keywords({ keywords: { rocket: ["deploy"] } });
    const result = await decider.decide(request({ options: ["memo", "rocket"], context: "deploy the site" }));
    assert.deepEqual(result, { answer: "rocket" });
  } finally {
    globalThis.fetch = realFetch;
  }
});

for (const [name, word] of [
  ["100", "a+"],
  ["hand_with_index_finger_and_thumb_crossed", "<3"],
  ["heart_hands", "<3"],
  ["on", "on!"],
  ["sparkles", "*"],
]) {
  test(`the symbol keyword "${word}" matches for ${name}`, async () => {
    const decider = keywords({ keywords: { [name]: [word] } });
    const result = await decider.decide(request({ options: [name], context: `got an ${word} today` }));
    assert.deepEqual(result, { answer: name });
  });
}

test("a word keyword still needs its word boundaries", async () => {
  const decider = keywords({ keywords: { on: ["on!"], rocket: ["ship"] } });
  const result = await decider.decide(request({ options: ["on", "rocket"], context: "a shipment arrived" }));
  assert.deepEqual(result, { answer: "keep", reason: "chosen" });
});

test("site.js builds its keyword pattern with boundaries that fit the symbols", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync("site/site.js", "utf8");
  const body = src.slice(src.indexOf("function matchedWord"), src.indexOf("function matchedWord") + 600);
  const fn = new Function(
    `const D = { keywords: { k: ["a+", "<3", "on!", "*", "ship"] } }; ${body.slice(0, body.indexOf("\n}\n") + 3)} return matchedWord;`,
  )();
  for (const w of ["a+", "<3", "on!", "*"]) assert.equal(fn("k", `x ${w} y`), w);
  assert.equal(fn("k", "a shipment"), "");
});
