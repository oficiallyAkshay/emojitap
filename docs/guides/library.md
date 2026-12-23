# Using emojitap as a library

## Install

```
npm i github:oficiallyAkshay/emojitap
```

```
pip install git+https://github.com/oficiallyAkshay/emojitap
```

## The shape

```ts
import { react, slack, github } from "emojitap";
```

`react(event, current, cfg)` is the one entry point: it takes the bot's own current reactions
and a `TapEvent` (a `state` for status mode, or `text`/`kind` for fun mode), and returns an
`Ops`: names to add, then names to remove. Nothing in `src/core.ts` ever calls the network or
reads the clock; an adapter applies the `Ops` it returns. Full shapes are in
[`references/contract.md`](../../references/contract.md).

The package exports no built-in `Surface` objects: each one is a JSON file under `data/surfaces/`
in the package, typed by the exported `Surface`. Load the one you need:

```ts
import { readFileSync } from "node:fs";
import type { Surface } from "emojitap";

const surface = (name: string): Surface =>
  JSON.parse(readFileSync(new URL(`../data/surfaces/${name}.json`, import.meta.resolve("emojitap")), "utf8"));
```

## Slack

```ts
import { slack, react } from "emojitap";

const adapter = slack({ token: process.env.SLACK_BOT_TOKEN! });
const current = await adapter.read({ channel, ts });
const ops = await react({ state: "running" }, current, { surface: surface("slack"), mode: "status" });
await adapter.apply(ops, { channel, ts });
```

Needs a bot token scoped `reactions:write` and `reactions:read`.

## GitHub

```ts
import { github, react } from "emojitap";

const adapter = github({ token: process.env.GITHUB_TOKEN! });
const current = await adapter.read({ owner, repo, issue });
const ops = await react({ state: "done" }, current, { surface: surface("github"), mode: "status" });
await adapter.apply(ops, { owner, repo, issue });
```

With a GitHub App installation token or a fine-grained token, GET /user returns 403, so pass the
bot's login: `github({ token, login: "<app-slug>[bot]" })`. Only the Actions `GITHUB_TOKEN` falls
back to `github-actions[bot]` by itself.

Works on both issues and pull requests (GitHub's reactions API treats a PR as an issue) and on
issue/PR comments.

## Your own surface

For a one-slot surface with no list-reactions API (iMessage tapbacks, a callback-style
integration), wrap your send function with `callback()` and use `toReplace()` to fold `Ops`
into the single reaction left on the message:

```ts
import { callback, toReplace, react } from "emojitap";

const adapter = callback<Target>(async (ops, target) => {
  const next = toReplace(ops, current);
  await sendTapback(target, next);
});
```

See the [surfaces reference](../reference/surfaces.md) for the built-in `Surface` tables, and
the [deciders reference](../reference/deciders.md) for picking a per-step emoji in fun mode.
