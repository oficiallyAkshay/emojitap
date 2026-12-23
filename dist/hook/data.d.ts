export declare function loadVocabNames(dataDir?: string): Promise<string[]>;
export declare function loadGlyphs(dataDir?: string): Promise<Record<string, string>>;
/** Name -> Emojibase subgroup, for the decider's two-step pick over a large vocabulary. */
export declare function loadSubgroups(dataDir?: string): Promise<Record<string, string>>;
