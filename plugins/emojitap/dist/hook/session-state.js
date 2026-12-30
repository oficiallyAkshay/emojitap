import crypto from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
/** emojitap's cache folder; the OpenCode plugin watches it too. */
export function cacheDir() {
    const base = process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache");
    return path.join(base, "emojitap");
}
/** Session ids are untrusted input; hashing them is what keeps a hostile one from escaping the cache directory. */
function sessionFileStem(sessionId) {
    return crypto.createHash("sha256").update(sessionId).digest("hex");
}
async function ensureCacheDir() {
    const dir = cacheDir();
    await mkdir(dir, { recursive: true, mode: 0o700 });
    return dir;
}
async function refuseSymlink(targetPath) {
    try {
        const stat = await lstat(targetPath);
        if (stat.isSymbolicLink()) {
            throw new Error(`emojitap: refusing to follow symlink at ${targetPath}`);
        }
    }
    catch (err) {
        if (err.code !== "ENOENT")
            throw err;
    }
}
/** True when a watch event on the cache folder is the given session's own state file (or names no file). */
export function isSessionFile(filename, sessionId) {
    return filename === null || filename === `${sessionFileStem(sessionId)}.json`;
}
function sessionFilePath(dir, sessionId) {
    return path.join(dir, `${sessionFileStem(sessionId)}.json`);
}
function pickLockFilePath(dir, sessionId, step) {
    return path.join(dir, `${sessionFileStem(sessionId)}.${sessionFileStem(step)}.lock`);
}
/**
 * The session's folder for what many agents write at once: one file per subagent mark
 * (`<agent>.start`, `<agent>.stop`) and per cached pick (`<step>.pick`), so no two
 * agents ever write one file and none waits on the session file's lock.
 */
function swarmDirPath(dir, sessionId) {
    return path.join(dir, `${sessionFileStem(sessionId)}.swarm`);
}
async function ensureSwarmDir(sessionId) {
    const dir = swarmDirPath(await ensureCacheDir(), sessionId);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await refuseSymlink(dir);
    return dir;
}
function stateLockFilePath(dir, sessionId) {
    return path.join(dir, `${sessionFileStem(sessionId)}.state.lock`);
}
function isPick(value) {
    if (!value || typeof value !== "object")
        return false;
    const p = value;
    return typeof p.name === "string" && typeof p.glyph === "string" && typeof p.label === "string";
}
const isText = (value) => typeof value === "string";
/** Keeps only the fields of a parsed state file that have the right shape; a bad field is dropped. */
function checkedState(raw) {
    const state = {};
    if (isPick(raw.pendingPick))
        state.pendingPick = raw.pendingPick;
    if (isPick(raw.lastPick))
        state.lastPick = raw.lastPick;
    const status = raw.status;
    if (status && typeof status === "object" && isText(status.glyph) && isText(status.label)) {
        state.status = { glyph: status.glyph, label: status.label };
    }
    if (isText(raw.lastPrefixedMessageId))
        state.lastPrefixedMessageId = raw.lastPrefixedMessageId;
    if (isText(raw.call))
        state.call = raw.call;
    if (isText(raw.completedCall))
        state.completedCall = raw.completedCall;
    if (raw.picks && typeof raw.picks === "object" && !Array.isArray(raw.picks)) {
        const picks = Object.entries(raw.picks).filter(([, pick]) => isPick(pick));
        if (picks.length > 0)
            state.picks = Object.fromEntries(picks);
    }
    if (raw.deciderFailed === "out_of_credit" ||
        raw.deciderFailed === "rejected" ||
        raw.deciderFailed === "settings")
        state.deciderFailed = raw.deciderFailed;
    if (isText(raw.notice))
        state.notice = raw.notice;
    return state;
}
/** The session's state, or undefined when it has no file; a corrupt file reads as empty. */
async function readStateFile(file) {
    await refuseSymlink(file);
    let raw;
    try {
        raw = await readFile(file, "utf8");
    }
    catch (err) {
        if (err.code === "ENOENT")
            return undefined;
        throw err;
    }
    try {
        const state = JSON.parse(raw);
        return state && typeof state === "object" && !Array.isArray(state)
            ? checkedState(state)
            : {};
    }
    catch {
        return {};
    }
}
export async function readSessionState(sessionId) {
    const dir = await ensureCacheDir();
    return (await readStateFile(sessionFilePath(dir, sessionId))) ?? {};
}
export async function writeSessionState(sessionId, state) {
    const dir = await ensureCacheDir();
    const file = sessionFilePath(dir, sessionId);
    await refuseSymlink(file);
    const tmp = path.join(dir, `.${sessionFileStem(sessionId)}.${process.pid}.tmp`);
    await writeFile(tmp, JSON.stringify(state), { mode: 0o600 });
    await rename(tmp, file);
}
// How long the state lock may be held. Its hold is one local read and write, and
// Claude Code gives SessionEnd hooks 1.5 s in all, its tightest budget for a hook that
// takes this lock (https://code.claude.com/docs/en/hooks); a holder still on it after
// that has been killed or is stuck.
export const STATE_LOCK_HOLD_MS = 1500;
// The wait between tries for a held lock. A hold is one local read and write, so a
// waiter that tries every 25 ms still gets in within a few tries, without 5 ms polling.
const LOCK_POLL_MS = 25;
function isAlive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (err) {
        // EPERM: the process exists but belongs to another user.
        return err.code === "EPERM";
    }
}
/**
 * True when the lock's holder has exited or its claim has ended. A lock with no claim
 * of its own (caught between its creation and its write, or left by an older version)
 * is held for `fallbackHoldMs` from when it was written.
 */
