// Public entry point.
export const VERSION = "0.1.0";
export { callback, github, slack, toReplace } from "./adapters/index.js";
export * from "./core.js";
export { decider } from "./deciders/decider.js";
export { keywords } from "./deciders/keywords.js";
export { openaiStyle } from "./deciders/openai-style.js";
export * from "./types.js";
