import type { Ops } from "./types.ts";
export type CallbackFn<Target> = (ops: Ops, target: Target) => Promise<void>;
/** Wraps any (ops, target) => Promise<void> function as an adapter. */
export declare function callback<Target>(fn: CallbackFn<Target>): {
    apply: CallbackFn<Target>;
};
/**
 * For one-slot surfaces (e.g. iMessage tapbacks) where only a single reaction
 * can exist at a time: folds ops into `current` (add first, then remove, per
 * the shared contract) and returns the one reaction left, or null for none.
 */
export declare function toReplace(ops: Ops, current: string[]): string | null;
