# Deciders

A `Decider` (`references/contract.md` section 3) answers one question: which emoji fits this
step, from a list of option names. `fun` mode calls it with a deadline; a decider that times
out, errors, or answers something outside the option list falls back to `keep` rather than
guessing.

| Decider | Needs | Default deadline | Proof |
| --- | --- | --- | --- |
| `keywords` | nothing | 0 ms (no call to wait on) | live-proven: it's the default path for every Claude Code step |
| `decider` | `EMOJITAP_DECIDER_API_KEY` | 1000 ms | live-proven against the real API (`src/deciders/decider.ts`) |
| `openai-style` | `EMOJITAP_DECIDER_URL`, `EMOJITAP_DECIDER_MODEL`, optional `EMOJITAP_DECIDER_KEY` | 10000 ms | fixture-proven only: no live OpenAI-compatible endpoint in this repo's tests |

## `keywords`

Matches a tool's `kind` (e.g. `shell:npm`) against a built-in table first: `read`, `edit`,
`write`, `shell`, `search`, `list`, `test`, `web`, `git`, `package`, `think`, `delegate`, `plan`, each mapped to one emoji. Then it
falls back to whole-word matches against the step's text. No network call, so its deadline is
0 ms.

## `decider`

Calls TypeSafe's System One choice endpoint. Above 255 options it asks a two-step question: pick
a category, then pick inside it. 255 is this project's own batch size for that fallback, not a
documented vendor limit.

## `openai-style`

Calls any endpoint that speaks the OpenAI chat-completions shape, asking for a structured
`{"answer": "<name>"}` reply via `response_format`. Falls back to reading the reply as plain
text for a server that ignores `response_format`.

## Wiring one in

```ts
import { keywords, decider, openaiStyle } from "emojitap";
```

`EMOJITAP_DECIDER` picks which one `emojitap pick` builds; see the [CLI reference](cli.md).
As a library, construct any `Decider` directly and pass it to `react()`'s `decider` option.
