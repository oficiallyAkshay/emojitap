#!/usr/bin/env node
/**
 * eval/run-contestants.mjs — generates eval/results/picks.json: for every
 * text in eval/set.json, the emoji name each contestant would show (or null
 * for a "keep"/no-pick outcome).
 *
 * Contestants:
 *   baseline      — an existing production picker, recorded on 2026-10-11;
 *                   its picks are replayed from the previously committed
 *                   eval/results/picks.json rather than recomputed, because
 *                   that picker's source isn't part of this repo and can't
 *                   run anywhere but its own machine. A fresh run of this
 *                   script therefore refreshes emojitap_decider and keywords
 *                   only, carrying each entry's recorded baseline forward
 *                   unchanged.
 *   emojitap_decider — src/deciders/decider.ts's decider(), fed data/vocab.json
 *                   through the same `funOptions(TERMINAL_SURFACE, vocab)`
 *                   call src/hook/cli.ts:115 makes, with data/subgroups.json
 *                   wired in as its two-step subgroup pick (vocab's 1,092
 *                   names clear decider.ts's 255-option cap on every entry).
 *   keywords      — src/deciders/keywords.ts's keywords() decider, configured
 *                   with data/keywords.json's name -> trigger-word table.
 *                   (src/hook/decider-select.ts's production wiring passes an
 *                   empty table today — see this PR's Orchestrator requests —
 *                   so this contestant shows what the decider can do once
 *                   that table is wired in, not today's literal default.)
 *
 * Needs DECIDER_API_KEY in the environment (contract.md section 5); never
 * printed or committed. Run with --experimental-strip-types (src/deciders/
 * decider.ts, src/deciders/keywords.ts, src/core.ts and src/hook/status.ts are
 * TypeScript, imported directly like the repo's own tests do).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { funOptions } from "../src/core.ts";
import { decider as makeDecider } from "../src/deciders/decider.ts";
import { keywords } from "../src/deciders/keywords.ts";
import { TERMINAL_SURFACE } from "../src/hook/status.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const now = () => new Date().toISOString();
const log = (msg) => process.stdout.write(`[${now()}] ${msg}\n`);
const readJson = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));

/** The recorded baseline pick for one entry, replayed from eval/results/picks.json. */
export function makeBaselineReplay(previousPicks) {
  const byId = new Map(previousPicks.map((p) => [p.id, { name: p.baseline, reason: p.baseline_reason }]));
  return (id) => byId.get(id) ?? { name: null, reason: "no-baseline-recorded" };
}

/** A emojitap Decider's pick for one eval entry, mirroring src/hook/cli.ts:118-126 exactly. */
export async function emojitapPick(decider, options, entry) {
  const result = await decider.decide({
    question: "Pick one emoji for this coding step.",
    options,
    context: entry.text,
    kind: entry.kind,
    deadlineMs: decider.defaultDeadlineMs,
  });
  if (result.answer === "keep") return { name: null, reason: result.reason ?? "chosen" };
  return { name: result.answer, reason: "picked" };
}

async function pool(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  let completed = 0;
  await new Promise((resolve, reject) => {
    const launch = () => {
      if (next >= items.length) return;
      const i = next;
      next += 1;
      worker(items[i], i)
        .then((r) => {
          results[i] = r;
          completed += 1;
          if (completed % 20 === 0 || completed === items.length) log(`picks: ${completed}/${items.length}`);
          if (next < items.length) launch();
          else if (completed === items.length) resolve();
        })
        .catch(reject);
    };
    for (let k = 0; k < Math.min(limit, items.length); k++) launch();
  });
  return results;
}

async function main() {
  const apiKey = process.env.DECIDER_API_KEY;
  if (!apiKey) throw new Error("DECIDER_API_KEY not set in the environment (contract.md section 5)");

  const { entries } = readJson("eval/set.json");
  const vocab = readJson("data/vocab.json").names;
  const subgroups = readJson("data/subgroups.json").subgroups;
  const keywordsTable = readJson("data/keywords.json").keywords;
  const previousPicks = readJson("eval/results/picks.json").picks;

  const baseOptions = funOptions(TERMINAL_SURFACE, vocab);
  log(`fun options: ${baseOptions.length} (TERMINAL_SURFACE, vocab.json)`);

  const baselinePick = makeBaselineReplay(previousPicks);
  const emojitapDeciderDecider = makeDecider({ apiKey, subgroups });
  const keywordsDecider = keywords({ keywords: keywordsTable });

  const CONCURRENCY = 8;
  log(`starting picks for ${entries.length} entries (concurrency ${CONCURRENCY})`);
  const picks = await pool(entries, CONCURRENCY, async (entry) => {
    const [emojitapDeciderResult, keywordsResult] = await Promise.all([
      emojitapPick(emojitapDeciderDecider, baseOptions, entry),
      emojitapPick(keywordsDecider, baseOptions, entry),
    ]);
    const baseline = baselinePick(entry.id);
    return {
      id: entry.id,
      text: entry.text,
      baseline: baseline.name,
      baseline_reason: baseline.reason,
      emojitap_decider: emojitapDeciderResult.name,
      emojitap_decider_reason: emojitapDeciderResult.reason,
      keywords: keywordsResult.name,
      keywords_reason: keywordsResult.reason,
    };
  });

  const outDir = join(ROOT, "eval/results");
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, "picks.json");
  writeFileSync(
    outPath,
    `${JSON.stringify({ meta: { generated: now(), concurrency: CONCURRENCY, total: picks.length }, picks }, null, 2)}\n`,
  );
  log(`wrote eval/results/picks.json (${picks.length} entries)`);
}

const isMainModule = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainModule) {
  main().catch((err) => {
    process.stderr.write(`${err.stack ?? err}\n`);
    process.exitCode = 1;
  });
}
