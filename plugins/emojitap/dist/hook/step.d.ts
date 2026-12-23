import type { Decider } from "../types.ts";
import type { Pick } from "./session-state.ts";
/**
 * The key a model pick is reused under for the session: the step's kind and redacted
 * detail ("read ts"), so 40 agents reading .ts files cost one model call.
 */
export declare function pickKey(toolName: string | undefined, toolInput: Record<string, unknown> | undefined): string;
/**
 * Runs a decider against one tool step and resolves the pick to queue, or undefined
 * when the decider answers "keep". Shared by the synchronous PostToolUse fast path, the
 * async `pick` command and every other agent's hook so all resolve a step's emoji the
 * same way.
 */
export declare function decidePick(decider: Decider, toolName: string | undefined, toolInput: Record<string, unknown> | undefined, hasPriorPick: boolean, dataDir?: string): Promise<Pick | undefined>;
export declare const placeholderDecider: Decider;
