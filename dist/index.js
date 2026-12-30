// Public entry point.
export { VERSION } from "./version.js";
export { callback, github, slack, toReplace } from "./adapters/index.js";
export * from "./core.js";
export { decider } from "./deciders/decider.js";
export { keywords } from "./deciders/keywords.js";
export { openaiStyle } from "./deciders/openai-style.js";
export * from "./types.js";
