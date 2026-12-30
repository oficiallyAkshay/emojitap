---
name: emojitap
description: Install and wire up emojitap, which turns an agent's own hook events into an emoji title, reply prefix, status line and chat reaction. Use when a user asks to add emoji status/reactions to a coding agent, or asks what emojitap is and how to set it up.
---

# emojitap

emojitap turns a hook event (tool call, prompt, stop, ...) into an emoji: a terminal
title, a reply prefix, a status line, or a chat reaction, depending on the host. It is
zero-dependency and reads no file content, tool arguments, or MCP server names — only a
tool's own name and one redacted detail (`src/hook/redact.ts`).

## Claude Code

Install the plugin from this repository's marketplace:

```
/plugin marketplace add oficiallyAkshay/emojitap
/plugin install emojitap@emojitap
```

This wires every hook event to `emojitap hook claude`, plus an async `emojitap pick` on
`PreToolUse` for a per-step emoji. The hook list is in `docs/guides/claude-code.md`.

To also show the current state in your terminal's status line, add to your own
`settings.json`:

```json
{
  "statusLine": { "type": "command", "command": "emojitap statusline" }
}
```

## Other coding agents

Grok Build, GitHub Copilot CLI, Cursor CLI, Amp and OpenCode v2 show the current step in their
own status line or footer. See `docs/agents.md` for every agent emojitap looked at and
`recipes/<agent>.md` for each exact config.

## As a library

```
npm i github:oficiallyAkshay/emojitap
```

```ts
import { react } from "emojitap";
```

See `references/contract.md` in this repository for the full `react()`/`Surface`/`Ops`
shapes used by the Slack, GitHub and callback adapters.

## Choosing a decider

`EMOJITAP_DECIDER` selects how the per-step emoji is picked: `keywords` (default, no
network), `decider` or `openai-style`. The variables each one needs are listed once, in
`docs/reference/cli.md` (Environment variables). `OPENAI_API_KEY` alone never turns a
model decider on.
