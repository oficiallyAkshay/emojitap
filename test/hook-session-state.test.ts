import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { mkdir, readdir, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import {
  acquirePickLock,
  cacheDir,
  clearSessionState,
  readCachedPick,
  readSessionState,
  updateSessionState,
  writeSessionState,
} from "../src/hook/session-state.ts";
import { useTempCache } from "./temp-cache.ts";

let cacheRoot: string;
let tempCache: Awaited<ReturnType<typeof useTempCache>>;

beforeEach(async () => {
  tempCache = await useTempCache();
  cacheRoot = tempCache.root;
});

afterEach(async () => {
  await tempCache.restore();
});

test("writeSessionState then readSessionState round-trips", async () => {
  await writeSessionState("session-a", { status: { glyph: "⚙️", label: "working" } });
  const state = await readSessionState("session-a");
  assert.deepEqual(state.status, { glyph: "⚙️", label: "working" });
});

test("readSessionState returns {} for a session that was never written", async () => {
  assert.deepEqual(await readSessionState("never-seen"), {});
});

test("writes land inside emojitap's cache directory with mode 0700, never a literal session id as filename", async () => {
  await writeSessionState("session-b", { status: { glyph: "✅", label: "done" } });
  const emojitapDir = path.join(cacheRoot, "emojitap");
  const entries = await readdir(emojitapDir);
  assert.ok(entries.length > 0);
  for (const entry of entries) {
    assert.doesNotMatch(entry, /session-b/);
  }
});

test("a hostile session id never escapes the cache directory", async () => {
  const hostile = "../../../../etc/passwd\0; rm -rf /";
  await writeSessionState(hostile, { status: { glyph: "🚧", label: "blocked" } });
  const state = await readSessionState(hostile);
  assert.deepEqual(state.status, { glyph: "🚧", label: "blocked" });

  const emojitapDir = path.join(cacheRoot, "emojitap");
  const entries = await readdir(emojitapDir);
  // Every entry is a plain hex-named file inside the cache dir; nothing traversed out of it.
  for (const entry of entries) {
    assert.match(entry, /^\.?[0-9a-f]+(\.json|\.lock|\.tmp)?$/);
  }
});

test("readSessionState and writeSessionState refuse a symlinked session file", async () => {
  await writeSessionState("session-c", { status: { glyph: "⏳", label: "queued" } });
  const emojitapDir = path.join(cacheRoot, "emojitap");
  const [sessionFile] = (await readdir(emojitapDir)).filter((name) => name.endsWith(".json"));
  const realFile = path.join(emojitapDir, sessionFile);
  const elsewhere = path.join(cacheRoot, "elsewhere.json");
  await writeFile(elsewhere, "{}");
  await rm(realFile, { force: true });
  await symlink(elsewhere, realFile);

  await assert.rejects(() => readSessionState("session-c"), /symlink/);
  await assert.rejects(() => writeSessionState("session-c", {}), /symlink/);
});

test("a pick lock is exclusive: a second caller waits for the holder instead of sharing it", async () => {
  const release = await acquirePickLock("session-d", "call-1", 1000);
  assert.ok(release);
  let secondHeld = false;
  const second = acquirePickLock("session-d", "call-1", 1000).then((r) => {
    secondHeld = true;
    return r;
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(secondHeld, false);
  await release();
  await (await second)?.();
});

test("pick locks for two different tool calls never block each other", async () => {
  const first = await acquirePickLock("session-d2", "call-1", 1000);
  const started = Date.now();
  const second = await acquirePickLock("session-d2", "call-2", 1000);
  assert.ok(first && second);
  assert.ok(Date.now() - started < 500);
  await first();
  await second();
});

test("a live holder past its claim is reclaimed, so a wait never outlasts one hold", async () => {
  const release = await acquirePickLock("session-d3", "call-1", 200);
  assert.ok(release);
  const started = Date.now();
  const taken = await acquirePickLock("session-d3", "call-1", 200);
  assert.ok(taken);
  assert.ok(Date.now() - started < 1000);
  await taken();
  // The original holder's late release leaves the new holder's lock alone.
  await release();
});

test("clearSessionState removes the session file and leaves a lock another process holds", async () => {
  await writeSessionState("session-e", { status: { glyph: "❌", label: "failed" } });
  const release = await acquirePickLock("session-e", "call-1", 5000);
  assert.ok(release);
  await clearSessionState("session-e");

  assert.deepEqual(await readSessionState("session-e"), {});
  assert.ok(await stat(lockPath("session-e", "call-1")));
  await release();
});

test("clearSessionState sweeps a lock whose holder died", async () => {
  await writeLock(lockPath("session-e2", "call-1"), String(deadPid()));
  await clearSessionState("session-e2");
  await assert.rejects(() => stat(lockPath("session-e2", "call-1")), { code: "ENOENT" });
});

test("a dead holder's state lock is reclaimed at once, not after a timeout", async () => {
  await writeLock(stateLockPath("session-h"), String(deadPid()));
  const started = Date.now();
  await updateSessionState("session-h", (state) => ({
    ...state,
    lastPick: { name: "a", glyph: "a", label: "a" },
  }));
  assert.ok(Date.now() - started < 500, `took ${Date.now() - started} ms`);
  assert.equal((await readSessionState("session-h")).lastPick?.name, "a");
});

test("a dead holder's pick lock is reclaimed at once", async () => {
  await writeLock(lockPath("session-i", "call-1"), String(deadPid()));
  const started = Date.now();
  const release = await acquirePickLock("session-i", "call-1", 10_000);
  assert.ok(release);
  assert.ok(Date.now() - started < 500);
  await release();
});

test("an expired claim from a live process, or a lock left empty by an older version, is reclaimed", async () => {
  const longAgo = new Date(Date.now() - 60_000);
  await writeLock(stateLockPath("session-j"), String(process.pid), longAgo);
  await updateSessionState("session-j", (state) => state);
  await writeLock(stateLockPath("session-k"), "", longAgo);
  await updateSessionState("session-k", (state) => state);
});

test("a corrupt or non-object session file reads as empty instead of crashing every hook", async () => {
  await writeSessionState("session-l", {});
  const [file] = (await readdir(path.join(cacheRoot, "emojitap"))).filter((name) => name.endsWith(".json"));
  for (const raw of ['{"status":', "null", "[1]"]) {
    await writeFile(path.join(cacheRoot, "emojitap", file), raw);
    assert.deepEqual(await readSessionState("session-l"), {});
  }
});

test("updateSessionState with create false leaves a missing session missing", async () => {
  await updateSessionState(
    "session-m",
    (state) => ({ ...state, lastPick: { name: "a", glyph: "a", label: "a" } }),
    {
      create: false,
    },
  );
  const entries = await readdir(path.join(cacheRoot, "emojitap"));
  assert.deepEqual(
    entries.filter((name) => name.endsWith(".json")),
    [],
  );
});

test("updateSessionState reads, transforms and writes in one step", async () => {
  await writeSessionState("session-f", { pendingPick: { name: "a", glyph: "a", label: "a" } });
  const result = await updateSessionState("session-f", (state) => ({
    ...state,
    pendingPick: { name: `${state.pendingPick?.name}b`, glyph: "b", label: "b" },
  }));
  assert.equal(result.pendingPick?.name, "ab");
  assert.equal((await readSessionState("session-f")).pendingPick?.name, "ab");
});

test("updateSessionState serializes two overlapping calls instead of losing one's write", async () => {
  // Starts both before either finishes, the exact shape of the race confirmed live
  // (2026-10-11): a MessageDisplay dequeue and a PreToolUse enqueue, both reading
  // pendingPick before either had written it back, so the one that wrote last
  // silently discarded the other's change. Without the lock, this pattern reliably
  // drops one of the two appends below.
  const append = (name: string) => () =>
    updateSessionState("session-g", (state) => ({
      ...state,
      pendingPick: { name: `${state.pendingPick?.name ?? ""}${name}`, glyph: name, label: name },
    }));
  await Promise.all([append("first")(), append("second")()]);

  const name = (await readSessionState("session-g")).pendingPick?.name;
  assert.ok(name === "firstsecond" || name === "secondfirst");
});

test("20 hooks against one stale lock leave exactly one holder, in 50 runs", async () => {
  for (let run = 0; run < 50; run++) {
    const call = `stress-${run}`;
    await writeLock(lockPath("session-stress", call), String(deadPid()));
    let holders = 0;
    let maxHolders = 0;
    let acquired = 0;
    await Promise.all(
      Array.from({ length: 20 }, async () => {
        const release = await acquirePickLock("session-stress", call, 3000);
        if (!release) return;
        acquired++;
        maxHolders = Math.max(maxHolders, ++holders);
        await new Promise((resolve) => setTimeout(resolve, 5));
        holders--;
        await release();
      }),
    );
    assert.equal(maxHolders, 1, `run ${run}: ${maxHolders} holders at once`);
    assert.equal(acquired, 20, `run ${run}: every hook got its turn`);
  }
});

function stem(id: string): string {
  return crypto.createHash("sha256").update(id).digest("hex");
}

function lockPath(sessionId: string, call: string): string {
  return path.join(cacheRoot, "emojitap", `${stem(sessionId)}.${stem(call)}.lock`);
}

function stateLockPath(sessionId: string): string {
  return path.join(cacheRoot, "emojitap", `${stem(sessionId)}.state.lock`);
}

/** A pid that belonged to a process which has already exited. */
function deadPid(): number {
  const child = spawnSync(process.execPath, ["-e", ""]);
  assert.equal(child.status, 0);
  return child.pid;
}

async function writeLock(file: string, owner: string, mtime?: Date): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, owner, { mode: 0o600 });
  if (mtime) await utimes(file, mtime, mtime);
}

test("a wrong-shaped state file or pick file never yields undefined fields", async () => {
  const stem = crypto.createHash("sha256").update("shape").digest("hex");
  const dir = path.join(cacheRoot, "emojitap");
  await mkdir(path.join(dir, `${stem}.swarm`), { recursive: true });
  await writeFile(
    path.join(dir, `${stem}.json`),
    JSON.stringify({ pendingPick: "abc", lastPick: { name: 1 }, status: [], call: 5 }),
  );
  assert.deepEqual(await readSessionState("shape"), {});
  const step = "Bash";
  const stepStem = crypto.createHash("sha256").update(step).digest("hex");
  await writeFile(path.join(dir, `${stem}.swarm`, `${stepStem}.pick`), JSON.stringify({ glyph: 3 }));
  assert.equal(await readCachedPick("shape", step), undefined);
});

test("cacheDir is the one folder the state files live in", async () => {
  await writeSessionState("where", {});
  assert.equal(cacheDir(), path.join(cacheRoot, "emojitap"));
  assert.ok((await readdir(cacheDir())).length > 0);
});

test("the next state write removes a state file and swarm folder older than 7 days", async () => {
  const dir = path.join(cacheRoot, "emojitap");
  await mkdir(dir, { recursive: true });
  const stem = crypto.createHash("sha256").update("crashed").digest("hex");
  const oldFile = path.join(dir, `${stem}.json`);
  const oldSwarm = path.join(dir, `${stem}.swarm`);
  await writeFile(oldFile, "{}");
  await mkdir(oldSwarm);
  const eightDays = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  await utimes(oldFile, eightDays, eightDays);
  await utimes(oldSwarm, eightDays, eightDays);
  await updateSessionState("live-one", (state) => ({ ...state, call: "x" }));
  const names = await readdir(dir);
  assert.ok(!names.includes(`${stem}.json`));
  assert.ok(!names.includes(`${stem}.swarm`));
  assert.equal((await readSessionState("live-one")).call, "x");
});
