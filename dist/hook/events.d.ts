import type { State } from "../types.ts";
export declare const AGENTS: readonly ["claude", "grok", "copilot", "cursor", "amp", "opencode"];
export type Agent = (typeof AGENTS)[number];
export declare function eventState(agent: Agent, eventName: string): State | undefined;
export declare function isAgent(value: string): value is Agent;
