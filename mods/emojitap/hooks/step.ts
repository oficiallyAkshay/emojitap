// What the thinking line shows for one tool call, and the text a model decider reads of it.
// A mod runs with no Node and no access to the library's src/ or data/, so this file vendors
// the two pieces it needs, and test/mod.test.ts fails the build if either drifts from the
// library:
// - the redaction of src/hook/redact.ts: the tool's own name (never an MCP server's) and one
//   detail (the program a shell call runs, a file's extension); never an argument, a path
//   or file content.
// - the step-kind tables of data/kinds.json, resolved to glyphs through data/glyphs.json and
//   generated into hooks/kinds.ts. Every Claude Code step reaches the keywords decider with a
//   kind, so these tables are the whole of its pick there.

import type { Step } from "../types";
import { KIND_GLYPHS, type Kind, PROGRAM_KINDS, TOOL_KINDS } from "./kinds.ts";

// label null: the words come from the call itself ("Running sleep", "Using list_events").
const LABELS: Record<Kind, string | null> = {
  read: "Reading",
  edit: "Editing",
  write: "Writing",
  shell: null,
  search: "Searching",
  list: "Listing files",
  test: "Testing",
  web: "Browsing the web",
  git: "Version control",
  package: null,
  think: null,
  delegate: "Delegating",
  plan: "Planning",
};

// ToolSearch only loads another tool; the step is the tool it loads, so the line keeps
// showing the step before it.
const IGNORED_TOOLS = new Set(["ToolSearch"]);
const SHELL_WRAPPERS = new Set(["env", "sudo", "time", "nohup"]);
const VAR_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
// Lowercase letters and at most a version: never a token or a hyphenated private tool name.
const PROGRAM_NAME = /^[a-z]+[0-9.]*$/;
// Anything else after a dot is a name's own text; 10 fits ".properties".
const EXTENSION = /^[a-z0-9]{1,10}$/;
// Dot-segments of a file name that conventionally hold a secret; such a file shows no extension.
const SECRET_SEGMENTS = new Set(["env", "pem", "key", "id_rsa", "npmrc", "credentials"]);

/** `mcp__server__list_events` -> `list_events`: the server's name never leaves the call. */
export function toolName(tool: string): string {
  return tool.split("__").filter(Boolean).at(-1) ?? tool;
}

/** The program a shell command runs, past `VAR=value` and wrappers; "command" when unsafe to show. */
export function shellProgram(command: string): string {
  const tokens = command.trim().split(/\s+/);
  const program = tokens.find((token) => !VAR_ASSIGNMENT.test(token) && !SHELL_WRAPPERS.has(token));
  const basename = program?.split("/").at(-1) ?? "";
  return PROGRAM_NAME.test(basename) ? basename : "command";
}

/** `/repo/a.Test.TS` -> `ts`; a file whose name holds a secret's segment is `secret-file`. */
export function fileExtension(path: string): string {
  const parts = (path.split(/[/\\]/).at(-1) ?? "").split(".").filter(Boolean);
  if (parts.some((part) => SECRET_SEGMENTS.has(part.toLowerCase()))) return "secret-file";
  const extension = parts.length < 2 ? "" : (parts.at(-1) ?? "").toLowerCase();
  return EXTENSION.test(extension) ? extension : "no-extension";
}

/**
 * The key a model pick is reused under for the session: the step's kind and redacted
 * detail ("read ts"), so 40 agents reading .ts files cost one pick, as the hook's own
 * picks are keyed (src/hook/step.ts).
 */
export function pickKey(tool: string, input: Record<string, unknown>): string {
  return `${stepFor(tool, input)?.kind ?? "think"} ${detail(input)}`;
}

/** What a model decider reads of a call, the hook's own text for it: "Bash sleep", "Read ts". */
export function stepText(tool: string, input: Record<string, unknown>): string {
  return `${toolName(tool)} ${detail(input)}`;
}

function detail(input: Record<string, unknown>): string {
  if (typeof input.command === "string") return shellProgram(input.command);
  if (typeof input.file_path === "string") return fileExtension(input.file_path);
  if (typeof input.pattern === "string") return "content";
  if (typeof input.glob === "string") return "path-pattern";
  if (typeof input.filePath === "string") return fileExtension(input.filePath);
  if (typeof input.path === "string") return fileExtension(input.path);
  return "step";
}

