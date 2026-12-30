import type { Adapter, Fetch, Ops } from "./types.ts";
export type GithubTarget = {
    owner: string;
    repo: string;
    issue: number;
} | {
    owner: string;
    repo: string;
    comment: number;
};
export interface GithubOptions {
    token: string;
    login?: string;
    fetch?: Fetch;
}
export declare function loadGithubContents(url?: URL): string[];
export declare const GITHUB_REACTION_CONTENTS: string[];
interface GithubApplyOptions {
    sendTimeoutMs?: number;
}
export interface GithubAdapter extends Adapter<GithubTarget> {
    apply(ops: Ops, target: GithubTarget, opts?: GithubApplyOptions): Promise<void>;
}
export declare function github({ token, login, fetch: fetchFn }: GithubOptions): GithubAdapter;
export {};
