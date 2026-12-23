/** One step on the thinking line: its emoji, a few redacted words, and the kind they come from. */
export type Step = { glyph: string; label: string; kind: string };

declare module "claude-code" {
  interface PluginState {
    "emojitap-mod": {
      // Each agent's current step, by its loop's agent id ("main" for the main loop).
      // `call` is the tool call's id, so a model pick that lands late only replaces its own step.
      step: StateFamily<(Step & { call: string }) | null>;
      // The agent id each Agent tool call spawned, by the call's id.
      spawned: StateFamily<string | null>;
      // True for a description a spawned agent was given, by that description.
      named: StateFamily<boolean>;
    };
  }
}
