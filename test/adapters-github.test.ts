import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { GITHUB_REACTION_CONTENTS, github, loadGithubContents } from "../src/adapters/github.ts";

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
    return new Response(JSON.stringify(result.json ?? {}), {
      status: result.status ?? 200,
      headers: result.headers,
    });
  }) as typeof fetch;
  return { fn, calls };
}

const issueTarget = { owner: "o", repo: "r", issue: 7 };
const commentTarget = { owner: "o", repo: "r", comment: 99 };

test("add POSTs to the issue reactions endpoint with the content and API version header", async () => {
  const { fn, calls } = mockFetch(() => ({ json: { id: 1 } }));
  await github({ token: "t", login: "bot", fetch: fn }).apply({ add: ["rocket"], remove: [] }, issueTarget);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].path, "/repos/o/r/issues/7/reactions");
  assert.deepEqual(calls[0].body, { content: "rocket" });
  assert.equal(calls[0].headers["X-GitHub-Api-Version"], "2022-11-28");
});

test("add on a comment target POSTs to the comment reactions endpoint", async () => {
  const { fn, calls } = mockFetch(() => ({ json: { id: 1 } }));
  await github({ token: "t", login: "bot", fetch: fn }).apply({ add: ["heart"], remove: [] }, commentTarget);
  assert.equal(calls[0].path, "/repos/o/r/issues/comments/99/reactions");
});

test("remove lists once whatever the number of emoji, then deletes only the bot's own listed ones", async () => {
  const { fn, calls } = mockFetch((call) => {
    if (call.method === "GET") {
      return {
        json: [
          { id: 11, content: "rocket", user: { login: "bot" } },
          { id: 12, content: "rocket", user: { login: "someone-else" } },
          { id: 13, content: "eyes", user: { login: "bot" } },
          { id: 14, content: "heart", user: { login: "bot" } },
        ],
      };
    }
    return { json: {} };
  });
  await github({ token: "t", login: "bot", fetch: fn }).apply(
    { add: [], remove: ["rocket", "eyes"] },
    issueTarget,
  );
  const lists = calls.filter((c) => c.method === "GET");
  assert.equal(lists.length, 1);
  assert.equal(lists[0].path, "/repos/o/r/issues/7/reactions?per_page=100");
  const deletes = calls.filter((c) => c.method === "DELETE");
  assert.deepEqual(
    deletes.map((d) => d.path),
    ["/repos/o/r/issues/7/reactions/11", "/repos/o/r/issues/7/reactions/13"],
  );
});

test("the github surface file goes through parseSurface", () => {
  const dir = mkdtempSync(join(tmpdir(), "gh-surface-"));
  const bad = join(dir, "github.json");
  writeFileSync(bad, JSON.stringify({ name: "github", accepts: ["eyes"] }));
  assert.throws(() => loadGithubContents(pathToFileURL(bad)), /invalid surface/);
  assert.deepEqual(loadGithubContents(), GITHUB_REACTION_CONTENTS);
});

test("read returns only the bot's own reaction contents, foreign ones left alone", async () => {
  const { fn } = mockFetch(() => ({
    json: [
      { id: 1, content: "eyes", user: { login: "bot" } },
      { id: 2, content: "heart", user: { login: "someone-else" } },
    ],
  }));
  const names = await github({ token: "t", login: "bot", fetch: fn }).read(issueTarget);
  assert.deepEqual(names, ["eyes"]);
});

test("paginates through the Link header when listing reactions", async () => {
  let page = 0;
  const { fn, calls } = mockFetch(() => {
    page++;
    if (page === 1) {
      return {
        json: [{ id: 1, content: "eyes", user: { login: "bot" } }],
        headers: { link: '<https://api.github.com/repos/o/r/issues/7/reactions?page=2>; rel="next"' },
      };
    }
    return { json: [{ id: 2, content: "rocket", user: { login: "bot" } }] };
  });
  const names = await github({ token: "t", login: "bot", fetch: fn }).read(issueTarget);
  assert.deepEqual(names.sort(), ["eyes", "rocket"]);
  assert.equal(calls.length, 2);
  assert.ok(calls[1].path.includes("page=2"));
});

