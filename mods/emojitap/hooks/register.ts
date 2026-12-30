import type { EngineInterface, Register, ToolCallInput } from "claude-code";
import { atom, memberOf, read, update } from "claude-code";
import { cliCandidates } from "./cli";
import { deciderGlyph } from "./decider";
import { FAILURE_NOTICES, type PermanentFailure } from "./notice";
import { pickKey } from "./redact";
import { agentCard, cardRow, spinnerWord, stepFor, stepText, withModelPick } from "./step";

// The main loop's key, and the id the desktop draws its Spinner under (measured
// 2026-10-11). Every subagent's loop carries its own id.
const MAIN = "main";

// Each agent's step, null until its first tool call, so its line keeps the engine's word.
const steps = atom({ plugin: "emojitap-mod", key: "step" } as const, null);
const spawned = atom({ plugin: "emojitap-mod", key: "spawned" } as const, null);
const named = atom({ plugin: "emojitap-mod", key: "named" } as const, false);

// One model pick per distinct step for the session, shared while in flight: 40 agents
// reading .ts files ask once. A pick that fails is dropped, so a later step asks again.
const picks = new Map<string, Promise<string | null>>();
// Set once the decider fails for good (no credit, a refused key): no more calls this session.
let lasting: PermanentFailure | null = null;
// The notice for that failure, until the next Spinner draw shows it once (the host offers no toast).
let pendingNotice: string | null = null;

export const register: Register = (on, options) => {
  // Set once in the mod's settings (kept in secure storage); empty leaves the decider out.
  const deciderKey = typeof options.deciderKey === "string" ? options.deciderKey : "";

  // Never gates the call: a hook that throws here is skipped and the tool runs as asked.
  on("tool.call", async ($, e, next) => {
    const step = stepFor(String(e.tool), e);
    if (step) {
      const agent = e.agentId ?? MAIN;
      await update($, memberOf(steps, { requestId: agent }), () => ({ ...step, call: e.tool_use_id }));
      // The keywords pick shows now; a model's pick replaces it when it lands, never before.
      void swapInModelPick($, e, agent, deciderKey).catch(() => undefined);
    }
    return next(e);
  });

  // A new turn starts on the engine's word; a finished one, the main loop's or an
  // agent's, leaves no stale step behind.
  on("turn.start", async ($, e, next) => {
    await update($, memberOf(steps, { requestId: MAIN }), () => null);
    return next(e);
  });
  on("turn.complete", async ($, e, next) => {
    await update($, memberOf(steps, { requestId: e.agentId ?? MAIN }), () => null);
    return next(e);
  });

  // Remembers which agent each Agent call started, so its card row can show that agent's step.
  on("agent.spawn", async ($, e, next) => {
    const started = await next(e);
    const agent = started.agentId;
    // A workflow's agents all share the Workflow call's id, so none of them is that call's agent.
    if (agent === undefined || e.workflow) return started;
    await update($, memberOf(spawned, { requestId: e.tool_use_id }), () => agent);
    await update($, memberOf(named, { requestId: e.description }), () => true);
    return started;
  });

  on("ui.render", { component: "Spinner" }, async ($, e, next) => {
    // A message means the engine is saying something of its own (a retry, a compaction).
    if (e.props.message !== null) return next(e);
    // The terminal draws the main loop's Spinner under the session's id (measured 2026-10-11).
    const agent = e.requestId === (await $.session.id()) ? MAIN : e.requestId;
    const step = await read($, memberOf(steps, { requestId: agent }));
    const isAgent = e.surface === "desktop" && (await read($, memberOf(named, { requestId: e.props.word })));
    const shown = pendingNotice;
    pendingNotice = null;
    const word = shown ?? spinnerWord(e.surface, e.props.word, step, isAgent);
    return next(word === null ? e : { ...e, props: { ...e.props, word } });
  });

  // A card of agents ("Swarm test agent 2") starts each row with that agent's current step.
  on("ui.render", { component: "ToolGroup" }, async ($, e, next) => {
    if (e.props.isExpanded) return next(e);
    const agents = agentCard(e.props.calls);
    if (agents === null) return next(e);
    const rows: string[] = [];
    for (const { call, description } of agents) {
      const agent = await read($, memberOf(spawned, { requestId: call }));
      const step = agent === null ? null : await read($, memberOf(steps, { requestId: agent }));
      rows.push(cardRow(description, step));
    }
    const { Box, Text } = $.ui.resolve(e);
    return Box({ flexDirection: "column", children: rows.map((row) => Text({ children: row })) });
  });
};

/** Puts the model decider's emoji on the agent's line if the line is still on the call it was for. */
async function swapInModelPick(
  $: EngineInterface,
  e: ToolCallInput,
  agent: string,
  deciderKey: string,
): Promise<void> {
  if (lasting) return;
  const key = pickKey(String(e.tool), e);
  let pick = picks.get(key);
  if (!pick) {
    pick = askConfigured($, e, deciderKey);
    picks.set(key, pick);
    const forget = () => picks.delete(key);
    pick.then((glyph) => glyph === null && forget(), forget);
  }
  const glyph = await pick;
  if (!glyph) return;
  await update($, memberOf(steps, { requestId: agent }), (step) => withModelPick(step, e.tool_use_id, glyph));
}

/**
 * One model call per step, from the decider EMOJITAP_DECIDER names, as the hook does: "decider"
 * goes over the host's network (the key from the mod's settings, else EMOJITAP_DECIDER_API_KEY),
 * another name through the library's command, "keywords" asks nothing. With no EMOJITAP_DECIDER
 * set, the mod's own key alone turns the network decider on.
 */
async function askConfigured($: EngineInterface, e: ToolCallInput, modKey: string): Promise<string | null> {
  const name = (await $.env.get("EMOJITAP_DECIDER")) || (modKey ? "decider" : "keywords");
  if (name === "keywords") return null;
  if (name !== "decider") return askLibrary($, e);
  const key = modKey || (await $.env.get("EMOJITAP_DECIDER_API_KEY")) || "";
  return key ? askDecider($, e, key) : null;
}

/** The decider over the host's network: the one model pick the desktop app can make. */
function askDecider($: EngineInterface, e: ToolCallInput, key: string): Promise<string | null> {
  return deciderGlyph(
    (url, init) => $.http.fetch(url, init),
    key,
    stepText(String(e.tool), e),
    (reason) => {
      if (lasting) return;
      lasting = reason;
      pendingNotice = FAILURE_NOTICES[reason];
    },
  );
}

/**
 * The library's configured decider, through `emojitap pick --print` (the CLI alone runs
 * commands), from a checkout or the hook plugin's install beside this mod. With neither,
 * the line keeps the keywords emoji.
 */
async function askLibrary($: EngineInterface, e: ToolCallInput): Promise<string | null> {
  const { tool, tool_use_id, agentId, requestMeta, ...toolInput } = e;
  const stdin = JSON.stringify({
    session_id: await $.session.id(),
    tool_use_id,
    tool_name: tool,
    tool_input: toolInput,
    ...(agentId === undefined ? {} : { agent_id: agentId }),
  });
  for (const cli of cliCandidates($.plugin.root)) {
    const ran = await $.process.run([cli, "pick", "--print"], { stdin }).catch(() => null);
    if (!ran) continue; // not installed there
    return ran.stdout.trim() ? (JSON.parse(ran.stdout) as { glyph: string }).glyph : null;
  }
  return null;
}
