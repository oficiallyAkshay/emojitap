/** Wraps any (ops, target) => Promise<void> function as an adapter. */
export function callback(fn) {
    return { apply: fn };
}
/**
 * For one-slot surfaces (e.g. iMessage tapbacks) where only a single reaction
 * can exist at a time: folds ops into `current` (add first, then remove, per
 * the shared contract) and returns the one reaction left, or null for none.
 */
export function toReplace(ops, current) {
    let result = current.slice();
    for (const name of ops.add) {
        if (!result.includes(name))
            result.push(name);
    }
    result = result.filter((name) => !ops.remove.includes(name));
    return result.at(-1) ?? null;
}
