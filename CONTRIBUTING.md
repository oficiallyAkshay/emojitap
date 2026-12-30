# Contributing

## How the pieces fit together

emojitap is a pure diff engine (`src/core.ts`) plus data (`data/`), deciders
(`src/deciders/`), adapters (`src/adapters/`), a coding-agent hook (`src/hook/`), and a Python
port of the engine and deciders (`python/emojitap/`) kept in step by a shared conformance
suite (`spec/`). The full shape reference and the path-by-path ownership map are in
[`references/contract.md`](references/contract.md): read it before changing anything under
`src/` or `python/`.

Zero runtime dependencies in both languages: TypeScript uses only `fetch` and Node built-ins,
Python only the standard library.

## Order of work

1. Read `references/contract.md`.
2. Change code under the path you own.
3. Add or update tests under `test/<module>.test.ts` or `tests/test_<module>.py`.
4. Run the commands below.
5. Open a pull request; the template asks what changes, what doesn't, and how to undo it.

## Commands

TypeScript:

```
npm run lint        # biome check .
npm run build        # tsc, then bundle the Claude Code plugin's dist/data copies
npm run check-dist   # build, then fail if dist/, plugins/emojitap/{dist,data}, site/vendor/emojitap or site/data differ
npm test             # node --test over test/**/*.test.ts
npm run coverage      # the same tests, gated at 70% lines/branches/functions
npm run spec          # the shared conformance suite, TypeScript side
```

Python (via `uv`):

```
uv sync
uv run pre-commit install --hook-type pre-commit --hook-type pre-push   # once per clone
uv run pytest --cov
uv run python spec/run.py   # the shared conformance suite, Python side
uv run pre-commit run --all-files   # ruff, actionlint, zizmor: the same hooks CI runs
```

## Settings

The decider variables are listed once, in the [CLI reference](docs/reference/cli.md#environment-variables).

## Workflows (`.github/workflows/`)

- `ci.yml`: a `checks` job (ruff and a full-history secrets scan), a `test` job
  (pytest and the Python conformance run, across Python 3.11/3.12/3.14 on `main`), a `node` job
  (lint, `check-dist`, coverage, the TypeScript conformance run, across Node 22/24 on `main`),
  and a gating `ci` job. The branch ruleset requires `ci` and `repo-checks`; both must pass before a pull request merges.
- `repo-checks.yml`: two parallel jobs (`workflow-checks`, `code-checks`) and a gate job `repo-checks` that needs both, on every pull request, one step per tool: `zizmor`,
  `actionlint`, `spillproof`, `lychee` (own links, offline), `lychee-outside` (warns), `jscpd`
  (warns), `agnix` (warns; checks the agent instruction files), `knip`, `publint`, and `osv-scanner` (its own job; blocks only a hole the pull request adds).
  Run `npm run knip`, `npm run publint` and `npm run dupes` locally.
  The `spillproof` pin moves only in the weekly grouped Dependabot pull request for actions, never in a commit of its own per release, so one week of releases runs CI once.
- `clonometer.yml`: a scheduled job (every 6 hours) that records this repository's clone count to the
  `badges` branch, which the README's clone badge reads. Needs a `TRAFFIC_TOKEN` repository
  secret, a fine-grained token scoped to this repository, with Contents write and
  Administration read.
- `repo-health.yml`: a weekly (Monday) OpenSSF Scorecard audit of this repository, also runnable by hand
  from the Actions tab. A check below its pass mark appears as a code scanning alert, and the SARIF report is kept for 90 days as the `scorecard` run artifact.

## Badge recipes

Clone count (once `clonometer.yml` has run at least once):

```
https://img.shields.io/badge/dynamic/json?url=https://raw.githubusercontent.com/oficiallyAkshay/emojitap/badges/clones.json&query=$.badge&label=clones&logo=github&logoColor=white
```

Once published, add back the registry badges:

```
https://img.shields.io/npm/v/emojitap?logo=npm&logoColor=white
https://img.shields.io/npm/dw/emojitap?logo=npm&logoColor=white
https://img.shields.io/pypi/v/emojitap?logo=pypi&logoColor=white
https://img.shields.io/pypi/dm/emojitap?logo=pypi&logoColor=white
```

## Docs checks

`readmerlin.json` sets `worksWith`, which readmerlin's own check reads to pick the works-with
badge it expects on the README; keep it in sync with the guides under `docs/guides/`.

## Checks run locally before a pull request

- `uv run pre-commit run --all-files`
- `uv run pytest --cov`
- `npm run lint && npm run check-dist && npm run coverage && npm run spec`
