import type { DecideRequest, DecideResult, Decider } from "../types.ts";
import { DECIDER_MAX_OPTIONS } from "./kinds.ts";
import { RUBRIC } from "./prompt.ts";

// Request/response shape confirmed two ways: against the live API on
// 2026-10-10 (see test/fixtures/decider/single-choice-*.json, captured from that
// call), and against @typesafe-ai/sdk v0.6.0's own types (SystemOneRequestPayload,
// ChoiceQuestion, SystemOneResult, ChoiceResponse). POST {baseURL}/v1/systemone,
// `Authorization: Bearer <key>`, body
// `{state, questions: {pick: {type:"choice", instructions, criteria}}, model}`,
// response `{model, answers: {pick: {type, choice, confidence, probabilities}}, usage}`.
const DEFAULT_BASE_URL = "https://api.typesafe.ai";

// The per-question option limit comes from data/kinds.json (a self-imposed batch size for the
// two-step subgroup fallback below, not a vendor-confirmed ceiling).
export { DECIDER_MAX_OPTIONS };

export interface DeciderConfig {
  apiKey?: string;
  baseURL?: string;
  model?: string;
  fetchImpl?: typeof fetch;
  subgroups?: Record<string, string>; // option name -> subgroup name, for the two-step pick
}

type CallFailure = "timeout" | "error" | "out_of_credit" | "rejected";
type Choice = { choice: string; probabilities: Record<string, number> };
type CallResult = ({ ok: true } & Choice) | { ok: false; reason: CallFailure };

// Keeps only the finite numbers of a response's probability map; anything else
// is treated as no ranking at all.
function numericEntries(value: unknown): Record<string, number> {
  if (typeof value !== "object" || value === null) return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, number] => Number.isFinite(entry[1])),
  );
}

function groupBySubgroup(options: string[], subgroups: Record<string, string>): Record<string, string[]> {
  const groups: Record<string, string[]> = {};
  for (const name of options) {
    const group = subgroups[name] ?? "other";
    if (!groups[group]) groups[group] = [];
    groups[group].push(name);
  }
  return groups;
}

const spaced = (name: string) => name.replace(/[-_]/g, " ");

// A subgroup's label alone ("objects", "computer") hides what it holds; naming
// every member lets the model judge a group by the things and actions in it.
function describeGroups(groups: Record<string, string[]>): Record<string, string> {
  const criteria: Record<string, string> = {};
  for (const [group, names] of Object.entries(groups)) {
    criteria[group] = `${spaced(group)}: ${names.map(spaced).join(", ")}`;
  }
  return criteria;
}

// The second call's label set: every subgroup the model gave any probability,
// most likely first (the chosen one if no probabilities came back), filled up
// to the option limit.
function shortlist(groups: Record<string, string[]>, pick: Choice, limit: number): string[] {
  const ranked = Object.entries(pick.probabilities)
    .filter(([group, p]) => p > 0 && Object.hasOwn(groups, group))
    .sort((a, b) => b[1] - a[1])
    .map(([group]) => group);
  const order = ranked.length > 0 ? ranked : [pick.choice];
  // keep is the model's way to say "none of these", so it stays whichever group is chosen.
  const hasKeep = Object.values(groups).some((names) => names.includes("keep"));
  const names = order.flatMap((group) => groups[group]).filter((name) => name !== "keep");
  return hasKeep ? [...names.slice(0, limit - 1), "keep"] : names.slice(0, limit);
}

export function decider(config: DeciderConfig = {}): Decider {
  const apiKey = config.apiKey;
  const baseURL = config.baseURL ?? DEFAULT_BASE_URL;
  const model = config.model; // left out of the request when unset, so the service picks its own
  const fetchImpl = config.fetchImpl ?? fetch;
  const subgroups = config.subgroups ?? {};

  async function callChoice(
    state: string,
    instructions: string,
    criteria: Record<string, string | null>,
    deadlineAt: number,
  ): Promise<CallResult> {
    const remainingMs = deadlineAt - Date.now();
    if (remainingMs <= 0) return { ok: false, reason: "timeout" };

    let res: Response;
    try {
      res = await fetchImpl(`${baseURL}/v1/systemone`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          state,
          questions: { pick: { type: "choice", instructions, criteria } },
          model,
        }),
        redirect: "manual", // a redirect would carry the body to another host
        signal: AbortSignal.timeout(remainingMs),
      });
    } catch (err) {
      if (err instanceof Error && err.name === "TimeoutError") return { ok: false, reason: "timeout" };
      return { ok: false, reason: "error" };
    }

    if (res.status === 402) return { ok: false, reason: "out_of_credit" };
    if (res.status === 401 || res.status === 403) return { ok: false, reason: "rejected" };
    if (res.status >= 300 && res.status < 400) return { ok: false, reason: "error" };
    if (!res.ok) return { ok: false, reason: "error" };

    try {
      const data = (await res.json()) as {
        answers?: { pick?: { choice?: unknown; probabilities?: unknown } };
      };
      const { choice, probabilities } = data.answers?.pick ?? {};
      if (typeof choice !== "string") return { ok: false, reason: "error" };
      return { ok: true, choice, probabilities: numericEntries(probabilities) };
    } catch (err) {
      if (err instanceof Error && err.name === "TimeoutError") return { ok: false, reason: "timeout" };
      return { ok: false, reason: "error" };
    }
  }

  async function decide(req: DecideRequest): Promise<DecideResult> {
    if (!apiKey) return { answer: "keep", reason: "error" };
    const deadlineAt = Date.now() + req.deadlineMs;

    let labels = req.options;
    if (labels.length > DECIDER_MAX_OPTIONS) {
      const groups = groupBySubgroup(labels, subgroups);
      const groupPick = await callChoice(
        req.context,
        `${RUBRIC} Pick the category holding that emoji.`,
        describeGroups(groups),
        deadlineAt,
      );
      if (!groupPick.ok) return { answer: "keep", reason: groupPick.reason };
      if (!Object.hasOwn(groups, groupPick.choice)) return { answer: "keep", reason: "invalid" };
      labels = shortlist(groups, groupPick, DECIDER_MAX_OPTIONS);
    }

    const criteria = Object.fromEntries(labels.map((label) => [label, null]));
    const final = await callChoice(req.context, RUBRIC, criteria, deadlineAt);
    if (!final.ok) return { answer: "keep", reason: final.reason };
    if (!req.options.includes(final.choice)) return { answer: "keep", reason: "invalid" };
    if (final.choice === "keep") return { answer: "keep", reason: "chosen" };
    return { answer: final.choice };
  }

  // Measured 2026-10-10 against the live API: 5 calls with a 210-option
  // criteria map (standing in for the real ~200-emoji vocabulary), latencies
  // [149, 124, 143, 180, 204]ms. The slowest of the 5, 204ms, rounded up to
  // the next second gives the default below.
  return { name: "decider", defaultDeadlineMs: 1000, decide };
}
