import assert from "node:assert/strict";
import { test } from "node:test";
import { CACHE_MAX, slack } from "../src/adapters/slack.ts";

type Call = { method: string; path: string; body: unknown; headers: Record<string, string> };

function mockFetch(
  router: (call: Call) => { status?: number; json?: unknown; headers?: Record<string, string> },
) {
  const calls: Call[] = [];
  const fn = (async (url: string | URL, init: RequestInit = {}) => {
    const u = new URL(url.toString());
    const call: Call = {
      method: init.method ?? "GET",
      path: u.pathname + u.search,
      body: init.body ? JSON.parse(init.body as string) : undefined,
      headers: (init.headers as Record<string, string>) ?? {},
    };
    calls.push(call);
    const result = router(call);
    return new Response(JSON.stringify(result.json ?? { ok: true }), {
      status: result.status ?? 200,
      headers: result.headers,
    });
  }) as typeof fetch;
  return { fn, calls };
}

const target = { channel: "C1", ts: "1.1" };

test("add calls reactions.add with the given name and a bearer token", async () => {
  const { fn, calls } = mockFetch(() => ({ json: { ok: true } }));
  await slack({ token: "secret", fetch: fn }).apply({ add: ["rocket"], remove: [] }, target);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, "/api/reactions.add");
  assert.deepEqual(calls[0].body, { channel: "C1", timestamp: "1.1", name: "rocket" });
  assert.equal(calls[0].headers.Authorization, "Bearer secret");
});

test("applies adds before removes", async () => {
  const order: string[] = [];
  const { fn } = mockFetch((call) => {
    order.push(call.path);
    return { json: { ok: true } };
  });
  await slack({ token: "t", fetch: fn }).apply({ add: ["eyes"], remove: ["thumbsup"] }, target);
  assert.deepEqual(order, ["/api/reactions.add", "/api/reactions.remove"]);
});

test("already_reacted and no_reaction count as success", async () => {
  const { fn } = mockFetch((call) => {
    if (call.path === "/api/reactions.add") return { json: { ok: false, error: "already_reacted" } };
    return { json: { ok: false, error: "no_reaction" } };
  });
  await assert.doesNotReject(() =>
    slack({ token: "t", fetch: fn }).apply({ add: ["eyes"], remove: ["thumbsup"] }, target),
  );
});

test("a genuine add error throws", async () => {
  const { fn } = mockFetch(() => ({ json: { ok: false, error: "invalid_name" } }));
  await assert.rejects(() => slack({ token: "t", fetch: fn }).apply({ add: ["nope"], remove: [] }, target));
});

test("a genuine remove error throws", async () => {
  const { fn } = mockFetch(() => ({ json: { ok: false, error: "invalid_name" } }));
  await assert.rejects(() => slack({ token: "t", fetch: fn }).apply({ add: [], remove: ["nope"] }, target));
});

test("read returns only the bot's own reactions, foreign ones left alone", async () => {
  const { fn, calls } = mockFetch((call) => {
    if (call.path === "/api/auth.test") return { json: { ok: true, user_id: "BOT" } };
    return {
      json: {
        ok: true,
        message: {
          reactions: [
            { name: "eyes", users: ["BOT"] },
            { name: "tada", users: ["HUMAN"] },
          ],
        },
      },
    };
  });
  const names = await slack({ token: "t", fetch: fn }).read(target);
  assert.deepEqual(names, ["eyes"]);
  assert.equal(calls[0].path, "/api/auth.test");
});

test("caches the bot user id across reads", async () => {
  let authCalls = 0;
  const { fn } = mockFetch((call) => {
    if (call.path === "/api/auth.test") {
      authCalls++;
      return { json: { ok: true, user_id: "BOT" } };
    }
    return { json: { ok: true, message: { reactions: [] } } };
  });
  const adapter = slack({ token: "t", fetch: fn });
  await adapter.read(target);
  await adapter.read(target);
  assert.equal(authCalls, 1);
});

test("removal matches a skin-tone variant read back earlier", async () => {
  const { fn, calls } = mockFetch((call) => {
    if (call.path === "/api/auth.test") return { json: { ok: true, user_id: "BOT" } };
    if (call.path.startsWith("/api/reactions.get"))
      return {
        json: { ok: true, message: { reactions: [{ name: "thumbsup::skin-tone-3", users: ["BOT"] }] } },
      };
    return { json: { ok: true } };
  });
  const adapter = slack({ token: "t", fetch: fn });
  await adapter.read(target);
  await adapter.apply({ add: [], remove: ["thumbsup"] }, target);
  const removeCall = calls.find((c) => c.path === "/api/reactions.remove");
  assert.deepEqual(removeCall?.body, { channel: "C1", timestamp: "1.1", name: "thumbsup::skin-tone-3" });
});

