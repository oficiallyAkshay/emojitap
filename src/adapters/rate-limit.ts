// Shared 429 wait for the adapters that retry (Slack, GitHub).
export class RateLimitError extends Error {
  retryAfterMs: number;
  constructor(service: string, retryAfterMs: number) {
    super(`${service} rate limited`);
    this.retryAfterMs = retryAfterMs;
  }
}

// Never wait less than this when a 429 gives no usable Retry-After.
const MIN_WAIT_MS = 1000;

// Reads a Retry-After header: delta-seconds or an HTTP-date. Anything else gives MIN_WAIT_MS,
// and no value is ever below it, so a 429 can never retry in a tight loop.
export function parseRetryAfter(value: string | null, now = Date.now()): number {
  if (value === null || value.trim() === "") return MIN_WAIT_MS;
  const sec = Number(value);
  const ms = Number.isFinite(sec) ? sec * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.max(ms, MIN_WAIT_MS) : MIN_WAIT_MS;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Retries `attempt` while it throws a RateLimitError, waiting out each Retry-After that fits
// inside the remaining budget. When one does not fit, calls `onExhausted` (the caller marks
// its target for a resync) and rethrows.
export async function withBudget<T>(
  attempt: () => Promise<T>,
  onExhausted: (() => void) | null,
  budgetMs: number,
): Promise<T> {
  for (;;) {
    try {
      return await attempt();
    } catch (err) {
      if (!(err instanceof RateLimitError)) throw err;
      const wait = Math.max(Number.isFinite(err.retryAfterMs) ? err.retryAfterMs : 0, MIN_WAIT_MS);
      if (wait > budgetMs) {
        onExhausted?.();
        throw err;
      }
      await sleep(wait);
      budgetMs -= wait;
    }
  }
}
