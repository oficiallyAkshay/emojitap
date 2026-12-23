# Changelog

## 0.1.0 (unreleased)

First build. Not yet on npm or PyPI; install from GitHub (see the
[README](../README.md#fit)).

- Core diff engine: `react()`, `statusOps()`, `funOps()`, `funOptions()`, shared by both
  language ports and pinned by a conformance suite (`spec/cases/`, 121 cases) run in both.
- Two modes: `status` (a fixed state → reaction table, no key, no network) and `fun` (a
  per-step pick from a `Decider`).
- Three deciders: `keywords` (default, no key, no network: an offline pick from the step kind
  and text), `decider`, and `openai-style` (any OpenAI-compatible endpoint). See
  [deciders reference](reference/deciders.md).
- Slack and GitHub adapters (GitHub reactions land on issues, pull requests and comments),
  plus a `callback()`/`toReplace()` pair: any other surface takes the add and remove
  operations through one function, and one-slot surfaces like iMessage tapbacks get a single
  replace. See [library guide](guides/library.md).
- A Claude Code plugin and Agent Skill: the status and step emoji show in the window title,
  status line and reply prefix. See the [Claude Code guide](guides/claude-code.md).
- `emojitap hook <agent>` and `emojitap statusline <agent>` recipes for Grok Build, GitHub
  Copilot CLI, Cursor CLI, Amp and OpenCode, documented and fixture-tested but not
  live-tested. See [coding agents](agents.md).
- Each coding-agent step is cut to its tool name and one redacted detail before a decider sees
  it, so no argument, path or token leaves the machine.
- A fun vocabulary of action emoji from Emojibase, with face, heart and non-action symbol
  subgroups, look-alikes and a blocklist removed; see [`data/vocab.json`](../data/vocab.json)
  for the current count.
- A Python port of the core diff engine and all three deciders, standard library only.
