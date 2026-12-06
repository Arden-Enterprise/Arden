import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { validateStoredBoundSurface, type HydratedDocumentSummary } from "@arden/domain";
import type { ArdenDataRepository, AuthorizedAiSource } from "../db/repository.js";
import { ArdenAiAnswerError, HttpAskArdenClient, type AskArdenClient } from "./ai-client.js";
import { MemoryConversationStore } from "./conversation.test-support.js";
import { GovernedAnswering } from "./governed-answering.js";
import type { ReaderSummaryResult } from "../reader-ai/summary.js";
import { incompleteUsageMarker } from "./usage-contracts.js";
import {
  parseGenerationResponse,
  parsePublicCitations,
  parseRetrievalResponse,
  type Evidence,
  type GenerationRequest,
  type GenerationResponse,
  type GenerationV3Request,
  type GenerationV3Response,
  type RetrievalRequest,
  type RetrievalResponse,
} from "./governed-contracts.js";
import { routeQuestion, type QuestionRouteInput, type QuestionRoute } from "./question-routing.js";
import { registerAnswerRoutes } from "./routes.js";
import { readJevRerankConfig, type PassageRerankRequest } from "./jev-rerank.js";
import { hydrateConversationSurfaces, type UiSurfaceHydrator } from "./ui-surface-hydrator.js";

function fixture() {
  const user = randomUUID(), org = randomUUID(), membership = randomUUID();
  const evidence: Evidence = { generationId: randomUUID(), snapshotVersionId: randomUUID(), snapshotContentHash: "a".repeat(64),
    chunkId: "b".repeat(64), content: "🔐 All team members must use MFA.", startOffset: 8,
    endOffset: 8 + Array.from("🔐 All team members must use MFA.").length,
    contentHash: createHash("sha256").update("🔐 All team members must use MFA.").digest("hex"),
    sourceBlockIds: ["pdf-page-2"], parentSectionBlockId: null, label: "Untrusted label" };
  const source: AuthorizedAiSource = { ...evidence, publishedVersionId: randomUUID(), draftId: randomUUID(),
    title: "Access guide", versionNo: 27, classification: "INTERNAL", targetScopeType: "ORGANIZATION",
    targetReaders: { mode: "ORGANIZATION", departmentId: null, memberIds: [] },
    management: { type: "Guide", version: "2.1", expirationDate: null, changeNote: "" },
    chunks: [{ ...evidence }] };
  const store = new MemoryConversationStore();
  let permitted = true;
  const repository: Pick<ArdenDataRepository, "conversations" | "getTargetReaderActor" | "listAuthorizedAiSources" | "recordAiUsageEvents"> = {
    conversations: store,
    getTargetReaderActor: vi.fn<ArdenDataRepository["getTargetReaderActor"]>(async (actor, organization) => actor === user && organization === org
      ? { membershipId: membership, organizationId: org, status: "ACTIVE", departmentIds: [] } : null),
    listAuthorizedAiSources: vi.fn<ArdenDataRepository["listAuthorizedAiSources"]>(async (_actor, _org, generations, _chunks, documentIds) => permitted
      && (!generations || generations.includes(source.generationId))
      && (!documentIds || documentIds.includes(source.draftId)) ? [source] : []),
    recordAiUsageEvents: vi.fn(async () => true),
  };
  const retrieve = vi.fn(async (value: RetrievalRequest): Promise<RetrievalResponse> => ({ contractVersion: 2,
    usageContractVersion: 1, usageEvents: [], requestId: value.requestId, standaloneQuery: value.query,
    retrievalMode: "HYBRID", evidence: [evidence] }));
  const generate = vi.fn(async (value: GenerationRequest): Promise<GenerationResponse> => ({ contractVersion: 2,
    usageContractVersion: 1, usageEvents: [],
    requestId: value.requestId, status: "ANSWERED", answer: "MFA is required.",
    citations: [{ chunkId: evidence.chunkId, quote: "All team members must use MFA." }],
    usedEvidence: value.evidence.map(chunk => chunk.chunkId) }));
  const ai: AskArdenClient = { retrieve, generate };
  const input = { conversationId: randomUUID(), requestId: randomUUID(), expectedRevision: 0, query: "What is required?" };
  return { engine: new GovernedAnswering(repository, ai), repository, store, ai, input, user, org, evidence, source,
    retrieve, generate, revoke: () => { permitted = false; } };
}

function rerankFixture() {
  const f = fixture();
  const candidates = Array.from({ length: 16 }, (_, index) => ({
    ...f.evidence, chunkId: index === 0 ? f.evidence.chunkId : (index + 100).toString(16).padStart(64, "0"),
  }));
  f.source.chunks = candidates;
  const retrieveCandidates = vi.fn(async (input: RetrievalRequest) => ({ ...await f.retrieve(input), candidates }));
  const valid = (request: PassageRerankRequest) => ({
    contractVersion: 2, requestId: request.requestId,
    scores: Object.fromEntries(request.passages.map(({ id }, index) => [id, index === 15 ? 0.91 : 0.37])),
  });
  const rerankPassages = vi.fn(async (request: PassageRerankRequest, _signal?: AbortSignal): Promise<unknown> => valid(request));
  const ai = { ...f.ai, retrieveCandidates, rerankPassages };
  const config = { organizationIds: new Set([f.org]), timeoutMs: 100 };
  const engine = new GovernedAnswering(f.repository, ai, { jevRerank: config });
  return { ...f, ai, engine, config, candidates, valid, retrieveCandidates, rerankPassages };
}

const sampleFormLayout = { version: 1, fields: [{ id: "fullName", label: "Full name", kind: "text",
  required: true, maxLength: 40, slots: [{ page: 0, x: 100, top: 100, width: 100, erase: 30, height: 12 }] }] };

