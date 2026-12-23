import type { State, Surface } from "../types.ts";
export declare const TERMINAL_SURFACE: Surface;
export declare const STATUS_LABELS: Record<State, string>;
export interface StatusDisplay {
    name: string;
    glyph: string;
    label: string;
}
/** The one emoji + label a terminal title, status line or reply prefix shows for a state. */
export declare function statusDisplay(state: State, dataDir?: string): Promise<StatusDisplay | null>;
