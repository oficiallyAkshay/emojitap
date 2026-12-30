# For agents

emojitap turns a status or a step into one emoji and applies it as a Slack/GitHub reaction,
an iMessage/Telegram tapback, or a Claude Code reply prefix, title and status line.

## Install (GitHub only, not on npm or PyPI yet)

- Claude Code plugin: `/plugin marketplace add oficiallyAkshay/emojitap`, then
  `/plugin install emojitap@emojitap`.
- Agent Skill: `skills/emojitap` in this repo.
- Library: `npm i github:oficiallyAkshay/emojitap` or
  `pip install git+https://github.com/oficiallyAkshay/emojitap`.

## Two modes

- `status`: a fixed state → reaction mapping, no key, no network.
- `fun`: a per-step pick from a `Decider`: `keywords` (default, no key), `decider` or
  `openai-style`. `EMOJITAP_DECIDER` selects which one; its variables are in
  `docs/reference/cli.md`.

## Privacy

For a coding-agent step, only the tool's own name and one redacted detail (a shell program's
basename, a file's extension) ever leave the machine. It never sends file contents, arguments, or MCP
server names. See `src/hook/redact.ts`.

## Shared shapes

`react()`, `Surface`, `Ops`, `Decider` and the ownership map for this repo are in
`references/contract.md`. Read it before changing anything under `src/` or `python/`.

## Before you commit

Install the git hooks once per clone, after `uv sync` and `npm ci`:
`uv run pre-commit install --hook-type pre-commit --hook-type pre-push`. Ruff, gitleaks,
actionlint and zizmor then run on each commit; biome, knip and check-dist also run on each push.
An agent clone sets git's hooks path outside the repo, so the hooks cannot install. Before every push,
run `npm run lint`, `npm run check-dist` and `npm run knip` by hand, and fix what they report.

## More

- `CONTRIBUTING.md`: commands, workflows, settings.
- `docs/guides/`: wiring emojitap into Claude Code or your own code (other agents: `docs/agents.md` and `recipes/`).
- `docs/reference/`: the CLI, the surfaces, and the deciders.
