import type { Decider } from "../types.ts";
import { KINDS } from "./kinds.ts";
export { KINDS };
export interface KeywordsConfig {
    keywords: Record<string, string[]>;
    kinds?: Record<string, string>;
}
export declare function keywords(config: KeywordsConfig): Decider;
