import type { Decider } from "../types.ts";
/** Every EMOJITAP_DECIDER name; the model deciders are the ones after "keywords". */
export declare const DECIDER_NAMES: readonly ["keywords", "decider", "openai-style"];
/** True for a decider that calls a model, so a pick process is worth starting. */
export declare function isModelDecider(name: string | undefined): boolean;
/** A setting that keeps the chosen decider from working for the whole session. */
export interface SettingsProblem {
    message: string;
}
/**
 * What is wrong with the decider settings, or undefined when they are fine: an unknown
 * EMOJITAP_DECIDER name, or a missing key (decider) or URL or model (openai-style).
 * The hook shows it once per session as a system message.
 */
export declare function settingsProblem(): SettingsProblem | undefined;
/**
 * EMOJITAP_DECIDER selects which decider factory to build; everything else each one
 * needs (EMOJITAP_DECIDER_API_KEY, EMOJITAP_DECIDER_URL/KEY/MODEL) comes from the environment
 * here, never from a shared key like OPENAI_API_KEY (contract.md section 5). The
 * keywords decider gets no explicit text keywords: redact.ts already derives a "kind"
 * string (e.g. "shell:npm") that its own default kinds table resolves.
 */
export declare function selectDecider(): Promise<Decider>;