test("ignores a Link header with no rel=next entry", async () => {
  const { fn } = mockFetch(() => ({
    json: [{ id: 1, content: "eyes", user: { login: "bot" } }],
    headers: { link: '<https://api.github.com/repos/o/r/issues/7/reactions?page=1>; rel="prev"' },
  }));
  const names = await github({ token: "t", login: "bot", fetch: fn }).read(issueTarget);
  assert.deepEqual(names, ["eyes"]);
});

test("rejects a reaction content GitHub does not accept, before any request", async () => {
  assert.ok(!GITHUB_REACTION_CONTENTS.includes("thumbsup"));
  const { fn, calls } = mockFetch(() => ({ json: { id: 1 } }));
  await assert.rejects(() =>
    github({ token: "t", login: "bot", fetch: fn }).apply({ add: ["thumbsup"], remove: [] }, issueTarget),
  );
  assert.equal(calls.length, 0);
});

test("rejects an unsupported remove content before listing or deleting anything", async () => {
  const { fn, calls } = mockFetch(() => ({ json: [] }));
  await assert.rejects(() =>
    github({ token: "t", login: "bot", fetch: fn }).apply({ add: [], remove: ["thumbsup"] }, issueTarget),
  );
  assert.equal(calls.length, 0);
});

test("resolves the bot login from GET /user when no login option is given", async () => {
  const { fn, calls } = mockFetch((call) => {
    if (call.path === "/user") return { json: { login: "resolved-bot" } };
    return { json: [] };
  });
  await github({ token: "t", fetch: fn }).read(issueTarget);
  assert.equal(calls[0].path, "/user");
});

async function withEnv<T>(vars: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  const set = (k: string, v: string | undefined) => {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  };
  for (const [k, v] of Object.entries(vars)) set(k, v);
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) set(k, v);
  }
}

function withGithubActions<T>(value: string | undefined, fn: () => Promise<T>): Promise<T> {
  return withEnv({ GITHUB_ACTIONS: value, GITHUB_TOKEN: "t" }, fn);
}

test("falls back to github-actions[bot] when GET /user is forbidden inside GitHub Actions", async () => {
  const { fn, calls } = mockFetch((call) => {
    if (call.path === "/user") return { status: 403, json: {} };
    return {
      json: [
        { id: 1, content: "eyes", user: { login: "github-actions[bot]" } },
        { id: 2, content: "eyes", user: { login: "someone-else" } },
      ],
    };
  });
  const names = await withGithubActions("true", () => github({ token: "t", fetch: fn }).read(issueTarget));
  assert.deepEqual(names, ["eyes"]);
  assert.equal(calls[0].path, "/user");
});

test("a 403 from GET /user outside GitHub Actions is an error and is not cached", async () => {
  const { fn, calls } = mockFetch((call) => {
    if (call.path === "/user")
      return { status: 403, json: { message: "Resource not accessible by integration" } };
    return { json: [{ id: 1, content: "eyes", user: { login: "github-actions[bot]" } }] };
  });
  const adapter = github({ token: "t", fetch: fn });
  await withGithubActions(undefined, async () => {
    await assert.rejects(() => adapter.read(issueTarget), /403/);
    await assert.rejects(() => adapter.read(issueTarget), /403/);
  });
  assert.equal(calls.filter((c) => c.path === "/user").length, 2);
});

test("a 403 from GET /user inside GitHub Actions with a token that is not GITHUB_TOKEN names the login option and is not cached", async () => {
  const { fn, calls } = mockFetch((call) => {
    if (call.path === "/user")
      return { status: 403, json: { message: "Resource not accessible by integration" } };
    return { json: [{ id: 1, content: "eyes", user: { login: "github-actions[bot]" } }] };
  });
  const adapter = github({ token: "app-installation-token", fetch: fn });
  await withEnv({ GITHUB_ACTIONS: "true", GITHUB_TOKEN: "actions-token" }, async () => {
    await assert.rejects(() => adapter.read(issueTarget), /login option/);
    await assert.rejects(() => adapter.read(issueTarget), /login option/);
  });
  assert.equal(calls.filter((c) => c.path === "/user").length, 2);
  assert.equal(calls.filter((c) => c.path !== "/user").length, 0);
});

