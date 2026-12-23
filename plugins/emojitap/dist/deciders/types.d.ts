export interface DecideRequest {
    question: string;
    options: string[];
    context: string;
    deadlineMs: number;
}
export type DecideResult = {
    answer: string;
} | {
    answer: "keep";
    reason: "timeout" | "error" | "out_of_credit" | "invalid" | "chosen";
};
export interface Decider {
    name: string;
    limit: number;
    defaultDeadlineMs: number;
    decide(req: DecideRequest): Promise<DecideResult>;
}
