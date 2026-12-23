# emojitap with Grok Build

Status: documented, fixture-tested, not live-tested. Sources (fetched 2026-10-11):
hooks https://docs.x.ai/build/features/hooks, status line
https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-pager/docs/user-guide/25-status-line.md

## What you get

The status line row under the prompt shows the current step's emoji and a short label
(`running npm`, `reading`, `done`). Grok reruns the status-line command "continuously
while a turn runs", so the emoji moves step by step in that one spot. Minimal mode has no
status-line row, so nothing shows there.

## Install

```
npm i -g github:oficiallyAkshay/emojitap
```

## Wire the hooks

`~/.grok/hooks/emojitap.json` (or `<project>/.grok/hooks/emojitap.json`). No `matcher`
means every tool.

```json
{
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "command": "emojitap hook grok" }] }],
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "emojitap hook grok" }] }],
    "PreToolUse": [{ "hooks": [{ "type": "command", "command": "emojitap hook grok" }] }],
    "PostToolUse": [{ "hooks": [{ "type": "command", "command": "emojitap hook grok" }] }],
    "PostToolUseFailure": [{ "hooks": [{ "type": "command", "command": "emojitap hook grok" }] }],
    "PermissionDenied": [{ "hooks": [{ "type": "command", "command": "emojitap hook grok" }] }],
    "Notification": [{ "hooks": [{ "type": "command", "command": "emojitap hook grok" }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "emojitap hook grok" }] }],
    "StopFailure": [{ "hooks": [{ "type": "command", "command": "emojitap hook grok" }] }],
    "SessionEnd": [{ "hooks": [{ "type": "command", "command": "emojitap hook grok" }] }]
  }
}
```

## Wire the status line

`~/.grok/config.toml`:

```toml
[ui.status_line]
type = "command"
command = "emojitap statusline grok"
```

## What the hook prints

Nothing, and it exits 0. Grok ignores stdout on passive events, and on `PreToolUse` only a
`deny` decision or exit 2 blocks a tool, so approvals and flow are unchanged.

## Grok runs Claude Code's and Cursor's hooks too

Grok also reads `.claude/settings.json` and `.cursor/hooks.json`. When emojitap is wired there
as well, `emojitap hook claude` and `emojitap hook cursor` see `GROK_HOOK_EVENT` and exit
silently, so each Grok event is counted once.
