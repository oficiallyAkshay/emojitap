// GitHub adapter for issues, pull requests (both are "issues" to this API) and their comments.
import { readFileSync } from "node:fs";
import { parseSurface } from "../core.ts";
import { applyWithResync, RateLimitError, retryAfterMs, withBudget } from "./rate-limit.ts";
import type { Adapter, Fetch, Ops } from "./types.ts";

export type GithubTarget =
  { owner: string; repo: string; issue: number } | { owner: string; repo: string; comment: number };

export interface GithubOptions {
  token: string;
  login?: string;
  fetch?: Fetch;
}

// GitHub's reaction content values, read from data/surfaces/github.json (the one place they
// are written) through parseSurface, so a malformed file fails here with a named fault. That
// folder sits two levels above this file, at the package root, in dist/ and in the plugin alike.
export function loadGithubContents(
  url: URL = new URL("../../data/surfaces/github.json", import.meta.url),
): string[] {
  const { accepts } = parseSurface(JSON.parse(readFileSync(url, "utf8")));
  if (accepts === "any") throw new TypeError("invalid surface: github must list its reaction contents");
  return accepts;
}

export const GITHUB_REACTION_CONTENTS: string[] = loadGithubContents();

interface GithubApplyOptions {
  // Upper bound on how long apply() waits out 429 Retry-After headers before giving up.
  // Defaults to 60 seconds (60_000 ms) when not given, as for Slack.
  sendTimeoutMs?: number;
}

export interface GithubAdapter extends Adapter<GithubTarget> {
  apply(ops: Ops, target: GithubTarget, opts?: GithubApplyOptions): Promise<void>;
}

interface Reaction {
  id: number;
  content: string;
  user: { login: string };
}

const BASE_URL = "https://api.github.com";
// https://docs.github.com/rest/about-the-rest-api/api-versions
const API_VERSION = "2022-11-28";
// GitHub's documented maximum page size for list endpoints.
const PER_PAGE = 100;

function reactionsPath(target: GithubTarget): string {
  if ("issue" in target) return `/repos/${target.owner}/${target.repo}/issues/${target.issue}/reactions`;
  return `/repos/${target.owner}/${target.repo}/issues/comments/${target.comment}/reactions`;
}

function parseNextLink(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(",")) {
    const match = part.match(/<([^>]+)>;\s*rel="next"/);
    if (match) return match[1];
  }
  return null;
}

// https://docs.github.com/rest/using-the-rest-api/rate-limits-for-the-rest-api
async function isRateLimited(res: Response): Promise<boolean> {
  if (res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after")) return true;
  const text = await res.text().catch(() => "");
  return /rate limit/i.test(text);
}

export function github({ token, login, fetch: fetchFn = fetch }: GithubOptions): GithubAdapter {
  let botLogin: string | null = login ?? null;

  const needsResync = new Set<string>(); // targets whose last apply() may be half done

  const headers = () => ({
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": API_VERSION,
  });

  // A 429, or a 403 that is a rate limit, becomes a RateLimitError so withBudget can wait it out.
  async function send(
    url: string,
    init: RequestInit,
    budgetMs: number,
    key: string | null,
  ): Promise<Response> {
    return withBudget(
      async () => {
        const res = await fetchFn(url, init);
        if (res.status === 429 || (res.status === 403 && (await isRateLimited(res)))) {
          const resetSec = Number(res.headers.get("x-ratelimit-reset"));
          const resetMs = Number.isFinite(resetSec) && resetSec > 0 ? resetSec * 1000 - Date.now() : 0;
          throw new RateLimitError("github", retryAfterMs(res.headers, resetMs));
        }
        return res;
      },
      key ? () => needsResync.add(key) : null,
      budgetMs,
    );
  }

  // GET /user needs no scope beyond the token's own identity. Inside GitHub Actions the
  // built-in GITHUB_TOKEN gets a 403 there, so fall back to its known login, but only when
  // the token is that Actions token. Any other 403 (an App token, a fine-grained token) is
  // an error that names the login option, and a rate-limit 403 is a plain error. Nothing is
  // cached on an error, so the next call asks again.
  async function resolveLogin(): Promise<string> {
    if (botLogin) return botLogin;
    const res = await fetchFn(`${BASE_URL}/user`, { headers: headers() });
    if (res.status === 403 && !(await isRateLimited(res))) {
      if (process.env.GITHUB_ACTIONS === "true" && token === process.env.GITHUB_TOKEN) {
        botLogin = "github-actions[bot]";
        return botLogin;
      }
      throw new Error(
        'github resolve login failed: 403; GET /user refuses this token (a GitHub App or fine-grained token), so pass the login option, for example github({ token, login: "<app-slug>[bot]" })',
      );
    }
    if (!res.ok) throw new Error(`github resolve login failed: ${res.status}`);
    const body = (await res.json()) as { login: string };
    botLogin = body.login;
    return botLogin;
  }

  async function listReactions(
    target: GithubTarget,
    budgetMs = 60_000,
    key: string | null = null,
  ): Promise<Reaction[]> {
    const query = new URLSearchParams({ per_page: String(PER_PAGE) });
    let url: string | null = `${BASE_URL}${reactionsPath(target)}?${query}`;
    const all: Reaction[] = [];
    while (url) {
      const res = await send(url, { headers: headers() }, budgetMs, key);
      if (!res.ok) throw new Error(`github list reactions failed: ${res.status}`);
      all.push(...((await res.json()) as Reaction[]));
      url = parseNextLink(res.headers.get("link"));
    }
    return all;
  }

  return {
    async read(target) {
      const login = await resolveLogin();
      const reactions = await listReactions(target);
      return reactions.filter((r) => r.user.login === login).map((r) => r.content);
    },

    async apply(ops, target, opts) {
      for (const content of [...ops.add, ...ops.remove]) {
        if (!GITHUB_REACTION_CONTENTS.includes(content)) {
          throw new Error(`github adapter: "${content}" is not a GitHub reaction content`);
        }
      }

      const path = reactionsPath(target);
      const key = JSON.stringify(target);
      await applyWithResync<string[]>({
        key,
        needsResync,
        sendTimeoutMs: opts?.sendTimeoutMs,
        // A failed apply may have left some ops done: read what landed so those adds are skipped.
        resync: async (left) => {
          const login = await resolveLogin();
          return (await listReactions(target, left(), key))
            .filter((r) => r.user.login === login)
            .map((r) => r.content);
        },
        run: async (left, have) => {
          const add = have ? ops.add.filter((c) => !have.includes(c)) : ops.add;
          for (const content of add) {
            const res = await send(
              `${BASE_URL}${path}`,
              {
                method: "POST",
                headers: { ...headers(), "Content-Type": "application/json" },
                body: JSON.stringify({ content }),
              },
              left(),
              key,
            );
            if (!res.ok) throw new Error(`github add reaction failed: ${res.status}`);
          }

          if (ops.remove.length > 0) {
            const login = await resolveLogin();
            const gone = new Set(ops.remove);
            const mine = (await listReactions(target, left(), key)).filter(
              (r) => r.user.login === login && gone.has(r.content),
            );
            for (const r of mine) {
              const res = await send(
                `${BASE_URL}${path}/${r.id}`,
                { method: "DELETE", headers: headers() },
                left(),
                key,
              );
              if (!res.ok) throw new Error(`github remove reaction failed: ${res.status}`);
            }
          }
        },
      });
    },
  };
}
