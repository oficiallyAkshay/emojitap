import type { DecideResult, Decider, Mode, Ops, State, Surface, TapEvent } from "./types.ts";
/** Checks a parsed Surface file and returns it typed; throws a TypeError naming the first fault. */
export declare function parseSurface(value: unknown): Surface;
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
export declare function statusOps(state: State, current: string[], surface: Surface, opts?: StatusOpsOptions): Ops;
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
export declare function funOps(pick: string | null, current: string[], surface: Surface, opts?: FunOpsOptions): Ops;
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
export declare function funOptions(surface: Surface, vocab: string[], opts?: FunOptionsOptions): string[];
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
export declare function askDecider(decider: Decider, options: string[], context: string, deadlineMs: number, kind: string | undefined): Promise<DecideResult>;
/**
 * The rule every fun answer passes (contract rule 3): the answer must be one of the options
 * and never a status emoji, by name or by glyph. Returns the answer, or null for keep.
 */
export declare function acceptAnswer(result: DecideResult, options: string[], surface: Surface, glyphs?: Record<string, string>): string | null;
/**
 * For status mode, a thin wrapper over statusOps. For fun mode, asks the decider to choose
 * from funOptions (plus "keep" when a fun pick is already showing), then applies the answer
 * through funOps — any answer outside those options, including a thrown error or a timeout,
 * becomes keep (no change).
 */
export declare function react(event: TapEvent, current: string[], cfg: ReactConfig): Promise<Ops>;
