export declare class RateLimitError extends Error {
    retryAfterMs: number;
    constructor(service: string, retryAfterMs: number);
}
export declare function retryAfterMs(headers: Headers, fallbackMs?: number): number;
export declare function withBudget<T>(attempt: () => Promise<T>, onExhausted: (() => void) | null, budgetMs: number): Promise<T>;
export declare function applyWithResync<R>(args: {
    key: string;
    needsResync: Set<string>;
    sendTimeoutMs?: number;
    resync: (leftMs: () => number) => Promise<R>;
    run: (leftMs: () => number, resynced: R | undefined) => Promise<void>;
}): Promise<void>;
