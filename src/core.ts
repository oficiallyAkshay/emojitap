// Pure diff logic for turning an event into add/remove reactions. No file, clock or network
// access lives here — surfaces, vocab and the decider are all passed in by the caller.
//
// `current` is assumed to already be the bot's own reactions (the adapter filters out any
// reaction a human left); core never distinguishes a human's emoji from its own.

import type { DecideResult, Decider, Mode, Ops, State, Surface, TapEvent } from "./types.ts";

const SURFACE_STATES: readonly State[] = [
  "queued",
  "running",
  "waiting_on_you",
  "waiting_on_others",
  "blocked",
  "stopped",
  "failed",
  "done",
];

const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

/** Checks a parsed Surface file and returns it typed; throws a TypeError naming the first fault. */
export function parseSurface(value: unknown): Surface {
  const fail = (why: string): never => {
    throw new TypeError(`invalid surface: ${why}`);
  };
  if (typeof value !== "object" || value === null || Array.isArray(value)) return fail("not an object");
  const v = value as Record<string, unknown>;
  if (typeof v.name !== "string" || v.name === "") fail("name must be a non-empty string");
  if (v.accepts !== "any" && !isStringArray(v.accepts)) fail('accepts must be "any" or a list of names');
  const status = v.status;
  if (typeof status !== "object" || status === null || Array.isArray(status))
    fail("status must be an object");
  for (const state of SURFACE_STATES) {
    const entry = (status as Record<string, unknown>)[state];
    if (entry !== null && typeof entry !== "string") fail(`status.${state} must be a name or null`);
  }
  if (typeof v.fun !== "boolean") fail("fun must be a boolean");
  if (v.slots !== 1 && v.slots !== 2) fail("slots must be 1 or 2");
  if (v.glyphs !== undefined) {
    const g = v.glyphs;
    if (
      typeof g !== "object" ||
      g === null ||
      Array.isArray(g) ||
      !Object.values(g).every((x) => typeof x === "string")
    ) {
      fail("glyphs must map names to strings");
    }
  }
  return v as unknown as Surface;
}

/**
 * Refuses a Surface or slot count a caller hands to react(): a malformed Surface file, slots
 * other than 1 or 2, or a status emoji (the file's or the caller's override) that the surface
 * does not accept. Throws a TypeError naming the first fault.
 */
function checkEntry(cfg: ReactConfig): void {
  const surface = parseSurface(cfg.surface);
  if (cfg.slots !== undefined && cfg.slots !== 1 && cfg.slots !== 2)
    throw new TypeError("invalid surface: slots must be 1 or 2");
  if (surface.accepts === "any") return;
  const accepts = new Set(surface.accepts);
  for (const emoji of statusEmojiSet(mergeStatusMap(surface, cfg.statusMap))) {
    if (!accepts.has(emoji))
      throw new TypeError(`invalid surface: status emoji "${emoji}" is not in accepts`);
  }
}

const TERMINAL_STATES: ReadonlySet<State> = new Set(["done", "failed", "stopped"]);

function mergeStatusMap(
  surface: Surface,
  override?: Partial<Record<State, string | null>>,
): Record<State, string | null> {
  return { ...surface.status, ...override } as Record<State, string | null>;
}

function statusEmojiSet(statusMap: Record<State, string | null>): Set<string> {
  return new Set(Object.values(statusMap).filter((emoji): emoji is string => emoji !== null));
}

export interface StatusOpsOptions {
  slots?: 1 | 2;
  statusMap?: Partial<Record<State, string | null>>;
}

/**
 * The only status emoji left on the message is the table's emoji for `state`; a state mapped
 * to null removes the old one and adds nothing. On a surface with one slot, a status change
 * also displaces whatever fun pick occupies that slot, since there is nowhere else to show it.
 * On a surface with two slots, that only happens for the terminal states (done/failed/stopped),
 * which clear the fun slot outright.
 */
export function statusOps(state: State, current: string[], surface: Surface, opts?: StatusOpsOptions): Ops {
  const slots = opts?.slots ?? surface.slots;
  const statusMap = mergeStatusMap(surface, opts?.statusMap);
  const statusEmoji = statusEmojiSet(statusMap);
  const target = statusMap[state] ?? null;
  const clearsOtherSlot = slots === 1 || TERMINAL_STATES.has(state);

  const add = target !== null && !current.includes(target) ? [target] : [];
  const remove = current.filter((emoji) => emoji !== target && (clearsOtherSlot || statusEmoji.has(emoji)));
  return { add, remove };
}

export interface FunOpsOptions {
  slots?: 1 | 2;
  statusMap?: Partial<Record<State, string | null>>;
  exclude?: string[];
}

/**
 * Applies a chosen fun pick (or clears to nothing when `pick` is null). A pick that turns out
 * to be a status emoji or on the exclude list is treated as null — funOps never trusts a pick
 * blindly, even if the caller skipped funOptions. On a surface with two slots, only the fun
 * bucket (whatever in `current` isn't a status emoji) is touched; on one slot, the pick replaces
 * whatever is there, status emoji included.
 */