describe("document lookup actions", () => {
  it("restricts a named lookup to the exact title when the query adds its document type", async () => {
    const f = fixture();
    f.source.title = "Domestic Business Travel";
    f.source.management = { ...f.source.management!, type: "Procedure" };
    const adjacentEvidence = { ...f.evidence, generationId: randomUUID(), snapshotVersionId: randomUUID(),
      chunkId: "c".repeat(64) };
    const adjacent: AuthorizedAiSource = { ...f.source, ...adjacentEvidence,
      title: "Domestic Business Travel Expense Limits", draftId: randomUUID(), publishedVersionId: randomUUID(),
      management: { ...f.source.management, type: "Reference" }, chunks: [adjacentEvidence] };
    f.repository.listAuthorizedAiSources = vi.fn(async (_user, _org, generations) =>
      [adjacent, f.source].filter((source) => !generations || generations.includes(source.generationId)));
    f.ai.routeQuestion = vi.fn(async (request) => ({ contractVersion: 2, requestId: request.requestId,
      kind: "SEARCH", query: request.query, alternateQuery: null, message: null, searchIntent: "DOCUMENT_LOOKUP" }));

    const answer = await f.engine.answer(f.user, f.org, { ...f.input, query: "Find the Domestic Business Travel procedure." });

    expect(f.retrieve.mock.calls[0]?.[0].allowedGenerationIds).toEqual([f.source.generationId]);
    expect(answer.uiSurface?.bindings.documents.map((document) => document.publishedVersionId))
      .toEqual([f.source.publishedVersionId]);
  });

  it.each([
    { query: "Find the Leave Request Form", intent: undefined, rewrite: undefined },
    { query: "I need to make a leave request for vacation, but i dont know the where to find the form is there any?",
      intent: "FORM_LOOKUP", rewrite: "Leave Request Form" },
    { query: "Mình muốn xin nghỉ phép, có mẫu đơn nào không?", intent: "FORM_LOOKUP", rewrite: "Mẫu đơn xin nghỉ phép" },
    { query: "Please fill the Leave Request Form for me", intent: "FORM_FILL", rewrite: "Leave Request Form" },
    { query: "Can you fill in the Leave Request Form?", intent: "FORM_FILL",
      rewrite: "Leave Request Form", unsupported: true },
  ])("limits form discovery to matching forms for $query", async ({ query, intent, rewrite, unsupported }) => {
    const f = fixture();
    f.source.title = "Leave Request Form";
    f.source.management = { ...f.source.management!, type: "Reference" };
    f.source.canFillForm = !unsupported;
    f.source.formLayout = unsupported ? undefined : sampleFormLayout;
    f.source.snapshotContentHash = f.evidence.snapshotContentHash;
    f.source.chunks = [f.evidence];
    const adjacentEvidence = { ...f.evidence, generationId: randomUUID(), snapshotVersionId: randomUUID(),
      chunkId: "c".repeat(64), snapshotContentHash: "1".repeat(64) };
    const policy: AuthorizedAiSource = { ...f.source, ...adjacentEvidence, canFillForm: false, formLayout: undefined, title: "Annual leave and remote work policy",
      draftId: randomUUID(), publishedVersionId: randomUUID(), chunks: [adjacentEvidence],
      management: { ...f.source.management, type: "Policy & Standard" } };
    const referenceEvidence = { ...adjacentEvidence, generationId: randomUUID(), snapshotVersionId: randomUUID(), chunkId: "d".repeat(64) };
    const reference = { ...policy, ...referenceEvidence, title: "Annual leave balance",
      draftId: randomUUID(), publishedVersionId: randomUUID(), chunks: [referenceEvidence], management: f.source.management };
    const otherFormEvidence = { ...adjacentEvidence, generationId: randomUUID(), snapshotVersionId: randomUUID(), chunkId: "e".repeat(64) };
    const otherForm = { ...reference, ...otherFormEvidence, title: "Travel Reimbursement Form",
      draftId: randomUUID(), publishedVersionId: randomUUID(), chunks: [otherFormEvidence] };
    const sources = rewrite === "Mẫu đơn xin nghỉ phép" ? [policy, reference, f.source] : [policy, reference, otherForm, f.source];
    f.repository.listAuthorizedAiSources = vi.fn(async (_user, _org, generations) =>
      sources.filter((source) => !generations || generations.includes(source.generationId)));
    f.retrieve.mockImplementation(async (request) => ({
      contractVersion: 2, requestId: request.requestId, usageContractVersion: 1, usageEvents: [],
      retrievalMode: "HYBRID", standaloneQuery: request.query,
      evidence: [adjacentEvidence, referenceEvidence, otherFormEvidence, f.evidence]
        .filter((chunk) => request.allowedGenerationIds.includes(chunk.generationId)),
    }));
    f.ai.routeQuestion = vi.fn(async (request) => ({
      contractVersion: 2, requestId: request.requestId, kind: "SEARCH", query: rewrite ?? request.query,
      alternateQuery: null, message: null, searchIntent: intent,
    }));

    const answer = await f.engine.answer(f.user, f.org, { ...f.input, query: `${query}\nFull name: Demo Applicant` });

    expect(f.ai.routeQuestion).toHaveBeenCalledWith(expect.objectContaining({ query }));
    expect(f.retrieve.mock.calls[0]?.[0].allowedGenerationIds).toEqual([f.source.generationId]);
    expect(answer.uiSurface).toMatchObject({ display: intent === "FORM_FILL" && !unsupported ? "FORM_FILL" : "DOCUMENT_RESULTS", bindings: {
      documents: [{ documentId: f.source.draftId, publishedVersionId: f.source.publishedVersionId }],
    } });
    await expect(f.engine.resolveGuidedFormResult(f.user, f.org, {
      conversationId: f.input.conversationId, sourceRequestId: f.input.requestId,
      documentId: f.source.draftId, publishedVersionId: f.source.publishedVersionId,
    })).resolves.toEqual(unsupported ? null : { layout: sampleFormLayout, contentHash: f.source.snapshotContentHash, question: `${query}\nFull name: Demo Applicant` });
    expect(f.generate).not.toHaveBeenCalled();
  });

  it.each([
    { query: "Where can I find the Access guide?", intent: "DOCUMENT_LOOKUP", showsDocuments: true },
    { query: "Find out what the Access guide requires", intent: "KNOWLEDGE_QUESTION", showsDocuments: false },
  ])("routes by the requested deliverable for $query", async ({ query, intent, showsDocuments }) => {
    const f = fixture();
    f.ai.routeQuestion = vi.fn(async (request) => ({
      contractVersion: 2, requestId: request.requestId, kind: "SEARCH", query: request.query,
      alternateQuery: null, message: null, searchIntent: intent,
    }));
    const answer = await f.engine.answer(f.user, f.org, { ...f.input, query });
    expect(answer.uiSurface?.display === "DOCUMENT_RESULTS").toBe(showsDocuments);
    expect(f.generate).toHaveBeenCalledTimes(showsDocuments ? 0 : 1);
    expect(answer.citations).toHaveLength(showsDocuments ? 0 : 1);
  });

  it.each(["answer", "empty", "provider failure"] as const)("keeps form results separate from policy outcome: %s", async (policyResult) => {
    const f = fixture();
    const formChunk = { ...f.evidence, generationId: randomUUID(), snapshotVersionId: randomUUID(), chunkId: "c".repeat(64) };
    const form: AuthorizedAiSource = { ...f.source, ...formChunk, title: "Leave Request Form",
      canFillForm: true, formLayout: sampleFormLayout,
      draftId: randomUUID(), publishedVersionId: randomUUID(), chunks: [formChunk],
      management: { ...f.source.management!, type: "Reference" } };
    f.repository.listAuthorizedAiSources = vi.fn(async (_user, _org, generations) =>
      [f.source, form].filter((source) => !generations || generations.includes(source.generationId)));
    const formQuery = "Leave Request Form";
    const policyQuery = "When must I submit a leave request?";
    const hasPolicy = policyResult === "answer";
    f.retrieve.mockImplementation(async (request) => {
      if (request.query === policyQuery && policyResult === "provider failure") throw new ArdenAiAnswerError("AI_SERVICE_HTTP_503");
      return {
        contractVersion: 2, requestId: request.requestId, usageContractVersion: 1, usageEvents: [],
        retrievalMode: "HYBRID", standaloneQuery: request.query,
        evidence: request.query === formQuery ? [formChunk] : hasPolicy ? [f.evidence] : [],
      };
    });
    f.ai.routeQuestion = vi.fn(async (request) => ({
      contractVersion: 2, requestId: request.requestId, kind: "SEARCH", query: policyQuery, formQuery,
      alternateQuery: null, message: null, searchIntent: "FORM_WITH_QUESTION",
    }));
    const question = "Find the leave form and tell me when I need to submit it";
    const answer = await f.engine.answer(f.user, f.org, { ...f.input, query: question });
    expect(f.retrieve.mock.calls.map(([request]) => request.query).sort()).toEqual([formQuery, policyQuery].sort());
    expect(f.retrieve.mock.calls.find(([request]) => request.query === formQuery)?.[0].allowedGenerationIds).toEqual([form.generationId]);
    expect(f.generate).toHaveBeenCalledTimes(hasPolicy ? 1 : 0);
    if (hasPolicy) expect(f.generate.mock.calls[0]?.[0].evidence.map((chunk) => chunk.generationId)).toEqual([f.source.generationId]);
    expect(answer.citations.map((item) => item.versionId)).toEqual(hasPolicy ? [f.source.publishedVersionId] : []);
    if (policyResult === "provider failure") expect(answer.answer).toContain("temporarily unavailable");
    expect(answer.uiSurface).toMatchObject({ display: "FORM_ASSISTANCE", bindings: { documents: [
      { documentId: form.draftId, publishedVersionId: form.publishedVersionId },
    ] } });
    expect(validateStoredBoundSurface(answer.uiSurface, { citationCount: answer.citations.length }).ok).toBe(true);
    await expect(f.engine.resolveGuidedFormResult(f.user, f.org, {
      conversationId: f.input.conversationId, sourceRequestId: f.input.requestId,
      documentId: form.draftId, publishedVersionId: form.publishedVersionId,
    })).resolves.toMatchObject({ question });
  });

  it("does not broaden a form lookup to policy evidence when no form is eligible", async () => {
    const f = fixture();
    f.ai.routeQuestion = vi.fn(async (request) => ({
      contractVersion: 2, requestId: request.requestId, kind: "SEARCH", query: request.query,
      alternateQuery: null, message: null, searchIntent: "FORM_LOOKUP",
    }));
    const result = await f.engine.answer(f.user, f.org, { ...f.input, query: "Đơn xin nghỉ phép ở đâu?" });
    expect(result).toMatchObject({ status: "NO_MATCH", uiSurface: null,
      answer: "I couldn’t find information in the company documents in your current scope that answers your question." });
    expect(f.retrieve).not.toHaveBeenCalled();
    expect(f.generate).not.toHaveBeenCalled();
  });

  it("looks up documents without answer generation and saves an exact-version summary in the same chat", async () => {
    const f = fixture();
    const summarize = vi.fn(async (_user, _organization, publication, requestId): Promise<ReaderSummaryResult> => ({
      requestId, usageRequestId: requestId, usageEvents: [], status: "COMPLETED", versionId: publication,
      documentId: f.source.draftId,
      points: [{ kind: "KEY_POINT", text: "Enable MFA before requesting access.", citations: [{
        documentId: f.source.draftId, versionId: f.source.publishedVersionId, title: f.source.title,
        version: "2.1", excerpt: "All team members must use MFA.", blockId: "pdf-page-2", page: 2,
        classification: "INTERNAL", scope: "Company-wide", documentCode: null, startOffset: 10, endOffset: 41,
      }] }],
    }));
    const engine = new GovernedAnswering(f.repository, f.ai, { readerSummary: { summarize } });
    const discovery = await engine.answer(f.user, f.org, { ...f.input, query: "Find a document about MFA" });
    expect(discovery.uiSurface?.display).toBe("DOCUMENT_RESULTS");
    expect(discovery.uiSurface?.bindings.documents).toEqual([
      { documentId: f.source.draftId, publishedVersionId: f.source.publishedVersionId },
    ]);
    expect(discovery.citations).toEqual([]);
    expect(f.generate).not.toHaveBeenCalled();
    const action = { ...f.input, requestId: randomUUID(), expectedRevision: 1, query: "Summarize Access guide · Version 2.1",
      summarySource: { sourceRequestId: f.input.requestId, documentId: f.source.draftId, publishedVersionId: f.source.publishedVersionId } };
    await expect(engine.answer(f.user, f.org, { ...action,
      summarySource: { ...action.summarySource, publishedVersionId: randomUUID() } })).rejects.toMatchObject({ code: "ACCESS_CHANGED" });
    expect(summarize).not.toHaveBeenCalled();
    const result = await engine.answer(f.user, f.org, action);
    expect(summarize).toHaveBeenCalledExactlyOnceWith(f.user, f.org, f.source.publishedVersionId, action.requestId);
    expect(result).toMatchObject({ conversationId: f.input.conversationId, revision: 2, answer: "- Enable MFA before requesting access. [1]",
      citations: [{ versionId: f.source.publishedVersionId }] });
    expect(f.retrieve).toHaveBeenCalledTimes(1);
    expect((await engine.answer(f.user, f.org, action)).turnId).toBe(result.turnId);
    expect(summarize).toHaveBeenCalledTimes(1);
    f.revoke();
    await expect(engine.answer(f.user, f.org, { ...action, requestId: randomUUID(), expectedRevision: 2 }))
      .rejects.toMatchObject({ code: "ACCESS_CHANGED" });
    expect(summarize).toHaveBeenCalledTimes(1);
    expect((await engine.load(f.user, f.org, f.input.conversationId))?.turns.map((turn) => turn.status))
      .toEqual(["UNAVAILABLE", "UNAVAILABLE"]);
  });
});

