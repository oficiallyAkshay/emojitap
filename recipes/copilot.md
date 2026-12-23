# emojitap with GitHub Copilot CLI

Status: documented, fixture-tested, not live-tested. Sources (fetched 2026-10-11):
hooks https://docs.github.com/en/copilot/reference/hooks-reference, status line
https://github.com/github/docs/blob/main/content/copilot/reference/copilot-cli-reference/cli-config-dir-reference.md

## What you get

The status line below the input box shows the current step's emoji and a short label. The
Copilot desktop app ignores `statusLine` (https://github.com/github/copilot-cli/issues/4813).

## Install

```
npm i -g github:oficiallyAkshay/emojitap
```

## Wire the hooks

`~/.copilot/hooks/emojitap.json` (or `.github/hooks/emojitap.json` in a repo). The event
names are PascalCase on purpose: Copilot then sends snake_case payloads with Claude tool names
(`Bash`, `Read`), the shape emojitap reads.

```json
{
  "version": 1,
  "hooks": {
    "SessionStart": [{ "type": "command", "bash": "emojitap hook copilot" }],
    "UserPromptSubmit": [{ "type": "command", "bash": "emojitap hook copilot" }],
    "PreToolUse": [{ "type": "command", "bash": "emojitap hook copilot" }],
    "PostToolUse": [{ "type": "command", "bash": "emojitap hook copilot" }],
    "PostToolUseFailure": [{ "type": "command", "bash": "emojitap hook copilot" }],
    "Notification": [{ "type": "command", "bash": "emojitap hook copilot" }],
    "Stop": [{ "type": "command", "bash": "emojitap hook copilot" }],
    "ErrorOccurred": [{ "type": "command", "bash": "emojitap hook copilot" }],
    "SessionEnd": [{ "type": "command", "bash": "emojitap hook copilot" }]
  }
}
```

## Wire the status line

Merge into `~/.copilot/settings.json` (user level only):

```json
{
  "statusLine": { "type": "command", "command": "emojitap statusline copilot", "refreshInterval": 1 }
}
```

Without `refreshInterval` Copilot reruns the command "only when the session state changes";
`1` second is the documented minimum. The docs name no experimental switch for `statusLine`.

## What the hook prints

Nothing. Empty stdout is documented as no decision ("proceeds with default behavior"), so
approvals and flow are unchanged.

## Not verified

The docs call the status-line input "session JSON" without listing its fields.
`emojitap statusline copilot` reads `session_id` or `sessionId`; when neither names a session
its hooks wrote, it shows Copilot's most recent step instead.
