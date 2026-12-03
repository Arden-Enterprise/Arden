import { randomUUID } from "node:crypto";
import { CONTEXT_BASKET_MAX_DOCUMENTS, type AnswerScopeFilter } from "@arden/domain";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ArdenDataRepository } from "../db/repository.js";
import { watchRequestDisconnect, type AskArdenClient } from "./ai-client.js";
import type { AnswerFeedback } from "./conversation-store.js";
import { GovernedAnswering, type SummarySource } from "./governed-answering.js";
import type { ReaderSummary } from "../reader-ai/summary.js";
import { ReaderSourceError } from "../reader-ai/contracts.js";
import { ReaderSummaryError } from "../reader-ai/summary-contracts.js";
import { GovernedAnswerError } from "./governed-contracts.js";
import type { JevRerankConfig } from "./jev-rerank.js";
import type { PrivateContentStorage } from "../private-notes/content-storage.js";
import { registerGuidedFormRoutes } from "./form-routes.js";

type Actor = (request: FastifyRequest, reply: FastifyReply) => Promise<{ userId: string } | null>;
type Params = { organizationId: string; conversationId: string };
type ConversationQuery = { limit?: number; beforeSequence?: number };
type Body = { query: string; conversationId?: string; requestId?: string; expectedRevision?: number; scopeFilter?: AnswerScopeFilter; summarySource?: SummarySource; focusSource?: SummarySource };
export function registerAnswerRoutes(app: FastifyInstance, repository: ArdenDataRepository, ai: AskArdenClient | null,
  actor: Actor, uuidPattern: string, options: {
    useUiSurfaceV3?: boolean; jevRerank?: JevRerankConfig; readerSummary?: ReaderSummary | null;
    guidedForms?: { storage: PrivateContentStorage; secret: Uint8Array };
  } = {}): void {
  const base = "/api/v1/organizations/:organizationId/ai";
  const usageFailure = (operation: string) => (error: unknown) => app.log.warn({ operation,
    errorType: error instanceof Error ? error.name : "Unknown" }, "AI telemetry write failed");
  const engine = new GovernedAnswering(repository, ai, {
    useUiSurfaceV3: options.useUiSurfaceV3,
    jevRerank: options.jevRerank,
    readerSummary: options.readerSummary,
    onRerankAttempt: (outcome, attempt) => app.log.info({ scope: "COMPANY", outcome, attempt }, "Ask Arden rerank attempt"),
    onUsageFailure: usageFailure("CHAT_USAGE"),
    onResultFailure: usageFailure("CHAT_RESULT"),
    onQuestionStage: (stage, elapsedMs) => app.log.info({ scope: "COMPANY", stage, elapsedMs }, "Ask Arden question stage"),
    onSurfaceFallback: (fallbackReason) => app.log.info({ fallbackReason }, "UiSurface degraded to fallback"),
  });
  if (options.guidedForms) {
    registerGuidedFormRoutes(app, engine, repository, options.guidedForms.storage, actor, uuidPattern, options.guidedForms.secret);
  }
  const params = { type: "object", required: ["organizationId"], additionalProperties: false,
    properties: { organizationId: { type: "string", pattern: uuidPattern } } };
  const fail = (reply: FastifyReply, error: unknown, request: FastifyRequest) => {
    if (error instanceof ReaderSummaryError) {
      if (error.retryAfterSeconds) reply.header("Retry-After", String(error.retryAfterSeconds));
      const status = error.code === "UNSUPPORTED" ? 422 : error.code === "BUSY" || error.code === "PROVIDER_BUSY" ? 429
        : error.code === "TIMEOUT" ? 504 : 503;
      const message = status === 422 ? "Summary is unavailable for this document."
        : status === 429 ? "Please wait before trying to summarize again." : "Summary is temporarily unavailable.";
      return reply.code(status).send({ error: { code: "SUMMARY_" + error.code, message, requestId: request.id } });
    }
    if (error instanceof ReaderSourceError && error.code === "NOT_FOUND") {
      return reply.code(409).send({ error: { code: "KNOWLEDGE_ACCESS_CHANGED",
        message: "This document version is unavailable.", requestId: request.id } });
    }
    const code = error instanceof GovernedAnswerError ? error.code : "UNAVAILABLE";
    const status = code === "NOT_FOUND" ? 404 : code === "CONFLICT" || code === "ACCESS_CHANGED" ? 409 : 503;
    const message = code === "NOT_FOUND" ? "This conversation is unavailable."
      : code === "CONFLICT" ? "This conversation changed. Reload and try again."
      : code === "ACCESS_CHANGED" ? "Knowledge access changed. Please ask again."
      : "Ask Arden is temporarily unavailable.";
    if (status === 503) request.log.warn({ requestId: request.id, errorType: error instanceof Error ? error.name : "Unknown" }, "Governed answer failed");
    return reply.code(status).send({ error: { code: code === "ACCESS_CHANGED" ? "KNOWLEDGE_ACCESS_CHANGED"
      : code === "CONFLICT" ? "CONVERSATION_CONFLICT" : code === "NOT_FOUND" ? "RESOURCE_NOT_AVAILABLE" : "AI_UNAVAILABLE",
      message, requestId: request.id } });
  };
  const documentSource = { type: "object", additionalProperties: false,
    required: ["sourceRequestId", "documentId", "publishedVersionId"], properties: {
      sourceRequestId: { type: "string", pattern: uuidPattern },
      documentId: { type: "string", pattern: uuidPattern },
      publishedVersionId: { type: "string", pattern: uuidPattern },
    } };
  app.post<{ Params: Params; Body: Body }>(`${base}/answers`, { schema: { params, body: {
    type: "object", required: ["query"], additionalProperties: false, properties: {
      query: { type: "string", minLength: 1, maxLength: 4_000 },
      conversationId: { type: "string", pattern: uuidPattern }, requestId: { type: "string", pattern: uuidPattern },
      expectedRevision: { type: "integer", minimum: 0, maximum: 1_000_000 },
      summarySource: documentSource,
      focusSource: documentSource,
      scopeFilter: { type: "object", required: ["documentIds"], additionalProperties: false, properties: {
        documentIds: { type: "array", minItems: 1, maxItems: CONTEXT_BASKET_MAX_DOCUMENTS, uniqueItems: true,
          items: { type: "string", pattern: uuidPattern } },
      } },
    } } } }, async (request, reply) => {
    const context = await actor(request, reply);
    if (!context) return;
    reply.header("Cache-Control", "no-store");
    const query = request.body.query.trim();
    if (!query || (request.body.conversationId && request.body.expectedRevision === undefined)
      || (request.body.summarySource && (!request.body.conversationId || request.body.scopeFilter || request.body.focusSource))
      || (request.body.focusSource && !request.body.conversationId)) {
      return reply.code(400).send({ error: { code: "INVALID_REQUEST", message: "Enter a question and current conversation revision.", requestId: request.id } });
    }
    const started = performance.now();
    const transport = watchRequestDisconnect(reply.raw);
    try {
      const requestId = request.body.requestId ?? randomUUID();
      const answer = await engine.answer(context.userId, request.params.organizationId, { query,
        conversationId: request.body.conversationId ?? randomUUID(), requestId,
        expectedRevision: request.body.expectedRevision ?? 0, scopeFilter: request.body.scopeFilter,
        summarySource: request.body.summarySource, focusSource: request.body.focusSource, signal: transport.signal });
      if (transport.signal.aborted) return reply.hijack();
      request.log.info({ scope: "COMPANY", outcome: answer.status, elapsedMs: performance.now() - started }, "Ask Arden question outcome");
      return { ...answer, requestId };
    } catch (error) {
      if (transport.signal.aborted) return reply.hijack();
      request.log.info({ scope: "COMPANY", outcome: error instanceof GovernedAnswerError ? error.code : "SERVICE_FAILURE",
        elapsedMs: performance.now() - started }, "Ask Arden question outcome");
      return fail(reply, error, request);
    } finally { transport.dispose(); }
  });
  app.post<{ Params: Params; Body: { requestId: string; rating: "POSITIVE" | "NEGATIVE" } }>(`${base}/feedback`, {
    schema: { params, body: { type: "object", additionalProperties: false, required: ["requestId", "rating"],
      properties: { requestId: { type: "string", pattern: uuidPattern }, rating: { type: "string", enum: ["POSITIVE", "NEGATIVE"] } } } },
  }, async (request, reply) => {
    const context = await actor(request, reply);
    if (!context) return;
    reply.header("Cache-Control", "no-store");
    try {
      const saved = await repository.submitAiAnswerFeedback(context.userId, request.params.organizationId,
        request.body.requestId, request.body.rating);
      if (!saved) return reply.code(404).send({ error: { code: "RESOURCE_NOT_AVAILABLE", message: "This answer is unavailable.", requestId: request.id } });
      return reply.code(204).send();
    } catch (error) { return fail(reply, error, request); }
  });
  app.get<{ Params: Params }>(`${base}/conversations`, { schema: { params } }, async (request, reply) => {
    const context = await actor(request, reply);
    if (!context) return;
    reply.header("Cache-Control", "no-store");
    try {
      if (!await repository.requireActiveMembership(context.userId, request.params.organizationId)) throw new GovernedAnswerError("NOT_FOUND");
      if (!repository.conversations) throw new Error("Conversation persistence unavailable");
      return { items: await repository.conversations.list(context.userId, request.params.organizationId) };
    } catch (error) { return fail(reply, error, request); }
  });
  app.get<{ Params: Params; Querystring: ConversationQuery }>(`${base}/conversations/:conversationId`, {
    schema: {
      params: {
        ...params, required: ["organizationId", "conversationId"], properties: {
          ...params.properties, conversationId: { type: "string", pattern: uuidPattern } },
      },
      querystring: {
        type: "object",
        additionalProperties: false,
        properties: {
          limit: { type: "integer", minimum: 1, maximum: 50 },
          beforeSequence: { type: "integer", minimum: 1, maximum: 2_147_483_647 },
        },
      },
    },
  }, async (request, reply) => {
    const context = await actor(request, reply);
    if (!context) return;
    reply.header("Cache-Control", "no-store");
    try {
      const found = await engine.load(
        context.userId,
        request.params.organizationId,
        request.params.conversationId,
        { limit: request.query.limit, beforeSequence: request.query.beforeSequence },
      );
      if (!found) throw new GovernedAnswerError("NOT_FOUND");
      return found;
    } catch (error) { return fail(reply, error, request); }
  });
  app.put<{ Params: Params & { turnId: string }; Body: { feedback: AnswerFeedback } }>(
    `${base}/conversations/:conversationId/turns/:turnId/feedback`, {
      schema: {
        params: { ...params, required: ["organizationId", "conversationId", "turnId"],
          properties: { ...params.properties, conversationId: { type: "string", pattern: uuidPattern },
            turnId: { type: "string", pattern: uuidPattern } } },
        querystring: { type: "object", additionalProperties: false, properties: {} },
        body: { type: "object", additionalProperties: false, required: ["feedback"],
          properties: { feedback: { enum: ["GOOD", "BAD", null] } } },
      },
    }, async (request, reply) => {
      const context = await actor(request, reply);
      if (!context) return;
      reply.header("Cache-Control", "no-store");
      const { organizationId, conversationId, turnId } = request.params;
      const { feedback } = request.body;
      try {
        if (!repository.conversations) throw new Error("Conversation persistence unavailable");
        if (!await repository.conversations.setFeedback(context.userId, organizationId, conversationId, turnId, feedback)) {
          throw new GovernedAnswerError("NOT_FOUND");
        }
        return { feedback };
      } catch (error) { return fail(reply, error, request); }
    });
}
