import { type Agent } from "./events.ts";
/** Every agent but Claude Code, whose hook (reply prefixes, async model picks) stays in cli.ts. */
export type OtherAgent = Exclude<Agent, "claude">;
type Payload = Record<string, unknown>;
export declare const text: (value: unknown) => string | undefined;
export declare function isOtherAgent(agent: Agent): agent is OtherAgent;
export declare function runAgentHook(agent: OtherAgent, input: Payload, dataDir?: string): Promise<{
    code: number;
    output: string;
}>;
/** Prints the current step for an agent's status-line command or plugin. */
export declare function runAgentStatusline(agent: OtherAgent, input: Payload, dataDir?: string): Promise<{
    code: number;
    output: string;
}>;
export {};
