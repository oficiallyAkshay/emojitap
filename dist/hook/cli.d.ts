#!/usr/bin/env node
import { spawn } from "node:child_process";
export declare function handleMessageDisplay(sessionId: string, input: Record<string, unknown>): Promise<Record<string, unknown>>;
export declare function runHook(agent: string, raw: string, dataDir?: string, spawnPick?: typeof spawn): Promise<{
    code: number;
    output: string;
}>;
/**
 * Starts `emojitap pick` for a step, detached, only when a model decider is configured:
 * under the default keywords decider no pick process starts at all.
 */
export declare function startModelPick(raw: string, decider: string | undefined, spawnPick?: typeof spawn): boolean;
/**
 * Decides a model pick for one step and writes it to the session file. With `print`
 * (`emojitap pick --print`, the Claude Code mod's call) it also prints the pick as one
 * line of JSON, so a caller with no access to the session file can show it.
 *
 * A pick is reused for every later call on the same step (pickKey) in the session, by
 * any agent, and at most one model call per step is in flight: the rest wait for it. A
 * subagent's pick is only cached; only the main agent's step shows on the title and
 * prefixes a reply. The pick is written only into a session file the hook plugin already
 * keeps, so the mod alone, or a pick that lands after SessionEnd, leaves no file behind.
 */
export declare function runPick(raw: string, dataDir?: string, print?: boolean): Promise<{
    code: number;
    output: string;
}>;
export declare function runStatusline(raw: string, dataDir?: string, agent?: string): Promise<{
    code: number;
    output: string;
}>;
/** Runs one command; a failure prints one line to stderr and exits 0, so a hook never errors a tool call. */
export declare function main(argv: string[]): Promise<number>;
