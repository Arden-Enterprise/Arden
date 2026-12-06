import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublishedKnowledge } from "../db/repository.js";
import type { IndexGenerationManifest } from "../indexing/contracts.js";
import type { Evidence, GenerationRequest, GenerationResponse, RetrievalRequest, RetrievalResponse } from "../answers/governed-contracts.js";
import type { ReaderSourceRequest } from "./contracts.js";
import { ReaderSourcePreparation } from "./source-preparation.js";
import type { ReaderSourceRecord } from "./source-store.js";
import { ReaderQuestion, insufficientDocumentEvidence } from "./question.js";
import { registerReaderQuestionRoutes } from "./question-routes.js";
import { ArdenAiAnswerError } from "../answers/ai-client.js";
import type { PassageRerankRequest } from "../answers/jev-rerank.js";
import type { QuestionRouteInput } from "../answers/question-routing.js";

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const usageContract = { usageContractVersion: 1 as const, usageEvents: [] };
const fixture = JSON.parse(readFileSync(new URL("./fixtures/reader-source-v1.json", import.meta.url), "utf8")) as {
  request: ReaderSourceRequest; manifest: IndexGenerationManifest; response: { markdown: string } };
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function harness() {
  const record: ReaderSourceRecord = { documentId: id(8), publishedVersionId: fixture.request.publishedVersionId,
    source: { ...fixture.request.snapshot, sourceUri: "arden-private-object://question-fixture", mimeType: "text/plain" },
    manifest: structuredClone(fixture.manifest) };
  const metadata: PublishedKnowledge = { id: record.publishedVersionId, draftId: record.documentId, title: "Reader fixture",
    contentHash: record.source.snapshotContentHash, sourceUri: record.source.sourceUri, classification: "INTERNAL",
    responsibleDepartmentId: id(10), responsibleDepartmentName: "Engineering", publishedAt: new Date(0), validFrom: new Date(0), validUntil: null,
    targetReaders: { mode: "ORGANIZATION", departmentId: null, memberIds: [] } };
  const repo = { getTargetReaderActor: vi.fn(async () => ({ membershipId: id(11), organizationId: record.source.organizationId,
    status: "ACTIVE" as const, departmentIds: [] })), getPublishedKnowledge: vi.fn(async () => metadata as PublishedKnowledge | null),
    recordAiAnswerResult: vi.fn(async () => true), recordAiUsageEvents: vi.fn(async () => true),
    readerSources: { resolve: vi.fn(async () => record as ReaderSourceRecord | null) } };
  const storage = { read: vi.fn(), readPdf: vi.fn() };
  const gate = new ReaderSourcePreparation(repo, repo.readerSources, storage, null);
  const chunk = record.manifest.chunks[0];
  const evidence: Evidence = { chunkId: chunk.chunkId, contentHash: chunk.contentHash,
    startOffset: chunk.startOffset, endOffset: chunk.endOffset, sourceBlockIds: chunk.sourceBlockIds,
    parentSectionBlockId: chunk.parentSectionBlockId, generationId: record.source.generationId, snapshotVersionId: record.source.snapshotVersionId,
    snapshotContentHash: record.source.snapshotContentHash,
    content: Array.from(fixture.response.markdown).slice(chunk.startOffset, chunk.endOffset).join(""), label: "untrusted label" };
  const retrieve = vi.fn(async (input: { requestId: string; query: string }): Promise<RetrievalResponse> => ({
    contractVersion: 2, ...usageContract, requestId: input.requestId, standaloneQuery: input.query,
    retrievalMode: "HYBRID", evidence: [structuredClone(evidence)] }));
  const generate = vi.fn(async (input: GenerationRequest): Promise<GenerationResponse> => ({ contractVersion: 2,
    ...usageContract,
    requestId: input.requestId, status: "ANSWERED", answer: "Only approved readers may read this version.",
    usedEvidence: input.evidence.map(e => e.chunkId), citations: [{ chunkId: evidence.chunkId, quote: "Only approved readers may read this version" }] }));
  const routeQuestion = vi.fn(async (_input: QuestionRouteInput): Promise<unknown> => null);
  const ai = { retrieve, generate, routeQuestion, answer: vi.fn() };
  const engine = new ReaderQuestion(gate, ai);
  const organization = record.source.organizationId, publication = record.publishedVersionId;
  const run = (query = "Who can read?") => engine.answer(id(12), organization, publication, id(7), query);
  return { record, metadata, repo, storage, gate, evidence, ai, engine, run };
}

