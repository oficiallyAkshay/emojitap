# CLI reference

`emojitap` ships as a single binary (`dist/hook/cli.js`) with three commands. Each reads one
JSON object from stdin, the hook payload a host sends, and writes one line to stdout.

## `emojitap hook <agent>`

`<agent>` is `claude`, `grok`, `copilot`, `cursor`, `amp` or `opencode`. Maps the host's own
hook event name to a `State` (see [surfaces](surfaces.md)) and writes the matching status
display:

- `claude`: `{"terminalSequence": "\u001b]0;<glyph> <label>\u0007"}`, an OSC 0 sequence that
  sets the terminal window title. In tmux, this needs `set -g allow-passthrough on` in
  `~/.tmux.conf`, since tmux swallows OSC sequences from the pane it hosts by default.
- `grok` / `copilot`: nothing, and `cursor`: `{}`, which each host reads as "no decision"; the
  step shows through `emojitap statusline <agent>` instead.
- `amp` / `opencode`: `<glyph> <label>`, which each host's plugin shows as its status item.

Codex CLI and Gemini CLI are not built: see [coding agents](../agents.md).

For Claude Code's `MessageDisplay` event specifically, it instead prefixes the reply text with
the session's last picked glyph (`{"hookSpecificOutput": {"hookEventName": "MessageDisplay",
"displayContent": "<glyph> <text>"}}`), once per message. A reply that opens with a heading, list
item, quote or code fence goes on the line after the glyph, so it stays a markdown block. This changes what's shown on screen
only; the saved transcript keeps the original reply text.

An event name this hook doesn't recognize produces the agent's "no decision" output and exit
code 0, never an error, since a host's hook call should never fail a session. An agent other
than those six exits 1 with no output.

## `emojitap pick [--print]`

Reads a `PreToolUse`-shaped payload (`tool_name`, `tool_input`, `session_id`) and asks the
decider selected by `EMOJITAP_DECIDER` (see [deciders](deciders.md)) for one emoji.

- Under a model decider (`decider` or `openai-style`), it stores the emoji name in the session
  file for the next reply prefix, when a session file already exists and the call is the main
  agent's (a subagent's pick is only cached). It writes no stdout unless
  you pass `--print`, which also prints the pick as one line of JSON (the Claude Code mod's call).
- Under the default `keywords` decider, it stores nothing and prints nothing, even with
  `--print`: the hook already set that pick synchronously.
- With no `session_id`, a settings problem, or a decider that already failed this session, it
  stores and prints nothing.

The hook starts it detached only for a model decider. A session-scoped lock (`acquirePickLock`)
keeps concurrent tool calls from racing on the same pick.

## `emojitap statusline`

Reads `{"session_id": "..."}` and writes `<glyph> <label>` for that session's last known status,
for a Claude Code `statusLine` command (`emojitap statusline <agent>` does the same for the
other agents above):

```json
{ "statusLine": { "type": "command", "command": "emojitap statusline" } }
```

## `emojitap --help` and `emojitap --version`

`emojitap` with no command, `emojitap --help` or `emojitap help` prints the command list and
exits 0. `emojitap --version` prints the package version and exits 0. An unknown command
prints the list on stderr and exits 1.

## Environment variables

This table is the one list of decider variables; other pages link here.

| Variable | Used by | Default |
| --- | --- | --- |
| `EMOJITAP_DECIDER` | `emojitap pick` | `keywords` (no key, no network) |
| `EMOJITAP_DECIDER_API_KEY` | the `decider` decider | none: without it, `decider` answers `keep` |
| `EMOJITAP_DECIDER_URL` | the `openai-style` decider | none: required |
| `EMOJITAP_DECIDER_KEY` | the `openai-style` decider | none: optional, sent as a bearer token |
| `EMOJITAP_DECIDER_MODEL` | the `openai-style` decider | none: required |

A common key such as `OPENAI_API_KEY` alone never turns a model decider on; only
`EMOJITAP_DECIDER` does.

See the [Claude Code guide](../guides/claude-code.md) and the recipes listed in
[coding agents](../agents.md) for each host's own hook wiring.