for (const [name, reply] of [
  ["the rate-limit remaining header is 0", { headers: { "x-ratelimit-remaining": "0" }, json: {} }],
  ["a retry-after header is set", { headers: { "retry-after": "60" }, json: {} }],
  ["the body names a rate limit", { json: { message: "You have exceeded a secondary rate limit." } }],
] as const) {
  test(`a rate-limit 403 inside GitHub Actions is an error and is not cached when ${name}`, async () => {
    let limited = true;
    const { fn, calls } = mockFetch((call) => {
      if (call.path === "/user") return limited ? { status: 403, ...reply } : { json: { login: "real-bot" } };
      return { json: [{ id: 1, content: "eyes", user: { login: "real-bot" } }] };
    });
    const adapter = github({ token: "t", fetch: fn });
    await withGithubActions("true", async () => {
      await assert.rejects(() => adapter.read(issueTarget), /403/);
      limited = false;
      assert.deepEqual(await adapter.read(issueTarget), ["eyes"]);
    });
    assert.equal(calls.filter((c) => c.path === "/user").length, 2);
  });
}

test("read throws when GET /user fails with a non-403 error instead of reading as no reactions", async () => {
  const { fn } = mockFetch((call) => {
    if (call.path === "/user") return { status: 401, json: { message: "Bad credentials" } };
    return { json: [{ id: 1, content: "eyes", user: { login: "bot" } }] };
  });
  await assert.rejects(() => github({ token: "bad", fetch: fn }).read(issueTarget));
});

test("read throws when listing reactions fails instead of crashing on a non-array body", async () => {
  const { fn } = mockFetch((call) => {
    if (call.path.startsWith("/repos/")) return { status: 404, json: { message: "Not Found" } };
    return { json: [] };
  });
  await assert.rejects(() => github({ token: "t", login: "bot", fetch: fn }).read(issueTarget));
});

// Enrich feature github-adapter: the private module reacted on Slack only; the package also reacts on GitHub.
test("github-adapter: a status reaction lands on a GitHub issue through the REST API", async () => {
  const { fn, calls } = mockFetch(() => ({ json: { id: 1 } }));
  await github({ token: "t", login: "bot", fetch: fn }).apply({ add: ["eyes"], remove: [] }, issueTarget);
  assert.deepEqual(
    calls.map((c) => [c.method, c.path, c.body]),
    [["POST", "/repos/o/r/issues/7/reactions", { content: "eyes" }]],
  );
  assert.ok(GITHUB_REACTION_CONTENTS.includes("eyes"));
});

test("a 429 is waited out once, retried, and an exhausted wait marks the target for a resync", async () => {
  let posts = 0;
  const { fn, calls } = mockFetch((call) => {
    if (call.method === "POST") {
      posts++;
      if (posts === 1) return { status: 429, headers: { "retry-after": "0.05" } };
    }
    return { json: [] };
  });
  const gh = github({ token: "t", login: "bot", fetch: fn });
  const start = Date.now();
  await gh.apply({ add: ["rocket"], remove: [] }, issueTarget);
  assert.ok(Date.now() - start >= 40, "waited out the Retry-After");
  assert.equal(calls.filter((c) => c.method === "POST").length, 2);

  // Retry-After longer than the budget: throws, and the next apply reads before it writes.
  let limited = true;
  const second = mockFetch((call) => {
    if (call.method === "POST" && limited) return { status: 429, headers: { "retry-after": "5" } };
    if (call.method === "GET") return { json: [{ id: 1, content: "rocket", user: { login: "bot" } }] };
    return { json: {} };
  });
  const gh2 = github({ token: "t", login: "bot", fetch: second.fn });
  await assert.rejects(
    gh2.apply({ add: ["rocket", "eyes"], remove: [] }, issueTarget, { sendTimeoutMs: 10 }),
  );
  limited = false;
  second.calls.length = 0;
  await gh2.apply({ add: ["rocket", "eyes"], remove: [] }, issueTarget);
  assert.equal(second.calls[0].method, "GET");
  const posted = second.calls
    .filter((c) => c.method === "POST")
    .map((c) => (c.body as { content: string }).content);
  assert.deepEqual(posted, ["eyes"]);
});

