import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { DECIDER_NAMES, isModelDecider, selectDecider } from "../src/hook/decider-select.ts";

let originalDecider: string | undefined;
let originalKey: string | undefined;
let originalFetch: typeof fetch;

beforeEach(() => {
  originalDecider = process.env.EMOJITAP_DECIDER;
  originalKey = process.env.EMOJITAP_DECIDER_API_KEY;
  originalFetch = globalThis.fetch;
  process.env.EMOJITAP_DECIDER = "decider";
  process.env.EMOJITAP_DECIDER_API_KEY = "k";
});

afterEach(() => {
  if (originalDecider === undefined) delete process.env.EMOJITAP_DECIDER;
  else process.env.EMOJITAP_DECIDER = originalDecider;
  if (originalKey === undefined) delete process.env.EMOJITAP_DECIDER_API_KEY;
  else process.env.EMOJITAP_DECIDER_API_KEY = originalKey;
  globalThis.fetch = originalFetch;
});

test("selectDecider passes the library's real subgroups into the decider's two-step pick", async () => {
  const bodies: { questions: { pick: { criteria: Record<string, string> } } }[] = [];
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ model: "decider-model", answers: { pick: { choice: "other" } } }));
  }) as typeof fetch;

  const decider = await selectDecider();
  // More than the decider's 255-option batch size, so it asks the group question first;
  // one real vocabulary name so its real subgroup ("av-symbol") shows up if subgroups
  // actually reached the decider, rather than every option landing under "other".
  const options = Array.from({ length: 300 }, (_, i) => `placeholder-${i}`);
  options[0] = "twisted_rightwards_arrows";
  await decider.decide({ question: "", options, context: "git status", deadlineMs: 1000 });

  // bodies[0] is the group question; a second (final) call may follow once the group
  // pick resolves, which this test doesn't need to look at.
  assert.ok(bodies.length >= 1);
  const criteria = bodies[0].questions.pick.criteria;
  assert.ok("av-symbol" in criteria, "the real subgroup for twisted_rightwards_arrows must be offered");
  assert.ok(criteria["av-symbol"].includes("twisted rightwards arrows"));
});

test("the decider names are listed once and only the model deciders count", () => {
  assert.deepEqual([...DECIDER_NAMES], ["keywords", "decider", "openai-style"]);
  assert.equal(isModelDecider("decider"), true);
  assert.equal(isModelDecider("openai-style"), true);
  for (const name of ["keywords", "", "nope", undefined]) assert.equal(isModelDecider(name), false);
});
