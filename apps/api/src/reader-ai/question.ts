import { evidenceMatchesManifest, parseGenerationResponse,
  type Evidence, type PublicCitation, type GenerationRequest } from "../answers/governed-contracts.js";
import { measureQuestionStage, noMatchAnswer, routeQuestion, routingAnswer,
  type QuestionContext, type QuestionRouter, type QuestionStageObserver } from "../answers/question-routing.js";
import type { ReaderSourcePreparation } from "./source-preparation.js";
import { ReaderSourceError } from "./contracts.js";
import { readerCitation } from "./citation.js";
import { ReaderAdmission } from "./admission.js";
import type { ProviderUsageEvent } from "../answers/usage-contracts.js";
import { rankWithJev, retrieveForJev, type JevRerankConfig, type RerankObserver,
  type RerankTransport } from "../answers/jev-rerank.js";

export const insufficientDocumentEvidence = "This document does not provide enough information to answer that question.";
export type PublicReaderAnswer = { requestId: string; documentId: string; versionId: string;
  status: "ANSWERED" | "INSUFFICIENT_EVIDENCE" | ReturnType<typeof routingAnswer>["status"] | "NO_MATCH";
  answer: string; citations: PublicCitation[] };
/** Engine result: the public answer plus internal usage telemetry that routes strip before responding. */
export type ReaderAnswerResult = PublicReaderAnswer & { usageEvents: ProviderUsageEvent[] };
export interface ReaderQuestionClient extends QuestionRouter, RerankTransport {
  generate(request: GenerationRequest, signal?: AbortSignal): Promise<unknown>;
}

/** Resolve intent from this turn and optional session context, with evidence bound to one publication. */
export class ReaderQuestion {
  constructor(private readonly sources: Pick<ReaderSourcePreparation, "resolve">,
    private readonly ai: ReaderQuestionClient,
    private readonly admission = new ReaderAdmission(Date.now, 10_000),
    private readonly jevRerank?: JevRerankConfig) {}

  async answer(user: string, organization: string, publication: string,
    requestId: string, query: string, context?: QuestionContext, observe?: QuestionStageObserver,
    signal?: AbortSignal, onRerankAttempt?: RerankObserver): Promise<ReaderAnswerResult> {
    signal?.throwIfAborted();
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
    const title = Array.from(initial.publication.title.trim()).slice(0, 800).join("");
    let releaseCooldown = false;
    try {
      await recheck();
      lease.dispatch();
      const route = await measureQuestionStage(observe, "ROUTING", () =>
        routeQuestion(this.ai, { requestId, scope: "READER", query: query.trim(), context,
          sourceTitle: title || undefined }));
      await recheck();
      if (route.kind !== "SEARCH") {
        releaseCooldown = true;
        return { ...identity, ...routingAnswer(route), usageEvents: [] };
      }

      const expected = { ...record.source, chunks: record.manifest.chunks };
      const usageEvents = new Map<string, ProviderUsageEvent>();
      const retrieve = async (standaloneQuery: string, stage: "RETRIEVAL" | "REFORMULATED_RETRIEVAL") => {
        const response = await measureQuestionStage(observe, stage, () => retrieveForJev(this.ai, {
          contractVersion: 2, purpose: "READER_QUESTION", requestId, organizationId: organization,
          query: standaloneQuery, allowedGenerationIds: [record.source.generationId], history: [],
          sourceHints: [{ generationId: record.source.generationId, label: title }],
        }, this.jevRerank, signal));
        if (response.standaloneQuery !== standaloneQuery) throw new ReaderSourceError("INVALID_SOURCE");
        await recheck();
        for (const event of response.usageEvents) usageEvents.set(event.eventId, event);
        return response;
      };
      const validate = (chunks: readonly Evidence[]) => {
        if (chunks.some((chunk) => !evidenceMatchesManifest(chunk, expected))) {
          throw new ReaderSourceError("INVALID_SOURCE");
        }
      };
      const noMatch = noMatchAnswer(route.query, "READER");
      let result: Pick<PublicReaderAnswer, "status" | "answer" | "citations"> = noMatch;
      for (const [index, searchQuery] of [route.query, route.alternateQuery].entries()) {
        if (!searchQuery) break;
        signal?.throwIfAborted();
        if (index > 0) await recheck();
        const retrieval = await retrieve(searchQuery, index === 0 ? "RETRIEVAL" : "REFORMULATED_RETRIEVAL");
        const selected = retrieval.candidates && retrieval.candidates.length >= 2
          ? await measureQuestionStage(observe, "RERANK", () => rankWithJev(
            this.ai, retrieval, searchQuery, this.jevRerank, async (candidates) => {
              validate(candidates);
              await recheck();
            }, signal, onRerankAttempt,
          ))
          : retrieval.evidence;
        validate(selected);
        const evidence = selected.map((chunk) => ({ ...chunk, label: title }));
        if (!evidence.length) {
          result = noMatch;
          continue;
        }
        const request: GenerationRequest = { contractVersion: 2, purpose: "READER_QUESTION", requestId,
          organizationId: organization, query: route.query, history: [], evidence };
        if (retrieval.candidates && retrieval.candidates.length >= 2) await recheck();
        signal?.throwIfAborted();
        const generated = parseGenerationResponse(await measureQuestionStage(observe, "GENERATION", () => {
          const payload = structuredClone(request);
          return signal ? this.ai.generate(payload, signal) : this.ai.generate(payload);
        }), request);
        signal?.throwIfAborted();
        const metadata = await recheck();
        const citations = generated.citations.map(citation => {
          const chunk = evidence.find(item => item.chunkId === citation.chunkId)!;
          if (chunk.content.indexOf(citation.quote) !== chunk.content.lastIndexOf(citation.quote)) throw new ReaderSourceError("INVALID_SOURCE");
          return readerCitation(metadata, publication, chunk, citation.quote);
        });
        for (const event of generated.usageEvents) usageEvents.set(event.eventId, event);
        result = { status: generated.status, citations, answer: generated.status === "ANSWERED" ? generated.answer
          : route.resolved ? noMatch.answer : insufficientDocumentEvidence };
        if (result.status === "ANSWERED") break;
      }
      return { ...identity, ...result, usageEvents: [...usageEvents.values()] };
    } finally { lease.release(releaseCooldown); }
  }
}
