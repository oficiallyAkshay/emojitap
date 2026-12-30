import type { Adapter, Fetch, Ops } from "./types.ts";
export interface SlackTarget {
    channel: string;
    ts: string;
}
export interface SlackOptions {
    token: string;
    fetch?: Fetch;
}
interface SlackApplyOptions {
    sendTimeoutMs?: number;
}
export interface SlackAdapter extends Adapter<SlackTarget> {
    apply(ops: Ops, target: SlackTarget, opts?: SlackApplyOptions): Promise<void>;
    read(target: SlackTarget): Promise<string[]>;
}
export declare function slack({ token, fetch: fetchFn }: SlackOptions): SlackAdapter;
export {};
