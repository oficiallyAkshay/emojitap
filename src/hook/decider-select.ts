import { decider } from "../deciders/decider.ts";
import { keywords } from "../deciders/keywords.ts";
import { openaiStyle } from "../deciders/openai-style.ts";
import type { Decider } from "../types.ts";
import { loadSubgroups } from "./data.ts";

/** Every EMOJITAP_DECIDER name; the model deciders are the ones after "keywords". */
export const DECIDER_NAMES = ["keywords", "decider", "openai-style"] as const;

/** True for a decider that calls a model, so a pick process is worth starting. */
export function isModelDecider(name: string | undefined): boolean {
  return name !== undefined && DECIDER_NAMES.indexOf(name as (typeof DECIDER_NAMES)[number]) > 0;
}

/** A setting that keeps the chosen decider from working for the whole session. */
export interface SettingsProblem {
  message: string;
}

/**
 * What is wrong with the decider settings, or undefined when they are fine: an unknown
 * EMOJITAP_DECIDER name, or a missing key (decider) or URL or model (openai-style).
 * The hook shows it once per session as a system message.
 */
export function settingsProblem(): SettingsProblem | undefined {
  const name = process.env.EMOJITAP_DECIDER;
  const use = "using the default emoji for this session";
  switch (name) {
    case "decider":
      return process.env.EMOJITAP_DECIDER_API_KEY
        ? undefined
        : { message: `emojitap: EMOJITAP_DECIDER_API_KEY is missing, so the model decider is off; ${use}` };
    case "openai-style": {
      const missing = [
        process.env.EMOJITAP_DECIDER_URL ? "" : "EMOJITAP_DECIDER_URL",
        process.env.EMOJITAP_DECIDER_MODEL ? "" : "EMOJITAP_DECIDER_MODEL",
      ].filter(Boolean);
      if (missing.length) {
        return { message: `emojitap: ${missing.join(" and ")} missing, so the model decider is off; ${use}` };
      }
      try {
        buildOpenaiStyle();
        return undefined;
      } catch (err) {
        const why = err instanceof Error ? err.message : String(err);
        return { message: `emojitap: ${why}, so the model decider is off; ${use}` };
      }
    }
    case undefined:
    case "":
    case "keywords":
      return undefined;
    default:
      return {
        message: `emojitap: EMOJITAP_DECIDER="${name}" is not a known decider (${DECIDER_NAMES.join(", ")}); using keywords`,
      };
  }
}

/** A 400 or 404 means the URL or model is wrong for good: report it as a refused setting. */
const refusedFetch: typeof fetch = async (input, init) => {
  const res = await fetch(input, init);
  return res.status === 400 || res.status === 404 ? new Response(null, { status: 403 }) : res;
};

function buildOpenaiStyle(): Decider {
  return openaiStyle({
    url: process.env.EMOJITAP_DECIDER_URL ?? "",
    key: process.env.EMOJITAP_DECIDER_KEY,
    model: process.env.EMOJITAP_DECIDER_MODEL ?? "",
    fetchImpl: refusedFetch,
  });
}

/**
 * EMOJITAP_DECIDER selects which decider factory to build; everything else each one
 * needs (EMOJITAP_DECIDER_API_KEY, EMOJITAP_DECIDER_URL/KEY/MODEL) comes from the environment
 * here, never from a shared key like OPENAI_API_KEY (contract.md section 5). The
 * keywords decider gets no explicit text keywords: redact.ts already derives a "kind"
 * string (e.g. "shell:npm") that its own default kinds table resolves.
 */
export async function selectDecider(): Promise<Decider> {
  switch (process.env.EMOJITAP_DECIDER) {
    case "decider":
      // Without this, every option falls into one "other" subgroup, so the two-step
      // pick's first question can't narrow anything and the second only ever sees the
      // vocabulary's first 255 options in dataset order.
      return decider({ apiKey: process.env.EMOJITAP_DECIDER_API_KEY, subgroups: await loadSubgroups() });
    case "openai-style":
      // A bad setting (an http URL to another machine) must not kill the hook: settingsProblem
      // reports it once, and the keywords decider keeps the status writes going.
      try {
        return buildOpenaiStyle();
      } catch {
        return keywords({ keywords: {} });
      }
    default:
      return keywords({ keywords: {} });
  }
}
