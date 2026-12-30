import assert from "node:assert/strict";
import { test } from "node:test";
import { applyWithResync } from "../src/adapters/rate-limit.ts";

test("applyWithResync skips the resync when the key is not marked", async () => {
  const needs = new Set<string>();
  let resynced = 0;
  await applyWithResync<void>({
    key: "k",
    needsResync: needs,
    resync: async () => {
      resynced++;
    },
    run: async () => {},
  });
  assert.equal(resynced, 0);
});

test("applyWithResync resyncs once, clears the mark and hands the result to run", async () => {
  const needs = new Set(["k"]);
  let seen: string[] | undefined;
  await applyWithResync<string[]>({
    key: "k",
    needsResync: needs,
    resync: async () => ["a"],
    run: async (_left, r) => {
      seen = r;
    },
  });
  assert.deepEqual(seen, ["a"]);
  assert.equal(needs.has("k"), false);
});

test("applyWithResync marks the key and rethrows when run fails", async () => {
  const needs = new Set<string>();
  await assert.rejects(
    applyWithResync<void>({
      key: "k",
      needsResync: needs,
      resync: async () => {},
      run: async () => {
        throw new Error("boom");
      },
    }),
    /boom/,
  );
  assert.equal(needs.has("k"), true);
});

test("applyWithResync shares one deadline: left() shrinks and starts at sendTimeoutMs", async () => {
  const needs = new Set<string>();
  let first = 0;
  await applyWithResync<void>({
    key: "k",
    needsResync: needs,
    sendTimeoutMs: 5000,
    resync: async () => {},
    run: async (left) => {
      first = left();
    },
  });
  assert.ok(first > 4000 && first <= 5000);
});
