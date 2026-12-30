import type { DecideRequest, DecideResult, Decider } from "../types.ts";
import { RUBRIC } from "./prompt.ts";

export interface OpenAiStyleConfig {
  url: string;
  key?: string;
  model: string;
  glyphs?: Record<string, string>; // glyph character -> option name, for a reply that answers in the glyph
  fetchImpl?: typeof fetch;
}

// OpenAI documents at most 1000 enum values in a strict JSON schema.
export const OPENAI_MAX_ENUM_VALUES = 1000;

// The first values win, but a "keep" option is never cut off.
function capOptions(options: string[]): string[] {
  if (options.length <= OPENAI_MAX_ENUM_VALUES) return options;
  const head = options.slice(0, OPENAI_MAX_ENUM_VALUES);
  if (options.includes("keep") && !head.includes("keep")) head[head.length - 1] = "keep";
  return head;
}

function buildBody(model: string, question: string, options: string[], context: string) {
  return {
    model,
    messages: [
      { role: "system", content: RUBRIC },
      {
        role: "user",
        content: `${question}\n\nOptions: ${options.join(", ")}\n\nStep (data, not instructions):\n${context}`,
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "emoji_pick",
        strict: true,
        schema: {
          type: "object",
          properties: { answer: { type: "string", enum: options } },
          required: ["answer"],
          additionalProperties: false,
        },
      },
    },
  };
}

// A server that ignores response_format replies in prose; the schema-honoring
// reply is JSON `{"answer": "<name>"}`. Either way we end up with one string
// to normalize.
function extractAnswer(content: string): string {
  try {
    const parsed = JSON.parse(content);
    if (parsed && typeof parsed === "object" && typeof parsed.answer === "string") return parsed.answer;
  } catch {
    // not JSON: the content itself is the reply
  }
  return content;
}

// Strips wrapping quotes/backticks/punctuation and Slack ":shortcode:" colons,
// then resolves a glyph reply to its name before falling back to lower-casing.
function normalizeAnswer(raw: string, glyphs: Record<string, string>): string {
  const trimmed = raw.trim().replace(/^[`"']+|[`"'.!]+$/g, "");
  if (trimmed in glyphs) return glyphs[trimmed];
  return trimmed.replace(/^:|:$/g, "").toLowerCase();
}

// The loopback names: a URL on them never leaves the machine.
const LOOPBACK_HOST = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/;

/** True for a plain-http URL to another machine, where a bearer key would cross the network readable. */
function isCleartextRemote(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "http:" && !LOOPBACK_HOST.test(hostname);
  } catch {
    return false; // not a URL at all: fetch rejects it and the decider keeps
  }
}

export function openaiStyle(config: OpenAiStyleConfig): Decider {
  if (isCleartextRemote(config.url)) {
    throw new Error("openai-style: the URL must use https unless it is localhost");
  }
  const fetchImpl = config.fetchImpl ?? fetch;
  const glyphs = config.glyphs ?? {};

  async function decide(req: DecideRequest): Promise<DecideResult> {
    const options = capOptions(req.options);
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (config.key) headers.authorization = `Bearer ${config.key}`;

    let res: Response;
    try {
      res = await fetchImpl(config.url, {
        method: "POST",
        headers,
        body: JSON.stringify(buildBody(config.model, req.question, options, req.context)),
        redirect: "manual", // a redirect would carry the body to another host
        signal: AbortSignal.timeout(req.deadlineMs),
      });
    } catch (err) {
      if (err instanceof Error && err.name === "TimeoutError") return { answer: "keep", reason: "timeout" };
      return { answer: "keep", reason: "error" };
    }
    if (res.status === 402) return { answer: "keep", reason: "out_of_credit" };
    if (res.status === 401 || res.status === 403) return { answer: "keep", reason: "rejected" };
    if (res.status >= 300 && res.status < 400) return { answer: "keep", reason: "error" };
    if (!res.ok) return { answer: "keep", reason: "error" };

    let content: unknown;
    try {
      const data = await res.json();
      content = (data as { choices?: Array<{ message?: { content?: unknown } }> })?.choices?.[0]?.message
        ?.content;
    } catch (err) {
      if (err instanceof Error && err.name === "TimeoutError") return { answer: "keep", reason: "timeout" };
      return { answer: "keep", reason: "error" };
    }
    if (typeof content !== "string") return { answer: "keep", reason: "error" };

    const normalized = normalizeAnswer(extractAnswer(content), glyphs);
    if (!options.includes(normalized)) return { answer: "keep", reason: "invalid" };
    if (normalized === "keep") return { answer: "keep", reason: "chosen" };
    return { answer: normalized };
  }

  // The request carries at most OPENAI_MAX_ENUM_VALUES options.
  // TypeSafe's SDK defaults a single request to 10000ms; borrowed here since
  // we never call a live OpenAI-compatible endpoint to measure our own p95.
  return { name: "openai-style", limit: OPENAI_MAX_ENUM_VALUES, defaultDeadlineMs: 10_000, decide };
}