describe("document focus follow-ups", () => {
  it("keeps the exact selected version across turns, clears on a new topic, and resets history when the chip is removed", async () => {
    const f = fixture();
    f.source.title = "Travel procedure";
    const otherChunk = { ...f.evidence, generationId: randomUUID(), snapshotVersionId: randomUUID(), chunkId: "c".repeat(64) };
    const leave = { ...f.source, ...otherChunk, title: "Annual leave policy", draftId: randomUUID(), publishedVersionId: randomUUID(),
      chunks: [otherChunk] };
    f.repository.listAuthorizedAiSources = vi.fn(async (_user, _org, generations) =>
      [f.source, leave].filter((doc) => !generations || generations.includes(doc.generationId)));
    f.retrieve.mockImplementation(async (req) => ({
      contractVersion: 2, requestId: req.requestId, usageContractVersion: 1, usageEvents: [],
      standaloneQuery: req.query, retrievalMode: "HYBRID",
      evidence: [req.query.includes("annual leave") ? otherChunk : f.evidence],
    }));
    f.generate.mockImplementation(async (req) => ({ contractVersion: 2, requestId: req.requestId, usageContractVersion: 1,
      usageEvents: [], status: "ANSWERED", answer: "Source-backed answer.", usedEvidence: req.evidence.map((chunk) => chunk.chunkId),
      citations: [{ chunkId: req.evidence[0]!.chunkId, quote: "All team members must use MFA." }] }));
    const router = vi.fn(async (req: QuestionRouteInput) => {
      const base = { contractVersion: 2, requestId: req.requestId, alternateQuery: null };
      if (req.scope === "READER" && req.query === "What is the annual leave allowance?") {
        return { ...base, kind: "OUT_OF_SCOPE", query: null, message: "That is outside this document." };
      }
      if (req.scope === "COMPANY" && req.query === "Any exceptions?") {
        return { ...base, kind: "CLARIFICATION_REQUIRED", query: null, message: "Which policy are you asking about?" };
      }
      return { ...base, kind: "SEARCH", query: req.query, message: null };
    });
    f.ai.routeQuestion = router;
    const summary = vi.fn(async (_user, _org, publication, rid): Promise<ReaderSummaryResult> => ({
      requestId: rid, usageRequestId: rid, usageEvents: [], status: "COMPLETED", documentId: f.source.draftId, versionId: publication,
      points: [{ kind: "KEY_POINT", text: "Read the travel procedure before booking.", citations: [{
        documentId: f.source.draftId, versionId: publication, title: f.source.title, version: "2.1",
        excerpt: "All team members must use MFA.", blockId: "pdf-page-2", page: 2, classification: "INTERNAL",
        scope: "Company-wide", documentCode: null, startOffset: 10, endOffset: 41,
      }] }],
    }));
    const engine = new GovernedAnswering(f.repository, f.ai, { readerSummary: { summarize: summary } });
    await engine.answer(f.user, f.org, { ...f.input, query: "Find the travel procedure" });
    const source = { sourceRequestId: f.input.requestId, documentId: f.source.draftId, publishedVersionId: f.source.publishedVersionId };
    const send = (expectedRevision: number, query: string, extra: { summarySource?: typeof source; focusSource?: typeof source } = {}) =>
      engine.answer(f.user, f.org, { ...f.input, requestId: randomUUID(), expectedRevision, query, ...extra });
    await expect(send(1, "What is the deadline?", { focusSource: { ...source, sourceRequestId: randomUUID() } }))
      .rejects.toMatchObject({ code: "ACCESS_CHANGED" });
    const deadline = await send(1, "What is the deadline?", { focusSource: source });
    expect(deadline.citations[0]?.versionId).toBe(source.publishedVersionId);
    const exceptions = await send(2, "Any exceptions?", { focusSource: source });
    expect(exceptions.citations[0]?.versionId).toBe(source.publishedVersionId);
    expect(f.retrieve.mock.calls.slice(1, 3).map(([input]) => input.allowedGenerationIds))
      .toEqual([[f.source.generationId], [f.source.generationId]]);
    expect(router.mock.calls[2]![0]).toMatchObject({
      scope: "READER", sourceTitle: "Travel procedure", context: { question: "What is the deadline?" },
    });
    const changeInput = { ...f.input, requestId: randomUUID(), expectedRevision: 3,
      query: "What is the annual leave allowance?", focusSource: source };
    const changed = await engine.answer(f.user, f.org, changeInput);
    expect(changed.documentFocusCleared).toBe(true);
    expect(changed.citations[0]?.versionId).toBe(leave.publishedVersionId);
    expect(router.mock.calls[4]![0]).toMatchObject({ scope: "COMPANY", context: undefined });
    expect((await engine.answer(f.user, f.org, changeInput)).documentFocusCleared).toBe(true);
    await expect(engine.answer(f.user, f.org, { ...changeInput, focusSource: undefined })).rejects.toMatchObject({ code: "CONFLICT" });
    await send(4, "Summarize Travel procedure · v2.1", { summarySource: source });
    const afterSummary = await send(5, "Any exceptions?");
    expect(afterSummary.status).toBe("CLARIFICATION_REQUIRED");
    expect(router.mock.calls.at(-1)?.[0]).toMatchObject({ scope: "COMPANY", context: undefined });
    await send(6, "What is the deadline?", { focusSource: source });
    const afterRemoval = await send(7, "Any exceptions?");
    expect(afterRemoval.status).toBe("CLARIFICATION_REQUIRED");
    expect(router.mock.calls.at(-1)?.[0]).toMatchObject({ scope: "COMPANY", context: undefined });
    const calls = f.retrieve.mock.calls.length;
    const done = await send(8, "Cảm ơn Arden!", { focusSource: source });
    expect(done).toMatchObject({ documentFocusCleared: true, status: "NEEDS_QUESTION" });
    expect(f.retrieve).toHaveBeenCalledTimes(calls);
  });
});

