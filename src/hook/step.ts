import { acceptAnswer, askDecider, funOptions } from "../core.ts";
import { keywords } from "../deciders/keywords.ts";
import type { Decider } from "../types.ts";
import { loadGlyphs, loadVocabNames } from "./data.ts";
import { isIgnoredTool, kindLabel, redactStep } from "./redact.ts";

export { pickKey } from "./redact.ts";

import type { Pick } from "./session-state.ts";
import { TERMINAL_SURFACE } from "./status.ts";

/** A reason a model decider will keep failing for the rest of the session: no credit, or a refused key. */
export type PermanentFailure = "out_of_credit" | "rejected";

/** Why a decider gave no pick: a failure, never a deliberate keep or an off-list answer. */
export type FailureReason = PermanentFailure | "error" | "timeout" | "invalid";

/** The one line a user sees when the chosen model decider fails for good. */
export function failureNotice(reason: PermanentFailure): string {
  return reason === "out_of_credit"
    ? "emojitap: the model decider is out of credit; using the default emoji for the rest of this session"
    : "emojitap: the model decider's key was refused; using the default emoji for the rest of this session";
}

const warned = new Set<FailureReason>();

/** Forgets which failure reasons were already printed (a new session, or a test). */
export function resetFailureWarnings(): void {
  warned.clear();
}

/** Prints a failure's reason on stderr once; a permanent one already has its own notice. */
function warnOnce(reason: FailureReason): void {
  if (reason === "out_of_credit" || reason === "rejected" || warned.has(reason)) return;
  warned.add(reason);
  process.stderr.write(`emojitap: the model decider gave no pick (${reason}); using the default emoji\n`);
}

/**
 * Runs a decider against one tool step and resolves the pick to queue, or undefined
 * when the decider answers "keep". Shared by the synchronous PostToolUse fast path, the
 * async `pick` command and every other agent's hook so all resolve a step's emoji the
 * same way.
 */
export async function decidePick(
  decider: Decider,
  toolName: string | undefined,
  toolInput: Record<string, unknown> | undefined,
  hasPriorPick: boolean,
  dataDir?: string,
  onFailure?: (reason: FailureReason) => void,
): Promise<Pick | undefined> {
  // A tool that only loads other tools (ToolSearch) is never the step a reply is about;
  // deciding and queuing a pick for it would jump the queue ahead of the real tool's pick
  // (confirmed live, 2026-10-11 — see IGNORED_TOOLS in redact.ts).
  if (toolName && isIgnoredTool(toolName)) return undefined;
  const step = toolName ? redactStep(toolName, toolInput) : { tool: "step", detail: "step", kind: "think" };
  const vocab = await loadVocabNames(dataDir);
  const glyphMap = await loadGlyphs(dataDir);
  const baseOptions = funOptions(TERMINAL_SURFACE, vocab, { glyphs: glyphMap });
  const options = hasPriorPick ? [...baseOptions, "keep"] : baseOptions;

  // askDecider turns a throw into keep with reason "error", so a failing decider never reaches the hook.
  const context = `${step.tool} ${step.detail}`.trim();
  const result = await askDecider(decider, options, context, decider.defaultDeadlineMs, step.kind);
  const answer = acceptAnswer(result, baseOptions, TERMINAL_SURFACE, glyphMap);
  if (answer === null) {
    const reason = "reason" in result ? result.reason : "invalid";
    if (reason !== "chosen") {
      warnOnce(reason);
      onFailure?.(reason);
    }
    return undefined;
  }
  const glyph = glyphMap[answer];
  if (!glyph) return undefined;
  return { name: answer, glyph, label: kindLabel(step) };
}

// Computes the kind-based placeholder a step-start event shows immediately, before any
// configured model decider has had a chance to answer: the same zero-deadline, no-network
// keywords decider runHook's PostToolUse fast path already uses for the default case, run
// here unconditionally so a step always has *something* to show the instant it starts.
export const placeholderDecider: Decider = keywords({ keywords: {} });
