<p align="center"><img alt="emojitap logo" src="assets/logo.svg" width="96" height="96"></p>

<h1 align="center">💃 emojitap</h1>

<p align="center"><b>Turns an agent's events into the one right emoji, on Slack, GitHub and your terminal.</b></p>

<p align="center">Any context in, one emoji out, instantly. emojitap watches a status change or a tool call and keeps exactly one emoji on the right message, title or line.</p>

<p align="center"><b><a href="https://oficiallyakshay.github.io/emojitap/">Try it on the emojitap website</a></b></p>

<p align="center">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/github/license/oficiallyAkshay/emojitap?logo=github&logoColor=white"></a>
  <a href="https://github.com/oficiallyAkshay/emojitap"><img alt="clones" src="https://img.shields.io/badge/dynamic/json?url=https://raw.githubusercontent.com/oficiallyAkshay/emojitap/badges/clones.json&query=$.badge&label=clones&logo=github&logoColor=white"></a>
</p>

<p align="center">Works with<br>
  <a href="https://github.com/anthropics/claude-code"><img alt="Claude Code" src="https://img.shields.io/badge/Claude%20Code-1e1b4b?logo=claude&logoColor=white"></a>
</p>

## Features

emojitap makes two things: a status that's always right, and a per-step pick when you want one.

<p align="center">⚡<br><b>No key to start</b><br>Status mode reads a fixed table from state to reaction. No credential, no network call.</p>

<p align="center">🪞<br><b>Never two at once</b><br>The old status reaction comes off the moment the new one goes on, on every surface.</p>

<p align="center">🔒<br><b>Private stays private</b><br>Only a tool's own name and one redacted detail ever leave the machine.</p>

<p align="center">🧵<br><b>One engine, every surface</b><br>Slack, GitHub, iMessage, Telegram, Claude Code, Grok Build, Copilot CLI, Cursor CLI, Amp and OpenCode, through the same diff rules.</p>

## In action

<p align="center">
  <img src="docs/assets/claude-code-run.png" alt="A Claude Code session reply, prefixed with the glyph emojitap picked for the step" width="700">
</p>
<p align="center">A Claude Code reply, prefixed with the glyph emojitap picked for the step that produced it.</p>

Real Slack and GitHub runs against the live reaction APIs: see
[docs/evidence/live-runs.md](docs/evidence/live-runs.md). Pinned by the conformance fixtures:
see [`spec/cases/`](spec/cases/).

## Fit

**Use it when**
- Your agent or bot already fires hook events, and you want each one to land as one emoji, a
  Slack reaction, a GitHub reaction, or a terminal title, instead of a wall of status messages.
- You're wiring Claude Code, Grok Build, GitHub Copilot CLI, Cursor CLI, Amp or OpenCode and
  want a window title, status line or (Claude Code) reply prefix with no hook code of your own.
  Codex CLI and Gemini CLI are not built: see [coding agents](docs/agents.md).
- You want the status and fun diff rules, slot handling, look-alike filtering, a decider
  contract, for a chat surface of your own.

**Look elsewhere when**
- Your surface isn't Slack, GitHub, iMessage or Telegram: write a `Surface` table for it and
  call `react()` directly, which is most of what the built-in ones do.
- You want a model to see file contents, diffs or MCP server names: emojitap only ever sends a
  tool's own name and one redacted detail.
- You need it from npm or PyPI today: install is from GitHub only for now.

It comes as a TypeScript library, a Python library and a Claude Code plugin. Install the
library from this GitHub repository with npm or pip, as the [library guide](docs/guides/library.md#install)
shows, and the plugin as the [Claude Code guide](docs/guides/claude-code.md) shows.

## Use it

Give it some context and the names it may pick from, and it gives back one. In TypeScript:

```ts
import { keywords } from "emojitap";

const decider = keywords({ keywords: { rocket: ["deploy"], bug: ["fix"] } });
const { answer } = await decider.decide({
  question: "Which emoji fits this step?",
  options: ["rocket", "bug"],
  context: "Deploy the docs site",
  deadlineMs: 1000,
});
console.log(answer); // rocket
```

In Python:

```python
from emojitap import DecideRequest, keywords

decider = keywords({"rocket": ["deploy"], "bug": ["fix"]})
result = decider.decide(
    DecideRequest(
        question="Which emoji fits this step?",
        options=["rocket", "bug"],
        context="Deploy the docs site",
        deadline_ms=1000,
    )
)
print(result.answer)  # rocket
```

The keyword decider needs no key and makes no network call. To keep a status emoji on a Slack
message or a GitHub issue, see the [library guide](docs/guides/library.md).

## Security and limits

No credential by default. Turning on a model decider (see the
[deciders reference](docs/reference/deciders.md)) sends its own key as that one request's
bearer token; a common key such as `OPENAI_API_KEY` alone never does.

- ❌ reads file contents, tool arguments or MCP server names
- ❌ sends telemetry
- ❌ updates itself

By default no decider is selected, so emojitap makes no network call at all; GitHub's 8
reactions and iMessage's 6 tapbacks also have no reaction that reads as a neutral "done" or
"failed," and the defaults picked for them can be overridden with your own status map (see the
[surfaces reference](docs/reference/surfaces.md)).
