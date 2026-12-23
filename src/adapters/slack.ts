// Slack adapter. Needs bot token scopes: reactions:write (add/remove), reactions:read (get, auth.test).
import type { Adapter, Fetch, Ops } from "./types.ts";

export interface SlackTarget {
  channel: string;
  ts: string;
}

export interface SlackOptions {
  token: string;
  fetch?: Fetch;
}

export interface SlackApplyOptions {
  // Upper bound on how long apply() will wait out 429 Retry-After headers before
  // giving up and throwing. Unbounded by default: a caller that wants to fail
  // fast on rate limits says so explicitly rather than this module guessing a cutoff.
  sendTimeoutMs?: number;
}

export interface SlackAdapter extends Adapter<SlackTarget> {
  apply(ops: Ops, target: SlackTarget, opts?: SlackApplyOptions): Promise<void>;
  read(target: SlackTarget): Promise<string[]>;
}

const BASE_URL = "https://slack.com/api";

class SlackRateLimitError extends Error {
  retryAfterMs: number;
  constructor(retryAfterMs: number) {
    super("slack rate limited");
    this.retryAfterMs = retryAfterMs;
  }
}

function stripSkinTone(name: string): string {
  return name.replace(/::skin-tone-\d+$/, "");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function slack({ token, fetch: fetchFn = fetch }: SlackOptions): SlackAdapter {
  let botUserId: string | null = null;
  const cache = new Map<string, string[]>(); // target key -> bot's own current reaction names
  const needsResync = new Set<string>(); // target keys whose next apply() must read() first

  const targetKey = (t: SlackTarget) => `${t.channel}:${t.ts}`;

  async function parseOrRateLimit(res: Response): Promise<Record<string, unknown>> {
    if (res.status === 429) {
      const retryAfterSec = Number(res.headers.get("retry-after") ?? "0");
      throw new SlackRateLimitError(retryAfterSec * 1000);
    }
    return (await res.json()) as Record<string, unknown>;
  }

  async function call(method: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const res = await fetchFn(`${BASE_URL}/${method}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=utf-8",
      },
      body: JSON.stringify(body),
    });
    return parseOrRateLimit(res);
  }

  // Retries `attempt` while it reports a 429, waiting out each Retry-After that fits
  // inside the remaining budget. Exhausting the budget marks `key` for a resync read.
  async function withBudget<T>(attempt: () => Promise<T>, key: string | null, budgetMs: number): Promise<T> {
    for (;;) {
      try {
        return await attempt();
      } catch (err) {
        if (!(err instanceof SlackRateLimitError)) throw err;
        if (err.retryAfterMs > budgetMs) {
          if (key) needsResync.add(key);
          throw err;
        }
        await sleep(err.retryAfterMs);
        budgetMs -= err.retryAfterMs;
      }
    }
  }

  function send(
    method: string,
    body: Record<string, unknown>,
    key: string,
    budgetMs: number,
  ): Promise<Record<string, unknown>> {
    return withBudget(() => call(method, body), key, budgetMs);
  }

  async function botId(budgetMs = Infinity): Promise<string> {
    if (botUserId) return botUserId;
    const body = await withBudget(() => call("auth.test", {}), null, budgetMs);
    if (body.ok === false) throw new Error(`slack auth.test failed: ${body.error}`);
    botUserId = body.user_id as string;
    return botUserId;
  }

  async function readRaw(target: SlackTarget, budgetMs = Infinity): Promise<string[]> {
    const key = targetKey(target);
    const id = await botId(budgetMs);
    const body = await withBudget(
      async () => {
        const res = await fetchFn(
          `${BASE_URL}/reactions.get?channel=${encodeURIComponent(target.channel)}&timestamp=${encodeURIComponent(target.ts)}&full=true`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        return parseOrRateLimit(res);
      },
      key,
      budgetMs,
    );
    if (body.ok === false) throw new Error(`slack reactions.get failed: ${body.error}`);
    const message = body.message as { reactions?: { name: string; users: string[] }[] } | undefined;
    const names = (message?.reactions ?? []).filter((r) => r.users.includes(id)).map((r) => r.name);
    cache.set(key, names);
    return names;
  }

  return {
    read(target) {
      return readRaw(target);
    },

    async apply(ops, target, opts) {
      const key = targetKey(target);
      // A single deadline shared by every call in this apply(), not a fresh budget per
      // call — otherwise N ops each waiting out one 429 costs up to N times the budget.
      const deadline = Date.now() + (opts?.sendTimeoutMs ?? Infinity);

      if (needsResync.has(key)) {
        await readRaw(target, deadline - Date.now());
        needsResync.delete(key);
      }

      let current = cache.get(key) ?? [];

      // Any error here — a genuine API error or a 429 that outran the budget —
      // can leave `current` reflecting only some of the ops. Mark the target
      // for a resync read rather than caching a guess at its real state.
      try {
        for (const name of ops.add) {
          const body = await send(
            "reactions.add",
            { channel: target.channel, timestamp: target.ts, name },
            key,
            deadline - Date.now(),
          );
          if (body.ok === false && body.error !== "already_reacted") {
            throw new Error(`slack reactions.add failed: ${body.error}`);
          }
          if (!current.includes(name)) current = [...current, name];
        }

        for (const name of ops.remove) {
          // The bot's actual stored name may carry a skin-tone suffix Slack applied
          // on add; match against the generic name so removal still targets it.
          const exact = current.find((n) => stripSkinTone(n) === stripSkinTone(name)) ?? name;
          const body = await send(
            "reactions.remove",
            { channel: target.channel, timestamp: target.ts, name: exact },
            key,
            deadline - Date.now(),
          );
          if (body.ok === false && body.error !== "no_reaction") {
            throw new Error(`slack reactions.remove failed: ${body.error}`);
          }
          current = current.filter((n) => n !== exact);
        }
      } catch (err) {
        needsResync.add(key);
        throw err;
      }

      cache.set(key, current);
    },
  };
}
