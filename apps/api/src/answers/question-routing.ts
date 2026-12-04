export const questionControlKinds = ["CLARIFICATION_REQUIRED", "NEEDS_QUESTION", "OUT_OF_SCOPE"] as const;
export type QuestionStage = "ROUTING" | "RETRIEVAL" | "REFORMULATED_RETRIEVAL" | "RERANK" | "GENERATION";
export type QuestionStageObserver = (stage: QuestionStage, elapsedMs: number) => void;

export async function measureQuestionStage<T>(
  observe: QuestionStageObserver | undefined, stage: QuestionStage, work: () => Promise<T>,
): Promise<T> {
  const started = performance.now();
  try { return await work(); }
  finally { observe?.(stage, performance.now() - started); }
}

type QuestionControlKind = typeof questionControlKinds[number];
export type QuestionScope = "COMPANY" | "PRIVATE_NOTE" | "READER";
export type QuestionContext = { question: string; clarification?: string };
export type QuestionRouteInput = { requestId: string; scope: QuestionScope; query: string; context?: QuestionContext;
  sourceTitle?: string };
type AnswerStyle = "DIRECT" | "STRUCTURED";
const companySearchIntents = ["DOCUMENT_LOOKUP", "KNOWLEDGE_QUESTION", "FORM_LOOKUP", "FORM_FILL", "FORM_WITH_QUESTION"] as const;
type SearchIntent = typeof companySearchIntents[number];
export type QuestionRoute =
  | { kind: "SEARCH"; query: string; alternateQuery: string | null; resolved?: boolean; answerStyle?: AnswerStyle;
    searchIntent?: SearchIntent | null; formQuery?: string }
  | { kind: QuestionControlKind; message: string };
export type QuestionRouter = { routeQuestion?(input: QuestionRouteInput): Promise<unknown> };

export const questionContextSchema = {
  type: "object", additionalProperties: false, required: ["question"],
  properties: {
    question: { type: "string", minLength: 1, maxLength: 4_000, pattern: "\\S" },
    clarification: { type: "string", minLength: 1, maxLength: 500, pattern: "\\S" },
  },
} as const;

const questionHint = (scope: QuestionScope) => scope === "COMPANY"
  ? "What would you like to know from your company documents?"
  : scope === "PRIVATE_NOTE" ? "What would you like to know about this note?" : "What would you like to know about this document?";
const boundedText = (value: unknown, limit: number): value is string =>
  typeof value === "string" && Array.from(value).length <= limit && Boolean(value.trim());
const invalidRoute = () => new Error("Invalid question-routing result");

export async function routeQuestion(ai: QuestionRouter | null | undefined, input: QuestionRouteInput): Promise<QuestionRoute> {
  if (!/[\p{L}\p{N}]/u.test(input.query)) return { kind: "NEEDS_QUESTION", message: questionHint(input.scope) };
  const raw = await ai?.routeQuestion?.(input);
  // Compatibility while Core and Arden-AI restart independently.
  if (raw == null) return { kind: "SEARCH", query: input.query, alternateQuery: null };
  if (typeof raw !== "object" || Array.isArray(raw)) throw invalidRoute();
  const value = raw as Record<string, unknown>;
  if (value.contractVersion !== 2 || value.requestId !== input.requestId) throw invalidRoute();
  if (value.kind === "SEARCH") {
    if (!boundedText(value.query, 4_000) || value.message !== null
      || (value.alternateQuery !== null && !boundedText(value.alternateQuery, 4_000))) throw invalidRoute();
    const alternate = typeof value.alternateQuery === "string" ? value.alternateQuery.trim() : null;
    const style = value.answerStyle;
    if (style != null && style !== "DIRECT" && style !== "STRUCTURED") throw invalidRoute();
    const intent = value.searchIntent;
    const searchIntent = companySearchIntents.find((candidate) => candidate === intent);
    if (intent != null && (!searchIntent || input.scope !== "COMPANY")) throw invalidRoute();
    const formQuery = value.formQuery;
    if (intent === "FORM_WITH_QUESTION" ? !boundedText(formQuery, 4_000) : formQuery != null) throw invalidRoute();
    return { kind: "SEARCH", query: value.query.trim(),
      alternateQuery: alternate?.toLowerCase() === value.query.trim().toLowerCase() ? null : alternate, resolved: true,
      ...(style ? { answerStyle: style } : {}),
      ...(intent !== undefined ? { searchIntent: searchIntent ?? null } : {}),
      ...(typeof formQuery === "string" ? { formQuery: formQuery.trim() } : {}) };
  }
  const kind = questionControlKinds.find(candidate => candidate === value.kind);
  if (!kind || value.query !== null || value.alternateQuery !== null || value.answerStyle != null
    || value.searchIntent != null || value.formQuery != null
    || !boundedText(value.message, 500)) throw invalidRoute();
  return { kind, message: value.message.trim() };
}

export function routingAnswer(route: Exclude<QuestionRoute, { kind: "SEARCH" }>) {
  return { status: route.kind, answer: route.message, citations: [] };
}

export function noMatchAnswer(query: string, scope: QuestionScope) {
  const subject = query.replace(/\s+/gu, " ").replace(/[<>]/gu, "").slice(0, 140);
  const where = scope === "COMPANY" ? "the company documents in your current scope"
    : scope === "PRIVATE_NOTE" ? "this note" : "this document";
  const vietnamese = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/iu.test(query);
  const viScope = scope === "COMPANY" ? "các tài liệu công ty trong phạm vi hiện tại"
    : scope === "PRIVATE_NOTE" ? "ghi chú này" : "tài liệu này";
  return { status: "NO_MATCH" as const, answer: vietnamese
    ? `Mình chưa tìm thấy thông tin hỗ trợ cho câu hỏi “${subject}” trong ${viScope}.`
    : `I couldn’t find supporting information for “${subject}” in ${where}.`, citations: [] };
}

export function isEvidenceAnswer(status: string): status is "ANSWERED" | "INSUFFICIENT_EVIDENCE" {
  return status === "ANSWERED" || status === "INSUFFICIENT_EVIDENCE";
}