test("a 429 that fits inside the send timeout is retried after waiting", async () => {
  let attempts = 0;
  const { fn, calls } = mockFetch((call) => {
    if (call.path !== "/api/reactions.add") return { json: { ok: true } };
    attempts++;
    if (attempts === 1) return { status: 429, headers: { "retry-after": "0" }, json: {} };
    return { json: { ok: true } };
  });
  await slack({ token: "t", fetch: fn }).apply({ add: ["eyes"], remove: [] }, target, {
    sendTimeoutMs: 1000,
  });
  assert.equal(calls.filter((c) => c.path === "/api/reactions.add").length, 2);
});

test("a 429 that does not fit inside the send timeout is returned as an error", async () => {
  const { fn } = mockFetch((call) => {
    if (call.path !== "/api/reactions.add") return { json: { ok: true } };
    return { status: 429, headers: { "retry-after": "5" }, json: {} };
  });
  await assert.rejects(() =>
    slack({ token: "t", fetch: fn }).apply({ add: ["eyes"], remove: [] }, target, { sendTimeoutMs: 100 }),
  );
});

test("after a send timeout, the next apply reads current reactions first", async () => {
  let addAttempts = 0;
  const paths: string[] = [];
  const { fn } = mockFetch((call) => {
    paths.push(call.path);
    if (call.path === "/api/auth.test") return { json: { ok: true, user_id: "BOT" } };
    if (call.path.startsWith("/api/reactions.get")) return { json: { ok: true, message: { reactions: [] } } };
    if (call.path === "/api/reactions.add") {
      addAttempts++;
      if (addAttempts === 1) return { status: 429, headers: { "retry-after": "5" }, json: {} };
      return { json: { ok: true } };
    }
    return { json: { ok: true } };
  });
  const adapter = slack({ token: "t", fetch: fn });

  await assert.rejects(() => adapter.apply({ add: ["eyes"], remove: [] }, target, { sendTimeoutMs: 1 }));
  paths.length = 0;

  await adapter.apply({ add: ["eyes"], remove: [] }, target);
  assert.deepEqual(paths.slice(0, 2), [
    "/api/auth.test",
    "/api/reactions.get?channel=C1&timestamp=1.1&full=true",
  ]);
  assert.equal(paths.at(-1), "/api/reactions.add");
});

test("after a non-429 error mid-apply, the next apply reads current reactions first", async () => {
  let addAttempts = 0;
  const { fn, calls } = mockFetch((call) => {
    if (call.path === "/api/auth.test") return { json: { ok: true, user_id: "BOT" } };
    if (call.path.startsWith("/api/reactions.get")) {
      return {
        json: {
          ok: true,
          message: {
            reactions: [
              { name: "eyes::skin-tone-2", users: ["BOT"] },
              { name: "rocket", users: ["BOT"] },
            ],
          },
        },
      };
    }
    if (call.path === "/api/reactions.add") {
      addAttempts++;
      if (addAttempts <= 2) return { json: { ok: true } };
      return { json: { ok: false, error: "invalid_name" } };
    }
    return { json: { ok: true } };
  });
  const adapter = slack({ token: "t", fetch: fn });

  await adapter.apply({ add: ["eyes", "rocket"], remove: [] }, target);
  await assert.rejects(() => adapter.apply({ add: ["nope"], remove: [] }, target));
  calls.length = 0;

  await adapter.apply({ add: [], remove: ["eyes"] }, target);
  assert.deepEqual(
    calls.slice(0, 2).map((c) => c.path),
    ["/api/auth.test", "/api/reactions.get?channel=C1&timestamp=1.1&full=true"],
  );
  const removeCall = calls.find((c) => c.path === "/api/reactions.remove");
  assert.deepEqual(removeCall?.body, { channel: "C1", timestamp: "1.1", name: "eyes::skin-tone-2" });
});

test("a warm apply with no prior timeout does not read first", async () => {
  const paths: string[] = [];
  const { fn } = mockFetch((call) => {
    paths.push(call.path);
    return { json: { ok: true } };
  });
  await slack({ token: "t", fetch: fn }).apply({ add: ["eyes"], remove: [] }, target);
  assert.deepEqual(paths, ["/api/reactions.add"]);
});

