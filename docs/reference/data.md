# What emojitap sends, and when

Status mode needs no credential and makes no network call: it maps a state straight to a
reaction name from a `Surface` table.

Fun mode's per-step pick needs a credential only when `EMOJITAP_DECIDER` is set to `decider` or
`openai-style`; each sends its key (see [the CLI reference](cli.md#environment-variables)) as that one request's
own bearer token, to the configured endpoint only. Setting `OPENAI_API_KEY` alone never turns a
model decider on. The `keywords` decider (the default) never makes a network call.

What leaves the machine for a coding-agent step, at most: the tool's own name (an MCP server
prefix is dropped) and one redacted detail, which is a shell program's basename, a file's
extension, or a fixed label for a search. Never file contents, command arguments, file paths, or
MCP server names. See [`src/hook/redact.ts`](../../src/hook/redact.ts).

- ❌ reads file contents
- ❌ reads tool arguments or MCP server names beyond a tool's own name
- ❌ sends telemetry
- ❌ updates itself

## Limits

GitHub's reaction set has no reaction that reads as a neutral "done" or "failed": the default
status table uses `rocket` for done and `confused` for failed, which can read as "ship it" or
"this is confusing" rather than "finished" or "errored." Pass your own `statusMap` to `react()`
if that reads wrong for a given repo.

iMessage's tapback set has the same gap: the default "done" tapback is `love` (❤️), which a
teammate may read as approval of the result rather than a completion signal.