describe("stateless exact-document questions", () => {
  it.each([false, true])("validates exact source candidates before Jev (foreign=%s)", async (foreign) => {
    const h = harness();
    const text = "Reader section for a specific department.";
    const other: Evidence = { ...h.evidence, chunkId: "b".repeat(64), content: text,
      contentHash: createHash("sha256").update(text).digest("hex"), startOffset: 0, endOffset: text.length };
    h.record.manifest.chunks.push({ ...h.record.manifest.chunks[0]!, ...other });
    const ai = { ...h.ai,
      retrieveCandidates: async (input: RetrievalRequest) => ({
        ...await h.ai.retrieve(input), candidates: [h.evidence, foreign ? { ...other, generationId: id(99) } : other],
      }),
      rerankPassages: vi.fn(async (request: PassageRerankRequest) => ({
        contractVersion: 2, requestId: request.requestId, scores: { p01: 0.21, p02: 0.9 },
      })),
    };
    const organization = h.record.source.organizationId;
    const reader = new ReaderQuestion(h.gate, ai, undefined, { organizationIds: new Set([organization]), timeoutMs: 1500 });
    const result = reader.answer(id(12), organization, h.record.publishedVersionId, id(7), "Who can read?");
    if (foreign) {
      await expect(result).rejects.toMatchObject({ code: "INVALID_SOURCE" });
      expect(ai.rerankPassages).not.toHaveBeenCalled();
    } else {
      await expect(result).resolves.toMatchObject({ status: "ANSWERED" });
      expect(ai.rerankPassages).toHaveBeenCalledTimes(1);
      expect(h.ai.generate.mock.calls[0]![0].evidence[0]!.chunkId).toBe(other.chunkId);
    }
  });

  it("restricts retrieval/generation to the requested immutable source without history/storage writes", async () => {
    const h = harness(), result = await h.run();
    expect(h.ai.retrieve).toHaveBeenCalledWith(expect.objectContaining({ purpose: "READER_QUESTION", history: [],
      allowedGenerationIds: [h.record.source.generationId] }));
    expect(h.ai.generate).toHaveBeenCalledWith(expect.objectContaining({ purpose: "READER_QUESTION", history: [],
      evidence: [expect.objectContaining({ label: h.metadata.title })] }));
    expect(result.citations[0]).toMatchObject({ documentId: h.record.documentId, versionId: h.record.publishedVersionId, blockId: "s0b", startOffset: 15 });
    expect(h.storage.read).not.toHaveBeenCalled(); expect(h.storage.readPdf).not.toHaveBeenCalled();
  });
  it.each(["denied", "foreign-version", "foreign-org", "hash", "generation", "manifest", "revoked-after-retrieve",
    "revoked-after-generate", "changed-query", "foreign-evidence", "bad-quote", "ambiguous-quote", "used-input", "bad-status"])("withholds %s", async mode => {
    const h = harness();
    if (mode === "earlier") h.metadata.earlier = true;
    if (mode === "denied") h.repo.getPublishedKnowledge.mockResolvedValue(null);
    if (mode === "foreign-version") h.record.publishedVersionId = id(99);
    if (mode === "foreign-org") h.record.source.organizationId = id(99);
    if (mode === "hash") h.metadata.contentHash = "f".repeat(64);
    h.ai.retrieve.mockImplementation(async input => {
      if (mode === "revoked-after-retrieve") h.repo.getPublishedKnowledge.mockResolvedValue(null);
      if (mode === "generation") h.record.source.generationId = id(99);
      const chunk = { ...h.evidence, ...(mode === "foreign-evidence" ? { generationId: id(99) } : {}),
        ...(mode === "manifest" ? { sourceBlockIds: ["forged"] } : {}) };
      return { contractVersion: 2, ...usageContract, requestId: input.requestId,
        standaloneQuery: mode === "changed-query" ? "different" : input.query,
        retrievalMode: "HYBRID", evidence: [chunk] };
    });
    const generated = h.ai.generate.getMockImplementation()!;
    h.ai.generate.mockImplementation(async input => {
      if (mode === "revoked-after-generate") h.repo.getPublishedKnowledge.mockResolvedValue(null);
      const output = await generated(input);
      if (mode === "bad-quote") output.citations[0].quote = "Invented rule";
      if (mode === "ambiguous-quote") output.citations[0].quote = "read";
      if (mode === "used-input") output.usedEvidence = [];
      if (mode === "bad-status") output.citations = [];
      return output;
    });
    await expect(h.run()).rejects.toThrow();
    if (["denied", "foreign-version", "foreign-org", "hash"].includes(mode)) expect(h.ai.retrieve).not.toHaveBeenCalled();
    if (["generation", "manifest", "revoked-after-retrieve", "changed-query", "foreign-evidence"].includes(mode)) expect(h.ai.generate).not.toHaveBeenCalled();
  });
  it.each(["empty", "insufficient"])("responds without unsupported prose for %s evidence", async mode => {
    const h = harness();
    if (mode === "empty") h.ai.retrieve.mockImplementation(async input => ({ contractVersion: 2, ...usageContract, requestId: input.requestId,
      standaloneQuery: input.query, retrievalMode: "HYBRID", evidence: [] }));
    else h.ai.generate.mockImplementation(async input => ({ contractVersion: 2, ...usageContract, requestId: input.requestId,
      status: "INSUFFICIENT_EVIDENCE", answer: "Untrusted unsupported prose", citations: [], usedEvidence: input.evidence.map(e => e.chunkId) }));
    const result = await h.run();
    expect(result.citations).toEqual([]);
    if (mode === "empty") {
      expect(result.status).toBe("NO_MATCH");
      expect(result.answer).toBe("I couldn’t find information in this document that answers your question.");
      expect(h.ai.generate).not.toHaveBeenCalled();
    } else {
      expect(result.status).toBe("INSUFFICIENT_EVIDENCE");
      expect(result.answer).toBe(insufficientDocumentEvidence);
    }
  });
  it("asks for clarification without retrieval and immediately accepts the reply", async () => {
    const h = harness(), app = Fastify({ ajv: { customOptions: { removeAdditional: false } } });
    registerReaderQuestionRoutes(app, h.repo, h.storage, h.ai, async () => ({ userId: id(12) }), "^[0-9a-f-]{36}$");
    h.ai.routeQuestion.mockResolvedValueOnce({ contractVersion: 2, requestId: id(7), kind: "CLARIFICATION_REQUIRED",
      query: null, alternateQuery: null, message: "Which access rule do you mean?" });
    h.ai.routeQuestion.mockResolvedValueOnce({ contractVersion: 2, requestId: id(9), kind: "SEARCH",
      query: "Who can read the published version?", alternateQuery: "approved readers", message: null });
    h.ai.retrieve.mockImplementationOnce(async input => ({ contractVersion: 2, ...usageContract,
      requestId: input.requestId, standaloneQuery: input.query, retrievalMode: "HYBRID", evidence: [] }));
    const url = `/api/v1/organizations/${h.record.source.organizationId}/knowledge/published/${h.record.publishedVersionId}/questions`;
    try {
      const first = await app.inject({ method: "POST", url, payload: { requestId: id(7), query: "What access?" } });
      expect(first.json()).toMatchObject({ status: "CLARIFICATION_REQUIRED", citations: [] });
      expect(h.ai.retrieve).not.toHaveBeenCalled();
      expect(h.repo.recordAiAnswerResult).not.toHaveBeenCalled();

      const second = await app.inject({ method: "POST", url, payload: {
        requestId: id(9), query: "The published version", context: { question: "What access?" },
      } });
      expect(second.json()).toMatchObject({ status: "ANSWERED" });
      expect(h.ai.routeQuestion).toHaveBeenLastCalledWith(expect.objectContaining({
        query: "The published version", context: { question: "What access?" }, sourceTitle: h.metadata.title,
      }));
      expect(h.ai.retrieve.mock.calls.map(([input]) => input)).toEqual([
        expect.objectContaining({ query: "Who can read the published version?", history: [],
          allowedGenerationIds: [h.record.source.generationId] }),
        expect.objectContaining({ query: "approved readers", history: [],
          allowedGenerationIds: [h.record.source.generationId] }),
      ]);
      expect(h.ai.generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        query: "Who can read the published version?", history: [],
      }), expect.any(AbortSignal));
    } finally { await app.close(); }
  });
  it("rechecks access after routing and before retrying an empty retrieval", async () => {
    const routed = harness();
    routed.ai.routeQuestion.mockImplementationOnce(async () => {
      routed.repo.getPublishedKnowledge.mockResolvedValue(null);
      return { contractVersion: 2, requestId: id(7), kind: "OUT_OF_SCOPE",
        query: null, alternateQuery: null, message: "Ask about this document." };
    });
    await expect(routed.run()).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(routed.ai.retrieve).not.toHaveBeenCalled();

    const retry = harness();
    retry.ai.routeQuestion.mockResolvedValueOnce({ contractVersion: 2, requestId: id(7), kind: "SEARCH",
      query: "Who can read?", alternateQuery: "approved readers", message: null });
    retry.ai.retrieve.mockImplementationOnce(async input => {
      retry.repo.getPublishedKnowledge.mockResolvedValue(null);
      return { contractVersion: 2, ...usageContract, requestId: input.requestId, standaloneQuery: input.query,
        retrievalMode: "HYBRID", evidence: [] };
    });
    await expect(retry.run()).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(retry.ai.retrieve).toHaveBeenCalledOnce();
    expect(retry.ai.generate).not.toHaveBeenCalled();
  });
  it("tries the alternate after abstention and cites the exact open publication", async () => {
    const h = harness();
    h.ai.routeQuestion.mockResolvedValueOnce({ contractVersion: 2, requestId: id(7), kind: "SEARCH",
      query: "Who can read?", alternateQuery: "approved readers", message: null });
    h.ai.generate.mockImplementationOnce(async input => ({
      contractVersion: 2, ...usageContract, requestId: input.requestId,
      status: "INSUFFICIENT_EVIDENCE", answer: "Insufficient evidence.", citations: [],
      usedEvidence: input.evidence.map(chunk => chunk.chunkId),
    }));
    const result = await h.run();
    expect(result).toMatchObject({ status: "ANSWERED", versionId: h.record.publishedVersionId });
    expect(result.citations).toHaveLength(1);
    expect(h.ai.retrieve.mock.calls.map(([input]) => input)).toEqual([
      expect.objectContaining({ query: "Who can read?", allowedGenerationIds: [h.record.source.generationId] }),
      expect.objectContaining({ query: "approved readers", allowedGenerationIds: [h.record.source.generationId] }),
    ]);
    expect(h.ai.generate.mock.calls.map(([input]) => input.query)).toEqual(["Who can read?", "Who can read?"]);
  });

  it("returns a bounded no-match after one empty alternate search", async () => {
    const h = harness();
    h.ai.routeQuestion.mockResolvedValueOnce({ contractVersion: 2, requestId: id(7), kind: "SEARCH",
      query: "請負業者も閲覧できますか？", alternateQuery: "contractor readership", message: null });
    h.ai.retrieve.mockImplementation(async input => ({ contractVersion: 2, ...usageContract, requestId: input.requestId,
      standaloneQuery: input.query, retrievalMode: "HYBRID", evidence: [] }));
    const result = await h.run("請負業者も閲覧できますか？");
    expect(result).toMatchObject({ status: "NO_MATCH", citations: [],
      answer: "I couldn’t find information in this document that answers your question." });
    expect(h.ai.retrieve).toHaveBeenCalledTimes(2);
    expect(h.ai.generate).not.toHaveBeenCalled();
  });
  it("rechecks empty retrieval and preserves denial during admission cooldown", async () => {
    const h = harness(); await h.run(); h.repo.getPublishedKnowledge.mockResolvedValue(null);
    await expect(h.run()).rejects.toMatchObject({ code: "NOT_FOUND" });
    const other = harness(); other.ai.retrieve.mockImplementation(async input => {
      other.repo.getPublishedKnowledge.mockResolvedValue(null);
      return { contractVersion: 2, ...usageContract, requestId: input.requestId,
        standaloneQuery: input.query, retrievalMode: "HYBRID", evidence: [] };
    });
    await expect(other.run()).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("rejects a coerced retrieval mode before any generation", async () => {
    const h = harness();
    const reader = new ReaderQuestion(h.gate, { ...h.ai, retrieve: async input => ({ ...await h.ai.retrieve(input), retrievalMode: ["HYBRID"] }) });
    await expect(reader.answer(id(12), h.record.source.organizationId, h.record.publishedVersionId, id(7), "q")).rejects.toThrow();
    expect(h.ai.generate).not.toHaveBeenCalled();
  });
  it.each(["ok", "anonymous", "denied", "earlier", "history", "source", "querystring", "blank", "missing-id", "long",
    "unsupported", "failure", "no-ai", "busy"])("enforces HTTP %s", async mode => {
    const h = harness(), app = Fastify({ ajv: { customOptions: { removeAdditional: false } } });
    if (mode === "earlier") h.metadata.earlier = true;
    if (mode === "denied") h.repo.getPublishedKnowledge.mockResolvedValue(null);
    if (mode === "unsupported") h.ai.generate.mockRejectedValue(new ArdenAiAnswerError("AI_SERVICE_HTTP_422"));
    if (mode === "failure") h.ai.generate.mockRejectedValue(new Error("private diagnostic payload"));
    registerReaderQuestionRoutes(app, h.repo, h.storage, mode === "no-ai" ? null : h.ai, async (_request, reply) => {
      if (mode === "anonymous") { reply.code(401).send({ error: "Sign in" }); return null; } return { userId: id(12) };
    }, "^[0-9a-f-]{36}$");
    try {
      const body = { requestId: id(7), query: mode === "blank" ? " " : mode === "long" ? "x".repeat(4_001) : "Who can read?",
        ...(mode === "history" ? { history: [] } : {}), ...(mode === "source" ? { generationId: id(4) } : {}) };
      const response = await app.inject({ method: "POST", url: `/api/v1/organizations/${h.record.source.organizationId}/knowledge/published/${h.record.publishedVersionId}/questions${mode === "querystring" ? "?all=1" : ""}`,
        payload: mode === "missing-id" ? { query: "q" } : body });
      expect(response.statusCode).toBe(mode === "ok" || mode === "busy" ? 200 : mode === "anonymous" ? 401 : mode === "denied" || mode === "earlier" ? 404
        : mode === "unsupported" ? 422 : mode === "failure" || mode === "no-ai" ? 503 : 400);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.body).not.toContain("private diagnostic payload");
      if (!["ok", "busy", "unsupported", "failure"].includes(mode)) expect(h.ai.generate).not.toHaveBeenCalled();
      if (mode === "busy") {
        const retry = await app.inject({ method: "POST", url: `/api/v1/organizations/${h.record.source.organizationId}/knowledge/published/${h.record.publishedVersionId}/questions`, payload: body });
        expect(retry.statusCode).toBe(429); expect(retry.headers["retry-after"]).toBe("10");
        expect(h.ai.generate).toHaveBeenCalledOnce();
      }
    } finally { await app.close(); }
  });
});
