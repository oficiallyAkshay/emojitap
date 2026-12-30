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

// The wait a rate-limit reply asks for: Retry-After seconds when numeric and positive, else
// MIN_WAIT_MS. `fallbackMs` (for example GitHub's reset time) is used when the header is unusable.
export function retryAfterMs(headers: Headers, fallbackMs = 0): number {
  const sec = Number(headers.get("retry-after"));
  if (headers.get("retry-after") !== null && Number.isFinite(sec) && sec > 0) return sec * 1000;
  return fallbackMs > 0 ? fallbackMs : MIN_WAIT_MS;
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
      const wait = Number.isFinite(err.retryAfterMs) && err.retryAfterMs > 0 ? err.retryAfterMs : MIN_WAIT_MS;
      if (wait > budgetMs) {
        onExhausted?.();
        throw err;
      }
      await sleep(wait);
      budgetMs -= wait;
    }
  }
}
