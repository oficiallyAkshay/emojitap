#!/usr/bin/env node
/**
 * eval/make-set.mjs — builds eval/set.json (200 step/task texts) and
 * eval/frozen.json (sha256 of the set, the decider prompt and the vocab),
 * entirely offline and seeded: re-running this file reproduces both files
 * byte-for-byte, and no model ever writes a text here.
 *
 * Three payload shapes, >=40 templates total:
 *
 *   "phrase" (82 templates, 0 blanks each) — step-level action phrases,
 *       committed below as COMMITTED_GENERIC_PHRASES, already genericized
 *       (no pronoun or named service ties them to any one production
 *       assistant). An optional EMOJITAP_PHRASE_SOURCE env var can point at
 *       a JSON file ({ "phrases": string[] }) to rebuild this category from
 *       a different step-phrase source instead; each phrase there is run
 *       through genericPhrase the same way.
 *   "errand" (15 templates, fill-in-the-blank) — overall-task descriptions,
 *       the shape a root-layer picker sees.
 *   "coding" (9 templates, fill-in-the-blank) — the exact string emojitap's
 *       coding-agent hook sends a decider: src/hook/cli.ts:122 builds
 *       `${step.tool} ${step.detail}` from src/hook/redact.ts's redactStep.
 *
 * `layer` on each entry ("step" | "errand") says which of the baseline
 * contestant's two instruction sets (per-step vs overall-task) was used when
 * its picks were recorded (eval/results/picks.json's "baseline" column, a
 * replayed fixture — see eval/run-contestants.mjs); emojitap's own deciders
 * treat every entry's `text` identically.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const now = () => new Date().toISOString();
const log = (msg) => process.stdout.write(`[${now()}] ${msg}\n`);

// A changed decider prompt is measured on a fresh set, so each run gets its own
// seed, recorded in its report: run 1 used 20261011, run 2 (rewritten rubric
// and ranked subgroups) uses 20261012.
const SEED = 20261012;
const TOTAL = 200;

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seededShuffle(items, rng) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Category "phrase": the committed, already-generic fallback phrase set.
// Deduplicated and sorted once here, so loading it needs no further rewrite.
// ---------------------------------------------------------------------------
const COMMITTED_GENERIC_PHRASES = [
  "adding an event to a calendar",
  "answering a box on a web page",
  "answering a calendar invite",
  "changing an event on a calendar",
  "checking a calendar",
  "checking a contact card",
  "checking a group in a shared expense tracker",
  "checking a set of calendars",
  "checking a shared expense tracker",
  "checking balances in a shared expense tracker",
  "checking groups in a shared expense tracker",
  "checking the state of a web page",
  "checking when someone is free",
  "checking whether it is signed in",
  "checking which logins are saved",
  "checking which web page is open",
  "clicking or typing on a web page",
  "closing a browser tab",
  "copying a file in a cloud drive",
  "downloading a file from a cloud drive",
  "downloading a file from a web page",
  "entering a sign-in code",
  "entering payment details",
  "fetching a web page",
  "filling in a form on a web page",
  "filling in a saved detail",
  "finding a tool to use",
  "keeping a browser tab open",
  "looking over a web page",
  "looking through a database in a shared workspace",
  "looking through contacts",
  "looking through saved logins",
  "looking through shared expenses",
  "looking through text message chats",
  "looking up a contact",
  "moving a file in a cloud drive",
  "opening a new browser tab",
  "opening a website",
  "reading a database in a shared workspace",
  "reading a file in a cloud drive",
  "reading a page in a shared workspace",
  "reading a saved detail",
  "reading a shared expense",
  "reading an email",
  "reading details off a web page",
  "reading its instructions",
  "reading messages with a contact",
  "reading text messages",
  "reading the errand ticket",
  "reading the errand ticket comments",
  "removing an event from a calendar",
  "renaming a file in a cloud drive",
  "reporting back to the user",
  "running a command",
  "saving a PDF to a cloud drive",
  "saving a file to a cloud drive",
  "saving a snapshot of a web page",
  "saving a web page as a PDF",
  "saving the new key",
  "saving the new login",
  "searching a cloud drive",
  "searching a shared workspace",
  "searching and navigating a web page",
  "searching email",
  "searching text messages",
  "searching the web",
  "sending an email",
  "sending an email that was approved",
  "sharing a file in a cloud drive",
  "signing in with a saved login",
  "skimming a web page",
  "sorting a list of contacts",
  "submitting a payment",
  "taking a picture of a web page",
  "tidying an inbox",
  "updating a contact card",
  "updating a contact's labels",
  "uploading a file to a web page",
  "waiting for a sign-in code",
  "waiting for someone's go-ahead",
  "working through several steps on a web page",
  "writing an email draft",
];

// Rewrites for a pronoun or named service in a phrase loaded from
// EMOJITAP_PHRASE_SOURCE. A phrase not listed here already carries neither,
// including everything in COMMITTED_GENERIC_PHRASES above (genericPhrase is
// a pass-through for it).
const GENERIC_REWRITE = new Map([
  ["tidying his inbox", "tidying an inbox"],
  ["sending an email he approved", "sending an email that was approved"],
  ["checking his calendars", "checking a set of calendars"],
  ["checking his calendar", "checking a calendar"],
  ["checking when he is free", "checking when someone is free"],
  ["adding an event to his calendar", "adding an event to a calendar"],
  ["changing an event on his calendar", "changing an event on a calendar"],
  ["removing an event from his calendar", "removing an event from a calendar"],
  ["updating his contact card", "updating a contact card"],
  ["updating his contact labels", "updating a contact's labels"],
  ["reading his saved details", "reading a saved detail"],
  ["checking his contact card", "checking a contact card"],
  ["sorting his contacts", "sorting a list of contacts"],
  ["waiting for his go-ahead", "waiting for someone's go-ahead"],
  ["searching Google Drive", "searching a cloud drive"],
  ["reading a Google Drive file", "reading a file in a cloud drive"],
  ["saving a PDF to Google Drive", "saving a PDF to a cloud drive"],
  ["saving a file to Google Drive", "saving a file to a cloud drive"],
  ["moving a file in Google Drive", "moving a file in a cloud drive"],
  ["renaming a file in Google Drive", "renaming a file in a cloud drive"],
  ["sharing a file in Google Drive", "sharing a file in a cloud drive"],
  ["copying a file in Google Drive", "copying a file in a cloud drive"],
  ["downloading a file from Google Drive", "downloading a file from a cloud drive"],
  ["searching Notion", "searching a shared workspace"],
  ["reading a Notion page", "reading a page in a shared workspace"],
  ["reading a Notion database", "reading a database in a shared workspace"],
  ["looking through a Notion database", "looking through a database in a shared workspace"],
  ["checking Splitwise", "checking a shared expense tracker"],
  ["checking Splitwise balances", "checking balances in a shared expense tracker"],
  ["checking Splitwise groups", "checking groups in a shared expense tracker"],
  ["checking a Splitwise group", "checking a group in a shared expense tracker"],
  ["looking through Splitwise expenses", "looking through shared expenses"],
  ["reading a Splitwise expense", "reading a shared expense"],
]);

export function genericPhrase(phrase) {
  return GENERIC_REWRITE.get(phrase) ?? phrase;
}

const PHRASE_SOURCE_ENV = "EMOJITAP_PHRASE_SOURCE";

export function buildPhraseTexts() {
  const sourcePath = process.env[PHRASE_SOURCE_ENV];
  const rawPhrases = sourcePath
    ? JSON.parse(readFileSync(sourcePath, "utf8")).phrases
    : COMMITTED_GENERIC_PHRASES;
  return [...new Set(rawPhrases.map(genericPhrase))].sort();
}

// ---------------------------------------------------------------------------
// Category "errand": overall-task description templates x fillers.
// ---------------------------------------------------------------------------
const ERRAND_TEMPLATES = [
  [
    "looking up {}",
    [
      "a travel record",
      "a past order",
      "an old invoice",
      "a saved password",
      "a flight confirmation",
      "a hotel booking",
      "a warranty",
      "a prior conversation",
    ],
  ],
  [
    "booking {}",
    [
      "a flight",
      "a hotel room",
      "a rental car",
      "a train ticket",
      "a dinner reservation",
      "a ride",
      "an appointment slot",
    ],
  ],
  [
    "ordering {}",
    ["groceries", "a replacement part", "office supplies", "a gift", "dinner", "a new charger"],
  ],
  [
    "answering {}",
    ["a question", "a support ticket", "a customer email", "a survey", "an interview request"],
  ],
  ["planning {}", ["a trip", "a birthday party", "a team offsite", "a weekend getaway", "a product launch"]],
  [
    "comparing {}",
    [
      "two flight options",
      "several hotel listings",
      "a few insurance plans",
      "competing price quotes",
      "two job offers",
    ],
  ],
  ["paying {}", ["a utility bill", "a credit card balance", "a subscription renewal", "an invoice", "rent"]],
  [
    "researching {}",
    ["a new laptop", "a vacation destination", "a tax question", "a medical symptom", "a legal term"],
  ],
  [
    "drafting {}",
    ["a cover letter", "a resignation letter", "a project proposal", "a thank-you note", "a press release"],
  ],
  [
    "scheduling {}",
    ["a dentist visit", "a doctor's appointment", "a haircut", "a car service", "a video call"],
  ],
  ["tracking {}", ["a package delivery", "a refund", "a reimbursement", "a flight status", "an order"]],
  [
    "renewing {}",
    ["a passport", "a driver's license", "a magazine subscription", "a gym membership", "a domain name"],
  ],
  ["cancelling {}", ["a subscription", "a reservation", "an order", "a meeting", "a flight"]],
  ["negotiating {}", ["a salary offer", "a lease renewal", "a vendor contract", "a car price"]],
  [
    "organizing {}",
    ["a photo library", "a recipe collection", "a reading list", "a music playlist", "a file archive"],
  ],
];

export function buildErrandCombos() {
  const combos = [];
  for (const [template, fillers] of ERRAND_TEMPLATES) {
    for (const filler of fillers) combos.push(template.replace("{}", filler));
  }
  return combos;
}

// ---------------------------------------------------------------------------
// Category "coding": tool + detail, exactly as src/hook/cli.ts:122 builds it
// (`${step.tool} ${step.detail}`) from src/hook/redact.ts's redactStep.
// ---------------------------------------------------------------------------
const FILE_EXTENSIONS = ["ts", "py", "json", "md", "yaml", "go", "rs", "sh", "no-extension", "secret-file"];
const SHELL_PROGRAMS = [
  "npm",
  "git",
  "pytest",
  "python3",
  "node",
  "uv",
  "cargo",
  "make",
  "curl",
  "rm",
  "docker",
  "ruff",
];
// MCP tool names (already stripped of their mcp__server__ prefix, as redactToolName does).
const MCP_TOOLS = [
  "create_issue",
  "list_comments",
  "search_emails",
  "drive_search",
  "get_issue",
  "send_email",
  "list_events",
  "sw_list_expenses",
  "read_query",
  "stagehand_navigate",
  "update_issue",
  "list_pulls",
  "search_repos",
  "get_weather",
];

export function buildCodingCombos() {
  const combos = [];
  for (const ext of FILE_EXTENSIONS) {
    combos.push({ text: `Read ${ext}`, kind: "read" });
    combos.push({ text: `Edit ${ext}`, kind: "edit" });
    combos.push({ text: `Write ${ext}`, kind: "write" });
  }
  for (const program of SHELL_PROGRAMS) combos.push({ text: `Bash ${program}`, kind: `shell:${program}` });
  combos.push({ text: "Grep content", kind: "search" });
  combos.push({ text: "Glob path-pattern", kind: "search" });
  combos.push({ text: "WebFetch step", kind: "web" });
  combos.push({ text: "WebSearch step", kind: "web" });
  for (const tool of MCP_TOOLS) combos.push({ text: `${tool} step`, kind: "think" });
  return combos;
}

export const TEMPLATE_COUNT = buildPhraseTexts().length + ERRAND_TEMPLATES.length + 9;

/** Deterministically assembles the 200-entry eval set. Pure — same input, same output, always. */
export function buildSet() {
  const rng = mulberry32(SEED);

  const phraseTexts = buildPhraseTexts();
  const phraseEntries = phraseTexts.map((text) => ({ category: "phrase", layer: "step", text }));

  const remaining = TOTAL - phraseEntries.length;
  if (remaining < 0) {
    throw new Error(
      `category "phrase" alone produced ${phraseEntries.length} texts, over the ${TOTAL} target`,
    );
  }
  const errandCount = Math.ceil(remaining / 2);
  const codingCount = remaining - errandCount;

  const errandCombos = buildErrandCombos();
  const codingCombos = buildCodingCombos();
  if (errandCount > errandCombos.length) {
    throw new Error(
      `need ${errandCount} errand texts, only ${errandCombos.length} templates x fillers available`,
    );
  }
  if (codingCount > codingCombos.length) {
    throw new Error(
      `need ${codingCount} coding texts, only ${codingCombos.length} templates x fillers available`,
    );
  }

  const errandEntries = seededShuffle(errandCombos, rng)
    .slice(0, errandCount)
    .sort()
    .map((text) => ({ category: "errand", layer: "errand", text }));
  const codingEntries = seededShuffle(codingCombos, rng)
    .slice(0, codingCount)
    .sort((a, b) => a.text.localeCompare(b.text))
    .map((c) => ({ category: "coding", layer: "step", text: c.text, kind: c.kind }));

  const entries = [...phraseEntries, ...errandEntries, ...codingEntries].map((e, i) => ({ id: i + 1, ...e }));

  if (entries.length !== TOTAL) throw new Error(`built ${entries.length} entries, expected ${TOTAL}`);
  const texts = new Set(entries.map((e) => e.text));
  if (texts.size !== TOTAL) throw new Error(`built ${TOTAL} entries but only ${texts.size} distinct texts`);

  return {
    entries,
    counts: { phrase: phraseEntries.length, errand: errandEntries.length, coding: codingEntries.length },
  };
}

