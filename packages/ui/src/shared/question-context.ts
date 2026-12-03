export const answerStatuses = [
  "ANSWERED", "INSUFFICIENT_EVIDENCE", "CLARIFICATION_REQUIRED", "NEEDS_QUESTION",
  "OUT_OF_SCOPE", "NO_ELIGIBLE_SOURCE", "NO_MATCH",
] as const;

export type AnswerStatus = (typeof answerStatuses)[number];
export type QuestionContext = { question: string; clarification?: string };

export function isAnswerStatus(value: unknown): value is AnswerStatus {
  return answerStatuses.some(status => status === value);
}

export function isControlAnswer(status: AnswerStatus): boolean {
  return status !== "ANSWERED" && status !== "INSUFFICIENT_EVIDENCE";
}

export function nextQuestionContext(
  status: AnswerStatus, query: string, answer: string,
): QuestionContext | null {
  if (status === "NEEDS_QUESTION" || status === "OUT_OF_SCOPE" || status === "NO_ELIGIBLE_SOURCE") return null;
  return status === "CLARIFICATION_REQUIRED"
    ? { question: query, clarification: Array.from(answer).slice(0, 500).join("") }
    : { question: query };
}
