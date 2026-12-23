// emojitap for OpenCode v2, server half: records each step in emojitap's session file.
// The CLI half (tui.tsx) shows it in the prompt footer. API:
// https://opencode.ai/v2/docs/build/plugins/ (fetched 2026-10-11).
// Documented, fixture-tested, not live-tested.
import { Plugin } from "@opencode/plugin";
import { record } from "./emojitap.ts";

export default Plugin.define({
  id: "emojitap",
  async setup(ctx) {
    // The hooks only read their events, so the prompt, the tool input and the result
    // pass through unchanged.
    const hooks = await Promise.all([
      ctx.session.hook("prompt", (e) => record({ event: "prompt", sessionID: e.sessionID })),
      ctx.tool.hook("execute.before", (e) =>
        record({ event: "execute.before", tool: e.tool, input: e.input, sessionID: e.sessionID }),
      ),
      ctx.tool.hook("execute.after", (e) =>
        record({ event: "execute.after", status: e.status, tool: e.tool, input: e.input, sessionID: e.sessionID }),
      ),
    ]);
    return () => Promise.all(hooks.map((hook) => hook.dispose()));
  },
});
