import { decider } from "../deciders/decider.js";
import { keywords } from "../deciders/keywords.js";
import { openaiStyle } from "../deciders/openai-style.js";
import { loadSubgroups } from "./data.js";
/**
 * EMOJITAP_DECIDER selects which decider factory to build; everything else each one
 * needs (EMOJITAP_DECIDER_API_KEY, EMOJITAP_DECIDER_URL/KEY/MODEL) comes from the environment
 * here, never from a shared key like OPENAI_API_KEY (contract.md section 5). The
 * keywords decider gets no explicit text keywords: redact.ts already derives a "kind"
 * string (e.g. "shell:npm") that its own default kinds table resolves.
 */
export async function selectDecider() {
    switch (process.env.EMOJITAP_DECIDER) {
        case "decider":
            // Without this, every option falls into one "other" subgroup, so the two-step
            // pick's first question can't narrow anything and the second only ever sees the
            // vocabulary's first 255 options in dataset order.
            return decider({ apiKey: process.env.EMOJITAP_DECIDER_API_KEY, subgroups: await loadSubgroups() });
        case "openai-style":
            return openaiStyle({
                url: process.env.EMOJITAP_DECIDER_URL ?? "",
                key: process.env.EMOJITAP_DECIDER_KEY,
                model: process.env.EMOJITAP_DECIDER_MODEL ?? "",
            });
        default:
            return keywords({ keywords: {} });
    }
}
