// Shared 429 wait for the adapters that retry (Slack, GitHub).
export class RateLimitError extends Error {
    retryAfterMs;
    constructor(service, retryAfterMs) {
        super(`${service} rate limited`);
        this.retryAfterMs = retryAfterMs;
    }
}
export function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
// Retries `attempt` while it throws a RateLimitError, waiting out each Retry-After that fits
// inside the remaining budget. When one does not fit, calls `onExhausted` (the caller marks
// its target for a resync) and rethrows.
export async function withBudget(attempt, onExhausted, budgetMs) {
    for (;;) {
        try {
            return await attempt();
        }
        catch (err) {
            if (!(err instanceof RateLimitError))
                throw err;
            if (err.retryAfterMs > budgetMs) {
                onExhausted?.();
                throw err;
            }
            await sleep(err.retryAfterMs);
            budgetMs -= err.retryAfterMs;
        }
    }
}
