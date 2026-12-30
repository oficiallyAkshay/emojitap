import type { Decider } from "../types.ts";
export { pickKey } from "./redact.ts";
import type { Pick } from "./session-state.ts";
/** A reason a model decider will keep failing for the rest of the session: no credit, or a refused key. */
export type PermanentFailure = "out_of_credit" | "rejected";
/** Why a decider gave no pick: a failure, never a deliberate keep or an off-list answer. */
export type FailureReason = PermanentFailure | "error" | "timeout" | "invalid";
/** The one line a user sees when the chosen model decider fails for good. */
export declare function failureNotice(reason: PermanentFailure): string;
/** Forgets which failure reasons were already printed (a new session, or a test). */
export declare function resetFailureWarnings(): void;
/**
 * Runs a decider against one tool step and resolves the pick to queue, or undefined
 * when the decider answers "keep". Shared by the synchronous PostToolUse fast path, the
 * async `pick` command and every other agent's hook so all resolve a step's emoji the
 * same way.
 */
export declare function decidePick(decider: Decider, toolName: string | undefined, toolInput: Record<string, unknown> | undefined, hasPriorPick: boolean, dataDir?: string, onFailure?: (reason: FailureReason) => void): Promise<Pick | undefined>;
export declare const placeholderDecider: Decider;
