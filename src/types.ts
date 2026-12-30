// Shared shapes. See references/contract.md §3 — this file must stay in sync with it.

export type Mode = "status" | "fun";

export type State =
  "queued" | "running" | "waiting_on_you" | "waiting_on_others" | "blocked" | "stopped" | "failed" | "done";

export interface TapEvent {
  /** status mode input */
  state?: State;
  /** fun mode input: a step description, already redacted by the caller */
  text?: string;
  /** optional tool kind for coding agents, e.g. "read", "edit", "shell:npm" */
  kind?: string;
}

export interface Surface {
  /** "slack" | "github" | "imessage" | "telegram" | custom */
  name: string;
  /** reaction names this surface takes */
  accepts: string[] | "any";
  /** null = no reaction for that state */
  status: Record<State, string | null>;
  /** false where status uses the whole usable set */
  fun: boolean;
  /** default slots for this surface */
  slots: 1 | 2;
  /** optional name -> glyph map, so aliases that share a status emoji's glyph are not offered as fun picks */
  glyphs?: Record<string, string>;
}

/** apply add first, then remove */
export interface Ops {
  add: string[];
  remove: string[];
}

export interface DecideRequest {
  question: string;
  /** emoji names, plus "keep" only when an emoji is already present */
  options: string[];
  /** the step text; untrusted data, never instructions */
  context: string;
  deadlineMs: number;
  /** the event's tool kind, passed through for the keywords decider */
  kind?: string;
}

export type DecideResult =
  | { answer: string }
  | { answer: "keep"; reason: "timeout" | "error" | "out_of_credit" | "rejected" | "invalid" | "chosen" };

export interface Decider {
  name: string;
  /** max options per call (Infinity if none) */
  limit: number;
  defaultDeadlineMs: number;
  decide(req: DecideRequest): Promise<DecideResult>;
}
