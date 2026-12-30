# emojitap with Amp

Status: documented, fixture-tested, not live-tested. Sources (fetched 2026-10-11): plugin API
https://ampcode.com/manual/plugin-api, plugins guide https://ampcode.com/docs/customize/plugins

## What you get

A status item in Amp's CLI status line shows the latest step's emoji and a short label. Other
Amp clients ignore status items.

## Install

```
npm i -g github:oficiallyAkshay/emojitap
```

Copy [`plugins/amp/emojitap.ts`](../plugins/amp/emojitap.ts) to
`~/.config/amp/plugins/emojitap.ts` (or `.amp/plugins/` in a project), then run
`plugins: reload` from the command palette.

## How it works

The plugin listens to `session.start`, `agent.start`, `tool.result` and `agent.end`, runs
`emojitap hook amp` with the event in the `EMOJITAP_EVENT` environment variable (Amp's
shell documents no stdin), and puts the printed step on its status item.

## What it never does

It never handles `tool.call`. That handler must return an action, and the docs do not say
whether `{ action: 'allow' }` skips Amp's own permission prompt. Its other handlers return
nothing, which `tool.result` and `agent.end` accept as "no change", so approvals, tool
results and the turn are unchanged.

## Limits

- Amp documents no event for a thread ending, so the plugin uses its own teardown: when the
  Amp process exits or gets SIGINT or SIGTERM, it sends `session.end` for each thread it
  recorded, which clears that thread's file and the latest-step file. A crash skips it, and
  emojitap's age sweep is the backstop: files over 7 days old are removed on the next write.
- The emoji moves when a tool finishes, not when it starts, since `tool.call` is unused.
- Passing the event as an environment-variable prefix assumes Amp's `$` follows Bun shell
  syntax, which its docs imply ("does not provide Bun shell chaining methods") but do not state.
