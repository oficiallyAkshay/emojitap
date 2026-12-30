// emojitap for Amp: shows the current step's emoji in Amp's CLI status line.
// Copy to ~/.config/amp/plugins/emojitap.ts (or .amp/plugins/ in a project) with the
// `emojitap` command on PATH. API: https://ampcode.com/manual/plugin-api (fetched 2026-10-11).
// Documented, fixture-tested, not live-tested.
import type { PluginAPI } from "@ampcode/plugin";

export const description = "Shows the current step's emoji in the status line (emojitap).";

// Linux refuses an environment string over 128 KiB ("Argument list too long"), so only what
// the hook's redaction reads goes over: the leading part of a command, the end of a path
// (its extension) and, for a pattern or glob, just that one is present.
const trimInput = (input: unknown) => {
  if (typeof input !== "object" || input === null) return {};
  const from = input as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const key of ["command", "file_path", "filePath", "path"]) {
    const value = from[key];
    if (typeof value === "string") out[key] = key === "command" ? value.slice(0, 1024) : value.slice(-256);
  }
  for (const key of ["pattern", "glob"]) if (typeof from[key] === "string") out[key] = "x";
  return out;
};

export default function (amp: PluginAPI) {
  // Hidden until its first update, per the API docs.
  const item = amp.createStatusItem();
  let last = Promise.resolve();

  // Events run one after another so a slow update never overwrites a newer one. The
  // event travels in EMOJITAP_EVENT because Amp's shell documents no stdin.
  const show = (event: Record<string, unknown>) => {
    // Caught here, not left to the caller: an uncaught rejection would poison `last`
    // forever, since every later event chains off it and a rejected promise's `.then`
    // callback never runs.
    last = last
      .then(async () => {
        const result = await amp.$`EMOJITAP_EVENT=${JSON.stringify(event)} emojitap hook amp`;
        const text = result.stdout.trim();
        if (result.exitCode === 0 && text) item.update({ text });
      })
      .catch(() => {});
  };

  // No session.end: Amp's plugin API (PluginEventMap: session.start, tool.call, tool.result,
  // agent.start, agent.end, changes.prompt) documents no event for a thread ending, so this
  // plugin cannot send one. Its session files are cleared by emojitap's age sweep (files
  // over 7 days old, removed on the next write), not by the host.
  // tool.call is not used: its handler must return an action, and the docs do not say
  // whether `allow` skips Amp's own permission prompt. These handlers return nothing,
  // which tool.result and agent.end accept as "no change".
  amp.on("session.start", (e) => show({ event: "session.start", thread: e.thread }));
  amp.on("agent.start", (e) => show({ event: "agent.start", thread: e.thread }));
  amp.on("tool.result", (e) =>
    show({ event: "tool.result", status: e.status, tool: e.tool, input: trimInput(e.input), thread: e.thread }),
  );
  amp.on("agent.end", (e) => show({ event: "agent.end", status: e.status, thread: e.thread }));
}
