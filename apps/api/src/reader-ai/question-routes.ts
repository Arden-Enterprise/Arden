import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ArdenDataRepository } from "../db/repository.js";
import type { PrivateContentStorage } from "../private-notes/content-storage.js";
import { ArdenAiAnswerError, type AskArdenClient } from "../answers/ai-client.js";
import { isEvidenceAnswer, questionContextSchema, type QuestionContext } from "../answers/question-routing.js";
import { ReaderSourcePreparation } from "./source-preparation.js";
import { ReaderSourceError } from "./contracts.js";
import { ReaderSummaryError } from "./summary-contracts.js";
import { recordUsageBestEffort } from "../answers/usage-contracts.js";
import { ReaderQuestion } from "./question.js";
import type { JevRerankConfig } from "../answers/jev-rerank.js";
import { watchRequestDisconnect } from "../answers/request-disconnect.js";

export function registerReaderQuestionRoutes(app: FastifyInstance,
  repository: Pick<ArdenDataRepository, "getTargetReaderActor" | "getPublishedKnowledge" | "readerSources" | "recordAiAnswerResult" | "recordAiUsageEvents">,
  storage: Pick<PrivateContentStorage, "read" | "readPdf">, ai: AskArdenClient | null,
  actor: (request: FastifyRequest, reply: FastifyReply) => Promise<{ userId: string } | null>, uuidPattern: string,
  jevRerank?: JevRerankConfig) {
  const sources = repository.readerSources ? new ReaderSourcePreparation(repository, repository.readerSources, storage, null) : null;
  const engine = ai && sources ? new ReaderQuestion(sources, ai, undefined, jevRerank) : null;
  app.post<{ Params: { organizationId: string; publishedVersionId: string };
    Body: { requestId: string; query: string; context?: QuestionContext } }>(
    "/api/v1/organizations/:organizationId/knowledge/published/:publishedVersionId/questions", {
      onRequest: async (_request, reply) => { reply.header("Cache-Control", "no-store"); },
      schema: {
        params: { type: "object", additionalProperties: false, required: ["organizationId", "publishedVersionId"],
          properties: { organizationId: { type: "string", pattern: uuidPattern }, publishedVersionId: { type: "string", pattern: uuidPattern } } },
        querystring: { type: "object", additionalProperties: false, properties: {} },
        body: { type: "object", additionalProperties: false, required: ["requestId", "query"], properties: {
          requestId: { type: "string", pattern: uuidPattern }, query: { type: "string", minLength: 1, maxLength: 4_000, pattern: "\\S" },
          context: questionContextSchema,
        } },
      },
    }, async (request, reply) => {
      const context = await actor(request, reply);
      if (!context) return;
      const startedAt = Date.now();
      const transport = watchRequestDisconnect(reply);
      try {
        if (!engine) throw new ReaderSummaryError("UNAVAILABLE");
        const answer = await engine.answer(context.userId, request.params.organizationId, request.params.publishedVersionId,
          request.body.requestId, request.body.query, request.body.context, (stage, elapsedMs) => {
            request.log.info({ scope: "READER", stage, elapsedMs }, "Ask Arden question stage");
          }, transport.signal, (outcome, attempt) => {
            request.log.info({ scope: "READER", outcome, attempt }, "Ask Arden rerank attempt");
          });
        if (transport.signal.aborted) return reply.hijack();
        request.log.info({ requestId: request.id, scope: "READER", outcome: answer.status,
          latencyMs: Date.now() - startedAt }, "Ask Arden question completed");
        // Telemetry is best-effort: a failed write is logged and never fails the delivered answer.
        const telemetryFailure = (operation: string) => (error: unknown) => request.log.warn({ requestId: request.id, operation,
          errorType: error instanceof Error ? error.name : "Unknown" }, "AI telemetry write failed");
        if (answer.usageEvents.length) {
          await recordUsageBestEffort(() => repository.recordAiUsageEvents(context.userId, request.params.organizationId,
            answer.requestId, answer.usageEvents), telemetryFailure("READER_QUESTION_USAGE"));
        }
        const { status } = answer;
        if (isEvidenceAnswer(status)) {
          await recordUsageBestEffort(() => repository.recordAiAnswerResult(context.userId, request.params.organizationId,
            answer.requestId, "READER_QUESTION", status, answer.citations.length), telemetryFailure("READER_QUESTION_RESULT"));
        }
        const { usageEvents: _usageEvents, ...publicAnswer } = answer;
        return publicAnswer;
      } catch (error) {
        if (transport.signal.aborted) return reply.hijack();
        const missing = error instanceof ReaderSourceError && error.code === "NOT_FOUND";
        const unsupported = error instanceof ArdenAiAnswerError && error.code === "AI_SERVICE_HTTP_422";
        const busy = error instanceof ReaderSummaryError && error.code === "BUSY";
        const status = missing ? 404 : unsupported ? 422 : busy ? 429 : 503;
        const retryAfterSeconds = busy ? error.retryAfterSeconds ?? 10 : undefined;
        if (retryAfterSeconds) reply.header("Retry-After", String(retryAfterSeconds));
        if (status === 503) request.log.warn({ requestId: request.id, scope: "READER", latencyMs: Date.now() - startedAt,
          errorType: error instanceof Error ? error.name : "Unknown" }, "Document question failed");
        return reply.code(status).send({ error: {
          code: missing ? "RESOURCE_NOT_AVAILABLE" : unsupported ? "DOCUMENT_QUESTION_UNSUPPORTED" : busy ? "DOCUMENT_QUESTION_BUSY" : "DOCUMENT_QUESTION_UNAVAILABLE",
          ...(retryAfterSeconds ? { retryAfterSeconds } : {}),
          message: missing ? "This document is unavailable." : unsupported ? "This question cannot be answered here."
            : busy ? "Please wait before trying again." : "Document Q&A is unavailable.", requestId: request.id,
        } });
      } finally { transport.dispose(); }
    });
}
