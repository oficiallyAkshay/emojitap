import { statusOps } from "../core.ts";
import type { State, Surface } from "../types.ts";
import { loadGlyphs } from "./data.ts";

// A coding agent's terminal title, status line and reply prefix are a different
// "surface" than the Slack/GitHub/iMessage/Telegram reaction sets data/surfaces/**
// defines (contract.md section 4), so it is defined locally instead of loaded from
// there. The names below are ordinary iamcal/Slack shortcodes, resolved to a glyph
// through data/glyphs.json like any other surface's status emoji.
export const TERMINAL_SURFACE: Surface = {
  name: "terminal",
  accepts: "any",
  status: {
    queued: "hourglass_flowing_sand",
    running: "gear",
    waiting_on_you: "raised_hand",
    waiting_on_others: "hourglass",
    blocked: "construction",
    stopped: "octagonal_sign",
    failed: "x",
    done: "checkered_flag",
  },
  fun: true,
  slots: 2,
};

export const STATUS_LABELS: Record<State, string> = {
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
