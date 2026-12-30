// Shared rubric text for model-backed deciders (decider.ts, openai-style.ts). The text lives
// in data/kinds.json and reaches here through the generated kinds.ts, so every provider, the
// Python port and the mod judge by the same standard.
import { DECIDER_RUBRIC } from "./kinds.ts";

export const RUBRIC = DECIDER_RUBRIC;
