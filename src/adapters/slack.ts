// Slack adapter. Needs bot token scopes: reactions:write (add/remove), reactions:read (get, auth.test).
import { applyWithResync, RateLimitError, retryAfterMs, withBudget } from "./rate-limit.ts";
import type { Adapter, Fetch, Ops } from "./types.ts";

export interface SlackTarget {
  channel: string;
  ts: string;
}

export interface SlackOptions {
  token: string;
  fetch?: Fetch;
}

interface SlackApplyOptions {
  // Upper bound on how long apply() will wait out 429 Retry-After headers before
  // giving up and throwing. Defaults to 60 seconds (60_000 ms) when not given.
  sendTimeoutMs?: number;
}

export interface SlackAdapter extends Adapter<SlackTarget> {
  apply(ops: Ops, target: SlackTarget, opts?: SlackApplyOptions): Promise<void>;
  read(target: SlackTarget): Promise<string[]>;
  // Number of targets whose reactions are cached; never above CACHE_MAX.
  cacheSize(): number;
}

const BASE_URL = "https://slack.com/api";

function stripSkinTone(name: string): string {
  return name.replace(/::skin-tone-\d+$/, "");
}

export const CACHE_MAX = 1000;

export function slack({ token, fetch: fetchFn = fetch }: SlackOptions): SlackAdapter {
  let botUserId: string | null = null;
  const cache = new Map<string, string[]>(); // target key -> bot's own current reaction names
  const setCache = (key: string, names: string[]) => {
    cache.delete(key);
    cache.set(key, names);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
  };
  const needsResync = new Set<string>(); // target keys whose next apply() must read() first

  const targetKey = (t: SlackTarget) => `${t.channel}:${t.ts}`;

  async function parseOrRateLimit(res: Response): Promise<Record<string, unknown>> {
    if (res.status === 429) {
      throw new RateLimitError("slack", retryAfterMs(res.headers));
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

  function send(
    method: string,
    body: Record<string, unknown>,
    key: string,
    budgetMs: number,
  ): Promise<Record<string, unknown>> {
    return withBudget(
      () => call(method, body),
      () => needsResync.add(key),
      budgetMs,
    );
  }

  async function botId(budgetMs = 60_000): Promise<string> {
    if (botUserId) return botUserId;
    const body = await withBudget(() => call("auth.test", {}), null, budgetMs);
    if (body.ok === false) throw new Error(`slack auth.test failed: ${body.error}`);
    botUserId = body.user_id as string;
    return botUserId;
  }

  async function readRaw(target: SlackTarget, budgetMs = 60_000): Promise<string[]> {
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
      () => needsResync.add(key),
      budgetMs,
    );
    if (body.ok === false) throw new Error(`slack reactions.get failed: ${body.error}`);
    const message = body.message as { reactions?: { name: string; users: string[] }[] } | undefined;
    const names = (message?.reactions ?? []).filter((r) => r.users.includes(id)).map((r) => r.name);
    setCache(key, names);
    return names;
  }

  return {
    cacheSize: () => cache.size,

    read(target) {
      return readRaw(target);
    },

    apply(ops, target, opts) {
      const key = targetKey(target);
      return applyWithResync({
        key,
        needsResync,
        sendTimeoutMs: opts?.sendTimeoutMs,
        resync: (left) => readRaw(target, left()),
        run: async (left) => {
          let current = cache.get(key) ?? [];
          for (const name of ops.add) {
            const body = await send(
              "reactions.add",
              { channel: target.channel, timestamp: target.ts, name },
              key,
              left(),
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
              left(),
            );
            if (body.ok === false && body.error !== "no_reaction") {
              throw new Error(`slack reactions.remove failed: ${body.error}`);
            }
            current = current.filter((n) => n !== exact);
          }
          setCache(key, current);
        },
      });
    },
  };
}
