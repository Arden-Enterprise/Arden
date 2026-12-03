import { evidenceMatchesManifest, parseGenerationResponse, parseRetrievalResponse,
  type PublicCitation, type GenerationRequest, type RetrievalRequest } from "../answers/governed-contracts.js";
import { measureQuestionStage, noMatchAnswer, routeQuestion, routingAnswer,
  type QuestionContext, type QuestionRouter, type QuestionStageObserver } from "../answers/question-routing.js";
import type { ReaderSourcePreparation } from "./source-preparation.js";
import { ReaderSourceError } from "./contracts.js";
import { readerCitation } from "./citation.js";
import { ReaderAdmission } from "./admission.js";
import type { ProviderUsageEvent } from "../answers/usage-contracts.js";

export const insufficientDocumentEvidence = "This document does not provide enough information to answer that question.";
export type PublicReaderAnswer = { requestId: string; documentId: string; versionId: string;
  status: "ANSWERED" | "INSUFFICIENT_EVIDENCE" | ReturnType<typeof routingAnswer>["status"] | "NO_MATCH";
  answer: string; citations: PublicCitation[] };
/** Engine result: the public answer plus internal usage telemetry that routes strip before responding. */
export type ReaderAnswerResult = PublicReaderAnswer & { usageEvents: ProviderUsageEvent[] };
export interface ReaderQuestionClient extends QuestionRouter {
  retrieve(request: RetrievalRequest): Promise<unknown>;
  generate(request: GenerationRequest): Promise<unknown>;
}

/** Resolve intent from this turn and optional session context, with evidence bound to one publication. */
export class ReaderQuestion {
  constructor(private readonly sources: Pick<ReaderSourcePreparation, "resolve">,
    private readonly ai: ReaderQuestionClient,
    private readonly admission = new ReaderAdmission(Date.now, 10_000)) {}

  async answer(user: string, organization: string, publication: string,
    requestId: string, query: string, context?: QuestionContext, observe?: QuestionStageObserver): Promise<ReaderAnswerResult> {
    if (!query.trim() || Array.from(query).length > 4_000) throw new ReaderSourceError("INVALID_SOURCE");
    const initial = structuredClone(await this.sources.resolve(user, organization, publication)), record = initial.record;
    const frozen = JSON.stringify(record);
    const recheck = async () => {
      const current = await this.sources.resolve(user, organization, publication);
      if (JSON.stringify(current.record) !== frozen) throw new ReaderSourceError("SOURCE_UNAVAILABLE");
      return current.publication;
    };
    const lease = this.admission.reserve(user, organization);
    const identity = { requestId, documentId: initial.publication.draftId, versionId: publication };
    let releaseCooldown = false;
    try {
      await recheck();
      lease.dispatch();
      const route = await measureQuestionStage(observe, "ROUTING", () =>
        routeQuestion(this.ai, { requestId, scope: "READER", query: query.trim(), context }));
      await recheck();
      if (route.kind !== "SEARCH") {
        releaseCooldown = true;
        return { ...identity, ...routingAnswer(route), usageEvents: [] };
      }

      const expected = { ...record.source, chunks: record.manifest.chunks };
      const title = initial.publication.title.slice(0, 800);
      const usageEvents = new Map<string, ProviderUsageEvent>();
      const retrieve = async (standaloneQuery: string, stage: "RETRIEVAL" | "REFORMULATED_RETRIEVAL") => {
        const response = parseRetrievalResponse(await measureQuestionStage(observe, stage, () => this.ai.retrieve({
          contractVersion: 2, purpose: "READER_QUESTION", requestId, organizationId: organization,
          query: standaloneQuery, allowedGenerationIds: [record.source.generationId], history: [],
          sourceHints: [{ generationId: record.source.generationId, label: title }],
        })), requestId, "READER_QUESTION");
        if (response.standaloneQuery !== standaloneQuery) throw new ReaderSourceError("INVALID_SOURCE");
        await recheck();
        for (const event of response.usageEvents) usageEvents.set(event.eventId, event);
        return response.evidence.map(chunk => {
          if (!evidenceMatchesManifest(chunk, expected)) throw new ReaderSourceError("INVALID_SOURCE");
          return { ...chunk, label: title };
        });
      };
      let evidence = await retrieve(route.query, "RETRIEVAL");
      if (!evidence.length && route.alternateQuery) evidence = await retrieve(route.alternateQuery, "REFORMULATED_RETRIEVAL");
      if (!evidence.length) {
        return { ...identity, ...noMatchAnswer(route.query, "READER"), usageEvents: [...usageEvents.values()] };
      }
      const request: GenerationRequest = { contractVersion: 2, purpose: "READER_QUESTION", requestId,
        organizationId: organization, query: route.query, history: [], evidence };
      const generated = parseGenerationResponse(await measureQuestionStage(observe, "GENERATION",
        () => this.ai.generate(structuredClone(request))), request);
      const metadata = await recheck();
      const citations = generated.citations.map(citation => {
        const chunk = evidence.find(item => item.chunkId === citation.chunkId)!;
        if (chunk.content.indexOf(citation.quote) !== chunk.content.lastIndexOf(citation.quote)) throw new ReaderSourceError("INVALID_SOURCE");
        return readerCitation(metadata, publication, chunk, citation.quote);
      });
      for (const event of generated.usageEvents) usageEvents.set(event.eventId, event);
      const answer = generated.status === "ANSWERED" ? generated.answer
        : route.resolved ? noMatchAnswer(route.query, "READER").answer : insufficientDocumentEvidence;
      return { ...identity, status: generated.status,
        answer, citations, usageEvents: [...usageEvents.values()] };
    } finally { lease.release(releaseCooldown); }
  }
}
