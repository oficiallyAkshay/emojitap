import { KINDS } from "../deciders/keywords.ts";

// An agent's tool name -> the kind deciders/keywords.ts's DEFAULT_KINDS recognizes, from
// data/kinds.json's tools table, so the keywords decider's fast exact-match path fires. A
// tool the table doesn't cover (an MCP tool, or one an agent adds later) falls back to
// "think" rather than guessing. The table holds Claude Code's names (verified live against
// v2.1.280 on 2026-10-11; NotebookRead, MultiEdit, LS, BashOutput and TodoWrite are kept for
// builds that carry them) and other agents' own names for the same tools: Cursor's Shell
// (https://cursor.com/docs/agent/hooks); Amp's shell_command, edit_file, finder, web_search
// and read_web_page (https://ampcode.com/manual/plugin-api); OpenCode's and Amp's
// apply_patch (https://opencode.ai/docs/tools/). OpenCode's lowercase bash, read, edit,
// write, grep, glob, webfetch and websearch, and Grok's and Copilot's Claude-style names,
// match through the case-insensitive lookup below.
const TOOL_KIND_BY_LOWERCASE = new Map(
  Object.entries(KINDS.tools).map(([name, kind]) => [name.toLowerCase(), kind]),
);

// mod-shared begin: hooks/redact.ts is generated from this block by mods/emojitap/scripts/gen-vocab.ts
// Shell commands this hook strips before looking at the program name: a leading run of
// VAR=value assignments, then a leading run of wrapper commands that don't name the real
// program.
const SHELL_WRAPPERS = new Set(["env", "sudo", "time", "nohup"]);
const VAR_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
// A program name worth sending: lowercase letters, then at most a version ("python3.12").
// Every program the keywords decider knows fits; a token (mixed case, underscores,
// letters and digits interleaved) or a hyphenated private tool name does not.
// Longest tool or program name worth sending; a longer one is a token or a sentence.
const MAX_NAME = 40;
// A tool name worth sending: letters, digits, underscores and hyphens, as an agent's own
// tools and MCP tools are named. Anything else (spaces, paths, a pasted secret) is "tool".
const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
const PROGRAM_NAME = /^[a-z]+[0-9.]*$/;
// An extension worth sending: anything else after a dot is a name's own text. 10 fits
// the longest extension in common use, ".properties".
const EXTENSION = /^[a-z0-9]{1,10}$/;
// Matched against every dot-segment of a basename (not just the last), so a secret
// hiding behind a second extension (".env.local", "secrets.pem.bak") still trips this.
// id_rsa (ssh-keygen's default private-key name, no extension) and npmrc/credentials
// (the segment left after splitting ".npmrc" / "credentials.json" on ".") are filenames,
// not extensions, but conventionally hold a secret, so they're folded into the same set.
const SECRET_SEGMENTS = new Set(["env", "pem", "key", "id_rsa", "npmrc", "credentials"]);

/** Drops an MCP server prefix (`mcp__server__toolName`) and keeps the tool name itself. */
export function redactToolName(toolName: string): string {
  const segments = toolName.split("__").filter((segment) => segment.length > 0);
  const name = segments.length > 0 ? segments[segments.length - 1] : toolName;
  return TOOL_NAME.test(name) ? name : "tool";
}