function isStale(claim, writtenAtMs, fallbackHoldMs) {
    const [pid, expiresAtMs] = claim.split(" ").map(Number);
    // pid 0 is never a holder: kill(0) would signal this process's own group.
    if (Number.isInteger(pid) && pid > 0 && !isAlive(pid))
        return true;
    return Date.now() >= (Number.isFinite(expiresAtMs) ? expiresAtMs : writtenAtMs + fallbackHoldMs);
}
const GUARD_STALE_MS = 1000;
// Every change to an existing lock (a takeover of a stale one, or a release) runs under
// a short guard file made with O_EXCL, so one process at a time decides on it: a lock
// is never taken away from a holder who is live, and a takeover has exactly one winner.
// A guard older than a hold belongs to a process that died and is removed.
async function withGuard(file, guardStaleMs, work) {
    const guard = `${file}.guard`;
    let handle;
    try {
        handle = await open(guard, "wx", 0o600);
    }
    catch (err) {
        if (err.code !== "EEXIST")
            throw err;
        const mtimeMs = await stat(guard).then((s) => s.mtimeMs, () => undefined);
        if (mtimeMs !== undefined && Date.now() - mtimeMs > guardStaleMs)
            await rm(guard, { force: true });
        return undefined;
    }
    try {
        return await work();
    }
    finally {
        await handle.close();
        await rm(guard, { force: true });
    }
}
/** Creates the lock; undefined when another process holds it. */
async function createLock(file, holdMs) {
    let handle;
    try {
        handle = await open(file, "wx", 0o600);
    }
    catch (err) {
        if (err.code === "EEXIST")
            return undefined;
        throw err;
    }
    try {
        await handle.writeFile(`${process.pid} ${Date.now() + holdMs}`);
        const { ino } = await handle.stat();
        return async () => {
            // Removes the lock only if it is still this file: one taken over since is left alone.
            while ((await withGuard(file, GUARD_STALE_MS, () => removeIfSame(file, ino))) === undefined) {
                await new Promise((resolve) => setTimeout(resolve, 5));
            }
        };
    }
    finally {
        await handle.close();
    }
}
async function removeIfSame(file, ino) {
    if ((await stat(file).catch(() => undefined))?.ino === ino)
        await rm(file, { force: true });
    return true;
}
/** Takes over the lock if it is stale: undefined when it is live or another taker won. */
async function takeOverIfStale(file, holdMs, take = true) {
    return withGuard(file, GUARD_STALE_MS, async () => {
        let claim;
        let mtimeMs;
        try {
            const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
            try {
                mtimeMs = (await handle.stat()).mtimeMs;
                claim = await handle.readFile("utf8");
            }
            finally {
                await handle.close();
            }
        }
        catch (err) {
            if (err.code !== "ENOENT")
                throw err;
            return take ? createLock(file, holdMs) : undefined;
        }
        if (!isStale(claim, mtimeMs, holdMs))
            return undefined;
        await rm(file, { force: true });
        return take ? createLock(file, holdMs) : undefined;
    });
}
async function tryLock(file, holdMs) {
    return (await createLock(file, holdMs)) ?? takeOverIfStale(file, holdMs);
}
/** Takes the lock, waiting at most one hold for a live holder; undefined if it never frees. */
async function acquireLock(file, holdMs) {
    const deadline = Date.now() + holdMs;
    for (;;) {
        // The last try comes at or after the deadline, when any claim made before this wait
        // began has ended, so a slow poll never gives up on a lock that is about to free.
        const isLastTry = Date.now() >= deadline;
        const release = await tryLock(file, holdMs);
        if (release || isLastTry)
            return release;
        await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS));
    }
}
/**
 * The lock one step's model pick is decided under, held for `holdMs`, so a second pick
 * for the same step (another agent's, or the mod's for the same call) waits and reuses
 * the first one's answer instead of asking the model again. Undefined when the holder
 * kept it the whole hold.
 */
