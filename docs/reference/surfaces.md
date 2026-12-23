# Surfaces

A `Surface` (`references/contract.md` section 3) is data: a name, which reaction names it
accepts, a `State → reaction` status table, whether it has a separate fun slot, and how many
reaction slots it has. `react()` and `funOptions()` take a `Surface`; they never call a network
themselves, since an adapter applies the `Ops` they return instead.

## Built-in surfaces (`data/surfaces/*.json`)

| Surface | Reactions | Slots | Status table source | Proof |
| --- | --- | --- | --- | --- |
| Slack | any of 1,972 shortcodes at or below the newest broadly-supported emoji version | 2 | this project's own choice | [live-proven](../evidence/live-runs.md) (`src/adapters/slack.ts` against the real API) |
| GitHub | the 8 fixed reaction contents | 2 | this project's own choice | [live-proven](../evidence/live-runs.md) (`src/adapters/github.ts` against the real API) |
| iMessage | the 6 tapback types | 1 | Apple's tapback set | fixtures only: no public API to call live |
| Telegram | the `ReactionTypeEmoji` allowed list | 1 | Telegram Bot API docs | fixtures only: no live call in this repo |

Slot count sets how status and a fun pick interact (contract.md rule 4): two slots keep them in
separate reactions; one slot (iMessage, Telegram) means they replace each other, and `done`,
`failed` and `stopped` always clear the fun slot either way.

## Coding-agent hosts

| Host | What you get | Proof |
| --- | --- | --- |
| Claude Code | reply prefix, terminal window title, status line | [live-proven](../evidence/live-runs.md) |
| Grok Build, GitHub Copilot CLI, Cursor CLI, Amp, OpenCode v2 | a status line or footer item | documented, fixture-tested, not live: see [coding agents](../agents.md) |

No desktop chat app, Claude, ChatGPT, Codex, Cursor or Grok, exposes a per-message reaction a
program can set. In a terminal host, emojitap shows the same state as a reply prefix and a
window title instead; see [CLI reference](cli.md).

## Everything else

A recipe exists for iMessage and Telegram (`callback()` + `toReplace()` for the one-slot
surfaces), checked only against fixtures. Discord, WhatsApp, Microsoft Teams and Linear are
reachable the same way through a chat-automation platform such as vercel/chat, which this repo
has not tested against.

## Known gaps in the fixed sets

GitHub's 8 reactions and iMessage's 6 tapbacks were both designed for human replies, not a
state machine: neither has a reaction that reads as a neutral "done" or "failed." See
[data.md](data.md#limits) for the defaults this project picked anyway and how to
override them.
