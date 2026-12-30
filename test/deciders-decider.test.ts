import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { decider as makeDecider } from "../src/deciders/decider.ts";
import { RUBRIC } from "../src/deciders/prompt.ts";

const fixturesDir = fileURLToPath(new URL("./fixtures/decider/", import.meta.url));
function fixture(name: string) {
  return JSON.parse(readFileSync(`${fixturesDir}${name}`, "utf8"));
}

function request(
  overrides: Partial<{ question: string; options: string[]; context: string; deadlineMs: number }>,
) {
  return {
    question: "pick one",
    options: ["test_tube", "white_check_mark", "tada", "rocket", "memo"],
    context: "ran npm test and all suites passed",
    deadlineMs: 1000,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

// Captured from the live API on 2026-10-10 (test/fixtures/decider/single-choice-*.json).
test("a single-step pick resolves the live-shaped response and sends the documented request", async () => {
  let sentUrl = "";
  let sentInit: RequestInit = {};
  const decider = makeDecider({
    apiKey: "test-key",
    fetchImpl: async (url, init) => {
      sentUrl = String(url);
      sentInit = init ?? {};
      return jsonResponse(fixture("single-choice-response.json"));
    },
  });
  const result = await decider.decide(request({}));
  assert.deepEqual(result, { answer: "test_tube" });
  assert.equal(sentUrl, "https://api.typesafe.ai/v1/systemone");
  assert.equal((sentInit.headers as Record<string, string>).Authorization, "Bearer test-key");
  // The captured request carried the rubric of its day; the shape is what must match.
  const captured = fixture("single-choice-request.json");
  captured.questions.pick.instructions = RUBRIC;
  assert.deepEqual(JSON.parse(sentInit.body as string), captured);
});

type Body = { questions: { pick: { criteria: Record<string, string | null> } } };

// 100 objects (rocket, package, wrench first), 100 travel-places, 100 activities: 300 options, over the 255 limit.
function threeGroups() {
  const objects = ["rocket", "package", "wrench", ...Array.from({ length: 97 }, (_, i) => `obj_${i}`)];
  const travel = Array.from({ length: 100 }, (_, i) => `travel_${i}`);
  const activities = Array.from({ length: 100 }, (_, i) => `activity_${i}`);
  const subgroups: Record<string, string> = {};
  for (const name of objects) subgroups[name] = "objects";
  for (const name of travel) subgroups[name] = "travel-places";
  for (const name of activities) subgroups[name] = "activities";
  return { objects, travel, activities, subgroups, options: [...objects, ...travel, ...activities] };
}

async function twoStep(groupResponse: unknown) {
  const { subgroups, options } = threeGroups();
  const bodies: Body[] = [];
  const decider = makeDecider({
    apiKey: "test-key",
    subgroups,
    fetchImpl: async (_url, init) => {
      bodies.push(JSON.parse((init as RequestInit).body as string));
      return jsonResponse(bodies.length === 1 ? groupResponse : fixture("narrowed-step-response.json"));
    },
  });
  const result = await decider.decide(request({ options }));
  return { result, bodies };
}

test("more options than the 255 limit asks for a subgroup first, describing each by its members", async () => {
  const { result, bodies } = await twoStep(fixture("subgroup-step-response.json"));
  assert.deepEqual(result, { answer: "rocket" });
  assert.equal(bodies.length, 2);
  const groupCriteria = bodies[0].questions.pick.criteria;
  assert.deepEqual(Object.keys(groupCriteria), ["objects", "travel-places", "activities"]);
  assert.match(groupCriteria.objects ?? "", /^objects: rocket, package, wrench, obj 0, /);
  assert.match(groupCriteria["travel-places"] ?? "", /^travel places: travel 0, /);
});

test("the second step carries the ranked subgroups, most likely first, up to the limit", async () => {
  const { objects, activities, travel } = threeGroups();
  const { bodies } = await twoStep(fixture("subgroup-step-response.json"));
  // The captured ranking is objects 0.81, activities 0.12, travel-places 0.07.
  assert.deepEqual(Object.keys(bodies[1].questions.pick.criteria), [
    ...objects,
    ...activities,
    ...travel.slice(0, 55),
  ]);
});

test("a subgroup given zero probability is left out of the second step", async () => {
  const { objects, activities } = threeGroups();
  const groupResponse = structuredClone(fixture("subgroup-step-response.json"));
  groupResponse.answers.pick.probabilities = { objects: 0.9, activities: 0.1, "travel-places": 0 };
  const { bodies } = await twoStep(groupResponse);
  assert.deepEqual(Object.keys(bodies[1].questions.pick.criteria), [...objects, ...activities]);
});

test("without a probability map the second step falls back to the chosen subgroup alone", async () => {
  const { objects } = threeGroups();
  const groupResponse = structuredClone(fixture("subgroup-step-response.json"));
  delete groupResponse.answers.pick.probabilities;
  const { bodies } = await twoStep(groupResponse);
  assert.deepEqual(Object.keys(bodies[1].questions.pick.criteria), objects);
});

test("a subgroup choice that was not offered is invalid", async () => {
  const groupResponse = structuredClone(fixture("subgroup-step-response.json"));
  groupResponse.answers.pick.choice = "not-a-group";
  const { result, bodies } = await twoStep(groupResponse);
  assert.deepEqual(result, { answer: "keep", reason: "invalid" });
  assert.equal(bodies.length, 1);
});

test("a subgroup choice named after an Object prototype property is invalid", async () => {
  const groupResponse = structuredClone(fixture("subgroup-step-response.json"));
  groupResponse.answers.pick.choice = "constructor";
  const { result, bodies } = await twoStep(groupResponse);
  assert.deepEqual(result, { answer: "keep", reason: "invalid" });
  assert.equal(bodies.length, 1);
});

test("keep stays in the second step whichever subgroup is chosen", async () => {
  const { subgroups, options } = threeGroups();
  const bodies: Body[] = [];
  const decider = makeDecider({
    apiKey: "test-key",
    subgroups,
    fetchImpl: async (_url, init) => {
      bodies.push(JSON.parse((init as RequestInit).body as string));
      return jsonResponse(
        bodies.length === 1
          ? {
              answers: {
                pick: { type: "choice", choice: "travel-places", probabilities: { "travel-places": 1 } },
              },
            }
          : fixture("narrowed-step-response.json"),
      );
    },
  });
  await decider.decide(request({ options: [...options, "keep"] }));
  const labels = Object.keys(bodies[1].questions.pick.criteria);
  assert.ok(labels.includes("keep"));
  assert.ok(labels.length <= 255);
});

test("the model explicitly choosing the offered keep option is chosen, not a bare answer", async () => {
  const decider = makeDecider({
    apiKey: "test-key",
    fetchImpl: async () =>
      jsonResponse({
        model: "decider-model",
        answers: { pick: { type: "choice", choice: "keep", confidence: 1, probabilities: {} } },
      }),
  });
  const result = await decider.decide(request({ options: ["keep", "tada"] }));
  assert.deepEqual(result, { answer: "keep", reason: "chosen" });
});

test("a choice outside the offered options is invalid", async () => {
  const decider = makeDecider({
    apiKey: "test-key",
    fetchImpl: async () =>
      jsonResponse({
        model: "decider-model",
        answers: { pick: { type: "choice", choice: "not_offered", confidence: 1, probabilities: {} } },
      }),
  });
  const result = await decider.decide(request({}));
  assert.deepEqual(result, { answer: "keep", reason: "invalid" });
});

test("a malformed response (missing the pick answer) is an error", async () => {
  const decider = makeDecider({
    apiKey: "test-key",
    fetchImpl: async () => jsonResponse(fixture("malformed-response.json")),
  });
  const result = await decider.decide(request({}));
  assert.deepEqual(result, { answer: "keep", reason: "error" });
});

test("HTTP 402 is reported as out_of_credit", async () => {
  const decider = makeDecider({
    apiKey: "test-key",
    fetchImpl: async () => jsonResponse(fixture("out-of-credit-response.json"), 402),
  });
  const result = await decider.decide(request({}));
  assert.deepEqual(result, { answer: "keep", reason: "out_of_credit" });
});

test("a network error is an error", async () => {
  const decider = makeDecider({
    apiKey: "test-key",
    fetchImpl: async () => {
      throw new Error("ECONNRESET");
    },
  });
  const result = await decider.decide(request({}));
  assert.deepEqual(result, { answer: "keep", reason: "error" });
});

test("the deadline aborts a hanging connection as a timeout", async () => {
  const decider = makeDecider({
    apiKey: "test-key",
    // AbortSignal.timeout()'s own timer is unref'd, so a bare abort listener
    // would never keep the event loop alive long enough to fire; the ref'd
    // setTimeout below stands in for the hanging connection's socket.
    fetchImpl: async (_url, init) =>
      new Promise((_resolve, reject) => {
        const signal = init?.signal as AbortSignal;
        const hang = setTimeout(() => reject(new Error("should have aborted first")), 5000);
        signal.addEventListener("abort", () => {
          clearTimeout(hang);
          reject(signal.reason);
        });
      }),
  });
  const result = await decider.decide(request({ deadlineMs: 20 }));
  assert.deepEqual(result, { answer: "keep", reason: "timeout" });
});

test("a slow-drip body that outlives the deadline is also a timeout", async () => {
  const decider = makeDecider({
    apiKey: "test-key",
    fetchImpl: async (_url, init) => {
      const signal = init?.signal as AbortSignal;
      return {
        ok: true,
        status: 200,
        json: () =>
          new Promise((resolve, reject) => {
            const timer = setTimeout(() => resolve(fixture("single-choice-response.json")), 5000);
            signal.addEventListener("abort", () => {
              clearTimeout(timer);
              reject(signal.reason);
            });
          }),
      } as unknown as Response;
    },
  });
  const result = await decider.decide(request({ deadlineMs: 20 }));
  assert.deepEqual(result, { answer: "keep", reason: "timeout" });
});

test("missing an API key is an error without calling fetch", async () => {
  const decider = makeDecider({
    fetchImpl: async () => {
      throw new Error("must not be called");
    },
  });
  const result = await decider.decide(request({}));
  assert.deepEqual(result, { answer: "keep", reason: "error" });
});

test("default deadline are documented", () => {
  const decider = makeDecider({ apiKey: "test-key" });
  assert.equal(decider.defaultDeadlineMs, 1000);
  assert.equal(decider.name, "decider");
});