export function funOps(pick: string | null, current: string[], surface: Surface, opts?: FunOpsOptions): Ops {
  const slots = opts?.slots ?? surface.slots;
  const statusMap = mergeStatusMap(surface, opts?.statusMap);
  const statusEmoji = statusEmojiSet(statusMap);
  const exclude = new Set(opts?.exclude ?? []);

  const safePick = pick !== null && !statusEmoji.has(pick) && !exclude.has(pick) ? pick : null;
  if (safePick === null) return { add: [], remove: [] };

  const add = current.includes(safePick) ? [] : [safePick];
  if (slots === 1) {
    return { add, remove: current.filter((emoji) => emoji !== safePick) };
  }
  const funBucket = current.filter((emoji) => !statusEmoji.has(emoji));
  return { add, remove: funBucket.filter((emoji) => emoji !== safePick) };
}

export interface FunOptionsOptions {
  statusMap?: Partial<Record<State, string | null>>;
  exclude?: string[];
  /** name -> glyph; merged over surface.glyphs. A name whose glyph equals a status glyph is dropped. */
  glyphs?: Record<string, string>;
}

/**
 * The vocabulary a decider may choose from: never a status emoji, never on the caller's exclude
 * list (look-alikes included — the caller folds the look-alike list into exclude before calling,
 * since core never reads data/lookalikes.json itself), and narrowed to what the surface accepts.
 * A surface with fun=false offers nothing — its whole usable set belongs to status.
 */
export function funOptions(surface: Surface, vocab: string[], opts?: FunOptionsOptions): string[] {
  if (surface.accepts !== "any" && !isStringArray(surface.accepts))
    throw new TypeError('invalid surface: accepts must be "any" or a list of names');
  if (!surface.fun) return [];

  const statusMap = mergeStatusMap(surface, opts?.statusMap);
  const statusEmoji = statusEmojiSet(statusMap);
  const exclude = new Set(opts?.exclude ?? []);
  const glyphs = { ...surface.glyphs, ...opts?.glyphs };
  const statusGlyphs = new Set([...statusEmoji].map((name) => glyphs[name]).filter((g): g is string => !!g));
  const pool = vocab.filter(
    (name) =>
      !statusEmoji.has(name) && !exclude.has(name) && !(glyphs[name] && statusGlyphs.has(glyphs[name])),
  );

  if (surface.accepts === "any") return pool;
  const accepts = new Set(surface.accepts);
  return pool.filter((name) => accepts.has(name));
}

export interface ReactConfig {
  surface: Surface;
  mode: Mode;
  decider?: Decider;
  /** fun mode vocabulary; unused in status mode */
  vocab?: string[];
  /** applies to both status and fun mode */
  slots?: 1 | 2;
  statusMap?: Partial<Record<State, string | null>>;
  exclude?: string[];
  /** overrides decider.defaultDeadlineMs */
  deadlineMs?: number;
}

const FUN_QUESTION = "Which reaction fits this step?";

export async function askDecider(
  decider: Decider,
  options: string[],
  context: string,
  deadlineMs: number,
  kind: string | undefined,
): Promise<DecideResult> {
  try {
    return await decider.decide({ question: FUN_QUESTION, options, context, deadlineMs, kind });
  } catch {
    return { answer: "keep", reason: "error" };
  }
}

/**
 * The rule every fun answer passes (contract rule 3): the answer must be one of the options
 * and never a status emoji, by name or by glyph. Returns the answer, or null for keep.
 */
export function acceptAnswer(
  result: DecideResult,
  options: string[],
  surface: Surface,
  glyphs: Record<string, string> = {},
): string | null {
  if (result.answer === "keep" || !options.includes(result.answer)) return null;
  const statusEmoji = statusEmojiSet(mergeStatusMap(surface));
  if (statusEmoji.has(result.answer)) return null;
  const all = { ...surface.glyphs, ...glyphs };
  const glyph = all[result.answer];
  if (glyph && [...statusEmoji].some((name) => all[name] === glyph)) return null;
  return result.answer;
}

/**
 * For status mode, a thin wrapper over statusOps. For fun mode, asks the decider to choose
 * from funOptions (plus "keep" when a fun pick is already showing), then applies the answer
 * through funOps — any answer outside those options, including a thrown error or a timeout,
 * becomes keep (no change).
 */
export async function react(event: TapEvent, current: string[], cfg: ReactConfig): Promise<Ops> {
  checkEntry(cfg);
  if (cfg.mode === "status") {
    if (event.state === undefined) return { add: [], remove: [] };
    return statusOps(event.state, current, cfg.surface, { slots: cfg.slots, statusMap: cfg.statusMap });
  }

  const funOpsOpts: FunOpsOptions = { slots: cfg.slots, statusMap: cfg.statusMap, exclude: cfg.exclude };
  if (!cfg.decider) return funOps(null, current, cfg.surface, funOpsOpts);

  const statusMap = mergeStatusMap(cfg.surface, cfg.statusMap);
  const statusEmoji = statusEmojiSet(statusMap);
  const hasFunPick = current.some((emoji) => !statusEmoji.has(emoji));

  const options = funOptions(cfg.surface, cfg.vocab ?? [], {
    statusMap: cfg.statusMap,
    exclude: cfg.exclude,
  });
  if (options.length === 0) return funOps(null, current, cfg.surface, funOpsOpts);
  if (hasFunPick) options.push("keep");

  const deadlineMs = cfg.deadlineMs ?? cfg.decider.defaultDeadlineMs;
  const result = await askDecider(cfg.decider, options, event.text ?? "", deadlineMs, event.kind);

  const pick = acceptAnswer(result, options, cfg.surface);
  return funOps(pick, current, cfg.surface, funOpsOpts);
}
