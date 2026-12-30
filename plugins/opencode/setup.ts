// The server half's setup, apart from Plugin.define so a test can run it without the host.
import { record } from "./emojitap.ts";

type Hook = { dispose(): unknown };
type Hooked = (name: string, handler: (e: any) => unknown) => Promise<Hook>;
export interface SetupContext {
  session: { hook: Hooked };
  tool: { hook: Hooked };
}

export async function setup(ctx: SetupContext): Promise<() => Promise<unknown>> {
  // Every session this plugin recorded, so shutdown can end each one.
  const seen = new Set<string>();
  const note = (sessionID: unknown) => {
    if (typeof sessionID === "string" && sessionID) seen.add(sessionID);
  };
  // No host session-end event exists (OpenCode v2's session hooks name none), so the
  // host's teardown stands in: the dispose callback below sends session.end for each
  // recorded session. A crash skips it; emojitap's age sweep (session files over 7 days
  // old, removed on the next write) is the backstop.
  // The hooks only read their events, so the prompt, the tool input and the result
  // pass through unchanged.
  const hooks = await Promise.all([
    ctx.session.hook("prompt", (e) => (note(e.sessionID), record({ event: "prompt", sessionID: e.sessionID }))),
    ctx.tool.hook(
      "execute.before",
      (e) => (note(e.sessionID), record({ event: "execute.before", tool: e.tool, input: e.input, sessionID: e.sessionID })),
    ),
    ctx.tool.hook(
      "execute.after",
      (e) =>
        (note(e.sessionID),
        record({ event: "execute.after", status: e.status, tool: e.tool, input: e.input, sessionID: e.sessionID })),
    ),
  ]);
  return async () => {
    await Promise.all(hooks.map((hook) => hook.dispose()));
    const ids = [...seen];
    seen.clear();
    for (const sessionID of ids) await record({ event: "session.end", sessionID });
  };
}
