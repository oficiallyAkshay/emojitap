import { funOptions } from "../core.ts";
import { keywords } from "../deciders/keywords.ts";
import type { Decider } from "../types.ts";
import { loadGlyphs, loadVocabNames } from "./data.ts";
import { isIgnoredTool, kindLabel, redactStep } from "./redact.ts";
import type { Pick } from "./session-state.ts";
import { TERMINAL_SURFACE } from "./status.ts";

/**
 * The key a model pick is reused under for the session: the step's kind and redacted
 * detail with the tool's own name ("read Read ts"), so two MCP tools never share a pick, so 40 agents reading .ts files cost one model call.
 */
export function pickKey(
  toolName: string | undefined,
  toolInput: Record<string, unknown> | undefined,
): string {
  const step = toolName ? redactStep(toolName, toolInput) : { tool: "step", kind: "think", detail: "step" };
  return `${step.kind} ${step.tool} ${step.detail}`;
}

/** A reason a model decider will keep failing for the rest of the session: no credit, or a refused key. */
export type PermanentFailure = "out_of_credit" | "rejected";

/** The one line a user sees when the chosen model decider fails for good. */
export function failureNotice(reason: PermanentFailure): string {
  return reason === "out_of_credit"
    ? "emojitap: the model decider is out of credit; using the default emoji for the rest of this session"
    : "emojitap: the model decider's key was refused; using the default emoji for the rest of this session";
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
  onFailure?: (reason: PermanentFailure) => void,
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

  const result = await decider.decide({
    question: "Pick one emoji for this coding step.",
    options,
    context: `${step.tool} ${step.detail}`.trim(),
    kind: step.kind,
    deadlineMs: decider.defaultDeadlineMs,
  });
  if (result.answer === "keep") {
    const reason = "reason" in result ? result.reason : undefined;
    if (reason === "out_of_credit" || reason === "rejected") onFailure?.(reason);
    return undefined;
  }

  if (!baseOptions.includes(result.answer)) return undefined;
  const glyph = glyphMap[result.answer];
  if (!glyph) return undefined;
  return { name: result.answer, glyph, label: kindLabel(step) };
}

// Computes the kind-based placeholder a step-start event shows immediately, before any
// configured model decider has had a chance to answer: the same zero-deadline, no-network
// keywords decider runHook's PostToolUse fast path already uses for the default case, run
// here unconditionally so a step always has *something* to show the instant it starts.
export const placeholderDecider: Decider = keywords({ keywords: {} });
