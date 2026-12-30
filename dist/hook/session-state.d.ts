export interface Pick {
    name: string;
    glyph: string;
    label: string;
}
export interface SessionState {
    /**
     * The newest pick decided but not yet shown on a message. A late pick for a step the
     * main agent has moved past never replaces it. A reply shows it, or lastPick when
     * there is none, and clears it.
     */
    pendingPick?: Pick;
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
    /** The main agent's call that finished last since the newest call started: its pick is the one a reply shows. */
    completedCall?: string;
    /** Recent picks by call, kept so a pick that lands before its tool finishes is queued when it does. */
    picks?: Record<string, Pick>;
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
/**
 * Forgets every start and stop mark (cached picks stay). A start whose SubagentStop never
 * arrived would otherwise count as running for the rest of the session.
 */
export declare function clearAgentMarks(sessionId: string): Promise<void>;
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
/**
 * Deletes session files and swarm folders whose last change is over 7 days old. Hosts
 * with no session end (Amp, OpenCode) and killed sessions never clear their own.
 */
export declare function pruneStaleSessions(now?: number): Promise<void>;
/** The state after the main agent starts a call: no call has finished since. */
export declare function startCall(state: SessionState, call: string | undefined): SessionState;
/**
 * The one place the pick queue is written. The pick a reply shows is the one of the
 * tool that finished last, whichever order the model picks land in:
 * - `completed`: the call finished, with its pick when the decider answered at once
 *   (otherwise the pick that landed for it earlier is queued now).
 * - a landed pick (not `completed`): kept for its call; it is queued and shown on the
 *   status line only when its call is the one that finished last (or, with none
 *   finished yet, the newest one). A second pick for a call queues nothing.
 */
export declare function enqueuePick(state: SessionState, event: {
    call?: string;
    pick?: Pick;
    completed?: boolean;
}): SessionState;
/** Takes the pending pick for a reply: the pick shown, or the last one shown when none is pending. */
export declare function dequeuePick(state: SessionState): {
    state: SessionState;
    shown?: Pick;
};
export {};
