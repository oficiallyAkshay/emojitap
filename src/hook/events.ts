import type { State } from "../types.ts";

export const AGENTS = ["claude", "grok", "copilot", "cursor", "amp", "opencode"] as const;
export type Agent = (typeof AGENTS)[number];

// Each table maps the event name an agent's adapter reads (agents.ts) to a state. A
// session-end event clears the session file instead (SESSION_END in agents.ts), and
// Claude Code's SessionEnd and MessageDisplay are handled directly in cli.ts, so none
// of those appear below. "running" with a tool shows that tool's pick; without one, the
// thinking pick.

// Claude Code hook events: https://code.claude.com/docs/en/hooks (fetched 2026-10-11).
const CLAUDE_EVENT_STATE: Partial<Record<string, State>> = {
  SessionStart: "queued",
  UserPromptSubmit: "running",
  PreToolUse: "running",
  PostToolUse: "running",
  PostToolUseFailure: "blocked",
  Notification: "waiting_on_you",
  Stop: "done",
  StopFailure: "failed",
};

// Grok Build hook events: https://docs.x.ai/build/features/hooks (fetched 2026-10-11).
const GROK_EVENT_STATE: Partial<Record<string, State>> = {
  SessionStart: "queued",
  UserPromptSubmit: "running",
  PreToolUse: "running",
  PostToolUse: "running",
  PostToolUseFailure: "blocked",
  PermissionDenied: "blocked",
  Notification: "waiting_on_you",
  Stop: "done",
  StopFailure: "failed",
};

// GitHub Copilot CLI hook events, configured under their PascalCase names so payloads
// arrive in the snake_case, Claude-tool-named format:
// https://docs.github.com/en/copilot/reference/hooks-reference (fetched 2026-10-11).
const COPILOT_EVENT_STATE: Partial<Record<string, State>> = {
  SessionStart: "queued",
  UserPromptSubmit: "running",
  PreToolUse: "running",
  PostToolUse: "running",
  PostToolUseFailure: "blocked",
  Notification: "waiting_on_you",
  Stop: "done",
  ErrorOccurred: "failed",
};

// Cursor hook events (hooks.json, shared by the editor and the `agent` CLI); `stop`
// carries its outcome in `status`: https://cursor.com/docs/agent/hooks (fetched 2026-10-11).
const CURSOR_EVENT_STATE: Partial<Record<string, State>> = {
  sessionStart: "queued",
  beforeSubmitPrompt: "running",
  afterAgentThought: "running",
  preToolUse: "running",
  postToolUse: "running",
  postToolUseFailure: "blocked",
  "stop:completed": "done",
  "stop:aborted": "stopped",
  "stop:error": "failed",
};

// Amp plugin events, with tool.result and agent.end carrying their outcome in `status`.
// tool.call is deliberately absent: its handler must return an action, and the docs do
// not say whether `allow` skips Amp's own permission prompt:
// https://ampcode.com/manual/plugin-api (fetched 2026-10-11).
const AMP_EVENT_STATE: Partial<Record<string, State>> = {
  "session.start": "queued",
  "agent.start": "running",
  "tool.result:done": "running",
  "tool.result:error": "blocked",
  "tool.result:cancelled": "stopped",
  "agent.end:done": "done",
  "agent.end:error": "failed",
  "agent.end:cancelled": "stopped",
};

// OpenCode v2 plugin hooks (session "prompt", tool "execute.before"/"execute.after" with
// status completed|error) and the CLI event that ends a run:
// https://opencode.ai/v2/docs/build/plugins/ and https://opencode.ai/v2/docs/build/plugins/cli/
// (fetched 2026-10-11).
const OPENCODE_EVENT_STATE: Partial<Record<string, State>> = {
  prompt: "running",
  "execute.before": "running",
  "execute.after:completed": "running",
  "execute.after:error": "blocked",
  "session.execution.succeeded": "done",
};

const EVENT_STATE: Record<Agent, Partial<Record<string, State>>> = {
  claude: CLAUDE_EVENT_STATE,
  grok: GROK_EVENT_STATE,
  copilot: COPILOT_EVENT_STATE,
  cursor: CURSOR_EVENT_STATE,
  amp: AMP_EVENT_STATE,
  opencode: OPENCODE_EVENT_STATE,
};

export function eventState(agent: Agent, eventName: string): State | undefined {
  return EVENT_STATE[agent][eventName];
}

export function isAgent(value: string): value is Agent {
  return (AGENTS as readonly string[]).includes(value);
}
