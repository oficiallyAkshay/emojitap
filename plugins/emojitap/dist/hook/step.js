import { acceptAnswer, askDecider, funOptions } from "../core.js";
import { KINDS, keywords } from "../deciders/keywords.js";
import { loadGlyphs, loadVocabNames } from "./data.js";
import { isIgnoredTool, kindLabel, redactStep } from "./redact.js";
export { pickKey } from "./redact.js";
import { TERMINAL_SURFACE } from "./status.js";
/** The one line a user sees when the chosen model decider fails for good. */
export function failureNotice(reason) {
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
export async function decidePick(decider, toolName, toolInput, hasPriorPick, dataDir, onFailure) {
    // A tool that only loads other tools (ToolSearch) is never the step a reply is about;
    // deciding and queuing a pick for it would jump the queue ahead of the real tool's pick
    // (confirmed live, 2026-10-11 — see IGNORED_TOOLS in redact.ts).
    if (toolName && isIgnoredTool(toolName))
        return undefined;
    const step = toolName ? redactStep(toolName, toolInput) : { tool: "step", detail: "step", kind: "think" };
    const glyphMap = await loadGlyphs(dataDir);
    // The keywords decider only ever answers with a kind's own emoji, so it needs no 43 KB
    // vocabulary file: offer it just those names (acceptAnswer still drops status twins).
    const baseOptions = decider.name === "keywords"
        ? [...new Set(Object.values(KINDS.glyphs))]
        : funOptions(TERMINAL_SURFACE, await loadVocabNames(dataDir), { glyphs: glyphMap });
    const options = hasPriorPick ? [...baseOptions, "keep"] : baseOptions;
    // askDecider turns a throw into keep with reason "error", so a failing decider never reaches the hook.
    const context = `${step.tool} ${step.detail}`.trim();
    const result = await askDecider(decider, options, context, decider.defaultDeadlineMs, step.kind);
    const answer = acceptAnswer(result, baseOptions, TERMINAL_SURFACE, glyphMap);
    if (answer === null) {
        // A decider's own failure is reported; an answer off the list, with no reason, is a plain keep.
        if ("reason" in result && result.reason !== "chosen") {
            // A permanent failure already shows its own system message; the transient kinds had no trace.
            if (result.reason !== "out_of_credit" && result.reason !== "rejected")
                process.stderr.write(`emojitap: decider ${decider.name} failed (${result.reason})\n`);
            onFailure?.(result.reason);
        }
        return undefined;
    }
    const glyph = glyphMap[answer];
    if (!glyph)
        return undefined;
    return { name: answer, glyph, label: kindLabel(step) };
}
// Computes the kind-based placeholder a step-start event shows immediately, before any
// configured model decider has had a chance to answer: the same zero-deadline, no-network
// keywords decider runHook's PostToolUse fast path already uses for the default case, run
// here unconditionally so a step always has *something* to show the instant it starts.
export const placeholderDecider = keywords({ keywords: {} });
