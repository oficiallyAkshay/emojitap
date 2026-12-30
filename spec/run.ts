// Node runner for the shared conformance suite in spec/cases/*.json. Loads src/core.ts
// directly (the TypeScript reference, not dist/) and checks every case's recorded "expect"
// against a live call. spec/run.py runs the same cases against python/emojitap.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FunOpsOptions, FunOptionsOptions, StatusOpsOptions } from "../src/core.ts";
import { funOps, funOptions, parseSurface, react, statusOps } from "../src/core.ts";
import { keywords } from "../src/deciders/keywords.ts";
import type { Decider, State, Surface } from "../src/types.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const casesDir = join(root, "spec", "cases");

interface StubResult {
  answer: string;
  reason?: "timeout" | "error" | "out_of_credit" | "invalid" | "chosen";
}

interface Case {
  name: string;
  fn: "statusOps" | "funOps" | "funOptions" | "react";
  args: Record<string, unknown>;
  decider: StubResult | "keywords" | null;
  expectCalls?: number;
  expectError?: string;
  expect?: unknown;
}

function loadSurface(ref: unknown): Surface {
  if (typeof ref === "string") {
    return parseSurface(JSON.parse(readFileSync(join(root, "data", "surfaces", `${ref}.json`), "utf8")));
  }
  return parseSurface(ref);
}

let deciderCalls = 0;

function stubDecider(result: StubResult): Decider {
  return {
    name: "stub",
    limit: Number.POSITIVE_INFINITY,
    defaultDeadlineMs: 0,
    decide: async () => {
      deciderCalls++;
      return result;
    },
  };
}

// The real keywords decider, default kinds table, no text keywords: used by "decider":
// "keywords" fixtures so kind -> emoji resolution is pinned against the live decider
// instead of a stub that would hide drift between the two languages' kind tables.
const realKeywordsDecider = keywords({ keywords: {} });

async function run(c: Case): Promise<unknown> {
  switch (c.fn) {
    case "statusOps": {
      const surface = loadSurface(c.args.surface);
      return statusOps(
        c.args.state as State,
        c.args.current as string[],
        surface,
        c.args.opts as StatusOpsOptions,
      );
    }
    case "funOps": {
      const surface = loadSurface(c.args.surface);
      return funOps(
        c.args.pick as string | null,
        c.args.current as string[],
        surface,
        c.args.opts as FunOpsOptions,
      );
    }
    case "funOptions": {
      const surface = loadSurface(c.args.surface);
      return funOptions(surface, c.args.vocab as string[], c.args.opts as FunOptionsOptions);
    }
    case "react": {
      const cfg = c.args.cfg as Record<string, unknown>;
      const surface = loadSurface(cfg.surface);
      const liveCfg = { ...cfg, surface };
      if (c.decider === "keywords") {
        const table = c.args.keywords as Record<string, string[]> | undefined;
        liveCfg.decider = table ? keywords({ keywords: table }) : realKeywordsDecider;
      }
      else if (c.decider !== null) liveCfg.decider = stubDecider(c.decider);
      return react(
        c.args.event as Parameters<typeof react>[0],
        c.args.current as string[],
        liveCfg as Parameters<typeof react>[2],
      );
    }
  }
}

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

async function main(): Promise<number> {
  const files = readdirSync(casesDir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  let failed = 0;
  for (const file of files) {
    const c = JSON.parse(readFileSync(join(casesDir, file), "utf8")) as Case;
    deciderCalls = 0;
    let actual: unknown;
    let error: string | undefined;
    try {
      actual = await run(c);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    if (c.expectError !== undefined) {
      if (error === c.expectError) {
        console.log(`ok   ${c.name}`);
      } else {
        failed++;
        console.log(`FAIL ${c.name}`);
        console.log(`  expect error: ${c.expectError}`);
        console.log(`  actual: ${error ?? JSON.stringify(actual)}`);
      }
    } else if (error !== undefined) {
      failed++;
      console.log(`FAIL ${c.name}`);
      console.log(`  unexpected error: ${error}`);
    } else if (c.expectCalls !== undefined && deciderCalls !== c.expectCalls) {
      failed++;
      console.log(`FAIL ${c.name}`);
      console.log(`  expect decider calls: ${c.expectCalls}`);
      console.log(`  actual decider calls: ${deciderCalls}`);
    } else if (deepEqual(actual, c.expect)) {
      console.log(`ok   ${c.name}`);
    } else {
      failed++;
      console.log(`FAIL ${c.name}`);
      console.log(`  expect: ${JSON.stringify(c.expect)}`);
      console.log(`  actual: ${JSON.stringify(actual)}`);
    }
  }
  console.log(`${files.length - failed}/${files.length} passed`);
  return failed;
}

const failed = await main();
process.exit(failed > 0 ? 1 : 0);
