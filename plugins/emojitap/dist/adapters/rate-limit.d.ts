export declare class RateLimitError extends Error {
    retryAfterMs: number;
    constructor(service: string, retryAfterMs: number);
}
export declare const MIN_WAIT_MS = 1000;
export declare function withBudget<T>(attempt: () => Promise<T>, onExhausted: (() => void) | null, budgetMs: number): Promise<T>;
