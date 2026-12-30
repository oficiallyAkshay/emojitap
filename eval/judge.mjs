#!/usr/bin/env node
/**
 * eval/judge.mjs — blind pairwise judging of eval/results/picks.json via
 * Claude Opus (`cswap run 4`, subscription seat, no API key).
 *
 * A null ("keep") pick never needs a judge call: a depicted action always
 * beats showing nothing, and nothing vs. nothing is a tie by definition —
 * eval/score.mjs applies that rule directly from picks.json. The judge only
 * sees entries where both contestants produced a real emoji, with no
 * contestant label (blind), in both left/right orders (flip). The two orders
 * disagreeing, or either producing "tie", counts as a tie: a verdict that
 * flips with position is position bias, not a real preference.
 *
 * Budget: 2 comparisons x <=200 judged entries x 2 orders, batched 10 rows
 * per call (contract.md's eval brief).
 */
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const now = () => new Date().toISOString();
const log = (msg) => process.stdout.write(`[${now()}] ${msg}\n`);
const readJson = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));

export const RUBRIC =
  "The better emoji is the one a glance reads as the action being done; an emotion, a mood or an unrelated object loses; equal quality is a tie.";
const VERDICTS = new Set(["A", "B", "tie"]);
const ROWS_PER_CALL = 10;
// Judge calls in flight at once, matching eval/run-contestants.mjs's CONCURRENCY;
// run 1 made its 73 calls one at a time.
const JUDGE_CONCURRENCY = 8;
export const COMPARISONS = [
  ["emojitap_decider", "baseline"],
  ["emojitap_decider", "keywords"],
];

export function glyphFor(glyphs, name) {
  if (!name) return "(none)";
  return `${glyphs[name] ?? "?"} ${name}`;
}

/** One row per (comparison, entry with both sides non-null, order). */
export function buildRows(picks, comparisons) {
  const rows = [];
  let rowId = 0;
  for (const [left, right] of comparisons) {
    for (const p of picks) {
      const a = p[left];
      const b = p[right];
      if (!a || !b) continue; // score.mjs decides these without a judge call
      for (const order of ["straight", "flipped"]) {
        rowId += 1;
        const [nameA, nameB] = order === "straight" ? [a, b] : [b, a];
        rows.push({
          rowId,
          comparison: `${left}_vs_${right}`,
          entryId: p.id,
          order,
          text: p.text,
          nameA,
          nameB,
        });
      }
    }
  }
  return rows;
}

export function buildPrompt(glyphs, batch) {
  const lines = batch.map(
    (r, i) =>
      `${i + 1}. action: ${JSON.stringify(r.text)}; A = ${glyphFor(glyphs, r.nameA)}; B = ${glyphFor(glyphs, r.nameB)}`,
  );
  return [
    "You are judging emoji choices for an agent's step or task description.",
    `Rubric: ${RUBRIC}`,
    "",
    "Rows:",
    ...lines,
    "",
    'Reply with ONLY a strict JSON array, no prose, no markdown fences: one object per row, {"row":<number>,"winner":"A"|"B"|"tie"}.',
  ].join("\n");
}

export function parseVerdicts(raw, expected) {
  const match = raw.match(/\[[\s\S]*\]/);
  if (!match) throw new Error(`judge call returned no JSON array: ${raw.slice(0, 200)}`);
  const parsed = JSON.parse(match[0]);
  if (!Array.isArray(parsed) || parsed.length !== expected) {
    throw new Error(
      `judge returned ${Array.isArray(parsed) ? parsed.length : "non-array"} verdicts for ${expected} rows`,
    );
  }
  for (const v of parsed) {
    if (!v || typeof v !== "object" || !VERDICTS.has(v.winner)) {
      throw new Error(`judge returned a verdict that is not A, B or tie: ${JSON.stringify(v?.winner)}`);
    }
  }
  return parsed;
}

async function callJudge(glyphs, batch) {
  const prompt = buildPrompt(glyphs, batch);
  const child = promisify(execFile)("cswap", ["run", "4", "--", "-p", "--model", "opus", prompt], {
    encoding: "utf8",
    maxBuffer: 1024 * 1024,
    timeout: 60_000,
  });
  child.child.stdin?.end(); // the CLI waits on stdin otherwise
  const { stdout } = await child;
  return parseVerdicts(stdout, batch.length);
}

async function main() {
  const { picks } = readJson("eval/results/picks.json");
  const glyphs = readJson("data/glyphs.json").glyphs;

  const rows = buildRows(picks, COMPARISONS);
  log(
    `${rows.length} judge rows across ${COMPARISONS.length} comparisons (${Math.ceil(rows.length / ROWS_PER_CALL)} calls)`,
  );

  const batches = [];
  for (let i = 0; i < rows.length; i += ROWS_PER_CALL) batches.push(rows.slice(i, i + ROWS_PER_CALL));
  const callCount = batches.length;
  let done = 0;
  const judgeBatch = async (batch, index) => {
    let result;
    try {
      result = await callJudge(glyphs, batch);
    } catch (err) {
      log(`judge call ${index + 1} failed: ${err.message.split("\n")[0]}`);
      result = [];
    }
    done += 1;
    log(`judge call ${index + 1} done (${done}/${callCount})`);
    return batch.map((row, j) => ({
      ...row,
      winner: result.find((x) => x.row === j + 1)?.winner ?? "timeout",
    }));
  };

  const results = new Array(callCount);
  let next = 0;
  const worker = async () => {
    while (next < callCount) {
      const index = next++;
      results[index] = await judgeBatch(batches[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(JUDGE_CONCURRENCY, callCount) }, worker));
  const verdicts = results.flat();

  writeFileSync(
    join(ROOT, "eval/results/verdicts.json"),
    `${JSON.stringify(
      { meta: { generated: now(), rubric: RUBRIC, calls: callCount, rows: rows.length }, verdicts },
      null,
      2,
    )}\n`,
  );
  log(`wrote eval/results/verdicts.json (${verdicts.length} rows, ${callCount} calls)`);
}

const isMainModule = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainModule) {
  main().catch((err) => {
    process.stderr.write(`${err.stack ?? err}\n`);
    process.exitCode = 1;
  });
}