test("a 429 with no retry-after on every call rejects within the send timeout", async () => {
  const { fn, calls } = mockFetch(() => ({ status: 429 }));
  const started = Date.now();
  await assert.rejects(() =>
    github({ token: "t", fetch: fn }).apply({ add: ["eyes"], remove: [] }, issueTarget, {
      sendTimeoutMs: 2500,
    }),
  );
  assert.ok(Date.now() - started < 4000);
  assert.ok(calls.length <= 4);
});

test("a 429 with no retry-after makes at most 5 calls inside the budget and then throws", async () => {
  const { fn, calls } = mockFetch(() => ({ status: 429, headers: { "retry-after": "abc" } }));
  await assert.rejects(() =>
    github({ token: "t", login: "bot", fetch: fn }).apply({ add: ["eyes"], remove: [] }, issueTarget, {
      sendTimeoutMs: 100,
    }),
  );
  assert.ok(calls.length <= 5);
});

test("a 403 rate limit is waited out once and then throws at the budget", async () => {
  let posts = 0;
  const { fn, calls } = mockFetch((call) => {
    if (call.method !== "POST") return { json: [] };
    posts++;
    if (posts === 1)
      return { status: 403, headers: { "retry-after": "0.05" }, json: { message: "rate limit" } };
    return { json: {} };
  });
  await github({ token: "t", login: "bot", fetch: fn }).apply({ add: ["eyes"], remove: [] }, issueTarget);
  assert.equal(calls.filter((c) => c.method === "POST").length, 2);

  const always = mockFetch((call) =>
    call.method === "POST" ? { status: 403, headers: { "x-ratelimit-remaining": "0" } } : { json: [] },
  );
  await assert.rejects(() =>
    github({ token: "t", login: "bot", fetch: always.fn }).apply({ add: ["eyes"], remove: [] }, issueTarget, {
      sendTimeoutMs: 100,
    }),
  );
  assert.equal(always.calls.filter((c) => c.method === "POST").length, 1);
});

test("GITHUB_REACTION_CONTENTS matches accepts in data/surfaces/github.json", () => {
  const data = JSON.parse(readFileSync(new URL("../data/surfaces/github.json", import.meta.url), "utf8")) as {
    accepts: string[];
  };
  assert.deepEqual([...GITHUB_REACTION_CONTENTS].sort(), [...data.accepts].sort());
});

test("a 429 with no retry-after is fetched once per one-second floor interval", async () => {
  const { fn, calls } = mockFetch(() => ({ status: 429 }));
  const started = Date.now();
  await assert.rejects(() =>
    github({ token: "t", login: "bot", fetch: fn }).apply({ add: ["eyes"], remove: [] }, issueTarget, {
      sendTimeoutMs: 2500,
    }),
  );
  const posts = calls.filter((c) => c.method === "POST").length;
  assert.equal(posts, 3);
  assert.ok(Date.now() - started >= 2000);
});

test("a 403 with retry-after is waited out like a 429 and the reaction then applies", async () => {
  let posts = 0;
  const { fn, calls } = mockFetch((call) => {
    if (call.method !== "POST") return { json: [] };
    posts++;
    if (posts === 1) return { status: 403, headers: { "retry-after": "0.05" } };
    return { status: 200, json: { id: 1 } };
  });
  await github({ token: "t", login: "bot", fetch: fn }).apply({ add: ["eyes"], remove: [] }, issueTarget);
  assert.equal(calls.filter((c) => c.method === "POST").length, 2);
});
