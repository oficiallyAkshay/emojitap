#!/usr/bin/env node
/**
 * eval/score.mjs — re-scores eval/REPORT.md from committed files only
 * (eval/set.json, eval/results/picks.json, eval/results/verdicts.json,
 * eval/frozen.json). Deterministic: no network call, no model call.
 *
 * A null ("keep") pick never needed a judge call (see eval/judge.mjs): a
 * real emoji beats no emoji, and no-emoji vs. no-emoji is a tie. Everywhere
 * else, the two judged orders must agree on the same contestant to decide
 * it; disagreement (position bias) or an explicit "tie"/missing verdict
 * counts as a tie.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));

/** Which side ("left" | "right" | "tie" | "timeout") a single order-row's raw A/B winner names. */
export function sideWinner(row, left, right) {
  if (row.winner === "tie" || row.winner === "timeout") return row.winner;
  if (row.winner !== "A" && row.winner !== "B") {
    throw new Error(`verdict winner must be A, B or tie, got ${JSON.stringify(row.winner)}`);
  }
  const winningName = row.winner === "A" ? row.nameA : row.nameB;
  const leftPick = row.order === "straight" ? row.nameA : row.nameB;
  return winningName === leftPick ? left : right;
}

/**
 * Scores one contestant pair over every eval entry. `picks` and `verdicts`
 * are the parsed contents of eval/results/picks.json and verdicts.json.
 */
export function scoreComparison(left, right, entries, picks, verdicts) {
  const pickById = new Map(picks.map((p) => [p.id, p]));
  const comparison = `${left}_vs_${right}`;
  const rowsByEntry = new Map();
  for (const v of verdicts) {
    if (v.comparison !== comparison) continue;
    if (!rowsByEntry.has(v.entryId)) rowsByEntry.set(v.entryId, []);
    rowsByEntry.get(v.entryId).push(v);
  }

  let winsLeft = 0;
  let winsRight = 0;
  let ties = 0;
  let judgeTimeouts = 0;

  for (const entry of entries) {
    const p = pickById.get(entry.id);
    const a = p?.[left];
    const b = p?.[right];
    if (a == null && b == null) {
      ties += 1;
      continue;
    }
    if (a == null) {
      winsRight += 1;
      continue;
    }
    if (b == null) {
      winsLeft += 1;
      continue;
    }
    const rows = rowsByEntry.get(entry.id) ?? [];
    if (rows.length < 2) {
      judgeTimeouts += 1;
      continue;
    }
    const sides = rows.map((r) => sideWinner(r, left, right));
    if (sides.includes("timeout")) {
      judgeTimeouts += 1;
      continue;
    }
    const [s1, s2] = sides;
    if (s1 === s2 && s1 === left) winsLeft += 1;
    else if (s1 === s2 && s1 === right) winsRight += 1;
    else ties += 1; // disagreement (position bias) or an explicit tie
  }

  const decided = winsLeft + winsRight;
  return { left, right, winsLeft, winsRight, ties, judgeTimeouts, decided, total: entries.length };
}

/** Decider call-failure counts for one contestant, from picks.json's `<key>_reason` field. */
export function failureCounts(picks, key) {
  const counts = {};
  for (const p of picks) {
    const reason = p[`${key}_reason`];
    if (reason && reason !== "picked" && reason !== "chosen") counts[reason] = (counts[reason] ?? 0) + 1;
  }
  return counts;
}

/** emojitap-on-the-decider switches the baseline picker when it has decided at least one comparison and does not lose on balance. */
export function switchDecision(vsBaseline) {
  return vsBaseline.decided >= 1 && vsBaseline.winsLeft >= vsBaseline.winsRight;
}

function fmtRow(c) {
  return `| ${c.left} vs ${c.right} | ${c.winsLeft} | ${c.winsRight} | ${c.ties} | ${c.decided} | ${c.judgeTimeouts} | ${c.total} |`;
}

export function buildReport({ seed, frozen, vsBaseline, vsKeywords, picks, switches }) {
  return `# emojitap fun-pick eval

Question: are emojitap's fun picks on the decider at least as good as the baseline picker's picks?

Frozen inputs (sha256, see eval/frozen.json): set.json \`${frozen.sha256.set}\`, decider prompt \`${frozen.sha256.prompt}\`, vocab.json \`${frozen.sha256.vocab}\`. Set seed: ${seed} (eval/make-set.mjs). Earlier runs: eval/REPORT-run*.md.

## Results

| comparison | emojitap-decider wins | other wins | ties | decided | judge timeouts | total entries |
| --- | --- | --- | --- | --- | --- | --- |
${fmtRow(vsBaseline)}
${fmtRow(vsKeywords)}

A "tie" includes: both sides picked the same quality emoji, the two judged orders disagreed (position bias), and the entries where one or both contestants made no pick at all (never judged — see eval/judge.mjs).

## Decider call failures

Non-"picked"/"chosen" outcomes from eval/results/picks.json's reason fields (timeouts, errors, out-of-credit):

- baseline: ${JSON.stringify(failureCounts(picks, "baseline"))}
- emojitap-decider: ${JSON.stringify(failureCounts(picks, "emojitap_decider"))}
- keywords: ${JSON.stringify(failureCounts(picks, "keywords"))}

## Switch rule

emojitap-on-the-decider switches the baseline picker when it has decided at least one comparison against baseline and its wins are at least its losses.

Decided: ${vsBaseline.decided}, emojitap-decider wins: ${vsBaseline.winsLeft}, baseline wins: ${vsBaseline.winsRight}.

**Outcome: ${switches ? "SWITCH to emojitap-on-the-decider" : "DO NOT SWITCH — keep the baseline picker"}.**
`;
}

function main() {
  const { meta, entries } = readJson("eval/set.json");
  const { picks } = readJson("eval/results/picks.json");
  const { verdicts } = readJson("eval/results/verdicts.json");
  const frozen = readJson("eval/frozen.json");

  const vsBaseline = scoreComparison("emojitap_decider", "baseline", entries, picks, verdicts);
  const vsKeywords = scoreComparison("emojitap_decider", "keywords", entries, picks, verdicts);
  const switches = switchDecision(vsBaseline);

  const report = buildReport({ seed: meta.seed, frozen, vsBaseline, vsKeywords, picks, switches });
  writeFileSync(join(ROOT, "eval/REPORT.md"), report);
  process.stdout.write(`[${new Date().toISOString()}] wrote eval/REPORT.md (switch=${switches})\n`);
}

const isMainModule = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainModule) main();
