import type { Decider } from "../types.ts";
export interface DeciderConfig {
    apiKey?: string;
    baseURL?: string;
    model?: string;
    fetchImpl?: typeof fetch;
    subgroups?: Record<string, string>;
}
export declare function decider(config?: DeciderConfig): Decider;
