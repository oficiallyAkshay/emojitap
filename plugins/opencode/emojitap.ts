// The two calls both OpenCode plugin halves make to the `emojitap` command on PATH.
import { execFile } from "node:child_process";

function run(args: string[], payload: Record<string, unknown>): Promise<string> {
  return new Promise((resolve) => {
    const child = execFile("emojitap", args, (error, stdout) => resolve(error ? "" : stdout.trim()));
    child.stdin?.end(JSON.stringify(payload));
  });
}

/** Records one event in emojitap's session file; a failure never touches the session. */
export async function record(event: Record<string, unknown>): Promise<void> {
  await run(["hook", "opencode"], event);
}

/** The current step for a session, or "" when emojitap is unavailable. */
export function currentStep(sessionID: string): Promise<string> {
  return run(["statusline", "opencode"], { session_id: sessionID });
}