export async function acquirePickLock(sessionId, step, holdMs) {
    return acquireLock(pickLockFilePath(await ensureCacheDir(), sessionId, step), holdMs);
}
/**
 * Records that a subagent started or stopped. Each mark is its own file, created once and
 * never rewritten, so any number of agents' hooks mark at once with no lock and no lost
 * mark, and a stop that lands before its start still counts.
 */
export async function markAgent(sessionId, agentId, mark) {
    const dir = await ensureSwarmDir(sessionId);
    // "wx" never follows a link and fails on a mark already made, which is the same mark.
    await writeFile(path.join(dir, `${sessionFileStem(agentId)}.${mark}`), "", {
        flag: "wx",
        mode: 0o600,
    }).catch((err) => {
        if (err.code !== "EEXIST")
            throw err;
    });
}
/**
 * Forgets every start and stop mark (cached picks stay). A start whose SubagentStop never
 * arrived would otherwise count as running for the rest of the session.
 */
export async function clearAgentMarks(sessionId) {
    const dir = swarmDirPath(cacheDir(), sessionId);
    let names;
    try {
        names = await readdir(dir);
    }
    catch (err) {
        if (err.code === "ENOENT")
            return;
        throw err;
    }
    await Promise.all(names
        .filter((name) => name.endsWith(".start") || name.endsWith(".stop"))
        .map((name) => rm(path.join(dir, name), { force: true })));
}
/** How many of the session's subagents have started and not stopped. */
export async function runningAgents(sessionId) {
    let names;
    try {
        names = await readdir(swarmDirPath(cacheDir(), sessionId));
    }
    catch (err) {
        if (err.code === "ENOENT")
            return 0;
        throw err;
    }
    const marks = new Set(names);
    return names.filter((name) => name.endsWith(".start") && !marks.has(name.replace(/start$/, "stop"))).length;
}
function pickFilePath(dir, step) {
    return path.join(dir, `${sessionFileStem(step)}.pick`);
}
/** The pick cached for a step this session (pickKey in step.ts), or undefined. */
export async function readCachedPick(sessionId, step) {
    const file = pickFilePath(swarmDirPath(cacheDir(), sessionId), step);
    try {
        await refuseSymlink(file);
        const pick = JSON.parse(await readFile(file, "utf8"));
        return isPick(pick) ? pick : undefined;
    }
    catch (err) {
        if (err.code === "ENOENT" || err instanceof SyntaxError)
            return undefined;
        throw err;
    }
}
/**
 * Caches a step's pick for the session, written whole and renamed into place so a reader
 * never sees half of it. Only a session the hook plugin keeps gets one: the mod alone, or
 * a pick that lands after SessionEnd, leaves nothing behind.
 */
