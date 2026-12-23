# emojitap with Cursor CLI

Status: documented, fixture-tested, not live-tested; the `statusLine` keys are partly
confirmed (below). Sources (fetched 2026-10-11): hooks https://cursor.com/docs/agent/hooks,
CLI changelog https://cursor.com/docs/cli/changelog, CLI configuration
https://cursor.com/docs/cli/reference/configuration

## What you get

The `agent` CLI's prompt footer shows the current step's emoji and a short label. The Cursor
editor has no status-line command, so this is CLI only.

## Install

```
npm i -g github:oficiallyAkshay/emojitap
```

## Wire the hooks

`~/.cursor/hooks.json` (or `.cursor/hooks.json` in a project):

```json
{
  "version": 1,
  "hooks": {
    "sessionStart": [{ "command": "emojitap hook cursor" }],
    "beforeSubmitPrompt": [{ "command": "emojitap hook cursor" }],
    "afterAgentThought": [{ "command": "emojitap hook cursor" }],
    "preToolUse": [{ "command": "emojitap hook cursor" }],
    "postToolUse": [{ "command": "emojitap hook cursor" }],
    "postToolUseFailure": [{ "command": "emojitap hook cursor" }],
    "stop": [{ "command": "emojitap hook cursor" }],
    "sessionEnd": [{ "command": "emojitap hook cursor" }]
  }
}
```

## Wire the status line

Merge into `~/.cursor/cli-config.json`:

```json
{
  "version": 1,
  "statusLine": { "type": "command", "command": "emojitap statusline cursor" }
}
```

## What the hook prints

`{}`. It sets no `permission`, no `continue` and no `followup_message`, and Cursor's hooks fail
open unless `failClosed` is set, so approvals and flow are unchanged.

## Partly confirmed

- `statusLine`: the changelog confirms a custom command in the prompt footer, throttled while
  streaming. The key names `type` and `command` come from community tools that mirror Claude
  Code's schema, not from Cursor's own reference.
- The payload a status-line command receives is undocumented. `emojitap statusline cursor`
  reads `conversation_id` or `session_id`; when neither names a session its hooks wrote, it
  shows Cursor's most recent step instead.
- The hooks page documents `hooks.json` for the editor and says the CLI runs `workspaceOpen`;
  a forum report from early 2026 said the CLI ignored hooks.

## Cursor runs Claude Code's hooks too

The changelog says Claude Code `settings.json` hooks are "read and merged". If emojitap is
wired in `~/.claude/settings.json`, Cursor also runs `emojitap hook claude` with its own
payloads; emojitap does not detect that case.
