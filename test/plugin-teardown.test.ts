import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import amp from "../plugins/amp/emojitap.ts";
import { setup } from "../plugins/opencode/setup.ts";
import { useEmojitapOnPath } from "./teardown-shim.ts";
import { useTempCache } from "./temp-cache.ts";

let cache: Awaited<ReturnType<typeof useTempCache>>;
let restorePath: () => void;

beforeEach(async () => {
  cache = await useTempCache("emojitap-teardown-");
  restorePath = await useEmojitapOnPath(path.join(cache.root, "bin"));
});

afterEach(async () => {
  restorePath();
  await cache.restore();
});

async function files(): Promise<string[]> {
  const out: string[] = [];
  for (const dir of ["emojitap"]) {
    const found = await readdir(path.join(cache.root, dir)).catch(() => []);
    out.push(...found);
  }
  return out;
}

test("OpenCode's dispose callback clears the recorded session and the latest file", async () => {
  const hooks: ((e: Record<string, unknown>) => unknown)[] = [];
  const ctx = {
    session: {
      hook: async (_n: string, h: (e: Record<string, unknown>) => unknown) => (
        hooks.push(h), { dispose: async () => {} }
      ),
    },
    tool: {
      hook: async (_n: string, h: (e: Record<string, unknown>) => unknown) => (
        hooks.push(h), { dispose: async () => {} }
      ),
    },
  };
  const dispose = await setup(ctx);
  await hooks[0]({ sessionID: "oc-1" });
  assert.equal((await files()).length, 2);
  await dispose();
  assert.deepEqual(await files(), []);
});

test("Amp's exit handler clears the recorded thread's session file", async () => {
  const before = new Set(process.listeners("exit"));
  const handlers = new Map<string, (e: Record<string, unknown>) => unknown>();
  const amp$ = async (_strings: TemplateStringsArray, ...values: unknown[]) => {
    const event = String(values[0]);
    const out = execFileSync("emojitap", ["hook", "amp"], { env: { ...process.env, EMOJITAP_EVENT: event } });
    return { exitCode: 0, stdout: out.toString(), stderr: "" };
  };
  const fake = {
    createStatusItem: () => ({ update: () => {} }),
    on: (name: string, h: (e: Record<string, unknown>) => unknown) => handlers.set(name, h),
    $: amp$,
  };
  // biome-ignore lint/suspicious/noExplicitAny: a structural stand-in for the real PluginAPI type
  amp(fake as any);
  handlers.get("agent.end")?.({ thread: { id: "t-1" }, status: "done" });
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal((await files()).length, 2);
  const added = process.listeners("exit").filter((l) => !before.has(l));
  assert.equal(added.length, 1);
  added[0]("exit" as never);
  for (const l of added) process.removeListener("exit", l);
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.removeAllListeners(sig);
  assert.deepEqual(await files(), []);
});