/** The step a tool call shows, or null for a call that is never a step of its own. */
export function stepFor(tool: string, input: Record<string, unknown>): Step | null {
  const name = toolName(tool);
  if (IGNORED_TOOLS.has(name)) return null;
  const kind = TOOL_KINDS[name] ?? "think";
  if (kind !== "shell") return describe(kind, `Using ${name}`);
  const program = typeof input.command === "string" ? shellProgram(input.command) : "command";
  return describe(
    PROGRAM_KINDS[program] ?? "shell",
    program === "command" ? "Running a command" : `Running ${program}`,
  );
}

function describe(kind: Kind, words: string): Step {
  return { glyph: KIND_GLYPHS[kind], label: LABELS[kind] ?? words, kind };
}

/** The thinking line's text for a step: "💻 Running sleep". */
export function lineFor(step: Step): string {
  return `${step.glyph} ${step.label}`;
}

// The desktop row already names the step in Claude Code's own words ("Reading plan.md",
// "Running grep", "Running a command"): the kind is read off those words instead of
// replacing them, so the row keeps the engine's own text and gains only an emoji. Null for
// a row that names no step ("Working").
const WORD_KINDS: Array<[RegExp, Kind]> = [
  [/^(reading|read)\b/i, "read"],
  [/^(searching|searched|finding|looking)\b/i, "search"],
  [/^(editing|updating|changing)\b/i, "edit"],
  [/^(writing|creating)\b/i, "write"],
  [/^(fetching|browsing|searching the web)\b/i, "web"],
  [/^(listing)\b/i, "list"],
  [/^(planning)\b/i, "plan"],
  [/^(delegating|running agent|launching)\b/i, "delegate"],
];

/** The kind a desktop row's own word names, or null when the word names no step. */
function kindForWord(word: string): Kind | null {
  // Before the program rule, so "Running agent" is a delegation and not a program named "agent".
  for (const [pattern, kind] of WORD_KINDS) if (pattern.test(word)) return kind;
  const program = /^running\s+(\S+)/i.exec(word)?.[1];
  if (program) return PROGRAM_KINDS[program.toLowerCase()] ?? "shell";
  return null;
}

/** The emoji a desktop row's own word names, or null when the word names no step. */
export function glyphForWord(word: string): string | null {
  const kind = kindForWord(word);
  return kind ? KIND_GLYPHS[kind] : null;
}

/** The emoji of a step that hands work to an agent, shown for an agent with no step of its own yet. */
const DELEGATE_GLYPH = KIND_GLYPHS.delegate;

/** True for a call that starts an agent (Agent, Task). */
export function isDelegation(tool: string): boolean {
  return TOOL_KINDS[toolName(tool)] === "delegate";
}

/**
 * The word a Spinner draws for an agent's step, or null to leave the engine's own. The
 * desktop row already names the step in Claude Code's own words ("Running grep"): it gains
 * the matching emoji and keeps its text. The terminal's word is decorative ("Skedaddling"),
 * so it gets the step's own label instead. `named` is true for a word a spawned agent was
 * given: the desktop has one Spinner, whose word rotates through running agents' descriptions.
 */
export function spinnerWord(surface: string, word: string, step: Step | null, named: boolean): string | null {
  if (surface !== "desktop") return step === null ? null : lineFor(step);
  const glyph = named ? DELEGATE_GLYPH : rowGlyph(word, step);
  return glyph ? `${glyph} ${word}` : null;
}

function rowGlyph(word: string, step: Step | null): string | null {
  const kind = kindForWord(word);
  if (kind === null) return null;
  // The step's own pick (a model's, when one landed) when the word names the same kind.
  return step?.kind === kind ? step.glyph : KIND_GLYPHS[kind];
}

/** The step with a model's emoji, only while it is still the call the pick was asked for. */
export function withModelPick<S extends Step & { call: string }>(
  step: S | null,
  call: string,
  glyph: string,
): S | null {
  return step?.call === call ? { ...step, glyph } : step;
}

type CardCall = { tool: string; tool_use_id?: string; input: unknown };

/** Each Agent call's id and description, or null for a card that holds any other call. */
export function agentCard(calls: readonly CardCall[]): { call: string; description: string }[] | null {
  const agents: { call: string; description: string }[] = [];
  for (const call of calls) {
    const description = (call.input as { description?: unknown } | null)?.description;
    if (!isDelegation(call.tool) || typeof description !== "string" || !call.tool_use_id) return null;
    agents.push({ call: call.tool_use_id, description });
  }
  return agents.length > 0 ? agents : null;
}

/** An agent card row: "🔍 Swarm test agent 2", or the agents emoji for an agent with no step. */
export function cardRow(description: string, step: Step | null): string {
  return `${step?.glyph ?? DELEGATE_GLYPH} ${description}`;
}