describe("governed Jev reranking", () => {
  it("exchanges the shared v2 rerank request and response", async () => {
    const contract = JSON.parse(readFileSync(new URL("./fixtures/passage-rerank-v2.json", import.meta.url), "utf8")) as {
      request: PassageRerankRequest; response: { contractVersion: 2; requestId: string; scores: Record<string, number> };
    };
    const f = rerankFixture();
    const candidates = f.candidates.slice(0, 2).map((chunk, index) => {
      const content = contract.request.passages[index]!.text;
      return { ...chunk, content, contentHash: createHash("sha256").update(content).digest("hex"),
        endOffset: chunk.startOffset + Array.from(content).length };
    });
    f.source.chunks = candidates;
    f.retrieveCandidates.mockResolvedValue({
      contractVersion: 2, requestId: contract.request.requestId, standaloneQuery: contract.request.query,
      usageContractVersion: 1, usageEvents: [], retrievalMode: "HYBRID", evidence: candidates, candidates,
    });
    f.rerankPassages.mockResolvedValue(contract.response);
    f.generate.mockImplementationOnce(async (request) => ({
      contractVersion: 2, requestId: request.requestId, status: "INSUFFICIENT_EVIDENCE",
      answer: "Test ranking only.", citations: [], usedEvidence: request.evidence.map(({ chunkId }) => chunkId),
      usageContractVersion: 1, usageEvents: [],
    }));
    const config = readJevRerankConfig({
      ARDEN_AI_JEV_RERANK_ORGANIZATION_IDS: f.org,
      ARDEN_AI_JEV_RERANK_TIMEOUT_MS: String(contract.request.timeoutMs),
    });
    const engine = new GovernedAnswering(f.repository, f.ai, { jevRerank: config });
    await engine.answer(f.user, f.org, { ...f.input, requestId: contract.request.requestId, query: contract.request.query });
    expect(f.rerankPassages.mock.calls[0]![0]).toEqual(contract.request);
    expect(f.generate.mock.calls[0]![0].evidence.map(({ chunkId }) => chunkId))
      .toEqual([candidates[1]!.chunkId, candidates[0]!.chunkId]);
  });

  it("sends all sixteen passages together using the resolved question and preserves RRF ties", async () => {
    const f = rerankFixture();
    f.ai.routeQuestion = async () => ({ contractVersion: 2, requestId: f.input.requestId,
      kind: "SEARCH", query: "Nhân viên thử việc có được nghỉ phép không?", alternateQuery: null, message: null });
    await f.engine.answer(f.user, f.org, f.input);
    expect(f.rerankPassages).toHaveBeenCalledTimes(1);
    const request = f.rerankPassages.mock.calls[0]![0];
    expect(request.query).toBe("Nhân viên thử việc có được nghỉ phép không?");
    expect(request.passages).toEqual(f.candidates.map((chunk, index) => ({
      id: "p" + String(index + 1).padStart(2, "0"), text: chunk.content,
    })));
    expect(f.generate.mock.calls[0]![0].evidence.map((chunk) => chunk.chunkId))
      .toEqual([f.candidates[15]!.chunkId, ...f.candidates.slice(0, 7).map((chunk) => chunk.chunkId)]);
  });

  it("uses the exact baseline after two invalid or failed attempts", async () => {
    const f = rerankFixture();
    f.rerankPassages.mockResolvedValueOnce({ contractVersion: 2, requestId: f.input.requestId,
      scores: { p01: 0.9, p02: "0.4" } }).mockRejectedValueOnce(new Error("network"));
    await f.engine.answer(f.user, f.org, f.input);
    expect(f.rerankPassages).toHaveBeenCalledTimes(2);
    expect(f.rerankPassages.mock.calls[1]![0]).toEqual(f.rerankPassages.mock.calls[0]![0]);
    expect(f.generate.mock.calls[0]![0].evidence.map(({ chunkId }) => chunkId)).toEqual([f.evidence.chunkId]);
  });

  it("retries a dropped connection once after a real HTTP timeout", async () => {
    const f = rerankFixture();
    let calls = 0;
    let timedOutConnectionClosed = false;
    const server = createServer((request, response) => {
      request.resume();
      request.once("end", () => {
        calls++;
        if (calls === 1) {
          response.once("close", () => { timedOutConnectionClosed = !response.writableEnded; });
        } else {
          response.destroy();
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const http = new HttpAskArdenClient("http://127.0.0.1:" + (server.address() as AddressInfo).port, "test-only");
    const engine = new GovernedAnswering(f.repository, { ...f.ai, rerankPassages: http.rerankPassages.bind(http) },
      { jevRerank: f.config });
    try {
      await engine.answer(f.user, f.org, f.input);
      expect(calls).toBe(2);
      expect(timedOutConnectionClosed).toBe(true);
      expect(f.generate.mock.calls[0]![0].evidence.map(({ chunkId }) => chunkId)).toEqual([f.evidence.chunkId]);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("ranks on retry when the first attempt fails", async () => {
    const f = rerankFixture();
    f.rerankPassages.mockRejectedValueOnce(new Error("network"));
    await f.engine.answer(f.user, f.org, f.input);
    expect(f.rerankPassages).toHaveBeenCalledTimes(2);
    expect(f.generate.mock.calls[0]![0].evidence[0]!.chunkId).toBe(f.candidates[15]!.chunkId);
  });

  it.each(["manifest mismatch", "access revoked between attempts"])("checks %s before sending", async (failure) => {
    const f = rerankFixture();
    if (failure === "manifest mismatch") f.source.chunks = [f.evidence];
    else f.rerankPassages.mockImplementationOnce(async () => {
      f.revoke();
      throw new Error("network");
    });
    await expect(f.engine.answer(f.user, f.org, f.input)).rejects.toMatchObject({ code: "ACCESS_CHANGED" });
    expect(f.rerankPassages).toHaveBeenCalledTimes(failure === "manifest mismatch" ? 0 : 1);
    expect(f.generate).not.toHaveBeenCalled();
  });

  it("cancels the in-flight attempt on HTTP disconnect without retry or a saved turn", async () => {
    const f = rerankFixture();
    const app = Fastify();
    const controller = new AbortController();
    let onAbort!: () => void;
    const aborted = new Promise<void>((resolve) => { onAbort = resolve; });
    f.rerankPassages.mockImplementation(async (_request, signal) =>
      new Promise((_, reject) => {
        signal!.addEventListener("abort", () => {
          reject(signal!.reason);
          onAbort();
        }, { once: true });
        controller.abort();
      }));
    registerAnswerRoutes(app, f.repository as ArdenDataRepository, f.ai, async () => ({ userId: f.user }),
      "^[0-9a-f-]{36}$", { jevRerank: f.config });
    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    try {
      await expect(fetch(address + "/api/v1/organizations/" + f.org + "/ai/answers", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(f.input),
        signal: controller.signal,
      })).rejects.toMatchObject({ name: "AbortError" });
      await aborted;
      expect(f.rerankPassages).toHaveBeenCalledTimes(1);
      expect(f.generate).not.toHaveBeenCalled();
      expect((await f.store.load(f.user, f.org, f.input.conversationId))?.revision).toBe(0);
    } finally {
      await app.close();
    }
  });

  it("enables Jev in any staging organization and rejects the wildcard outside staging", async () => {
    const env = {
      ARDEN_AI_JEV_RERANK_ORGANIZATION_IDS: "*",
      ARDEN_AI_JEV_RERANK_TIMEOUT_MS: "10000",
    };
    expect(() => readJevRerankConfig({ ...env, ARDEN_PUBLIC_WEB_ORIGIN: "https://ardenai.tech" })).toThrow(/limited to Arden staging/);
    const config = readJevRerankConfig({ ...env, ARDEN_PUBLIC_WEB_ORIGIN: "https://staging.ardenai.tech" });
    for (const f of [rerankFixture(), rerankFixture()]) {
      const engine = new GovernedAnswering(f.repository, f.ai, { jevRerank: config });
      await engine.answer(f.user, f.org, f.input);
      expect(f.rerankPassages.mock.calls[0]![0].timeoutMs).toBe(10_000);
    }
  });

  it("leaves the baseline query path active for a tenant outside the allow-list", async () => {
    const f = rerankFixture();
    const engine = new GovernedAnswering(f.repository, f.ai, { jevRerank: {
      organizationIds: new Set([randomUUID()]), timeoutMs: 1500,
    } });
    await engine.answer(f.user, f.org, f.input);
    expect(f.retrieve).toHaveBeenCalledTimes(1);
    expect(f.retrieveCandidates).not.toHaveBeenCalled();
    expect(f.rerankPassages).not.toHaveBeenCalled();
  });
});

describe("governed answering handoffs", () => {
  it("validates the HTTP scope filter and rejects a changed scope on request replay", async () => {
    const f = fixture();
    const app = Fastify({ ajv: { customOptions: { removeAdditional: false } } });
    registerAnswerRoutes(app, f.repository as ArdenDataRepository, f.ai, async () => ({ userId: f.user }),
      "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$");
    const url = `/api/v1/organizations/${f.org}/ai/answers`;
    const send = (scopeFilter: unknown) => app.inject({ method: "POST", url, payload: { ...f.input, scopeFilter } });
    try {
      for (const scopeFilter of [
        {}, { documentIds: [] }, { documentIds: ["bad-id"] },
        { documentIds: [f.source.draftId, f.source.draftId] },
        { documentIds: Array.from({ length: 51 }, () => randomUUID()) },
        { documentIds: [f.source.draftId], includeAll: true },
      ]) {
        expect((await send(scopeFilter)).statusCode).toBe(400);
      }
      const ok = await send({ documentIds: [f.source.draftId] });
      expect(ok.statusCode).toBe(200);
      const conflict = await send({ documentIds: [randomUUID()] });
      expect(conflict.statusCode).toBe(409);
      expect(conflict.json()).toMatchObject({ error: { code: "CONVERSATION_CONFLICT" } });
      expect(f.retrieve).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  it("uses canonical metadata and exact codepoint/page anchors, then persists before returning", async () => {
    const f = fixture();
    const result = await f.engine.answer(f.user, f.org, f.input);
    expect(result).toMatchObject({ revision: 1, conversationId: f.input.conversationId, citations: [{
      title: "Access guide", version: "2.1", documentCode: null, page: 2, startOffset: 10,
      versionId: f.source.publishedVersionId,
    }] });
    // Decision 0021: sources are named by title, so the model never sees or repeats a Document Code.
    expect(f.generate.mock.calls[0]![0].evidence[0]!.label).toMatch(/^Access guide · Version 2\.1/);
    expect((await f.store.load(f.user, f.org, f.input.conversationId))?.turns).toHaveLength(1);
  });

  it("stops before generation when selected evidence is revoked during retrieval", async () => {
    const f = fixture();
    f.retrieve.mockImplementationOnce(async value => { f.revoke(); return { contractVersion: 2, requestId: value.requestId,
      usageContractVersion: 1, usageEvents: [], standaloneQuery: value.query,
      retrievalMode: "HYBRID", evidence: [f.evidence] }; });
    await expect(f.engine.answer(f.user, f.org, f.input)).rejects.toMatchObject({ code: "ACCESS_CHANGED" });
    expect(f.generate).not.toHaveBeenCalled();
    expect((await f.store.load(f.user, f.org, f.input.conversationId))?.revision).toBe(0);
  });

  it.each(["ANSWERED", "INSUFFICIENT_EVIDENCE"] as const)("withholds %s output if any uncited input loses access", async status => {
    const f = fixture();
    const other: Evidence = { ...f.evidence, chunkId: "c".repeat(64) };
    f.source.chunks = [f.evidence, other];
    f.retrieve.mockImplementationOnce(async value => ({ contractVersion: 2, requestId: value.requestId,
      usageContractVersion: 1, usageEvents: [], standaloneQuery: value.query,
      retrievalMode: "HYBRID", evidence: [f.evidence, other] }));
    f.generate.mockImplementationOnce(async value => {
      // Only the uncited chunk disappears. Cited evidence still exists.
      f.source.chunks = [f.evidence];
      return { contractVersion: 2, requestId: value.requestId, status, answer: "Derived from both inputs.",
        usageContractVersion: 1, usageEvents: [],
        citations: status === "ANSWERED" ? [{ chunkId: f.evidence.chunkId, quote: "All team members must use MFA." }] : [],
        usedEvidence: [f.evidence.chunkId, other.chunkId] };
    });
    await expect(f.engine.answer(f.user, f.org, f.input)).rejects.toMatchObject({ code: "ACCESS_CHANGED" });
    expect((await f.store.load(f.user, f.org, f.input.conversationId))?.turns).toEqual([]);
  });

  it.each(["contentHash", "startOffset", "sourceBlockIds", "parentSectionBlockId"])("rejects a forged manifest %s before generation", async field => {
    const f = fixture();
    const chunks = f.source.chunks as Array<Record<string, unknown>>;
    chunks[0]![field] = field === "sourceBlockIds" ? ["elsewhere"] : field === "startOffset" ? 99 : "forged";
    await expect(f.engine.answer(f.user, f.org, f.input)).rejects.toMatchObject({ code: "ACCESS_CHANGED" });
    expect(f.generate).not.toHaveBeenCalled();
  });

  it("does not return an unrecorded answer if atomic persistence fails", async () => {
    const f = fixture(); f.store.failPersistence = true;
    await expect(f.engine.answer(f.user, f.org, f.input)).rejects.toThrow("persistence");
    expect((await f.store.load(f.user, f.org, f.input.conversationId))?.revision).toBe(0);
  });

  it("replays a completed request without another provider call and rejects changed reuse", async () => {
    const f = fixture();
    const first = await f.engine.answer(f.user, f.org, f.input);
    expect(await f.engine.answer(f.user, f.org, f.input)).toEqual(first);
    expect(f.generate).toHaveBeenCalledTimes(1);
    await expect(f.engine.answer(f.user, f.org, { ...f.input, query: "Different" })).rejects.toMatchObject({ code: "CONFLICT" });
    f.revoke();
    await expect(f.engine.answer(f.user, f.org, f.input)).rejects.toMatchObject({ code: "ACCESS_CHANGED" });
  });

  it("withholds the whole historical answer and excludes it from later model context", async () => {
    const f = fixture();
    await f.engine.answer(f.user, f.org, f.input);
    const oldGeneration = f.source.generationId;
    // A different publication replaces the old source; old content remains stored but not usable.
    f.source.generationId = f.evidence.generationId = randomUUID();
    f.source.publishedVersionId = randomUUID();
    const view = await f.engine.load(f.user, f.org, f.input.conversationId);
    expect(view?.turns[0]).toMatchObject({ status: "UNAVAILABLE", answer: "This answer is no longer available.", citations: [] });
    expect(view?.turns[0]).not.toHaveProperty("evidence");
    await f.engine.answer(f.user, f.org, { ...f.input, requestId: randomUUID(), expectedRevision: 1, query: "Any exceptions?" });
    expect(f.retrieve.mock.calls[1]![0].history).toEqual([]);
    expect(f.retrieve.mock.calls[1]![0].allowedGenerationIds).not.toContain(oldGeneration);
  });

  it("keeps valid multi-turn context bounded and uses fresh retrieval each turn", async () => {
    const f = fixture();
    for (let i = 0; i < 6; i++) await f.engine.answer(f.user, f.org,
      { ...f.input, expectedRevision: i, requestId: randomUUID(), query: `Question ${i}` });
    expect(f.retrieve).toHaveBeenCalledTimes(6);
    expect(f.retrieve.mock.calls[5]![0].history.map(turn => turn.question)).toEqual(["Question 1", "Question 2", "Question 3", "Question 4"]);
    await expect(f.engine.answer(f.user, f.org, { ...f.input, requestId: randomUUID(), expectedRevision: 1 })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("keeps conversations private even for an otherwise active administrator", async () => {
    const f = fixture();
    await f.engine.answer(f.user, f.org, f.input);
    const administrator = randomUUID();
    vi.mocked(f.repository.getTargetReaderActor).mockResolvedValue({ membershipId: randomUUID(), organizationId: f.org,
      status: "ACTIVE", departmentIds: [] });
    expect(await f.engine.load(administrator, f.org, f.input.conversationId)).toBeNull();
    await expect(f.engine.answer(administrator, f.org, { ...f.input, requestId: randomUUID() })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await f.engine.load(f.user, randomUUID(), f.input.conversationId)).toBeNull();
  });

  it("abstains without generation when there are no eligible sources", async () => {
    const f = fixture(); f.revoke();
    expect(await f.engine.answer(f.user, f.org, f.input)).toMatchObject({ status: "NO_ELIGIBLE_SOURCE", citations: [], revision: 1 });
    expect(f.retrieve).not.toHaveBeenCalled(); expect(f.generate).not.toHaveBeenCalled();
  });

  it("validates output even for injected ports, including all-used-input equality", async () => {
    const f = fixture();
    f.generate.mockImplementationOnce(async value => ({ contractVersion: 2, requestId: value.requestId,
      status: "ANSWERED", answer: "forged", usageContractVersion: 1, usageEvents: [],
      citations: [{ chunkId: f.evidence.chunkId, quote: "not a source quote" }], usedEvidence: [] }));
    await expect(f.engine.answer(f.user, f.org, f.input)).rejects.toMatchObject({ code: "INVALID_EVIDENCE" });
  });
});

describe("question orchestration", () => {
  const decision = (input: QuestionRouteInput, route: QuestionRoute) => ({
    contractVersion: 2, requestId: input.requestId, kind: route.kind,
    query: route.kind === "SEARCH" ? route.query : null,
    alternateQuery: route.kind === "SEARCH" ? route.alternateQuery : null,
    message: route.kind === "SEARCH" ? null : route.message,
  });

  it("accepts Arden-AI's shared routing requests and responses", async () => {
    const file = new URL("./fixtures/question-routing-v2.json", import.meta.url);
    const pairs = JSON.parse(readFileSync(file, "utf8")) as Record<string, {
      request: QuestionRouteInput;
      response: { kind: string; query: string | null; message: string | null; answerStyle?: string; searchIntent?: string; formQuery?: string };
    }>;
    for (const { request, response } of Object.values(pairs)) {
      const route = await routeQuestion({ routeQuestion: async () => response }, request);
      expect(route).toMatchObject(response.kind === "SEARCH"
        ? { kind: response.kind, query: response.query, ...(response.answerStyle ? { answerStyle: response.answerStyle } : {}),
          ...(response.searchIntent ? { searchIntent: response.searchIntent } : {}),
          ...(response.formQuery ? { formQuery: response.formQuery } : {}) }
        : { kind: response.kind, message: response.message });
    }
  });

  it.each(["current", "changed scope", "expired"] as const)(
    "persists a replayable clarification and resumes only in its original scope when %s", async (scenario) => {
      const f = fixture();
      const router = vi.fn(async (input: QuestionRouteInput) => decision(input, input.query === "How to use?"
        ? { kind: "CLARIFICATION_REQUIRED", message: "What would you like to use?" }
        : { kind: "SEARCH", query: input.context ? "How do I use MFA?" : input.query, alternateQuery: null }));
      f.ai.routeQuestion = router;
      const input = { ...f.input, query: "How to use?", scopeFilter: { documentIds: [f.source.draftId] } };
      const reply = await f.engine.answer(f.user, f.org, input);
      expect(reply).toMatchObject({ status: "CLARIFICATION_REQUIRED", revision: 1, citations: [], uiSurface: null });
      expect(await f.engine.answer(f.user, f.org, input)).toMatchObject({ turnId: reply.turnId, status: reply.status });
      expect((await f.engine.load(f.user, f.org, input.conversationId))?.turns[0])
        .toMatchObject({ status: reply.status, answer: reply.answer, uiSurface: null });
      expect(f.retrieve).not.toHaveBeenCalled();
      expect(f.generate).not.toHaveBeenCalled();
      expect(router).toHaveBeenCalledTimes(1);
      if (scenario === "expired") f.store.records.get(input.conversationId)!.value.updatedAt = new Date(0).toISOString();
      await f.engine.answer(f.user, f.org, {
        ...input, requestId: randomUUID(), expectedRevision: 1, query: "MFA",
        scopeFilter: scenario === "changed scope" ? undefined : input.scopeFilter,
      });
      expect(router.mock.calls[1]![0].context).toEqual(scenario === "current"
        ? { question: input.query, clarification: reply.answer } : undefined);
      expect(f.retrieve.mock.calls[0]![0]).toMatchObject({
        query: scenario === "current" ? "How do I use MFA?" : "MFA", history: [],
        allowedGenerationIds: [f.source.generationId],
      });
    },
  );

  it("searches one alternate within its original scope and preserves the main question for generation", async () => {
    const f = fixture();
    f.ai.routeQuestion = async input => decision(input, {
      kind: "SEARCH", query: "Is MFA required?", alternateQuery: "multi-factor authentication mandatory",
    });
    f.retrieve.mockImplementationOnce(async value => ({ contractVersion: 2, requestId: value.requestId,
      standaloneQuery: value.query, usageContractVersion: 1, usageEvents: [], retrievalMode: "HYBRID", evidence: [] }));
    const result = await f.engine.answer(f.user, f.org, f.input);
    expect(result.status).toBe("ANSWERED");
    expect(f.retrieve.mock.calls.map(([input]) => [input.query, input.allowedGenerationIds])).toEqual([
      ["Is MFA required?", [f.source.generationId]],
      ["multi-factor authentication mandatory", [f.source.generationId]],
    ]);
    expect(f.generate.mock.calls[0]![0].query).toBe("Is MFA required?");
  });

  it.each([false, true])("tries one reformulation after abstention (second abstains=%s)", async (secondAbstains) => {
    const f = fixture();
    f.ai.routeQuestion = async input => decision(input, {
      kind: "SEARCH", query: "Is MFA required?", alternateQuery: "multi-factor authentication mandatory",
    });
    const abstain = async (input: GenerationRequest): Promise<GenerationResponse> => ({
      contractVersion: 2, usageContractVersion: 1, usageEvents: [], requestId: input.requestId,
      status: "INSUFFICIENT_EVIDENCE", answer: "Insufficient evidence.", citations: [],
      usedEvidence: input.evidence.map(chunk => chunk.chunkId),
    });
    f.generate.mockImplementationOnce(abstain);
    if (secondAbstains) f.generate.mockImplementationOnce(abstain);
    const result = await f.engine.answer(f.user, f.org, f.input);
    expect(result.status).toBe(secondAbstains ? "INSUFFICIENT_EVIDENCE" : "ANSWERED");
    expect(f.retrieve.mock.calls.map(([input]) => [input.query, input.allowedGenerationIds])).toEqual([
      ["Is MFA required?", [f.source.generationId]],
      ["multi-factor authentication mandatory", [f.source.generationId]],
    ]);
    expect(f.generate.mock.calls.map(([input]) => input.query)).toEqual(["Is MFA required?", "Is MFA required?"]);
    expect(result.citations).toHaveLength(secondAbstains ? 0 : 1);
  });

  it("distinguishes punctuation, out-of-scope, clean misses, and provider errors", async () => {
    const f = fixture();
    const router = vi.fn(async (input: QuestionRouteInput) => decision(input, input.query === "Weather in Prague"
      ? { kind: "OUT_OF_SCOPE", message: "Ask about your company documents." }
      : { kind: "SEARCH", query: input.query, alternateQuery: "alternative wording" }));
    f.ai.routeQuestion = router;
    const reply = (query: string, expectedRevision: number) => f.engine.answer(f.user, f.org,
      { ...f.input, query, expectedRevision, requestId: randomUUID() });
    expect((await reply("?!", 0)).status).toBe("NEEDS_QUESTION");
    expect(router).not.toHaveBeenCalled();
    expect((await reply("Weather in Prague", 1)).status).toBe("OUT_OF_SCOPE");
    expect(f.retrieve).not.toHaveBeenCalled();
    f.retrieve.mockImplementation(async value => ({ contractVersion: 2, requestId: value.requestId,
      standaloneQuery: value.query, usageContractVersion: 1, usageEvents: [], retrievalMode: "HYBRID", evidence: [] }));
    expect(await reply("Travel receipts", 2)).toMatchObject({ status: "NO_MATCH",
      answer: "I couldn’t find information in the company documents in your current scope that answers your question." });
    expect(f.retrieve).toHaveBeenCalledTimes(2);
    f.retrieve.mockRejectedValueOnce(new Error("Connection failed"));
    await expect(reply("Travel policy", 3)).rejects.toThrow("Connection failed");
    expect(f.retrieve).toHaveBeenCalledTimes(3);
    expect(f.generate).not.toHaveBeenCalled();
  });

  it("reauthorizes before trying the alternate query", async () => {
    const f = fixture();
    f.ai.routeQuestion = async input => decision(input, { kind: "SEARCH", query: input.query, alternateQuery: "MFA" });
    f.retrieve.mockImplementationOnce(async value => {
      f.revoke();
      return { contractVersion: 2, requestId: value.requestId, standaloneQuery: value.query,
        usageContractVersion: 1, usageEvents: [], retrievalMode: "HYBRID", evidence: [] };
    });
    await expect(f.engine.answer(f.user, f.org, f.input)).rejects.toMatchObject({ code: "ACCESS_CHANGED" });
    expect(f.retrieve).toHaveBeenCalledTimes(1);
    expect(f.generate).not.toHaveBeenCalled();
  });
});

describe("v2 runtime contracts", () => {
  it("accepts the shared Python/Core golden response contract", () => {
    const golden = JSON.parse(readFileSync(new URL("./fixtures/governed-v2.json", import.meta.url), "utf8")) as {
      retrievalResponse: RetrievalResponse; generationRequest: GenerationRequest; generationResponse: GenerationResponse };
    expect(parseRetrievalResponse(golden.retrievalResponse, golden.generationRequest.requestId)).toEqual(golden.retrievalResponse);
    // Generation always calls a provider: an empty reported list is stored as incomplete usage.
    expect(parseGenerationResponse(golden.generationResponse, golden.generationRequest)).toEqual({ ...golden.generationResponse,
      usageEvents: [incompleteUsageMarker(golden.generationRequest.requestId, "CHAT_GENERATION")] });
  });
  it("accepts responses from an Arden-AI release that predates usage accounting", () => {
    const golden = JSON.parse(readFileSync(new URL("./fixtures/governed-v2.json", import.meta.url), "utf8")) as {
      retrievalResponse: RetrievalResponse; generationRequest: GenerationRequest; generationResponse: GenerationResponse };
    const { usageContractVersion: _r, usageEvents: _re, ...olderRetrieval } = golden.retrievalResponse;
    const { usageContractVersion: _g, usageEvents: _ge, ...olderGeneration } = golden.generationResponse;
    const requestId = golden.generationRequest.requestId;
    expect(parseRetrievalResponse(olderRetrieval, requestId).usageEvents)
      .toEqual([incompleteUsageMarker(requestId, "CHAT_RETRIEVAL")]);
    expect(parseGenerationResponse(olderGeneration, golden.generationRequest).usageEvents)
      .toEqual([incompleteUsageMarker(requestId, "CHAT_GENERATION")]);
    // A malformed envelope is also incomplete usage, never a failed answer.
    expect(parseGenerationResponse({ ...golden.generationResponse, usageContractVersion: 99 }, golden.generationRequest).status)
      .toBe(golden.generationResponse.status);
    // The marker is deterministic, so a retried request cannot add a second incomplete row.
    expect(incompleteUsageMarker(requestId, "CHAT_GENERATION")).toEqual(incompleteUsageMarker(requestId, "CHAT_GENERATION"));
  });
  it("rejects unknown properties, raw text hash/offset mismatches and undeclared evidence", () => {
    const f = fixture();
    const valid = { contractVersion: 2, usageContractVersion: 1 as const, usageEvents: [], requestId: f.input.requestId,
      standaloneQuery: "MFA?", retrievalMode: "HYBRID" as const, evidence: [f.evidence] };
    expect(parseRetrievalResponse(valid, f.input.requestId).evidence).toHaveLength(1);
    for (const value of [{ ...valid, extra: true }, { ...valid, evidence: [{ ...f.evidence, content: "modified" }] },
      { ...valid, evidence: [f.evidence, f.evidence] }, { ...valid, requestId: randomUUID() }]) {
      expect(() => parseRetrievalResponse(value, f.input.requestId)).toThrow("INVALID_EVIDENCE");
    }
    const request: GenerationRequest = { contractVersion: 2, purpose: "PUBLISHED_CHAT", requestId: f.input.requestId,
      organizationId: f.org, query: "MFA?", history: [], evidence: [f.evidence] };
    const response = { contractVersion: 2, usageContractVersion: 1, usageEvents: [], requestId: request.requestId,
      status: "INSUFFICIENT_EVIDENCE", answer: "Insufficient.", citations: [], usedEvidence: [] };
    expect(() => parseGenerationResponse(response, request)).toThrow("INVALID_EVIDENCE");
  });
});

describe("stored answer citations", () => {
  it("drops a Document Code saved before decision 0021 so older chats show titles", () => {
    const excerpt = "All team members must use MFA.";
    const [citation] = parsePublicCitations([{ documentId: randomUUID(), versionId: randomUUID(), excerpt,
      title: "Access guide", version: "2.1", scope: "Company-wide", classification: "INTERNAL",
      documentCode: "ARD-7098B0251CA744F0", startOffset: 0, endOffset: Array.from(excerpt).length }]);
    expect(citation).toMatchObject({ title: "Access guide", documentCode: null });
  });
});

function v3Fixture() {
  const base = fixture();
  const deptId = randomUUID();
  const colId = randomUUID();
  let bindingRevoked = false;
  let validUntil: string | null = "2026-12-31";
  let openCases: number | null = 2;

  const makeSummary = (): HydratedDocumentSummary => ({
    documentId: base.source.draftId,
    publishedVersionId: base.source.publishedVersionId,
    title: base.source.title,
    type: "Guide",
    version: "2.1",
    ownerDepartmentId: deptId,
    ownerDepartmentName: "Security",
    authorDisplayName: "Alice Author",
    publishedAt: "2026-11-20T00:00:00.000Z",
    validUntil,
    validityStatus: "Current",
    daysUntilExpiry: 35,
    readerScope: "ORGANIZATION",
    collectionName: "Handbook",
    openMaintenanceCaseCount: openCases,
    openTarget: "READER",
    canReportIssue: true,
    canOpenMaintenance: openCases !== null,
    canRenew: false,
  });

  const hydrator: UiSurfaceHydrator = {
    loadCatalogMetadata: vi.fn(async () => new Map([
      [base.source.publishedVersionId, {
        ownerDepartmentId: deptId,
        ownerDepartmentName: "Security",
        version: "2.1",
        readerScope: "ORGANIZATION" as const,
        collectionId: colId,
        hasDirectRelationships: true,
      }],
    ])),
    loadDocuments: vi.fn(async (_u, _o, versionIds) => {
      const map = new Map<string, HydratedDocumentSummary>();
      if (versionIds.includes(base.source.publishedVersionId)) {
        map.set(base.source.publishedVersionId, makeSummary());
      }
      return map;
    }),
    loadLineages: vi.fn(async () => new Map()),
    hydrateConversationSurfaces: vi.fn(async (u, o, turns) =>
      hydrateConversationSurfaces(hydrator, u, o, turns)),
  };

  const arePublishedVersionsAvailable = vi.fn(async (_u: string, _o: string, versionIds: readonly string[]) => {
    if (bindingRevoked) return false;
    return versionIds.every((id) => id === base.source.publishedVersionId);
  });

  const repository: Pick<
    ArdenDataRepository,
    "conversations" | "getTargetReaderActor" | "listAuthorizedAiSources" | "arePublishedVersionsAvailable" | "uiSurfaceHydrator" | "recordAiUsageEvents"
  > = {
    ...base.repository,
    arePublishedVersionsAvailable,
    uiSurfaceHydrator: hydrator,
  };

  const generateV3 = vi.fn(async (value: GenerationV3Request): Promise<GenerationV3Response> => ({
    contractVersion: 3,
    requestId: value.requestId,
    status: "ANSWERED",
    answer: "MFA is required [1].",
    citations: [{ chunkId: base.evidence.chunkId, quote: "All team members must use MFA." }],
    usedEvidence: value.evidence.map((chunk) => chunk.chunkId),
    uiSurfaceStatus: "GENERATED",
    uiSurface: {
      schemaVersion: 1,
      rootId: "root",
      nodes: [
        { id: "root", kind: "stack", gap: "md", childIds: ["metrics", "prose_1", "doc_card"] },
        { id: "metrics", kind: "metric_strip", metricKeys: ["MATCHED_DOCS", "OPEN_MAINTENANCE_CASES"] },
        { id: "prose_1", kind: "prose", markdown: "MFA is required [1].", citationIndexes: [1] },
        {
          id: "doc_card",
          kind: "card",
          title: "Access guide",
          bodyIds: ["doc_1"],
          footerIds: ["open_1", "renew_1"],
        },
        { id: "doc_1", kind: "document_item", docRef: "D1", highlightNote: "Primary MFA policy." },
        { id: "open_1", kind: "open_reader", label: "Open guide", docRef: "D1", page: 2 },
        { id: "renew_1", kind: "workflow_handoff", label: "Renew", handoff: "open_renewal", docRef: "D1" },
      ],
    },
  }));

  const ai: AskArdenClient = { retrieve: base.retrieve, generate: base.generate, generateV3 };
  const engine = new GovernedAnswering(repository, ai);

  return {
    ...base,
    engine,
    repository,
    ai,
    hydrator,
    generateV3,
    arePublishedVersionsAvailable,
    revokeBinding: () => { bindingRevoked = true; },
    setLiveHydration: (next: { validUntil?: string | null; openCases?: number | null }) => {
      if ("validUntil" in next) validUntil = next.validUntil ?? null;
      if ("openCases" in next) openCases = next.openCases ?? null;
    },
  };
}

describe("Company answer presentation, document-result revocation and paging", () => {
  it("keeps the same citation checks and uses the concise v3 response for a direct answer", async () => {
    const f = v3Fixture();
    f.ai.routeQuestion = vi.fn(async input => ({
      contractVersion: 2, requestId: input.requestId, kind: "SEARCH", query: input.query,
      alternateQuery: null, message: null, answerStyle: "DIRECT",
    }));
    f.generateV3.mockImplementationOnce(async (request) => ({
      contractVersion: 3, requestId: request.requestId, status: "ANSWERED",
      answer: "MFA is required [1].",
      citations: [{ chunkId: f.evidence.chunkId, quote: "All team members must use MFA." }],
      usedEvidence: request.evidence.map((chunk) => chunk.chunkId),
      uiSurfaceStatus: "DISABLED", uiSurface: null,
    }));

    const result = await f.engine.answer(f.user, f.org, f.input);

    expect(f.generateV3).toHaveBeenCalledWith(expect.objectContaining({
      uiSurfaceMode: "DISABLED", evidence: [expect.objectContaining({ chunkId: f.evidence.chunkId })],
    }), undefined);
    expect(f.hydrator.loadCatalogMetadata).not.toHaveBeenCalled();
    expect(result.citations).toEqual([expect.objectContaining({
      versionId: f.source.publishedVersionId, excerpt: "All team members must use MFA.",
    })]);
    expect(result.uiSurface).toBeNull();
  });

  it("keeps only the cited passage even if retrieval returns another document and the provider sends a surface", async () => {
    const f = v3Fixture();
    const adjacentChunk = { ...f.evidence, generationId: randomUUID(), snapshotVersionId: randomUUID(),
      chunkId: "d".repeat(64), snapshotContentHash: "c".repeat(64) };
    const adjacent = { ...f.source, ...adjacentChunk, title: "Uncited onboarding guide",
      publishedVersionId: randomUUID(), draftId: randomUUID(), chunks: [adjacentChunk] };
    f.repository.listAuthorizedAiSources = vi.fn(async (_user, _org, generations) =>
      [f.source, adjacent].filter((source) => !generations || generations.includes(source.generationId)));
    f.retrieve.mockImplementationOnce(async (request) => ({
      contractVersion: 2, usageContractVersion: 1, usageEvents: [], requestId: request.requestId,
      standaloneQuery: request.query, retrievalMode: "HYBRID", evidence: [f.evidence, adjacentChunk],
    }));

    const result = await f.engine.answer(f.user, f.org, f.input);

    expect(f.generateV3).toHaveBeenCalledWith(expect.objectContaining({
      uiSurfaceMode: "DISABLED", evidence: [
        expect.objectContaining({ chunkId: f.evidence.chunkId }),
        expect.objectContaining({ chunkId: adjacentChunk.chunkId }),
      ],
    }), undefined);
    expect(f.generate).not.toHaveBeenCalled();
    expect(f.hydrator.loadCatalogMetadata).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      answer: "MFA is required [1].", uiSurface: null, hydratedDocuments: {},
      citations: [{ documentId: f.source.draftId, versionId: f.source.publishedVersionId, page: 2,
        excerpt: "All team members must use MFA." }],
    });
    expect(result.citations).toHaveLength(1);
    const stored = await f.store.load(f.user, f.org, f.input.conversationId);
    expect(stored?.turns[0]?.surfaceBindings).toEqual([]);
  });

  it("returns a cited answer without a source card through the v2 generation endpoint", async () => {
    const f = v3Fixture();
    const engine = new GovernedAnswering(f.repository, f.ai, { useUiSurfaceV3: false });
    const result = await engine.answer(f.user, f.org, f.input);
    expect(f.generateV3).not.toHaveBeenCalled();
    expect(f.generate).toHaveBeenCalledTimes(1);
    expect(result.uiSurface).toBeNull();
    expect(result.citations).toHaveLength(1);
  });

  it("enforces 4-path fail-closed revocation on surfaceBindings (load, replay, context, append)", async () => {
    const f = v3Fixture();
    const lookup = { ...f.input, query: "Find the Access guide" };
    await f.engine.answer(f.user, f.org, lookup);

    // Revoke ONLY via surfaceBindings availability check (even if evidence source mock still lists the chunk!).
    f.revokeBinding();

    // Path 2: load withholds entire turn cleanly.
    const view = await f.engine.load(f.user, f.org, f.input.conversationId);
    expect(view?.turns[0]).toMatchObject({
      status: "UNAVAILABLE",
      answer: "This answer is no longer available.",
      citations: [],
      uiSurface: null,
      turnHydration: null,
    });
    expect(view?.turns[0]).not.toHaveProperty("surfaceBindings");
    expect(view?.turns[0]).not.toHaveProperty("evidence");

    // Path 3: replay rejects with ACCESS_CHANGED.
    await expect(f.engine.answer(f.user, f.org, lookup)).rejects.toMatchObject({ code: "ACCESS_CHANGED" });

    // Path 4: context excludes revoked turn from follow-up history, and Path 1: append rejects revoked surface binding.
    await expect(f.engine.answer(f.user, f.org, {
      ...f.input,
      requestId: randomUUID(),
      expectedRevision: 1,
      query: "Find the Access guide",
    })).rejects.toMatchObject({ code: "ACCESS_CHANGED" });
    expect(f.retrieve.mock.calls[1]![0].history).toEqual([]);
  });

  it("replays with live hydrated metadata and rejects scopeFilterHash mismatch with CONFLICT", async () => {
    const f = v3Fixture();
    const documentIds = [f.source.draftId, randomUUID()];
    const lookup = { ...f.input, query: "Find the Access guide" };
    const first = await f.engine.answer(f.user, f.org, { ...lookup, scopeFilter: { documentIds } });
    expect(first.hydratedDocuments[f.source.publishedVersionId]?.validUntil).toBe("2026-12-31");

    // A replay of a document lookup uses current metadata.
    f.setLiveHydration({ validUntil: "2028-01-15", openCases: 5 });
    const replayed = await f.engine.answer(f.user, f.org, {
      ...lookup, scopeFilter: { documentIds: [...documentIds].reverse() },
    });
    expect(f.retrieve).toHaveBeenCalledTimes(1);
    expect(replayed.hydratedDocuments[f.source.publishedVersionId]?.validUntil).toBe("2028-01-15");


    // Different scopeFilterHash for same requestId -> 409 CONFLICT.
    await expect(f.engine.answer(f.user, f.org, { ...lookup, scopeFilter: { documentIds: [f.source.draftId] } }))
      .rejects.toMatchObject({ code: "CONFLICT" });
  });

  it.each(["load", "replay", "new answer"] as const)("rechecks a turn at delivery after hydration (%s)", async (path) => {
    const f = v3Fixture();
    const lookup = { ...f.input, query: "Find the Access guide" };
    if (path !== "new answer") await f.engine.answer(f.user, f.org, lookup);
    vi.mocked(f.hydrator.hydrateConversationSurfaces).mockImplementationOnce(async (user, org, turns) => {
      const hydrated = await hydrateConversationSurfaces(f.hydrator, user, org, turns);
      if (path === "replay") f.revoke();
      else f.revokeBinding();
      return hydrated;
    });

    if (path === "load") {
      const view = await f.engine.load(f.user, f.org, f.input.conversationId);
      expect(view?.turns[0]).toMatchObject({
        status: "UNAVAILABLE",
        answer: "This answer is no longer available.",
        citations: [],
        uiSurface: null,
        turnHydration: null,
      });
      expect(view?.hydratedDocuments).toEqual({});
    } else {
      await expect(f.engine.answer(f.user, f.org, lookup)).rejects.toMatchObject({ code: "ACCESS_CHANGED" });
    }
    expect(f.retrieve).toHaveBeenCalledTimes(1);
  });

  it("degrades corrupted stored ui_surface gracefully to null without failing conversation load", async () => {
    const f = v3Fixture();
    await f.engine.answer(f.user, f.org, { ...f.input, query: "Find the Access guide" });

    // Corrupt stored uiSurface directly in backing store.
    const record = f.store.records.get(f.input.conversationId)!;
    record.value.turns[0]!.uiSurface = { schemaVersion: 1, rootId: "__proto__", nodes: {}, bindings: {} } as never;

    const view = await f.engine.load(f.user, f.org, f.input.conversationId);
    expect(view).not.toBeNull();
    expect(view?.turns[0]).toMatchObject({
      status: "ANSWERED",
      answer: "Documents found\n- Access guide",
      uiSurface: null,
      turnHydration: null,
    });
  });

  it("supports cursor pagination (?limit=&beforeSequence=) with hasMore and validates query bounds on routes", async () => {
    const f = v3Fixture();
    for (let i = 0; i < 25; i += 1) {
      await f.engine.answer(f.user, f.org, {
        ...f.input,
        requestId: randomUUID(),
        expectedRevision: i,
        query: `Turn ${i + 1}`,
      });
    }

    const defaultPage = await f.engine.load(f.user, f.org, f.input.conversationId);
    expect(defaultPage?.hasMore).toBe(true);
    expect(defaultPage?.turns).toHaveLength(20);
    expect(defaultPage?.turns[0]?.sequence).toBe(6);
    expect(defaultPage?.turns[19]?.sequence).toBe(25);

    const olderPage = await f.engine.load(f.user, f.org, f.input.conversationId, { limit: 10, beforeSequence: 6 });
    expect(olderPage?.hasMore).toBe(false);
    expect(olderPage?.turns).toHaveLength(5);
    expect(olderPage?.turns.map((t) => t.sequence)).toEqual([1, 2, 3, 4, 5]);

    // Verify Fastify route querystring schema and forwarding.
    const app = Fastify({ ajv: { customOptions: { removeAdditional: false } } });
    const uuidPattern = "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$";
    registerAnswerRoutes(
      app,
      f.repository as unknown as ArdenDataRepository,
      f.ai,
      async () => ({ userId: f.user }),
      uuidPattern,
    );
    const base = `/api/v1/organizations/${f.org}/ai/conversations/${f.input.conversationId}`;
    const paged = await app.inject({ method: "GET", url: `${base}?limit=5&beforeSequence=10` });
    expect(paged.statusCode).toBe(200);
    expect(paged.json().turns.map((t: { sequence: number }) => t.sequence)).toEqual([5, 6, 7, 8, 9]);
    expect(paged.json().hasMore).toBe(true);

    expect((await app.inject({ method: "GET", url: `${base}?limit=0` })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: `${base}?limit=51` })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: `${base}?beforeSequence=0` })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: `${base}?extra=1` })).statusCode).toBe(400);
    await app.close();
  });

  it("keeps UTF-8 conversation pages within the Desktop response ceiling and preserves the omitted turns", async () => {
    const f = v3Fixture();
    await f.engine.answer(f.user, f.org, f.input);
    const record = f.store.records.get(f.input.conversationId)!.value;
    const sample = record.turns[0]!;
    const text = "語".repeat(11_000) + " [1].";
    const surface = {
      schemaVersion: 1 as const, rootId: "root",
      nodes: {
        root: { kind: "stack" as const, childIds: ["prose"] },
        prose: { kind: "prose" as const, markdown: text, citationIndexes: [1] },
      },
      bindings: { documents: [], citationIndexes: [1] },
    };
    expect(validateStoredBoundSurface(surface, { citationCount: 1 }).ok).toBe(true);
    record.turns = Array.from({ length: 50 }, (_, index) => ({
      ...sample, id: randomUUID(), requestId: randomUUID(), sequence: index + 1, answer: text, uiSurface: surface,
    }));
    record.revision = 50;

    const latest = (await f.engine.load(f.user, f.org, f.input.conversationId, { limit: 50 }))!;
    expect(latest.hasMore).toBe(true);
    expect(latest.turns).not.toHaveLength(50);
    expect(latest.turns[0]?.uiSurface).not.toBeNull();
    expect(Buffer.byteLength(JSON.stringify(latest), "utf8")).toBeLessThanOrEqual(2 * 1024 * 1024);

    const earlier = (await f.engine.load(f.user, f.org, f.input.conversationId, {
      limit: 50, beforeSequence: latest.turns[0]!.sequence,
    }))!;
    expect(earlier.hasMore).toBe(false);
    expect(Buffer.byteLength(JSON.stringify(earlier), "utf8")).toBeLessThanOrEqual(2 * 1024 * 1024);
    expect([...earlier.turns, ...latest.turns].map((turn) => turn.sequence)).toEqual(record.turns.map((turn) => turn.sequence));
  });
});
