import type { Decider } from "../types.ts";
import { DECIDER_MAX_OPTIONS } from "./kinds.ts";
export { DECIDER_MAX_OPTIONS };
export interface DeciderConfig {
    apiKey?: string;
    baseURL?: string;
    model?: string;
    fetchImpl?: typeof fetch;
    subgroups?: Record<string, string>;
}
export declare function decider(config?: DeciderConfig): Decider;
