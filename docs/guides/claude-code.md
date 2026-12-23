# Claude Code

## Install

```
/plugin marketplace add oficiallyAkshay/emojitap
/plugin install emojitap@emojitap
```

This wires `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`,
`PostToolUseFailure`, `SubagentStart`, `SubagentStop`, `Notification`, `MessageDisplay`, `Stop`,
`StopFailure` and `SessionEnd` (twelve hooks) to `emojitap hook claude`, plus an async `emojitap pick` on `PreToolUse` for a per-step emoji.
See `plugins/emojitap/hooks/hooks.json`.

## What you get

- The terminal window title changes with the session's state (queued, running, waiting on you,
  done, ...), via an OSC 0 escape sequence. This shows in a normal terminal tab; inside tmux it
  needs the setting under [tmux](#tmux) below.
- The next reply is prefixed with the glyph `emojitap pick` chose for the last tool call, on
  screen only: the saved transcript is unchanged.

Below, a session that read a file, searched, listed a directory and ran a shell command; the
reply is prefixed with the glyph emojitap picked for that step.

<p align="center"><img src="../assets/claude-code-run.png" alt="A Claude Code session reply, prefixed with the glyph emojitap picked for the step" width="700"></p>

## Status line

To also show the current state in your terminal's own status line, add to your `settings.json`:

```json
{
  "statusLine": { "type": "command", "command": "emojitap statusline" }
}
```

## tmux

tmux swallows OSC sequences from the pane it hosts by default, which hides the window-title
updates above. Add to `~/.tmux.conf`:

```
set -g allow-passthrough on
```

## Choosing a decider

See [deciders reference](../reference/deciders.md). `EMOJITAP_DECIDER` defaults to `keywords`,
which needs no key and makes no network call.
