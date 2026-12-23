import assert from "node:assert/strict";
import { test } from "node:test";
import { callback, toReplace } from "../src/adapters/callback.ts";

test("callback wraps a plain function as an adapter", async () => {
  const calls: { ops: unknown; target: unknown }[] = [];
  const adapter = callback(async (ops, target: { id: number }) => {
    calls.push({ ops, target });
  });
  await adapter.apply({ add: ["eyes"], remove: [] }, { id: 1 });
  assert.deepEqual(calls, [{ ops: { add: ["eyes"], remove: [] }, target: { id: 1 } }]);
});

test("callback propagates rejection from the wrapped function", async () => {
  const adapter = callback(async () => {
    throw new Error("nope");
  });
  await assert.rejects(() => adapter.apply({ add: [], remove: [] }, {}), /nope/);
});

test("toReplace adds then removes, returning the final reaction", () => {
  assert.equal(toReplace({ add: ["rocket"], remove: [] }, []), "rocket");
  assert.equal(toReplace({ add: [], remove: ["rocket"] }, ["rocket"]), null);
  assert.equal(toReplace({ add: ["rocket"], remove: ["eyes"] }, ["eyes"]), "rocket");
});

test("toReplace is a no-op when the reaction is already current", () => {
  assert.equal(toReplace({ add: ["rocket"], remove: [] }, ["rocket"]), "rocket");
});

test("toReplace returns null when nothing remains", () => {
  assert.equal(toReplace({ add: [], remove: [] }, []), null);
  assert.equal(toReplace({ add: [], remove: ["rocket"] }, []), null);
});

// Enrich feature callback-adapter: any surface the package does not ship is reached through one function.
test("callback-adapter: a custom surface receives the add and remove operations unchanged", async () => {
  const seen: unknown[] = [];
  await callback(async (ops) => {
    seen.push(ops);
  }).apply({ add: ["rocket"], remove: ["eyes"] }, {});
  assert.deepEqual(seen, [{ add: ["rocket"], remove: ["eyes"] }]);
});
