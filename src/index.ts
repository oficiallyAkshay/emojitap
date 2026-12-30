// Public entry point.

export type {
  Adapter,
  CallbackFn,
  GithubOptions,
  GithubTarget,
  SlackOptions,
  SlackTarget,
} from "./adapters/index.ts";
export { callback, github, slack, toReplace } from "./adapters/index.ts";
export * from "./core.ts";
export { decider } from "./deciders/decider.ts";
export { keywords } from "./deciders/keywords.ts";
export { openaiStyle } from "./deciders/openai-style.ts";
export * from "./types.ts";
export { VERSION } from "./version.ts";
