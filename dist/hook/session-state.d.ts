export interface Pick {
    name: string;
    glyph: string;
    label: string;
}
export interface SessionState {
    /**
     * Picks decided but not yet shown on a message, oldest first (appended on each
     * step's PostToolUse, so the order is true completion order). A message shows only
     * the LAST entry — the most recently completed tool — and clears the rest: a step's
     * PostToolUse hook can decide and queue its pick before an earlier step's message has
     * actually been displayed (confirmed live, 2026-10-11: MessageDisplay for one step's
     * text can be dispatched after PostToolUse for the step that follows it already ran),
     * and a reply that follows several tools must show the one that finished most
     * recently, not the one queued first (see runHook's PostToolUse comment in cli.ts).
     */
    pickQueue?: Pick[];
    /** The last pick actually shown, reused when a message has no new pick queued (no
     * tool completed since the last message was shown). */
    lastPick?: Pick;
    /** The status (state-based) emoji + label last shown for this session. */
    status?: {
        glyph: string;
        label: string;
    };
    /** The message_id a MessageDisplay reply was last prefixed for, so later chunks pass through. */
    lastPrefixedMessageId?: string;
    /** The main agent's current tool call, so a model pick that lands late never shows over the next step. */
    call?: string;
    /** The last main-agent call whose model pick was queued, so a second pick for that call queues nothing. */
    queuedCall?: string;
    /** Set once the model decider failed for good (no credit, key refused): no later step asks it again. */
    deciderFailed?: string;
    /** The notice for that failure, kept until the next sync hook event shows it as a systemMessage. */
    notice?: string;
}
/** emojitap's cache folder; the OpenCode plugin watches it too. */
export declare function cacheDir(): string;
/** True when a watch event on the cache folder is the given session's own state file (or names no file). */
export declare function isSessionFile(filename: string | null, sessionId: string): boolean;
export declare function readSessionState(sessionId: string): Promise<SessionState>;
export declare function writeSessionState(sessionId: string, state: SessionState): Promise<void>;
type Release = () => Promise<void>;
export declare const STATE_LOCK_HOLD_MS = 1500;
/**
 * The lock one step's model pick is decided under, held for `holdMs`, so a second pick
 * for the same step (another agent's, or the mod's for the same call) waits and reuses
 * the first one's answer instead of asking the model again. Undefined when the holder
 * kept it the whole hold.
 */
export declare function acquirePickLock(sessionId: string, step: string, holdMs: number): Promise<Release | undefined>;
/**
 * Records that a subagent started or stopped. Each mark is its own file, created once and
 * never rewritten, so any number of agents' hooks mark at once with no lock and no lost
 * mark, and a stop that lands before its start still counts.
 */
export declare function markAgent(sessionId: string, agentId: string, mark: "start" | "stop"): Promise<void>;
/** How many of the session's subagents have started and not stopped. */
export declare function runningAgents(sessionId: string): Promise<number>;
/** The pick cached for a step this session (pickKey in step.ts), or undefined. */
export declare function readCachedPick(sessionId: string, step: string): Promise<Pick | undefined>;
/**
 * Caches a step's pick for the session, written whole and renamed into place so a reader
 * never sees half of it. Only a session the hook plugin keeps gets one: the mod alone, or
 * a pick that lands after SessionEnd, leaves nothing behind.
 */
export declare function cachePick(sessionId: string, step: string, pick: Pick): Promise<void>;
/**
 * Deletes the session file and any of the session's locks whose holder has exited. A
 * lock still held is left to its holder, and a pick that lands afterwards writes
 * nothing (see updateSessionState's `create`).
 */
export declare function clearSessionState(sessionId: string): Promise<void>;
/**
 * Reads, transforms and writes session state as one atomic step, serialized against
 * every other updateSessionState call for the same session (handleMessageDisplay's
 * dequeue, runHook's status/pick-seed write, and runPick's final queue append all go
 * through this). `update` must stay fast and network-free: it runs while the lock is
 * held. With `create: false`, a session with no file (ended, or never started by the
 * hook plugin) is left without one.
 */
export declare function updateSessionState(sessionId: string, update: (state: SessionState) => SessionState | Promise<SessionState>, { create }?: {
    create?: boolean;
}): Promise<SessionState>;
export {};