export function redactShellCommand(command: string): string {
  // Split on whitespace outside quotes, so X="a b" stays one assignment token.
  const tokens = command.match(/(?:[^\s"']+|"[^"]*"?|'[^']*'?)+/g) ?? [];
  let i = 0;
  while (i < tokens.length && (VAR_ASSIGNMENT.test(tokens[i]) || SHELL_WRAPPERS.has(tokens[i]))) i++;
  const basename = tokens[i]?.split("/").at(-1) ?? "";
  return PROGRAM_NAME.test(basename) && basename.length <= MAX_NAME ? basename : "command";
}

export function redactFileExtension(filePath: string): string {
  const base = filePath.split(/[/\\]/).at(-1) ?? "";
  // A leading dot (".env") produces an empty first part on split; drop it so a dotfile's
  // own name lines up with an extension segment for the SECRET_SEGMENTS check below.
  const parts = base.split(".").filter((part) => part.length > 0);
  if (parts.some((part) => SECRET_SEGMENTS.has(part.toLowerCase()))) return "secret-file";
  // One part means no extension-bearing dot was found: either a bare name ("README") or
  // a dotfile with nothing after the dot ("." itself has already been filtered away).
  const extension = parts.length < 2 ? "" : parts[parts.length - 1].toLowerCase();
  return EXTENSION.test(extension) ? extension : "no-extension";
}

/**
 * Reduces a tool call to what emojitap may send off the machine: the tool's own name
 * (never an MCP server name) plus one redacted detail. Never the command, the file path,
 * file content, or any other argument.
 */
function redactDetail(input: Record<string, unknown>): string {
  if (typeof input.command === "string") return redactShellCommand(input.command);
  if (typeof input.file_path === "string") return redactFileExtension(input.file_path);
  if (typeof input.pattern === "string") return "content";
  if (typeof input.glob === "string") return "path-pattern";
  // OpenCode's file tools take filePath; Amp's take path.
  if (typeof input.filePath === "string") return redactFileExtension(input.filePath);
  if (typeof input.path === "string") return redactFileExtension(input.path);
  return "step";
}
// Tools that only load other tools rather than performing a user-visible step. Confirmed
// live (2026-10-11): Claude Code calls ToolSearch to load a deferred tool (WebFetch,
// WebSearch, NotebookEdit, ...) right before calling it. If ToolSearch were treated like
// any other unrecognized tool, its "think" kind would queue a pick ahead of the real
// tool's, and the next reply would show ToolSearch's glyph instead of the step it was
// actually about — observed live as a WebFetch/WebSearch step prefixed with 🤔.
export const IGNORED_TOOLS: ReadonlySet<string> = new Set(["ToolSearch"]);

/** True for a tool call that never represents a step shown to the user (see IGNORED_TOOLS). */
export function isIgnoredTool(toolName: string): boolean {
  return IGNORED_TOOLS.has(redactToolName(toolName));
}

export interface RedactedStep {
  tool: string;
  detail: string;
  /** DEFAULT_KINDS-shaped string (e.g. "shell:npm") for a decider's fast path. */
  kind: string;
}

function stepKind(tool: string, detail: string): string {
  const base = TOOL_KIND_BY_LOWERCASE.get(tool.toLowerCase());
  if (!base) return "think";
  return base === "shell" ? `shell:${detail}` : base;
}

export function redactStep(toolName: string, toolInput: Record<string, unknown> | undefined): RedactedStep {
  const tool = redactToolName(toolName);
  const detail = redactDetail(toolInput ?? {});
  return { tool, detail, kind: stepKind(tool, detail) };
}

// A present-tense label per bare kind stepKind() can produce; "shell:<program>" is
// handled separately below since its detail (the program name) is part of the label.
const KIND_LABELS: Record<string, string> = {
  read: "reading",
  edit: "editing",
  write: "writing",
  search: "searching",
  web: "fetching",
  delegate: "delegating",
  plan: "planning",
  think: "thinking",
};

/** Short, redacted label for a step's current action — shown on a title or status line. */
export function kindLabel(step: RedactedStep): string {
  if (step.kind.startsWith("shell:")) return `running ${step.detail}`;
  const label = KIND_LABELS[step.kind];
  // stepKind() only ever returns a KIND_LABELS key or a "shell:" kind, both handled
  // above — this guards against the two tables drifting apart, not a real input.
  /* node:coverage ignore next */
  return label ?? "working";
}

/**
 * The key a model pick is reused under for the session: the step's kind and redacted
 * detail with the tool's own name ("read Read ts"), so two MCP tools never share a pick, so 40 agents reading .ts files cost one model call.
 */
export function pickKey(
  toolName: string | undefined,
  toolInput: Record<string, unknown> | undefined,
): string {
  const step = toolName ? redactStep(toolName, toolInput) : { tool: "step", kind: "think", detail: "step" };
  return `${step.kind} ${step.tool} ${step.detail}`;
}
// mod-shared end
