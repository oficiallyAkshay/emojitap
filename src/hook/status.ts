import { readFileSync } from "node:fs";
import { parseSurface, statusOps } from "../core.ts";
import type { State, Surface } from "../types.ts";
import { loadGlyphs } from "./data.ts";

// A coding agent's terminal title, status line and reply prefix are a surface like any other:
// data/surfaces/terminal.json (written by scripts/gen-vocab.mjs) holds its status table, and
// its names are resolved to a glyph through data/glyphs.json like any other surface's emoji.
// data/ sits two directories above dist/hook, at the package root, in the plugin alike.
export const TERMINAL_SURFACE: Surface = parseSurface(
  JSON.parse(readFileSync(new URL("../../data/surfaces/terminal.json", import.meta.url), "utf8")),
);

const STATUS_LABELS: Record<State, string> = {
  queued: "queued",
  running: "working",
  waiting_on_you: "needs you",
  waiting_on_others: "waiting",
  blocked: "blocked",
  stopped: "stopped",
  failed: "failed",
  done: "done",
};

export interface StatusDisplay {
  name: string;
  glyph: string;
  label: string;
}

/** The one emoji + label a terminal title, status line or reply prefix shows for a state. */
export async function statusDisplay(state: State, dataDir?: string): Promise<StatusDisplay | null> {
  const ops = statusOps(state, [], TERMINAL_SURFACE);
  const name = ops.add[0];
  if (!name) return null;
  const glyphMap = await loadGlyphs(dataDir);
  const glyph = glyphMap[name];
  // A missing glyph means no prefix, never shortcode text like ":name:" leaking to the user.
  if (!glyph) return null;
  return { name, glyph, label: STATUS_LABELS[state] };
}
