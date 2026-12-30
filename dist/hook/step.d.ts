import type { Decider } from "../types.ts";
import type { Pick } from "./session-state.ts";
/**
 * The key a model pick is reused under for the session: the step's kind and redacted
 * detail with the tool's own name ("read Read ts"), so two MCP tools never share a pick, so 40 agents reading .ts files cost one model call.
 */
export declare function pickKey(toolName: string | undefined, toolInput: Record<string, unknown> | undefined): string;
/** A reason a model decider will keep failing for the rest of the session: no credit, or a refused key. */
export type PermanentFailure = "out_of_credit" | "rejected";
/** Why a decider gave no pick: a failure, never a deliberate keep or an off-list answer. */
export type FailureReason = PermanentFailure | "error" | "timeout" | "invalid";
/** The one line a user sees when the chosen model decider fails for good. */
export declare function failureNotice(reason: PermanentFailure): string;
/**
 * Runs a decider against one tool step and resolves the pick to queue, or undefined
 * when the decider answers "keep". Shared by the synchronous PostToolUse fast path, the
 * async `pick` command and every other agent's hook so all resolve a step's emoji the
 * same way.
 */
export declare function decidePick(decider: Decider, toolName: string | undefined, toolInput: Record<string, unknown> | undefined, hasPriorPick: boolean, dataDir?: string, onFailure?: (reason: FailureReason) => void): Promise<Pick | undefined>;
export declare const placeholderDecider: Decider;
