import type { Decider } from "../types.ts";
export interface OpenAiStyleConfig {
    url: string;
    key?: string;
    model: string;
    glyphs?: Record<string, string>;
    fetchImpl?: typeof fetch;
}
export declare const OPENAI_MAX_ENUM_VALUES = 1000;
export declare function openaiStyle(config: OpenAiStyleConfig): Decider;