function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function main() {
  const { entries, counts } = buildSet();
  log(
    `built ${entries.length} entries (phrase ${counts.phrase}, errand ${counts.errand}, coding ${counts.coding})`,
  );
  log(`template count: ${TEMPLATE_COUNT} (>= 40 required)`);

  const setPath = join(ROOT, "eval/set.json");
  mkdirSync(dirname(setPath), { recursive: true });
  writeFileSync(
    setPath,
    `${JSON.stringify(
      {
        meta: {
          seed: SEED,
          total: TOTAL,
          templateCount: TEMPLATE_COUNT,
          counts,
          source:
            "Deterministic (mulberry32, seed " +
            SEED +
            "); no model wrote any text. See eval/make-set.mjs for the three category sources.",
        },
        entries,
      },
      null,
      2,
    )}\n`,
  );
  log("wrote eval/set.json");

  const frozenPath = join(ROOT, "eval/frozen.json");
  const sha256 = {
    set: sha256File(setPath),
    prompt: sha256File(join(ROOT, "src/deciders/prompt.ts")),
    vocab: sha256File(join(ROOT, "data/vocab.json")),
  };
  writeFileSync(
    frozenPath,
    `${JSON.stringify(
      {
        frozenAt: now(),
        description: "sha256 of the eval set, the decider prompt and the vocab this eval was run against.",
        sha256,
      },
      null,
      2,
    )}\n`,
  );
  log(
    `wrote eval/frozen.json (set=${sha256.set.slice(0, 12)} prompt=${sha256.prompt.slice(0, 12)} vocab=${sha256.vocab.slice(0, 12)})`,
  );
}

const isMainModule = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainModule) main();
