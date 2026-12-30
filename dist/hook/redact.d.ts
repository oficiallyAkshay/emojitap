/** Drops an MCP server prefix (`mcp__server__toolName`) and keeps the tool name itself. */
export declare function redactToolName(toolName: string): string;
export declare function redactShellCommand(command: string): string;
export declare function redactFileExtension(filePath: string): string;
export declare const IGNORED_TOOLS: ReadonlySet<string>;
/** True for a tool call that never represents a step shown to the user (see IGNORED_TOOLS). */
export declare function isIgnoredTool(toolName: string): boolean;
export interface RedactedStep {
    tool: string;
    detail: string;
    /** DEFAULT_KINDS-shaped string (e.g. "shell:npm") for a decider's fast path. */
    kind: string;
}
export declare function redactStep(toolName: string, toolInput: Record<string, unknown> | undefined): RedactedStep;
/** Short, redacted label for a step's current action — shown on a title or status line. */
export declare function kindLabel(step: RedactedStep): string;
/**
 * The key a model pick is reused under for the session: the step's kind and redacted
 * detail with the tool's own name ("read Read ts"), so two MCP tools never share a pick, so 40 agents reading .ts files cost one model call.
 */
export declare function pickKey(toolName: string | undefined, toolInput: Record<string, unknown> | undefined): string;
