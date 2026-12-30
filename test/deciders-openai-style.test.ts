import assert from "node:assert/strict";
import { test } from "node:test";
import { openaiStyle } from "../src/deciders/openai-style.ts";

function request(
  overrides: Partial<{ question: string; options: string[]; context: string; deadlineMs: number }>,
) {
  return {
    question: "pick one",
    options: ["rocket", "package"],
    context: "pushed a commit",
    deadlineMs: 1000,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

function completion(content: string) {
  return { choices: [{ message: { content } }] };
}

test("a schema-honoring reply resolves to the chosen option", async () => {
  const decider = openaiStyle({
    url: "https://example.test/v1/chat",
    model: "gpt-x",
    fetchImpl: async () => jsonResponse(completion(JSON.stringify({ answer: "rocket" }))),
  });
  const result = await decider.decide(request({}));
  assert.deepEqual(result, { answer: "rocket" });
});

test("an explicit answer of the offered keep option is chosen, not a bare answer", async () => {
  const decider = openaiStyle({
    url: "https://example.test/v1/chat",
    model: "gpt-x",
    fetchImpl: async () => jsonResponse(completion(JSON.stringify({ answer: "keep" }))),
  });
  const result = await decider.decide(request({ options: ["keep", "rocket", "package"] }));
  assert.deepEqual(result, { answer: "keep", reason: "chosen" });
});

test("an answer outside the offered options is invalid", async () => {
  const decider = openaiStyle({
    url: "https://example.test/v1/chat",
    model: "gpt-x",
    fetchImpl: async () => jsonResponse(completion(JSON.stringify({ answer: "tada" }))),
  });
  const result = await decider.decide(request({}));
  assert.deepEqual(result, { answer: "keep", reason: "invalid" });
});

test("a server that ignores response_format and replies in decorated plain text still resolves", async () => {
  const decider = openaiStyle({
    url: "https://example.test/v1/chat",
    model: "gpt-x",
    fetchImpl: async () => jsonResponse(completion("`rocket`")),
  });
  const result = await decider.decide(request({}));
  assert.deepEqual(result, { answer: "rocket" });
});

test("a reply in the glyph form resolves via the injected glyph map", async () => {
  const decider = openaiStyle({
    url: "https://example.test/v1/chat",
    model: "gpt-x",
    glyphs: { "\u{1F680}": "rocket" },
    fetchImpl: async () => jsonResponse(completion("\u{1F680}")),
  });
  const result = await decider.decide(request({}));
  assert.deepEqual(result, { answer: "rocket" });
});

test("a non-2xx response is an error", async () => {
  const decider = openaiStyle({
    url: "https://example.test/v1/chat",
    model: "gpt-x",
    fetchImpl: async () => jsonResponse({ error: "boom" }, 500),
  });
  const result = await decider.decide(request({}));
  assert.deepEqual(result, { answer: "keep", reason: "error" });
});

test("a network error is an error", async () => {
  const decider = openaiStyle({
    url: "https://example.test/v1/chat",
    model: "gpt-x",
    fetchImpl: async () => {
      throw new Error("ECONNRESET");
    },
  });
  const result = await decider.decide(request({}));
  assert.deepEqual(result, { answer: "keep", reason: "error" });
});

test("the request deadline aborts a hanging connection as a timeout", async () => {
  const decider = openaiStyle({
    url: "https://example.test/v1/chat",
    model: "gpt-x",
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
  const decider = openaiStyle({
    url: "https://example.test/v1/chat",
    model: "gpt-x",
    fetchImpl: async (_url, init) => {
      const signal = init?.signal as AbortSignal;
      return {
        ok: true,
        status: 200,
        json: () =>
          new Promise((resolve, reject) => {
            const timer = setTimeout(() => resolve(completion(JSON.stringify({ answer: "rocket" }))), 5000);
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

test("limit is unbounded and the default deadline is documented", () => {
  const decider = openaiStyle({ url: "https://example.test/v1/chat", model: "gpt-x" });
  assert.equal(decider.limit, 1000);
  assert.equal(decider.defaultDeadlineMs, 10_000);
  assert.equal(decider.name, "openai-style");
});

test("an http:// URL off this machine is refused, so the key never travels in cleartext", () => {
  for (const url of [
    "http://example.test/v1/chat",
    "http://example.com:8080/v1/chat",
    "http://localhost.evil.test/v1",
  ]) {
    assert.throws(() => openaiStyle({ url, model: "m", key: "k" }), /https/, url);
  }
});

test("an http:// URL on this machine, or any https:// URL, is accepted", () => {
  for (const url of [
    "http://localhost:11434/v1/chat/completions",
    "http://127.0.0.1:8080/v1/chat",
    "http://[::1]:8080/v1/chat",
    "https://example.test/v1/chat",
  ]) {
    assert.doesNotThrow(() => openaiStyle({ url, model: "m", key: "k" }), url);
  }
});

// Enrich feature openai-style-decider: any OpenAI-compatible endpoint can pick, not only the private model service.
test("openai-style-decider: posts the model and offered options to the configured endpoint", async () => {
  const sent: { url: string; body: { model: string; response_format: unknown } }[] = [];
  const decider = openaiStyle({
    url: "https://example.test/v1/chat",
    model: "gpt-x",
    key: "k",
    fetchImpl: (async (url: string, init: RequestInit) => {
      sent.push({ url, body: JSON.parse(init.body as string) });
      return jsonResponse(completion(JSON.stringify({ answer: "package" })));
    }) as unknown as typeof fetch,
  });
  assert.deepEqual(await decider.decide(request({})), { answer: "package" });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, "https://example.test/v1/chat");
  assert.equal(sent[0].body.model, "gpt-x");
  assert.match(JSON.stringify(sent[0].body.response_format), /"enum":\["rocket","package"\]/);
});

test("HTTP 402 is out_of_credit and 401 is rejected", async () => {
  for (const [status, reason] of [
    [402, "out_of_credit"],
    [401, "rejected"],
  ] as const) {
    const decider = openaiStyle({
      url: "https://example.test/v1/chat",
      model: "gpt-x",
      fetchImpl: async () => jsonResponse({ error: "no" }, status),
    });
    assert.deepEqual(await decider.decide(request({})), { answer: "keep", reason });
  }
});

test("the request carries at most 1000 enum values and still offers keep", async () => {
  const options = [...Array.from({ length: 1100 }, (_, i) => `name${i}`), "keep"];
  let sent: any;
  const decider = openaiStyle({
    url: "https://example.test/v1/chat",
    model: "gpt-x",
    fetchImpl: async (_url, init) => {
      sent = JSON.parse(String(init?.body));
      return jsonResponse(completion(JSON.stringify({ answer: "name0" })));
    },
  });
  assert.ok(decider.limit <= 1000);
  assert.deepEqual(await decider.decide(request({ options })), { answer: "name0" });
  const enumValues = sent.response_format.json_schema.schema.properties.answer.enum;
  assert.equal(enumValues.length, 1000);
  assert.ok(enumValues.includes("keep"));
});
