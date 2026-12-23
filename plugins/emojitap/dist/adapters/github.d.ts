import type { Adapter, Fetch } from "./types.ts";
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
export declare const GITHUB_REACTION_CONTENTS: string[];
export declare function github({ token, login, fetch: fetchFn }: GithubOptions): Adapter<GithubTarget>;
