# Claude Code mod: the step's emoji on the thinking line

`mods/emojitap` is a Claude Code mod (function hooks, Claude Code 2.1.295 or newer) that
puts each step's emoji on the line that animates while a turn runs:

```
✻ 💻️ Running sleep… (4s · ↓ 159 tokens)
✻ 🔍️ Searching… (16s · ↓ 312 tokens)
✳ 📖 Reading… (2s · ↓ 10 tokens)
```

Before a turn's first tool call the line keeps Claude Code's own word (`✻ Creating…`), and
when the turn ends the line goes back to Claude Code. The mod draws no status entry: Claude
Code draws a mod's entry with a leading ⚠ and the mod's name, which reads as an error, and the
hook plugin's status line already shows the step there.

## Run it

From a checkout, for one session:

```
claude --plugin-dir /path/to/emojitap/mods/emojitap
```

For sessions the desktop app starts, name the folder in `CLAUDE_CODE_PLUGIN_DIRS` (the
process environment or the `env` block of `~/.claude/settings.json`).

## What the line says

| Step | Line |
| --- | --- |
| Read, or `cat`/`head`/`tail`/`less` | 📖 Reading |
| Edit, NotebookEdit | ✏️ Editing |
| Write | 📝 Writing |
| Grep, Glob, or `grep`/`rg`/`ag`/`ack`/`find`/`fd` | 🔍️ Searching |
| `ls`, `tree` | 📂 Listing files |
| `pytest`, `jest`, `vitest` | 🧪 Testing |
| WebFetch, WebSearch, `curl`, `wget` | 🌐 Browsing the web |
| `npm`, `pnpm`, `yarn`, `pip`, `uv`, `cargo`, `go` | 📦️ Running npm (the program's name) |
| `git` (Version control) | 🔀 Running git |
| Any other shell program | 💻️ Running sleep (the program's name) |
| Agent, Task | 👥 Delegating |
| TodoWrite, TaskCreate | 📋️ Planning |
| Any other tool, an MCP tool included | 🤔 Using list_events (the tool's own name) |

ToolSearch only loads another tool, so it never changes the line.

## What it shows of a call

The same as the library's coding-agent hook (`src/hook/redact.ts`): the tool's own name,
never an MCP server's, and for a shell call the program's name alone, past `VAR=value`
assignments and `env`/`sudo`/`time`/`nohup`. A program name that does not match `^[a-z]+[0-9.]*$` (lowercase letters, then an optional version such as `python3.12`)
reads as "a command", and a tool name longer than 40 characters or with anything but letters, digits, `_` and `-` reads as "tool". No argument, path or file content reaches the line.

## How it picks

The emoji is first the keywords decider's pick for the step's kind, the one the hook makes too. A
mod cannot import the library, so `mods/emojitap/hooks/step.ts` carries a copy of the kind table,
and `hooks/redact.ts` is generated from the redaction of `src/hook/redact.ts`; `test/mod.test.ts` fails the build when that copy and the library disagree. One
difference: the library's git emoji (twisted_rightwards_arrows) is outside the fun vocabulary, so
the decider keeps the previous pick there; the mod has no previous pick to keep and shows the
Version control emoji (🔀) for git.

The line shows the keywords emoji at once and swaps in a model's when it lands, only if the line
is still on that call; it never waits on the model, and on any failure it keeps the keywords emoji.
The model is asked one of two ways.

| Model decider | Set where | Surfaces | How the mod asks |
| --- | --- | --- | --- |
| Decider | the mod's `deciderKey` setting | terminal and desktop | directly, over Claude Code's own network call |
| Decider or openai-style | `EMOJITAP_DECIDER` where Claude Code starts | terminal only | through `emojitap pick --print` |

The `deciderKey` setting wins when both are set.

### The decider, on every surface

Set the key once. The field is marked sensitive, so the config menu never draws it, and
installing the mod from the marketplace shows a screen that sets it into Claude Code's secure
storage. For a mod loaded with `--plugin-dir` or `CLAUDE_CODE_PLUGIN_DIRS`, it goes in a settings
file such as `~/.claude/settings.json` (Claude Code 2.1.295 hands it to the mod from there):

```json
{ "pluginConfigs": { "emojitap-mod": { "options": { "deciderKey": "<your TypeSafe key>" } } } }
```

The mod then sends the decider what the library's decider sends for the step: the redacted text the
hook builds ("Bash sleep", "Read ts", "Read secret-file"), never an argument, a path or file
content, as the same two questions (the emoji's Emojibase subgroup, then the emoji among that
subgroup's options). `mods/emojitap/hooks/decider.ts` carries a copy of the library's request and
`mods/emojitap/hooks/vocab.ts` a copy of the hook's fun options with their glyphs and
subgroups and `mods/emojitap/hooks/kinds.ts` the step-kind tables of `data/kinds.json`, because
Claude Code installs a plugin by copying its folder alone. `test/mod.test.ts`
fails the build when any copy drifts: it runs the library's decider and the mod over the same
decider replies and requires the same requests and the same answer. After `data/` changes, rewrite both
copies with `node --experimental-strip-types mods/emojitap/scripts/gen-vocab.ts`.

This path writes nothing to the hook's session file; with the hook plugin installed, its own
`pick` sets the title and status line.

### Any model decider, through the library's command (terminal only)

With `EMOJITAP_DECIDER=decider` or `openai-style` and no `deciderKey`, the mod runs `emojitap pick
--print` for each step, in the background. That command runs the configured decider exactly as
the hook's `pick` does, writes the pick to the hook's session file (so the title and status line
show it too) and prints it as one line of JSON:

```
{"name":"zzz","glyph":"💤","label":"running sleep"}
```

It prints nothing when the decider keeps, fails or runs out of time, or when another pick for the
session is already in flight. Live, with the decider:

```
✻ 💤 Running sleep… (3s · ↓ 298 tokens · thought for 2s)
✳ 🕵️ Searching… (16s · ↓ 485 tokens · thinking)
```

What this path needs:

- The command is `plugins/emojitap/bin/emojitap` in the same checkout as the mod; the mod finds
  it beside itself, so the hook plugin does not have to be installed. The command needs Node 22+
  on `PATH` and the built `dist/` (committed).
- `$.process.run` runs on the CLI only; on the desktop app this path keeps the keywords emoji.
- With the hook plugin installed as well, its own `pick` (an async PreToolUse hook) and the mod's
  run for the same step; whichever takes the session's pick lock first decides, and the other
  prints nothing. The mod starts its run before the engine dispatches PreToolUse hooks; the live
  run above had both plugins installed, and the mod's run won on both steps captured. A step
  where it loses keeps the keywords emoji on the line while the title and status line get the
  model's.

## Develop

```
claude plugin validate mods/emojitap   # manifest, hooks module, state contract
npx tsc -p mods/emojitap               # once a session has laid .claude-plugin/types/
```

`hooks/register.ts` only wires the engine's events to state; every choice the thinking line and
the agent card make (the step's words, each surface's emoji, a late model pick, a card's rows)
lives in `hooks/step.ts`, which `test/mod.test.ts` covers on every pull request. The live run above
is the terminal's command path; the desktop app's wiring is not exercised by a test.
