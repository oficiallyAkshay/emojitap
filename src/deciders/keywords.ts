import type { DecideRequest, DecideResult, Decider } from "../types.ts";
import { KINDS } from "./kinds.ts";

// The step-kind tables live in data/kinds.json, shared with the Python decider, the hook's
// redaction and the mod: glyphs maps a kind to its emoji name (book for read, mag for
// search, computer for a shell step no program below makes more specific), programs maps a
// shell program's basename to the kind a dedicated tool call for it would carry. Only the
// program name is ever an input, never its arguments, so "npm test" stays "package".
// ./kinds.ts is generated from that file (scripts/gen-kinds.mjs) rather than read at run
// time, so this module stays browser-safe for the website's copy.
export { KINDS };

// Default kind -> emoji for coding-agent steps, keyed either by the bare kind (from a
// dedicated tool, e.g. "edit") or by "shell:<program>" (redact.ts's stepKind format, from
// a Bash call) so the keywords decider's exact-match lookup below resolves both the same
// way.
const DEFAULT_KINDS: Record<string, string> = {
  ...KINDS.glyphs,
  ...Object.fromEntries(
    Object.entries(KINDS.programs).map(([program, kind]) => [`shell:${program}`, KINDS.glyphs[kind]]),
  ),
};

function escapeRegExp(word: string): string {
  return word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsWholeWord(text: string, phrase: string): boolean {
  const word = phrase.toLowerCase();
  // \b only holds between a word character and a non-word one, so it can never match
  // next to a symbol ("a+", "on!"): ask for it only on the sides that are word characters.
  const start = /^\w/.test(word) ? "\\b" : "";
  const end = /\w$/.test(word) ? "\\b" : "";
  const pattern = new RegExp(`${start}${escapeRegExp(word)}${end}`);
  return pattern.test(text);
}

// A kind lookup matches the full string first ("shell:npm"), then the part
// before a colon ("shell"), since kinds carry an optional subtype.
function lookupKind(kinds: Record<string, string>, kind: string): string | null {
  if (kind in kinds) return kinds[kind];
  const base = kind.split(":", 1)[0];
  return base in kinds ? kinds[base] : null;
}

export interface KeywordsConfig {
  keywords: Record<string, string[]>;
  kinds?: Record<string, string>;
}

export function keywords(config: KeywordsConfig): Decider {
  const kinds = config.kinds ?? DEFAULT_KINDS;

  async function decide(req: DecideRequest): Promise<DecideResult> {
    const byKind = req.kind ? lookupKind(kinds, req.kind) : null;
    if (byKind !== null && req.options.includes(byKind)) {
      return { answer: byKind };
    }

    const text = req.context.toLowerCase();
    for (const name of req.options) {
      const triggers = config.keywords[name];
      if (!triggers) continue;
      if (triggers.some((word) => containsWholeWord(text, word))) {
        return { answer: name };
      }
    }

    return { answer: "keep", reason: "chosen" };
  }

  return { name: "keywords", limit: Number.POSITIVE_INFINITY, defaultDeadlineMs: 0, decide };
}
