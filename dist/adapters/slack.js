const BASE_URL = "https://slack.com/api";
class SlackRateLimitError extends Error {
    retryAfterMs;
    constructor(retryAfterMs) {
        super("slack rate limited");
        this.retryAfterMs = retryAfterMs;
    }
}
function stripSkinTone(name) {
    return name.replace(/::skin-tone-\d+$/, "");
}
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
export function slack({ token, fetch: fetchFn = fetch }) {
    let botUserId = null;
    const cache = new Map(); // target key -> bot's own current reaction names
    const needsResync = new Set(); // target keys whose next apply() must read() first
    const targetKey = (t) => `${t.channel}:${t.ts}`;
    async function parseOrRateLimit(res) {
        if (res.status === 429) {
            const retryAfterSec = Number(res.headers.get("retry-after") ?? "0");
            throw new SlackRateLimitError(retryAfterSec * 1000);
        }
        return (await res.json());
    }
    async function call(method, body) {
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
    async function withBudget(attempt, key, budgetMs) {
        for (;;) {
            try {
                return await attempt();
            }
            catch (err) {
                if (!(err instanceof SlackRateLimitError))
                    throw err;
                if (err.retryAfterMs > budgetMs) {
                    if (key)
                        needsResync.add(key);
                    throw err;
                }
                await sleep(err.retryAfterMs);
                budgetMs -= err.retryAfterMs;
            }
        }
    }
    function send(method, body, key, budgetMs) {
        return withBudget(() => call(method, body), key, budgetMs);
    }
    async function botId(budgetMs = Infinity) {
        if (botUserId)
            return botUserId;
        const body = await withBudget(() => call("auth.test", {}), null, budgetMs);
        if (body.ok === false)
            throw new Error(`slack auth.test failed: ${body.error}`);
        botUserId = body.user_id;
        return botUserId;
    }
    async function readRaw(target, budgetMs = Infinity) {
        const key = targetKey(target);
        const id = await botId(budgetMs);
        const body = await withBudget(async () => {
            const res = await fetchFn(`${BASE_URL}/reactions.get?channel=${encodeURIComponent(target.channel)}&timestamp=${encodeURIComponent(target.ts)}&full=true`, { headers: { Authorization: `Bearer ${token}` } });
            return parseOrRateLimit(res);
        }, key, budgetMs);
        if (body.ok === false)
            throw new Error(`slack reactions.get failed: ${body.error}`);
        const message = body.message;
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
                    const body = await send("reactions.add", { channel: target.channel, timestamp: target.ts, name }, key, deadline - Date.now());
                    if (body.ok === false && body.error !== "already_reacted") {
                        throw new Error(`slack reactions.add failed: ${body.error}`);
                    }
                    if (!current.includes(name))
                        current = [...current, name];
                }
                for (const name of ops.remove) {
                    // The bot's actual stored name may carry a skin-tone suffix Slack applied
                    // on add; match against the generic name so removal still targets it.
                    const exact = current.find((n) => stripSkinTone(n) === stripSkinTone(name)) ?? name;
                    const body = await send("reactions.remove", { channel: target.channel, timestamp: target.ts, name: exact }, key, deadline - Date.now());
                    if (body.ok === false && body.error !== "no_reaction") {
                        throw new Error(`slack reactions.remove failed: ${body.error}`);
                    }
                    current = current.filter((n) => n !== exact);
                }
            }
            catch (err) {
                needsResync.add(key);
                throw err;
            }
            cache.set(key, current);
        },
    };
}
