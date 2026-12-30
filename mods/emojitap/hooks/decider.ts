// Asks the decider for a step's emoji over the host's network, so the pick works where the mod
// cannot run the library's command (the desktop app). A copy of src/deciders/decider.ts's
// request and two-step subgroup pick; test/mod.test.ts fails the build when the two send
// different requests or read an answer differently.

import { DEADLINE_MS, MAX_OPTIONS, RUBRIC } from "./constants.ts";
import type { PermanentFailure } from "./notice.ts";
import { OPTIONS } from "./vocab.ts";

type Http = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ status: number; ok: boolean; text: string }>;
/** Why a model call gave no pick: the library's reasons, for a caller that wants to show the cause. */
export type FaultReason = PermanentFailure | "timeout" | "error" | "invalid";
type Choice = { choice: string; probabilities: Record<string, number> };

const ENDPOINT = "https://api.typesafe.ai/v1/systemone";

const GLYPHS = new Map(OPTIONS.map(([name, glyph]) => [name, glyph]));
// Subgroup -> its option names, in option order (the engine's ES2023 has no Map.groupBy).
const GROUPS = new Map<string, string[]>();
for (const [name, , subgroup] of OPTIONS) GROUPS.set(subgroup, [...(GROUPS.get(subgroup) ?? []), name]);
const spaced = (name: string) => name.replace(/[-_]/g, " ");
// Each group named with its members, so the model judges a group by what it holds.
const GROUP_CRITERIA = Object.fromEntries(
  [...GROUPS].map(([group, names]) => [group, `${spaced(group)}: ${names.map(spaced).join(", ")}`]),
);

/** The decider's emoji for a step's redacted text, or null when it answers with an error or outside the options. */
export async function deciderGlyph(
  http: Http,
  key: string,
  step: string,
  onFailure?: (reason: PermanentFailure) => void,
  onFault?: (reason: FaultReason) => void,
): Promise<string | null> {
  const deadlineAt = Date.now() + DEADLINE_MS;
  let labels = [...GLYPHS.keys()];
  if (labels.length > MAX_OPTIONS) {
    const group = await ask(
      http,
      key,
      step,
      `${RUBRIC} Pick the category holding that emoji.`,
      GROUP_CRITERIA,
      deadlineAt,
      onFailure,
      onFault,
    );
    if (!group || !GROUPS.has(group.choice)) return null;
    labels = shortlist(group);
  }
  const final = await ask(
    http,
    key,
    step,
    RUBRIC,
    Object.fromEntries(labels.map((label) => [label, null])),
    deadlineAt,
    onFailure,
    onFault,
  );
  return (final && GLYPHS.get(final.choice)) ?? null;
}

async function ask(
  http: Http,
  key: string,
  state: string,
  instructions: string,
  criteria: Record<string, string | null>,
  deadlineAt: number,
  onFailure?: (reason: PermanentFailure) => void,
  onFault?: (reason: FaultReason) => void,
): Promise<Choice | null> {
  // One deadline for the whole pick, as the library's decider has: the request is aborted, and
  // the race ends the wait even when the host's fetch ignores the signal.
  const remainingMs = deadlineAt - Date.now();
  if (remainingMs <= 0) {
    onFault?.("timeout");
    return null;
  }
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const expired = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      abort.abort();
      resolve(null);
    }, remainingMs);
  });
  const request = http(ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      state,
      questions: { pick: { type: "choice", instructions, criteria } },
    }),
    signal: abort.signal,
  });
  const res = await Promise.race([request, expired])
    .catch(() => null)
    .finally(() => clearTimeout(timer));
  if (!res) {
    onFault?.(timedOut ? "timeout" : "error");
    return null;
  }
  if (!res.ok) {
    onFault?.(
      res.status === 402 ? "out_of_credit" : res.status === 401 || res.status === 403 ? "rejected" : "error",
    );
    // As src/deciders/decider.ts: no credit or a refused key will not mend within a session.
    if (res.status === 402) onFailure?.("out_of_credit");
    else if (res.status === 401 || res.status === 403) onFailure?.("rejected");
    return null;
  }
  let answer: { choice?: unknown; probabilities?: Record<string, number> };
  try {
    answer = JSON.parse(res.text)?.answers?.pick ?? {};
  } catch {
    onFault?.("invalid");
    return null;
  }
  const { choice, probabilities } = answer;
  if (typeof choice !== "string") {
    onFault?.("invalid");
    return null;
  }
  const ranked = Object.entries(probabilities ?? {}).filter((entry): entry is [string, number] =>
    Number.isFinite(entry[1]),
  );
  return { choice, probabilities: Object.fromEntries(ranked) };
}

// Every group the model gave any probability, most likely first, filled up to the limit.
function shortlist(pick: Choice): string[] {
  const ranked = Object.entries(pick.probabilities)
    .filter(([group, p]) => p > 0 && GROUPS.has(group))
    .sort((a, b) => b[1] - a[1])
    .map(([group]) => group);
  const order = ranked.length > 0 ? ranked : [pick.choice];
  return order.flatMap((group) => GROUPS.get(group) ?? []).slice(0, MAX_OPTIONS);
}