export async function cachePick(sessionId, step, pick) {
    if (!(await readStateFile(sessionFilePath(await ensureCacheDir(), sessionId))))
        return;
    const file = pickFilePath(await ensureSwarmDir(sessionId), step);
    const tmp = `${file}.${crypto.randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(pick), { flag: "wx", mode: 0o600 });
    await rename(tmp, file);
}
async function withStateLock(sessionId, work) {
    const dir = await ensureCacheDir();
    const release = await acquireLock(stateLockFilePath(dir, sessionId), STATE_LOCK_HOLD_MS);
    if (!release)
        throw new Error("timed out waiting for the session state lock");
    try {
        return await work(dir);
    }
    finally {
        await release();
    }
}
/**
 * Deletes the session file and any of the session's locks whose holder has exited. A
 * lock still held is left to its holder, and a pick that lands afterwards writes
 * nothing (see updateSessionState's `create`).
 */
export async function clearSessionState(sessionId) {
    await withStateLock(sessionId, async (dir) => {
        await rm(sessionFilePath(dir, sessionId), { force: true });
        await rm(swarmDirPath(dir, sessionId), { recursive: true, force: true });
        const prefix = `${sessionFileStem(sessionId)}.`;
        for (const name of await readdir(dir)) {
            if (name.startsWith(prefix) && name.endsWith(".lock")) {
                await takeOverIfStale(path.join(dir, name), Number.POSITIVE_INFINITY, false);
            }
        }
    });
}
/**
 * Reads, transforms and writes session state as one atomic step, serialized against
 * every other updateSessionState call for the same session (handleMessageDisplay's
 * dequeue, runHook's status/pick-seed write, and runPick's final queue append all go
 * through this). `update` must stay fast and network-free: it runs while the lock is
 * held. With `create: false`, a session with no file (ended, or never started by the
 * hook plugin) is left without one.
 */
export async function updateSessionState(sessionId, update, { create = true } = {}) {
    return withStateLock(sessionId, async (dir) => {
        const prior = await readStateFile(sessionFilePath(dir, sessionId));
        if (!prior && !create)
            return {};
        const next = await update(prior ?? {});
        await writeSessionState(sessionId, next);
        // A crash or a host with no session end leaves files nobody clears: sweep them on
        // the next write. Best effort, and the session just written is never old.
        await pruneStaleSessions().catch(() => undefined);
        return next;
    });
}
const STALE_SESSION_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * Deletes session files and swarm folders whose last change is over 7 days old. Hosts
 * with no session end (Amp, OpenCode) and killed sessions never clear their own.
 */
export async function pruneStaleSessions(now = Date.now()) {
    const dir = cacheDir();
    let names;
    try {
        names = await readdir(dir);
    }
    catch {
        return;
    }
    for (const name of names) {
        if (!/^[0-9a-f]{64}\.(json|swarm)$/.test(name))
            continue;
        const file = path.join(dir, name);
        try {
            if (now - (await lstat(file)).mtimeMs > STALE_SESSION_MS)
                await rm(file, { recursive: true, force: true });
        }
        catch {
            // gone already, or unreadable: leave it
        }
    }
}
const MAX_QUEUED_PICKS = 16;
/** The state after the main agent starts a call: no call has finished since. */
export function startCall(state, call) {
    const { completedCall: _done, ...rest } = state;
    return { ...rest, ...(call ? { call } : {}) };
}
/**
 * The one place the pick queue is written. The pick a reply shows is the one of the
 * tool that finished last, whichever order the model picks land in:
 * - `completed`: the call finished, with its pick when the decider answered at once
 *   (otherwise the pick that landed for it earlier is queued now).
 * - a landed pick (not `completed`): kept for its call; it is queued and shown on the
 *   status line only when its call is the one that finished last (or, with none
 *   finished yet, the newest one). A second pick for a call queues nothing.
 */
export function enqueuePick(state, event) {
    const { call, pick, completed = false } = event;
    const known = call ? state.picks?.[call] : undefined;
    if (!completed && (known || !pick))
        return state;
    const next = { ...state };
    if (call && pick) {
        next.picks = Object.fromEntries(Object.entries({ ...state.picks, [call]: pick }).slice(-MAX_QUEUED_PICKS));
    }
    const queued = pick ?? known;
    if (completed) {
        if (call)
            next.completedCall = call;
        if (queued)
            next.pendingPick = queued;
        return next;
    }
    if (!pick)
        return next;
    const latest = state.completedCall ?? state.call;
    if (latest && latest !== call)
        return next;
    return {
        ...next,
        status: { glyph: pick.glyph, label: pick.label },
        pendingPick: pick,
    };
}
/** Takes the pending pick for a reply: the pick shown, or the last one shown when none is pending. */
export function dequeuePick(state) {
    const shown = state.pendingPick ?? state.lastPick;
    const { pendingPick: _taken, ...rest } = state;
    return { state: { ...rest, ...(shown ? { lastPick: shown } : {}) }, shown };
}
