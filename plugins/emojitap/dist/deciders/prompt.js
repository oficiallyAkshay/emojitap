// Shared rubric text for model-backed deciders (decider.ts, openai-style.ts). Keeping
// one copy means the two providers judge by the same standard.
export const RUBRIC = "Pick the emoji a glance reads as what this step does: the thing being acted on, or the action itself. " +
    "Show a device (computer, phone, keyboard) or a writing hand only when the step is about that device or about writing. " +
    "Never an emotion. Reply with the exact name.";
