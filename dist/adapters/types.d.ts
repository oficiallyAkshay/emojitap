import type { Ops } from "../types.ts";
export type { Ops };
export type Fetch = typeof fetch;
export interface Adapter<Target> {
    apply(ops: Ops, target: Target): Promise<void>;
    read?(target: Target): Promise<string[]>;
}