test("sendTimeoutMs bounds the whole apply(), not each call", async () => {
  const attemptsByName = new Map<string, number>();
  const { fn } = mockFetch((call) => {
    if (call.path !== "/api/reactions.add") return { json: { ok: true } };
    const name = (call.body as { name: string }).name;
    const attempt = (attemptsByName.get(name) ?? 0) + 1;
    attemptsByName.set(name, attempt);
    if (attempt === 1) return { status: 429, headers: { "retry-after": "0.05" }, json: {} };
    return { json: { ok: true } };
  });
  const start = Date.now();
  // Each of the 3 ops needs one 50ms wait to succeed. A budget applied per call would let
  // all 3 retries finish inside their own fresh 75ms allowance (150ms total, no rejection).
  // A budget shared across the whole apply() has only ~25ms left for the second op's wait
  // and rejects well before that.
  await assert.rejects(() =>
    slack({ token: "t", fetch: fn }).apply({ add: ["a", "b", "c"], remove: [] }, target, {
      sendTimeoutMs: 75,
    }),
  );
  const elapsed = Date.now() - start;
  assert.ok(elapsed < 100, `apply() took ${elapsed}ms; a per-call budget would let it run past 100ms`);
});

test("auth.test answering ok:false throws instead of caching an unusable bot id", async () => {
  const { fn } = mockFetch(() => ({ json: { ok: false, error: "invalid_auth" } }));
  await assert.rejects(() => slack({ token: "bad", fetch: fn }).read(target));
});

test("reactions.get answering ok:false throws instead of reading as no reactions", async () => {
  const { fn } = mockFetch((call) => {
    if (call.path === "/api/auth.test") return { json: { ok: true, user_id: "BOT" } };
    return { json: { ok: false, error: "channel_not_found" } };
  });
  await assert.rejects(() => slack({ token: "t", fetch: fn }).read(target));
});

test("a 429 on reactions.get is retried rather than read as empty data", async () => {
  let getAttempts = 0;
  const { fn, calls } = mockFetch((call) => {
    if (call.path === "/api/auth.test") return { json: { ok: true, user_id: "BOT" } };
    getAttempts++;
    if (getAttempts === 1) return { status: 429, headers: { "retry-after": "0" }, json: {} };
    return { json: { ok: true, message: { reactions: [{ name: "eyes", users: ["BOT"] }] } } };
  });
  const names = await slack({ token: "t", fetch: fn }).read(target);
  assert.deepEqual(names, ["eyes"]);
  assert.equal(calls.filter((c) => c.path.startsWith("/api/reactions.get")).length, 2);
});

test("a 429 with no retry-after on every call rejects within the send timeout", async () => {
  const { fn, calls } = mockFetch(() => ({ status: 429 }));
  const started = Date.now();
  await assert.rejects(() =>
    slack({ token: "t", fetch: fn }).apply({ add: ["eyes"], remove: [] }, target, { sendTimeoutMs: 2500 }),
  );
  assert.ok(Date.now() - started < 4000);
  assert.ok(calls.length <= 4);
});

test("the cache holds at most 1000 entries, oldest out", async () => {
  const { fn, calls } = mockFetch((c) => {
    if (c.path.startsWith("/api/auth.test")) return { json: { ok: true, user_id: "U1" } };
    if (c.path.startsWith("/api/reactions.get")) return { json: { ok: true, message: { reactions: [] } } };
    return {};
  });
  const adapter = slack({ token: "t", fetch: fn });
  for (let i = 0; i < 1001; i++) await adapter.read({ channel: "C", ts: `${i}.1` });
  const before = calls.length;
  // oldest entry (0.1) was evicted: apply must read nothing from cache but still works
  await adapter.apply({ add: ["eyes"], remove: [] }, { channel: "C", ts: "0.1" });
  await adapter.apply({ add: ["eyes"], remove: [] }, { channel: "C", ts: "1000.1" });
  assert.ok(calls.length > before);
});

test("a 429 with no retry-after is fetched once per one-second floor interval", async () => {
  const { fn, calls } = mockFetch(() => ({ status: 429 }));
  const started = Date.now();
  await assert.rejects(() =>
    slack({ token: "t", fetch: fn }).apply({ add: ["eyes"], remove: [] }, target, { sendTimeoutMs: 2500 }),
  );
  assert.equal(calls.length, 3);
  assert.ok(Date.now() - started >= 2000);
});

test("applying to more targets than the cap keeps the cache at the cap", async () => {
  const { fn } = mockFetch(() => ({ json: { ok: true } }));
  const adapter = slack({ token: "t", fetch: fn });
  for (let i = 0; i < CACHE_MAX + 5; i++) {
    await adapter.apply({ add: ["eyes"], remove: [] }, { channel: "C", ts: `${i}.1` });
  }
  assert.equal(adapter.cacheSize(), CACHE_MAX);
});

test("a 429 with a text retry-after on every call rejects within the send timeout", async () => {
  const { fn, calls } = mockFetch(() => ({ status: 429, headers: { "retry-after": "soon" } }));
  const started = Date.now();
  await assert.rejects(() =>
    slack({ token: "t", fetch: fn }).apply({ add: ["eyes"], remove: [] }, target, { sendTimeoutMs: 2500 }),
  );
  assert.ok(Date.now() - started < 4000);
  assert.ok(calls.length <= 4);
});
