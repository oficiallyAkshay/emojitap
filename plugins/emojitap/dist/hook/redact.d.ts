/** Drops an MCP server prefix (`mcp__server__toolName`) and keeps the tool name itself. */
export declare function redactToolName(toolName: string): string;
export declare function redactShellCommand(command: string): string;
export declare function redactFileExtension(filePath: string): string;
/**
 * Reduces a tool call to what emojitap may send off the machine: the tool's own name
 * (never an MCP server name) plus one redacted detail. Never the command, the file path,
 * file content, or any other argument.
 */
export declare function redactDetail(input: Record<string, unknown>): string;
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
