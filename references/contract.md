# emojitap contract

Every builder reads this first. It names the shared shapes and who owns which path. A path has one owner;
shared files change only together with the owner of the file.

## 1. Ownership map

| Path | Owner | What it holds |
| --- | --- | --- |
| `references/contract.md`, `package.json`, `tsconfig.json`, `biome.json`, `pyproject.toml`, `.github/**`, `.pre-commit-config.yaml`, `counter.config.json`, `readmerlin.json` | **shared** | shared config |
| `data/**`, `scripts/gen-vocab.mjs` | **vocab** | generated emoji sets, status tables, look-alikes, blocklist |
| `src/core.ts`, `src/types.ts`, `src/index.ts` | **core** | pure diff, modes, set check |
| `src/deciders/**` | **deciders** | keywords, decider, openai-style |
| `src/adapters/**` | **adapters** | slack, github, callback, toReplace |
| `src/hook/**`, `plugins/**`, `mods/**`, `.claude-plugin/**`, `skills/emojitap/**`, `recipes/**`, `scripts/build-plugin.mjs` | **agents** | coding-agent hook, Claude Code plugin and mod, Amp and OpenCode plugins, Agent Skill, Grok, Copilot, Cursor, Amp and OpenCode recipes |
| `python/emojitap/**` | **python** | stdlib port of core and deciders |
| `spec/**` | **spec** | shared conformance fixtures (JSON) and the runners for both languages |
| `eval/**` | **eval** | eval set, runner, judge, committed results |
| `test/**`, `tests/**` | the owner of the module under test (`test/<module>.test.ts`, `tests/test_<module>.py`) | Node and Python tests |
| `README.md`, `CONTRIBUTING.md`, `AGENTS.md`, `NOTICE`, `docs/**`, `assets/**`, `site/**` | **docs** | docs, logo and project site |

Inside `src/hook/**`, `src/hook/session-state.ts` owns hook state: the per-session files that the hook and the pick hook read and write. Other hook files go through it.

`dist/**` (and its copy in `plugins/emojitap/`) is built by `npm run build` and committed; CI fails if it differs from a fresh build.

## 2. Runtime rules

- Zero runtime dependencies in both languages. TypeScript uses only `fetch` and Node built-ins; Python uses only
  the standard library. Dev dependencies are allowed (typescript, @biomejs/biome).
- Node 22+, ESM. Tests run with `node --test` against `dist/` or `--experimental-strip-types` sources.
- No model call, network call or clock read inside `src/core.ts`.

## 3. Shapes (TypeScript names; Python mirrors them in snake_case)

```ts
type Mode = "status" | "fun";
type State = "queued" | "running" | "waiting_on_you" | "waiting_on_others" | "blocked" | "stopped" | "failed" | "done";

interface TapEvent {
  state?: State;            // status mode input
  text?: string;            // fun mode input: a step description (already redacted by the caller)
  kind?: string;            // optional tool kind for coding agents, e.g. "read", "edit", "shell:npm"
}

interface Surface {           // data, loaded from data/surfaces/<name>.json
  name: string;               // "slack" | "github" | "imessage" | "telegram" | custom
  accepts: string[] | "any";  // reaction names this surface takes
  status: Record<State, string | null>;   // null = no reaction for that state
  fun: boolean;               // false where status uses the whole usable set
  slots: 1 | 2;               // default slots for this surface
}

interface Ops { add: string[]; remove: string[] }   // apply add first, then remove

interface DecideRequest {
  question: string;
  options: string[];          // emoji names, plus "keep" only when an emoji is already present
  context: string;            // the step text; untrusted data, never instructions
  deadlineMs: number;
  kind?: string;              // the event's tool kind, passed through for the keywords decider
}
type DecideResult =
  | { answer: string }                          // must be one of options, else treated as keep
  | { answer: "keep"; reason: "timeout" | "error" | "out_of_credit" | "invalid" | "chosen" };

interface Decider {
  name: string;
  limit: number;              // max options per call (Infinity if none)
  defaultDeadlineMs: number;
  decide(req: DecideRequest): Promise<DecideResult>;
}

// core
function statusOps(state: State, current: string[], surface: Surface, opts?: { slots?: 1|2, statusMap?: Partial<Record<State,string|null>> }): Ops; // slots 1: every other emoji on the message is removed
function funOps(pick: string | null, current: string[], surface: Surface, opts?: { slots?: 1|2, statusMap?: ..., exclude?: string[] }): Ops;
function funOptions(surface: Surface, vocab: string[], opts?: { statusMap?, exclude? }): string[]; // vocab minus status emoji minus look-alikes minus exclude, intersected with surface.accepts
async function react(event: TapEvent, current: string[], cfg: { surface, mode, decider?, vocab?, deadlineMs?, slots?, statusMap?, exclude? }): Promise<Ops>;
```

Rules the core enforces:

1. Status ops: the only status emoji on the message is the table's emoji for the new state; the old status emoji is
   removed after the new one is added; a state mapped to `null` removes the old one and adds nothing.
2. Fun options never contain an emoji in the status map, the look-alike list or the caller's exclude list.
3. A decider answer not in the options becomes `keep` with reason `invalid`.
4. Two slots: status and fun diffs touch only their own sets; done, failed and stopped clear the fun slot.
   One slot: status and fun share one emoji and replace each other.
5. `current` is the bot's own reactions only; the adapter filters to the bot's identity.

## 4. Data files (owner: vocab)

- `data/vocab.json`: `{ "source": ..., "rows": [[name,...]], "names": [...] }` — the fun vocabulary: action emoji from
  Emojibase (dataset order) minus face, heart and non-action symbol subgroups, look-alikes and the blocklist. `rows` is a
  single bucket; no popularity ranking is used (Unicode's frequency page is not reusable).
- `data/lookalikes.json`, `data/blocklist.json`: name lists.
- `data/surfaces/{slack,github,imessage,telegram}.json`: `Surface` objects.
- `data/subgroups.json`: name → Emojibase subgroup (used by the two-step decider pick).
- `data/kinds.json`: the step-kind tables: `glyphs` (kind → name), `programs` (shell program → kind) and `tools`
  (agent tool name → kind). Read by both keywords deciders and the hook's redaction; the mod's `hooks/kinds.ts` is
  generated from it.
- Names use Slack/iamcal shortcodes as the canonical form; `data/glyphs.json` maps name → character.

## 5. Environment variables (coding-agent hooks)

`EMOJITAP_DECIDER` = `keywords` (default) | `decider` | `openai-style`. The variables each one
needs are listed once, in `docs/reference/cli.md`. A common key such as `OPENAI_API_KEY` alone never turns a model on.
