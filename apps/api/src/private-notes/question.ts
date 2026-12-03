import { extractPdfComparisonText } from "../knowledge/pdf-text.js";
import { createHash } from "node:crypto";
import { semanticBodyText } from "@arden/domain";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ArdenAiAnswerError, type AskArdenClient } from "../answers/ai-client.js";
import { parseGenerationResponse, type GenerationRequest, type StoredAnswer } from "../answers/governed-contracts.js";
import { measureQuestionStage, noMatchAnswer, questionContextSchema, routeQuestion, routingAnswer,
  type QuestionContext, type QuestionRouter, type QuestionStageObserver } from "../answers/question-routing.js";
import type { ArdenDataRepository, PrivateDraft } from "../db/repository.js";
import { ReaderAdmission } from "../reader-ai/admission.js";
import { insufficientDocumentEvidence } from "../reader-ai/question.js";
import { ReaderSummaryError } from "../reader-ai/summary-contracts.js";
import type { PrivateContentStorage } from "./content-storage.js";

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const words = (text: string) => new Set(text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
const insufficient: StoredAnswer = { status: "INSUFFICIENT_EVIDENCE", answer: insufficientDocumentEvidence, citations: [] };
const evidenceByteBudget = 8_000;
const overviewPrompts = new Set([
  "summarize", "summarize this note", "summarize the note", "summarize this document",
  "what are the key points", "tóm tắt", "tóm tắt ghi chú này", "tóm tắt tài liệu này",
  "what action items are listed", "liệt kê các việc cần làm trong ghi chú này",
]);

function rankedPassages(points: string[], query: string) {
  const terms = words(query);
  const ranked = [];
  // Overlap keeps passages near a boundary available. Bound the bytes sent to inference.
  for (let start = 0; start < points.length; start += 720) {
    const content = points.slice(start, start + 900).join("");
    if (content.trim()) {
      const score = [...words(content)].filter(word => terms.has(word)).length;
      ranked.push({ start, content, score });
    }
    if (start + 900 >= points.length) break;
  }
  const selected = [];
  let remainingBytes = evidenceByteBudget;
  for (const passage of ranked.sort((a, b) => b.score - a.score || a.start - b.start)) {
    const bytes = Buffer.byteLength(passage.content, "utf8");
    if (bytes > remainingBytes) continue;
    selected.push(passage);
    remainingBytes -= bytes;
    if (selected.length === 8) break;
  }
  return selected.sort((a, b) => a.start - b.start);
}

function boundedPassage(points: string[], start: number, stop: number, byteBudget: number) {
  let end = start;
  while (end < stop) {
    byteBudget -= Buffer.byteLength(points[end]);
    if (byteBudget < 0) break;
    end++;
  }
  return { start, content: points.slice(start, end).join("") };
}

function overviewPassages(body: string, points: string[]) {
  if (!body.trim()) return [];
  if (Buffer.byteLength(body) <= evidenceByteBudget) return [{ start: 0, content: body }];

  // Use an odd number of sections to give the middle its own sample. Retain both ends.
  const sectionCount = 7;
  const bytesPerSection = Math.floor(evidenceByteBudget / sectionCount);
  const passages = [];
  for (let section = 0; section < sectionCount; section++) {
    let first = Math.floor(section * points.length / sectionCount);
    let stop = Math.floor((section + 1) * points.length / sectionCount);
    while (first < stop && !points[first].trim()) first++;
    while (first < stop && !points[stop - 1].trim()) stop--;
    if (first === stop) continue;

    const extraBytes = Math.max(0, Buffer.byteLength(points.slice(first, stop).join("")) - bytesPerSection);
    let skipBytes = section === 0 ? 0 : section === sectionCount - 1 ? extraBytes : Math.floor(extraBytes / 2);
    let start = first;
    while (skipBytes > 0) skipBytes -= Buffer.byteLength(points[start++]);
    const passage = boundedPassage(points, start, stop, bytesPerSection);
    passages.push(passage.content.trim() ? passage : boundedPassage(points, first, stop, bytesPerSection));
  }
  return passages;
}

/** Select passages within one saved note. No shared index or other private notes are queried. */
function noteEvidence(note: PrivateDraft, body: string, points: string[], query: string): GenerationRequest["evidence"] {
  const prompt = query.normalize("NFC").trim().toLowerCase().replace(/[.!?]+$/u, "").replace(/\s+/gu, " ");
  const selected = overviewPrompts.has(prompt) ? overviewPassages(body, points) : rankedPassages(points, query);
  return selected.map(({ start, content }) => ({
    generationId: note.versionId, snapshotVersionId: note.versionId, snapshotContentHash: note.contentHash,
    chunkId: hash(`${note.versionId}:${note.contentHash}:${start}`), contentHash: hash(content),
    startOffset: start, endOffset: start + Array.from(content).length, content,
    sourceBlockIds: ["note-body"], parentSectionBlockId: null, label: "Private note",
  }));
}

export function registerPrivateNoteQuestion(app: FastifyInstance, repository: Pick<ArdenDataRepository, "getDraft">,
  storage: Pick<PrivateContentStorage, "read" | "readPdf">, ai: (Pick<AskArdenClient, "generate"> & QuestionRouter) | null,
  actor: (request: FastifyRequest, reply: FastifyReply) => Promise<{ userId: string } | null>, uuidPattern: string,
  enabledOrganizations: ReadonlySet<string>, issueFeedbackTicket?: (userId: string, organizationId: string) => string) {
  const admission = new ReaderAdmission(Date.now, 10_000);
  const uuid = { type: "string", pattern: uuidPattern };
  app.post<{ Params: { organizationId: string; draftId: string };
    Body: { requestId: string; query: string; expectedVersion: number; context?: QuestionContext } }>(
    "/api/v1/organizations/:organizationId/private-workspace/drafts/:draftId/questions", {
      onRequest: async (_request, reply) => { reply.header("Cache-Control", "no-store"); },
      schema: {
        params: { type: "object", required: ["organizationId", "draftId"], properties: { organizationId: uuid, draftId: uuid } },
        querystring: { type: "object", additionalProperties: false, properties: {} },
        body: { type: "object", additionalProperties: false, required: ["requestId", "query", "expectedVersion"], properties: {
          requestId: uuid, query: { type: "string", minLength: 1, maxLength: 4_000, pattern: "\\S" },
          expectedVersion: { type: "integer", minimum: 1, maximum: 2_147_483_647 },
          context: questionContextSchema,
        } },
      },
    }, async (request, reply) => {
      const context = await actor(request, reply);
      if (!context) return;
      const { organizationId, draftId } = request.params;
      const { requestId, query, expectedVersion, context: questionContext } = request.body;
      const findNote = () => repository.getDraft(context.userId, organizationId, draftId, { forQuestion: true });
      const fail = (status: number, code: string, message: string) =>
        reply.code(status).send({ error: { code, message, requestId: request.id } });
      const unavailable = () => fail(404, "RESOURCE_NOT_AVAILABLE", "This note is unavailable.");
      const changed = () => fail(409, "NOTE_CHANGED", "This note changed. Open the current version and try again.");
      const answerWithFeedback = (answer: StoredAnswer) => issueFeedbackTicket
        ? { ...answer, feedbackToken: issueFeedbackTicket(context.userId, organizationId) } : answer;
      const startedAt = Date.now();
      const finish = <T extends { status: string }>(answer: T) => {
        request.log.info({ requestId: request.id, scope: "PRIVATE_NOTE", outcome: answer.status,
          latencyMs: Date.now() - startedAt }, "Ask Arden question completed");
        return answer;
      };
      try {
        const note = await findNote();
        if (!note) return unavailable();
        if (note.currentVersion !== expectedVersion) return changed();
        if (!enabledOrganizations.has(organizationId)) {
          return fail(503, "PRIVATE_NOTE_AI_DISABLED", "AI for Private notes is not enabled for this organization.");
        }
        if (!ai) return fail(503, "DOCUMENT_QUESTION_UNAVAILABLE", "Private note Q&A is unavailable.");
        const lease = admission.reserve(context.userId, organizationId, draftId);
        let releaseCooldown = false;
        try {
          const recheck = async () => {
            const current = await findNote();
            if (!current) return "missing";
            return current.currentVersion === expectedVersion && current.versionId === note.versionId
              && current.contentHash === note.contentHash ? "current" : "changed";
          };
          const observe: QuestionStageObserver = (stage, elapsedMs) => {
            request.log.info({ scope: "PRIVATE_NOTE", stage, elapsedMs }, "Ask Arden question stage");
          };
          if (ai.routeQuestion) lease.dispatch();
          const route = await measureQuestionStage(observe, "ROUTING", () =>
            routeQuestion(ai, { requestId, scope: "PRIVATE_NOTE", query: query.trim(), context: questionContext }));
          const routed = await recheck();
          if (routed !== "current") return routed === "missing" ? unavailable() : changed();
          if (route.kind !== "SEARCH") {
            releaseCooldown = true;
            return finish(routingAnswer(route));
          }

          const retrievalStartedAt = performance.now();
          let body: string | null = null;
          if (note.mimeType === "text/plain") {
            body = semanticBodyText(await storage.read(note.sourceUri, note.contentHash));
          } else if (note.mimeType === "application/pdf") {
            if (note.text) {
              body = await storage.read(note.text.sourceUri, note.text.contentHash);
            } else {
              const extracted = await extractPdfComparisonText(await storage.readPdf(note.sourceUri, note.contentHash));
              if ("text" in extracted) body = extracted.text;
              else if (extracted.reason === "TOO_LARGE") {
                return fail(422, "DOCUMENT_QUESTION_UNSUPPORTED", "This PDF is too large to read for this question.");
              }
            }
          }
          if (body === null) return fail(422, "DOCUMENT_QUESTION_UNSUPPORTED", note.mimeType === "application/pdf"
            ? "AI is unavailable for this file because it has no text." : "This note format is unsupported.");
          const points = Array.from(body);
          const evidence = noteEvidence(note, body, points, route.query);
          observe("RETRIEVAL", performance.now() - retrievalStartedAt);
          let coveredUntil = 0;
          let partial = false;
          for (const passage of evidence) {
            if (points.slice(coveredUntil, passage.startOffset).join("").trim()) partial = true;
            coveredUntil = Math.max(coveredUntil, passage.endOffset);
          }
          if (points.slice(coveredUntil).join("").trim()) partial = true;
          const before = await recheck();
          if (before !== "current") return before === "missing" ? unavailable() : changed();
          if (!evidence.length) {
            return finish({ status: "NO_ELIGIBLE_SOURCE", answer: "This note has no text to answer from.", citations: [] });
          }
          lease.dispatch();
          const input: GenerationRequest = { contractVersion: 2, purpose: "READER_QUESTION", organizationId,
            requestId, query: route.query, history: [], evidence };
          const result = parseGenerationResponse(await measureQuestionStage(observe, "GENERATION",
            () => ai.generate(structuredClone(input))), input);
          const after = await recheck();
          if (after !== "current") return after === "missing" ? unavailable() : changed();
          const noteCoverage = partial ? "PARTIAL" : "FULL";
          if (result.status === "INSUFFICIENT_EVIDENCE") {
            const answer = route.resolved ? { ...insufficient, answer: noMatchAnswer(route.query, "PRIVATE_NOTE").answer } : insufficient;
            return finish({ ...answerWithFeedback(answer), noteCoverage });
          }
          return finish({ ...answerWithFeedback({ status: result.status, answer: result.answer, citations: result.citations.map(({ chunkId, quote }) => {
            const passage = evidence.find(item => item.chunkId === chunkId)!;
            const startOffset = passage.startOffset + Array.from(passage.content.slice(0, passage.content.indexOf(quote))).length;
            return { documentId: draftId, versionId: note.versionId, title: note.title, version: `Version ${expectedVersion}`,
              scope: "Private note", classification: "INTERNAL", documentCode: null, excerpt: quote,
              startOffset, endOffset: startOffset + Array.from(quote).length };
          }) }), noteCoverage });
        } finally { lease.release(releaseCooldown); }
      } catch (error) {
        if (error instanceof ReaderSummaryError && error.code === "BUSY") {
          reply.header("Retry-After", String(error.retryAfterSeconds ?? 10));
          return fail(429, "DOCUMENT_QUESTION_BUSY", "Please wait before trying again.");
        }
        if (error instanceof ArdenAiAnswerError && error.code === "AI_SERVICE_HTTP_422") {
          return fail(422, "DOCUMENT_QUESTION_UNSUPPORTED", "This question cannot be answered here.");
        }
        request.log.warn({ requestId: request.id, scope: "PRIVATE_NOTE", latencyMs: Date.now() - startedAt,
          errorType: error instanceof Error ? error.name : "Unknown" }, "Private note question failed");
        return fail(503, "DOCUMENT_QUESTION_UNAVAILABLE", "Private note Q&A is unavailable.");
      }
    });
}
