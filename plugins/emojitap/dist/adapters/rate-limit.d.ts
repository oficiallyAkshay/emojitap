export declare class RateLimitError extends Error {
    retryAfterMs: number;
    constructor(service: string, retryAfterMs: number);
}
export declare function retryAfterMs(headers: Headers, fallbackMs?: number): number;
export declare function withBudget<T>(attempt: () => Promise<T>, onExhausted: (() => void) | null, budgetMs: number): Promise<T>;
