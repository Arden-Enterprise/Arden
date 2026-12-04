import { createHash, randomUUID } from "node:crypto";
import {
  normalizeAndValidateSurface,
  validateStoredBoundSurface,
  type AnswerScopeFilter,
  type BoundUiSurface,
  type HydratedDocumentSummary,
  type SurfaceDocumentHandle,
  type TurnHydration,
} from "@arden/domain";
import type { ArdenDataRepository, AuthorizedAiSource } from "../db/repository.js";
import { canRead } from "../target-readers/policy.js";
import type { ReaderSummary, ReaderSummaryResult } from "../reader-ai/summary.js";
import { ArdenAiAnswerError, type AskArdenClient } from "./ai-client.js";
import { rankWithJev, retrieveForJev, type JevRerankConfig, type RerankObserver } from "./jev-rerank.js";
import type {
  AnswerFeedback,
  Conversation,
  ConversationLoadOptions,
  ConversationStore,
  ConversationTurn,
  SurfaceBinding,
} from "./conversation-store.js";
import { isEvidenceAnswer, measureQuestionStage, noMatchAnswer, routeQuestion, routingAnswer,
  type QuestionRoute, type QuestionStage, type QuestionStageObserver } from "./question-routing.js";
import { citationPage } from "./citation-page.js";
import { readPdfFormLayout, stripFormIntakeLines } from "./form-templates.js";
import { recordUsageBestEffort, type ProviderUsageEvent, type UsageTelemetryFailure } from "./usage-contracts.js";
import {
  evidenceMatchesManifest,
  GovernedAnswerError,
  parseGenerationResponse,
  parseGenerationV3Response,
  sourceLabel,
  type DialogueTurn,
  type Evidence,
  type EvidenceReference,
  type GenerationV3Request,
  type PublicCitation,
  type StoredAnswer,
} from "./governed-contracts.js";
import {
  buildSourceCatalogAndHandleMap,
  computeTurnHydration,
  stripUnauthorizedHandoffs,
  documentResultsSurface,
  synthesizeFallbackSurface,
  type TurnSurfaceInput,
} from "./ui-surface-hydrator.js";

export type SummarySource = { sourceRequestId: string; documentId: string; publishedVersionId: string };

export type AnswerInput = {
  conversationId: string;
  requestId: string;
  expectedRevision: number;
  query: string;
  scopeFilter?: AnswerScopeFilter;
  summarySource?: SummarySource;
  focusSource?: SummarySource;
  signal?: AbortSignal;
};

type AnswerRepository = Pick<
  ArdenDataRepository, "conversations" | "getTargetReaderActor" | "listAuthorizedAiSources" | "recordAiUsageEvents"
> & Partial<Pick<ArdenDataRepository, "arePublishedVersionsAvailable" | "uiSurfaceHydrator" | "recordAiAnswerResult">>;

export type PublicConversationTurn = Omit<
  ConversationTurn,
  "evidence" | "status" | "surfaceBindings" | "scopeFilterHash" | "documentFocus"
> & {
  status: ConversationTurn["status"] | "UNAVAILABLE";
  uiSurface: BoundUiSurface | null;
  turnHydration: TurnHydration | null;
};

export type ConversationView = Omit<Conversation, "turns" | "hasMore"> & {
  hasMore: boolean;
  hydratedDocuments: Record<string, HydratedDocumentSummary>;
  turns: PublicConversationTurn[];
};

export type AnswerResult = StoredAnswer & {
  documentFocusCleared?: boolean;
  conversationId: string;
  revision: number;
  turnId: string;
  feedback?: AnswerFeedback;
  uiSurface: BoundUiSurface | null;
  hydratedDocuments: Record<string, HydratedDocumentSummary>;
  turnHydration: TurnHydration | null;
};

export interface GovernedAnsweringOptions {
  /** Whether `/v3/generations` modular UiSurface emission is enabled (parsed once at startup). Defaults to true. */
  useUiSurfaceV3?: boolean;
  /** Privacy-safe fallback counter/logger hook (receives closed reason codes only, never content or UUIDs). */
  onSurfaceFallback?: (reasonCode: string) => void;
  onUsageFailure?: UsageTelemetryFailure;
  onResultFailure?: UsageTelemetryFailure;
  onQuestionStage?: QuestionStageObserver;
  jevRerank?: JevRerankConfig;
  readerSummary?: Pick<ReaderSummary, "summarize"> | null;
  onRerankAttempt?: RerankObserver;
}

const unavailable = () => new GovernedAnswerError("ACCESS_CHANGED");
const documentLookup = (question: string) =>
  /^(?:please\s+)?(?:find|locate|search for|show me)\s+[^?!.\r\n]*\b(?:documents?|polic(?:y|ies)|guides?|procedures?|forms?|templates?)\b/iu.test(question.trim())
  || /^(?:tìm(?: giúp mình)?|cho mình xem)\s+(?:(?:các|một)\s+)?(?:tài liệu|chính sách|quy định|quy trình|hướng dẫn|biểu mẫu|mẫu đơn)(?:\s|$)/iu.test(question.trim());
const questionForRetrieval = stripFormIntakeLines;
const formName = /\b(?:forms?|templates?)\b|biểu mẫu|mẫu đơn|mẫu phiếu/iu;
const normalizeTitle = (value: string) => value.normalize("NFC").toLowerCase()
  .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim();

function namedLookupSubject(query: string): string {
  return normalizeTitle(query.trim().replace(/\.pdf(?=[\s"'”»]*[.!?]*$)/iu, ""))
    .replace(/^(?:please )?(?:(?:find|locate|search for|show me) (?:(?:the|a|an) )?|(?:tìm(?: giúp mình)?|cho mình xem) )/u, "");
}

function isFormSource(source: AuthorizedAiSource): boolean {
  return source.management?.type === "Reference"
    && (formName.test(source.title) || source.canFillForm === true);
}

function exactLookupSources(sources: AuthorizedAiSource[], query: string): AuthorizedAiSource[] {
  const subject = namedLookupSubject(query);
  return subject ? sources.filter((source) => normalizeTitle(source.title) === subject) : [];
}

function documentSummaryAnswer(summary: ReaderSummaryResult): StoredAnswer {
  const citations: PublicCitation[] = [];
  const points = summary.points.slice(0, 12).map((point) => {
    citations.push(point.citations[0]!);
    return "- " + point.text.replace(/\s+/gu, " ").replace(/\s*\[\d+\]/gu, "") + " [" + citations.length + "]";
  });
  return { status: "ANSWERED", answer: points.join("\n"), citations };
}

const sourceScopeHash = (source: SummarySource) =>
  createHash("sha256").update(JSON.stringify([source.sourceRequestId, source.documentId, source.publishedVersionId])).digest("hex");

function endFocusedTopic(question: string): string | null {
  const text = question.normalize("NFC").trim().toLowerCase().replace(/[.!,?]+$/u, "").trim();
  if (/^(?:đủ rồi|thôi đủ rồi|cảm ơn(?: bạn| arden)?|cám ơn(?: bạn| arden)?|xong rồi)$/u.test(text)) {
    return "Được, mình dừng chủ đề này.";
  }
  return /^(?:thanks(?: arden)?|thank you(?: arden)?|that's (?:enough|all)|done)$/u.test(text) ? "Okay, we can leave that topic here." : null;
}

const CLARIFICATION_LIFETIME_MS = 15 * 60_000;
const MAX_EVIDENCE_LOCATIONS = 64;
const CONVERSATION_RESPONSE_BYTES = 2 * 1024 * 1024;
const identity = (reference: EvidenceReference) => `${reference.generationId}:${reference.chunkId}`;
const evidenceKey = (reference: EvidenceReference) =>
  `${identity(reference)}:${reference.publishedVersionId}:${reference.snapshotVersionId}:${reference.snapshotContentHash}`;
function uniqueReferences(references: EvidenceReference[]): EvidenceReference[] {
  const byId = new Map<string, EvidenceReference>();
  for (const reference of references) {
    const previous = byId.get(identity(reference));
    if (previous && (previous.publishedVersionId !== reference.publishedVersionId
      || previous.snapshotVersionId !== reference.snapshotVersionId
      || previous.snapshotContentHash !== reference.snapshotContentHash)) {
      throw new GovernedAnswerError("INVALID_EVIDENCE");
    }
    byId.set(identity(reference), reference);
  }
  return [...byId.values()];
}

function collectTurnBindingVersionIds(turn: Pick<ConversationTurn, "surfaceBindings" | "uiSurface">): string[] {
  const ids = new Set<string>();
  for (const binding of turn.surfaceBindings ?? []) {
    ids.add(binding.publishedVersionId);
  }
  const rawDocs = turn.uiSurface && typeof turn.uiSurface === "object"
    && "bindings" in turn.uiSurface && turn.uiSurface.bindings && typeof turn.uiSurface.bindings === "object"
    && "documents" in turn.uiSurface.bindings && Array.isArray(turn.uiSurface.bindings.documents)
    ? turn.uiSurface.bindings.documents
    : [];
  for (const entry of rawDocs) {
    if (entry && typeof entry === "object" && "publishedVersionId" in entry && typeof entry.publishedVersionId === "string") {
      ids.add(entry.publishedVersionId);
    }
  }
  return [...ids];
}

function validateStoredOrNull(raw: unknown, citationCount: number): BoundUiSurface | null {
  if (raw === null || raw === undefined) return null;
  const checked = validateStoredBoundSurface(raw, { citationCount });
  return checked.ok ? checked.surface : null;
}

function conversationPage(
  conversation: Conversation,
  turns: PublicConversationTurn[],
  summaries: Readonly<Record<string, HydratedDocumentSummary>>,
): ConversationView {
  const pageFrom = (start: number): ConversationView => {
    const visible = turns.slice(start);
    const hydratedDocuments: Record<string, HydratedDocumentSummary> = {};
    for (const turn of visible) {
      for (const { publishedVersionId } of turn.uiSurface?.bindings.documents ?? []) {
        const summary = summaries[publishedVersionId];
        if (summary) hydratedDocuments[publishedVersionId] = summary;
      }
    }
    return {
      id: conversation.id,
      title: conversation.title,
      revision: conversation.revision,
      updatedAt: conversation.updatedAt,
      hasMore: start > 0 || conversation.hasMore === true,
      hydratedDocuments,
      turns: visible,
    };
  };
  const fits = (page: ConversationView) => Buffer.byteLength(JSON.stringify(page)) <= CONVERSATION_RESPONSE_BYTES;
  const full = pageFrom(0);
  if (fits(full)) return full;

  // Keep the newest whole turns. The first retained sequence remains a valid cursor for everything omitted.
  let start = 1;
  let end = turns.length - 1;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (fits(pageFrom(middle))) end = middle;
    else start = middle + 1;
  }
  const bounded = pageFrom(Math.min(start, turns.length - 1));
  if (!fits(bounded)) throw new Error("A saved turn exceeded the conversation response budget");
  return bounded;
}

/** Core owns every evidence handoff. The service never decides business access. */
export class GovernedAnswering {
  constructor(
    private readonly repository: AnswerRepository,
    private readonly ai: AskArdenClient | null,
    private readonly options?: GovernedAnsweringOptions,
  ) {}

  /** Record provider usage before any subsequent access check can withhold the answer. */
  private recordUsage(user: string, organization: string, requestId: string, events: ProviderUsageEvent[]) {
    return recordUsageBestEffort(() => this.repository.recordAiUsageEvents(user, organization, requestId, events),
      this.options?.onUsageFailure);
  }

  private recordAnswer(user: string, organization: string, turn: ConversationTurn) {
    const status = turn.status;
    if (!isEvidenceAnswer(status)) return;
    return recordUsageBestEffort(() => this.repository.recordAiAnswerResult?.(
      user, organization, turn.requestId, "CHAT", status, turn.citations.length,
    ) ?? Promise.resolve(), this.options?.onResultFailure);
  }

  private get store(): ConversationStore {
    if (!this.repository.conversations) throw new Error("Conversation persistence is unavailable");
    return this.repository.conversations;
  }

  private async sources(user: string, organization: string,
    references?: EvidenceReference[], scopeDocumentIds?: readonly string[]): Promise<AuthorizedAiSource[]> {
    const actor = await this.repository.getTargetReaderActor(user, organization);
    if (!actor || actor.status !== "ACTIVE") throw new GovernedAnswerError("NOT_FOUND");
    const sources = await this.repository.listAuthorizedAiSources(user, organization,
      references ? [...new Set(references.map((reference) => reference.generationId))] : undefined,
      references ? [...new Set(references.map((reference) => reference.chunkId))] : undefined,
      scopeDocumentIds);
    if (!sources) throw new GovernedAnswerError("NOT_FOUND");
    return sources.filter((source) => canRead(actor, { organizationId: organization, readers: source.targetReaders }));
  }

  async referencesAvailable(user: string, organization: string, references: EvidenceReference[]): Promise<boolean> {
    if (references.length > MAX_EVIDENCE_LOCATIONS) return false;
    const allowed = await this.availableEvidence(user, organization, references);
    return references.every((reference) => allowed.has(evidenceKey(reference)));
  }

  private async availableEvidence(user: string, organization: string, references: EvidenceReference[]): Promise<Set<string>> {
    const locations = [...new Map(references.map((reference) => [identity(reference), reference])).values()];
    const allowed = new Set<string>();
    for (let start = 0; start < Math.max(1, locations.length); start += MAX_EVIDENCE_LOCATIONS) {
      const sources = await this.sources(user, organization, locations.slice(start, start + MAX_EVIDENCE_LOCATIONS));
      for (const source of sources) {
        if (!Array.isArray(source.chunks)) continue;
        for (const chunk of source.chunks as unknown[]) {
          if (chunk && typeof chunk === "object" && "chunkId" in chunk && typeof chunk.chunkId === "string") {
            allowed.add(evidenceKey({ ...source, chunkId: chunk.chunkId }));
          }
        }
      }
    }
    return allowed;
  }

  async publishedVersionsAvailable(
    user: string,
    organization: string,
    publishedVersionIds: readonly string[],
  ): Promise<boolean> {
    const uniqueIds = [...new Set(publishedVersionIds)];
    if (uniqueIds.length === 0) return true;
    if (this.repository.arePublishedVersionsAvailable) {
      return this.repository.arePublishedVersionsAvailable(user, organization, uniqueIds);
    }
    const sources = await this.sources(user, organization);
    const available = new Set(sources.map((source) => source.publishedVersionId));
    return uniqueIds.every((id) => available.has(id));
  }

  private async turnAvailable(user: string, organization: string, turn: ConversationTurn): Promise<boolean> {
    if (!await this.referencesAvailable(user, organization, turn.evidence)) return false;
    const bindingVersionIds = collectTurnBindingVersionIds(turn);
    if (bindingVersionIds.length > 0 && !await this.publishedVersionsAvailable(user, organization, bindingVersionIds)) {
      return false;
    }
    return true;
  }

  private async availableTurns(user: string, organization: string, turns: ConversationTurn[]): Promise<Set<string>> {
    const bounded = turns.filter((turn) => turn.evidence.length <= MAX_EVIDENCE_LOCATIONS);
    const evidence = await this.availableEvidence(user, organization, bounded.flatMap((turn) => turn.evidence));
    const candidates = bounded.filter((turn) => turn.evidence.every((reference) => evidence.has(evidenceKey(reference))));
    const versionsByTurn = candidates.map((turn) => collectTurnBindingVersionIds(turn).sort());
    const versions = [...new Set(versionsByTurn.flat())];
    if (await this.publishedVersionsAvailable(user, organization, versions)) {
      return new Set(candidates.map((turn) => turn.id));
    }
    // Resolve mixed visibility without withholding unrelated turns or rechecking the same set of bindings twice.
    const checked = new Map<string, boolean>();
    const allowed = new Set<string>();
    for (const [index, turn] of candidates.entries()) {
      const ids = versionsByTurn[index]!;
      const key = ids.join(",");
      const available = checked.get(key) ?? await this.publishedVersionsAvailable(user, organization, ids);
      checked.set(key, available);
      if (available) allowed.add(turn.id);
    }
    return allowed;
  }

  private async hydrateSurfaces(
    user: string,
    organization: string,
    inputs: readonly TurnSurfaceInput[],
  ): Promise<{
    hydratedDocuments: Record<string, HydratedDocumentSummary>;
    turnsById: Map<string, { surface: BoundUiSurface; turnHydration: TurnHydration }>;
  }> {
    if (inputs.length === 0) {
      return { hydratedDocuments: {}, turnsById: new Map() };
    }
    if (this.repository.uiSurfaceHydrator) {
      return this.repository.uiSurfaceHydrator.hydrateConversationSurfaces(user, organization, inputs);
    }
    // Fail-closed fallback when no hydrator is wired (e.g. lightweight unit test fakes).
    const turnsById = new Map<string, { surface: BoundUiSurface; turnHydration: TurnHydration }>();
    const emptyDocs: Record<string, HydratedDocumentSummary> = {};
    const emptyLineages = new Map();
    for (const input of inputs) {
      const stripped = stripUnauthorizedHandoffs(input, emptyDocs);
      turnsById.set(input.id, {
        surface: stripped,
        turnHydration: computeTurnHydration(stripped, emptyDocs, emptyLineages),
      });
    }
    return { hydratedDocuments: emptyDocs, turnsById };
  }

  async load(
    user: string,
    organization: string,
    id: string,
    options?: ConversationLoadOptions,
  ): Promise<ConversationView | null> {
    // Even an empty transcript needs a current organization membership.
    await this.sources(user, organization, []);
    const conversation = await this.store.load(user, organization, id, options);
    if (!conversation) return null;

    const initiallyAvailable = await this.availableTurns(user, organization, conversation.turns);
    const hydrationInputs: TurnSurfaceInput[] = [];

    for (const turn of conversation.turns) {
      if (!initiallyAvailable.has(turn.id)) continue;
      const validatedSurface = validateStoredOrNull(turn.uiSurface, turn.citations.length);
      if (validatedSurface && isEvidenceAnswer(turn.status)) {
        hydrationInputs.push({
          id: turn.id,
          status: turn.status,
          answer: turn.answer,
          citations: turn.citations,
          surface: validatedSurface,
        });
      }
    }

    const hydrated = await this.hydrateSurfaces(user, organization, hydrationInputs);
    const stillAvailable = await this.availableTurns(
      user, organization, conversation.turns.filter((turn) => initiallyAvailable.has(turn.id)),
    );
    const turns: PublicConversationTurn[] = conversation.turns.map((turn) => {
      const {
        evidence: _evidence,
        surfaceBindings: _surfaceBindings,
        scopeFilterHash: _scopeFilterHash,
        documentFocus: _documentFocus,
        uiSurface: _rawSurface,
        ...visible
      } = turn;
      if (!stillAvailable.has(turn.id)) {
        return {
          ...visible,
          status: "UNAVAILABLE" as const,
          answer: "This answer is no longer available.",
          citations: [],
          uiSurface: null,
          turnHydration: null,
        };
      }
      const hydratedTurn = hydrated.turnsById.get(turn.id);
      return {
        ...visible,
        status: turn.status,
        answer: turn.answer,
        citations: turn.citations,
        uiSurface: hydratedTurn?.surface ?? null,
        turnHydration: hydratedTurn?.turnHydration ?? null,
      };
    });

    return conversationPage(conversation, turns, hydrated.hydratedDocuments);
  }

  private async context(user: string, organization: string, conversation: Conversation,
    allowedVersions?: ReadonlySet<string>):
    Promise<{ history: DialogueTurn[]; references: EvidenceReference[] }> {
    const history: DialogueTurn[] = [], references: EvidenceReference[] = [];
    const candidates = conversation.turns.slice(-4).reverse().filter((turn) => turn.status === "ANSWERED"
      && turn.question.length + turn.answer.length <= 24_000
      && (!allowedVersions || (turn.evidence.length > 0
        && turn.evidence.every((reference) => allowedVersions.has(reference.publishedVersionId))
        && collectTurnBindingVersionIds(turn).every((versionId) => allowedVersions.has(versionId)))));
    if (candidates.length === 0) return { history, references };
    const available = await this.availableTurns(user, organization, candidates);
    let characters = 0;
    for (const turn of candidates) {
      if (!available.has(turn.id)) continue;
      const combined = uniqueReferences([...references, ...turn.evidence]);
      if (characters + turn.question.length + turn.answer.length > 24_000 || combined.length > 48) continue;
      history.unshift({ question: questionForRetrieval(turn.question), answer: turn.answer });
      references.splice(0, references.length, ...combined);
      characters += turn.question.length + turn.answer.length;
    }
    return { history, references };
  }

  private buildCitations(
    rawCitations: ReadonlyArray<{ chunkId: string; quote: string }>,
    evidence: readonly Evidence[],
    current: readonly AuthorizedAiSource[],
  ): PublicCitation[] {
    return rawCitations.map((citation) => {
      const chunk = evidence.find((entry) => entry.chunkId === citation.chunkId)!;
      const source = current.find((entry) => entry.generationId === chunk.generationId)!;
      const startOffset = chunk.startOffset + Array.from(chunk.content.slice(0, chunk.content.indexOf(citation.quote))).length;
      return {
        documentId: source.draftId,
        versionId: source.publishedVersionId,
        blockId: chunk.sourceBlockIds[0],
        page: citationPage(chunk.sourceBlockIds, chunk.parentSectionBlockId),
        excerpt: citation.quote,
        title: source.title,
        version: source.management?.version ?? "Version unavailable",
        documentCode: null,
        startOffset,
        endOffset: startOffset + Array.from(citation.quote).length,
        scope: source.targetReaders?.mode === "SELECTED_MEMBERS" ? "Selected readers"
          : source.targetScopeType === "ORGANIZATION" ? "Company-wide" : "Department",
        classification: source.classification,
      };
    });
  }

  private async resolveDocumentResult(user: string, organization: string, conversation: Conversation, target: SummarySource) {
    const original = conversation.turns.find((turn) => turn.requestId === target.sourceRequestId)
      ?? await this.store.findTurnByRequestId?.(user, organization, conversation.id, target.sourceRequestId);
    const surface = original && validateStoredOrNull(original.uiSurface, original.citations.length);
    const matchesTarget = (doc: SurfaceDocumentHandle) => doc.documentId === target.documentId
      && doc.publishedVersionId === target.publishedVersionId;
    if (!original || !surface?.display || !surface.bindings.documents.some(matchesTarget)
      || !original.surfaceBindings?.some(matchesTarget)) throw unavailable();
    const references = original.evidence.filter((ref) => ref.publishedVersionId === target.publishedVersionId);
    if (!references.length || !await this.referencesAvailable(user, organization, references)
      || !await this.publishedVersionsAvailable(user, organization, [target.publishedVersionId])) throw unavailable();
    const source = (await this.sources(user, organization, references))
      .find((entry) => entry.draftId === target.documentId && entry.publishedVersionId === target.publishedVersionId);
    if (!source) throw unavailable();
    return { source, references, question: original.question };
  }

  async resolveGuidedFormResult(user: string, organization: string, target: SummarySource & { conversationId: string }) {
    const conversation = await this.store.load(user, organization, target.conversationId);
    if (!conversation) return null;
    try {
      const { source, question } = await this.resolveDocumentResult(user, organization, conversation, target);
      const layout = readPdfFormLayout(source.formLayout);
      return layout ? { contentHash: source.snapshotContentHash, question, layout } : null;
    } catch (error) {
      if (error instanceof GovernedAnswerError && error.code === "ACCESS_CHANGED") return null;
      throw error;
    }
  }

  async answer(user: string, organization: string, input: AnswerInput): Promise<AnswerResult> {
    const ai = this.ai;
    const signal = input.signal;
    signal?.throwIfAborted();
    const routedQuestion = questionForRetrieval(input.query);
    const scopeDocumentIds = input.scopeFilter
      ? [...new Set(input.scopeFilter.documentIds)].sort()
      : undefined;
    const target = input.summarySource;
    const focus = input.focusSource;
    const sourceHash = target || focus ? sourceScopeHash((target ?? focus)!) : null;
    const companyHash = scopeDocumentIds ? createHash("sha256").update(scopeDocumentIds.join(",")).digest("hex") : null;
    const focusRequestHash = focus
      ? createHash("sha256").update(JSON.stringify(["follow-up", sourceHash, companyHash])).digest("hex") : null;
    const requestScopeHash = focusRequestHash ?? sourceHash ?? companyHash;
    if (!target && !focus) await this.store.ensure(user, organization, input.conversationId, routedQuestion);
    const conversation = await this.store.load(user, organization, input.conversationId);
    if (!conversation) throw new GovernedAnswerError("NOT_FOUND");
    const replay = conversation.turns.find((turn) => turn.requestId === input.requestId)
      ?? (this.store.findTurnByRequestId
        ? await this.store.findTurnByRequestId(user, organization, input.conversationId, input.requestId)
        : null);
    if (replay) {
      if (replay.question !== input.query
        || (replay.documentFocus?.requestScopeHash ?? replay.scopeFilterHash ?? null) !== requestScopeHash
        || replay.sequence !== input.expectedRevision + 1) throw new GovernedAnswerError("CONFLICT");
      if (!await this.turnAvailable(user, organization, replay)) throw unavailable();
      await this.recordAnswer(user, organization, replay);
      const validatedSurface = validateStoredOrNull(replay.uiSurface, replay.citations.length);
      const hydrated = validatedSurface && isEvidenceAnswer(replay.status)
        ? await this.hydrateSurfaces(user, organization, [{
          id: replay.id,
          status: replay.status,
          answer: replay.answer,
          citations: replay.citations,
          surface: validatedSurface,
        }])
        : { hydratedDocuments: {}, turnsById: new Map<string, { surface: BoundUiSurface; turnHydration: TurnHydration }>() };
      if (!await this.turnAvailable(user, organization, replay)) throw unavailable();
      const hydratedTurn = hydrated.turnsById.get(replay.id);
      return {
        status: replay.status,
        answer: replay.answer,
        citations: replay.citations,
        conversationId: input.conversationId,
        revision: conversation.revision,
        turnId: replay.id,
        feedback: replay.feedback,
        ...(replay.documentFocus?.cleared ? { documentFocusCleared: true } : {}),
        uiSurface: hydratedTurn?.surface ?? null,
        hydratedDocuments: hydrated.hydratedDocuments,
        turnHydration: hydratedTurn?.turnHydration ?? null,
      };
    }
    if (conversation.revision !== input.expectedRevision) throw new GovernedAnswerError("CONFLICT");
    const previous = conversation.turns.at(-1);
    const previousRoutedQuestion = previous && questionForRetrieval(previous.question);
    const observe = this.options?.onQuestionStage;
    const stopMessage = focus ? endFocusedTopic(input.query) : null;
    let focused: Awaited<ReturnType<GovernedAnswering["resolveDocumentResult"]>> | undefined;
    let routedFocus: QuestionRoute | undefined;
    let focusedHistory: Awaited<ReturnType<GovernedAnswering["context"]>> | undefined;
    let focusCleared = Boolean(stopMessage);
    if (focus && !stopMessage) {
      focused = await this.resolveDocumentResult(user, organization, conversation, focus);
      focusedHistory = await this.context(user, organization, conversation, new Set([focus.publishedVersionId]));
      const lastQuestion = previous?.scopeFilterHash === sourceHash && previous.status === "CLARIFICATION_REQUIRED"
        && Date.now() - Date.parse(conversation.updatedAt) <= CLARIFICATION_LIFETIME_MS
        ? { question: questionForRetrieval(previous.question), clarification: previous.answer }
        : focusedHistory.history.at(-1) ? { question: focusedHistory.history.at(-1)!.question } : undefined;
      const sourceTitle = Array.from(focused.source.title).slice(0, 800).join("");
      routedFocus = await measureQuestionStage(observe, "ROUTING", () => routeQuestion(ai, {
        requestId: input.requestId, scope: "READER", query: routedQuestion, context: lastQuestion, sourceTitle,
      }));
      if (routedFocus.kind === "OUT_OF_SCOPE") {
        focusCleared = true;
        focused = undefined;
        routedFocus = undefined;
        focusedHistory = undefined;
      }
    }
    const currentScopeHash = target || focused ? sourceHash : companyHash;
    const scopedSources = scopeDocumentIds && !target && !stopMessage && !focused
      ? await this.sources(user, organization, undefined, scopeDocumentIds) : undefined;
    // Summary receipts use the exact source hash. Focused questions also hash the Company scope.
    const isSummary = (turn: ConversationTurn) => turn.documentFocus !== undefined
      && turn.documentFocus.requestScopeHash === turn.scopeFilterHash;
    const lastFocusedOffset = [...conversation.turns].reverse().findIndex((turn) =>
      turn.documentFocus && !turn.documentFocus.cleared && !isSummary(turn));
    const companyConversation = {
      ...conversation,
      turns: conversation.turns.slice(lastFocusedOffset < 0 ? 0 : conversation.turns.length - lastFocusedOffset)
        .filter((turn) => !isSummary(turn)),
    };
    const context = focusedHistory ?? (target || focusCleared || scopedSources?.length === 0
      ? { history: [], references: [] }
      : await this.context(user, organization, companyConversation,
        scopedSources ? new Set(scopedSources.map((source) => source.publishedVersionId)) : undefined));
    const sameScope = !focusCleared && (previous?.scopeFilterHash ?? null) === currentScopeHash;
    const canResumeClarification = sameScope && previous?.status === "CLARIFICATION_REQUIRED"
      && Date.now() - Date.parse(conversation.updatedAt) <= CLARIFICATION_LIFETIME_MS
      && await this.turnAvailable(user, organization, previous);
    const previousQuestion = canResumeClarification
      ? { question: questionForRetrieval(previous.question), clarification: previous.answer }
      : sameScope && previous?.status === "ANSWERED" && previousRoutedQuestion && context.history.at(-1)?.question === previousRoutedQuestion
        ? { question: previousRoutedQuestion }
        : undefined;
    const route: QuestionRoute | null = target ? null
      : stopMessage ? { kind: "NEEDS_QUESTION", message: stopMessage }
      : routedFocus ?? await measureQuestionStage(observe, "ROUTING", () => routeQuestion(ai, {
        requestId: input.requestId, scope: "COMPANY", query: routedQuestion, context: previousQuestion,
      }));
    const before = route?.kind === "SEARCH"
      ? focused ? [focused.source] : scopedSources ?? await this.sources(user, organization)
      : [];

    let answer: StoredAnswer;
    let boundSurface: BoundUiSurface | null = null;
    let allReferences: EvidenceReference[] = focused ? focused.references : canResumeClarification
      ? previous.evidence
      : previousQuestion ? context.references : [];
    if (target) {
      allReferences = (await this.resolveDocumentResult(user, organization, conversation, target)).references;
      const summaryEngine = this.options?.readerSummary;
      if (!summaryEngine) throw new Error("Reader summary is unavailable");
      signal?.throwIfAborted();
      const summary = await measureQuestionStage(observe, "GENERATION",
        () => summaryEngine.summarize(user, organization, target.publishedVersionId, input.requestId));
      signal?.throwIfAborted();
      if (summary.documentId !== target.documentId || summary.versionId !== target.publishedVersionId
        || !summary.points.length || summary.points.some((point) => !point.citations.length || point.citations.some((citation) =>
          citation.documentId !== target.documentId || citation.versionId !== target.publishedVersionId))) throw unavailable();
      await this.recordUsage(user, organization, summary.usageRequestId, summary.usageEvents);
      answer = documentSummaryAnswer(summary);
    } else if (!route) {
      throw new GovernedAnswerError("INVALID_EVIDENCE");
    } else if (route.kind !== "SEARCH") {
      answer = routingAnswer(route);
    } else if (before.length === 0) {
      answer = {
        status: "NO_ELIGIBLE_SOURCE",
        answer: scopeDocumentIds
          ? "None of the selected documents are currently eligible for Ask Arden in this scope."
          : "There are no company documents available to Ask Arden in this scope.",
        citations: [],
      };
    } else {
      if (!ai) throw new Error("AI provider is unavailable");
      const resumesLookup = canResumeClarification && documentLookup(previous.question);
      const directLookup = documentLookup(routedQuestion);
      const lookupText = resumesLookup && !directLookup ? route.query : routedQuestion;
      const formQuery = !focused && route.searchIntent === "FORM_WITH_QUESTION" ? route.formQuery : undefined;
      const wantsFill = !focused && route.searchIntent === "FORM_FILL";
      const legacyLookup = route.searchIntent === undefined && (directLookup || resumesLookup);
      const isFormLookup = !focused && (wantsFill || route.searchIntent === "FORM_LOOKUP" || (legacyLookup && formName.test(lookupText)));
      const isLookup = !focused && (isFormLookup || route.searchIntent === "DOCUMENT_LOOKUP" || legacyLookup);
      const formSources = formQuery || isFormLookup ? before.filter(isFormSource) : [];
      const eligibleSources = isFormLookup ? formSources : before;
      const exactSources = isLookup ? exactLookupSources(eligibleSources, lookupText) : [];
      const namedSources = isLookup && !exactSources.length
        ? exactLookupSources(eligibleSources, route.query) : exactSources;
      const searchSources = namedSources.length ? namedSources : eligibleSources;
      const retrieve = async (query: string, sources: AuthorizedAiSource[], history: DialogueTurn[],
        stage: QuestionStage, requestId = input.requestId) => {
        const result = await measureQuestionStage(observe, stage, () => retrieveForJev(ai, {
          contractVersion: 2,
          purpose: "PUBLISHED_CHAT",
          requestId,
          organizationId: organization,
          query,
          allowedGenerationIds: sources.map((source) => source.generationId),
          history,
          sourceHints: sources.map((source) => ({ generationId: source.generationId, label: sourceLabel(source) })),
        }, this.options?.jevRerank, signal));
        signal?.throwIfAborted();
        await this.recordUsage(user, organization, requestId, result.usageEvents);
        return result;
      };
      const retrieveEvidence = async (query: string, retrievedFrom: AuthorizedAiSource[], history: DialogueTurn[],
        stage: QuestionStage, requestId = input.requestId) => {
        const retrieval = await retrieve(query, retrievedFrom, history, stage, requestId);
        const referenceFor = (chunk: Evidence): EvidenceReference => {
          const source = retrievedFrom.find((entry) => entry.generationId === chunk.generationId);
          if (!source) throw unavailable();
          if (source.snapshotVersionId !== chunk.snapshotVersionId
            || source.snapshotContentHash !== chunk.snapshotContentHash) throw new GovernedAnswerError("INVALID_EVIDENCE");
          return {
            generationId: chunk.generationId,
            publishedVersionId: source.publishedVersionId,
            snapshotVersionId: chunk.snapshotVersionId,
            snapshotContentHash: chunk.snapshotContentHash,
            chunkId: chunk.chunkId,
          };
        };
        const selected = retrieval.candidates && retrieval.candidates.length >= 2
          ? await measureQuestionStage(observe, "RERANK", () => rankWithJev(
            ai, retrieval, retrieval.standaloneQuery, this.options?.jevRerank, async (candidates) => {
              const refs = candidates.map(referenceFor);
              const authorized = await this.sources(user, organization, refs, focused ? undefined : scopeDocumentIds);
              for (const [index, chunk] of candidates.entries()) {
                const source = authorized.find((entry) => entry.generationId === chunk.generationId
                  && entry.publishedVersionId === refs[index]!.publishedVersionId);
                if (!source || !evidenceMatchesManifest(chunk, source)) throw unavailable();
              }
            }, signal, this.options?.onRerankAttempt,
          ))
          : retrieval.evidence;
        const references = selected.map(referenceFor);
        const current = await this.sources(user, organization, references);
        const evidence = selected.map((chunk): Evidence => {
          const source = current.find((entry) => entry.generationId === chunk.generationId);
          if (!source || !evidenceMatchesManifest(chunk, source)) throw unavailable();
          return { ...chunk, label: sourceLabel(source) };
        });
        const orderedEvidenceSources: AuthorizedAiSource[] = [];
        const seenEvidenceDrafts = new Set<string>();
        for (const chunk of evidence) {
          const source = current.find((entry) => entry.generationId === chunk.generationId);
          if (source && !seenEvidenceDrafts.has(source.draftId)) {
            seenEvidenceDrafts.add(source.draftId);
            orderedEvidenceSources.push(source);
          }
        }
        return { retrieval, references, current, evidence, orderedEvidenceSources };
      };
      const combinedFormSearch = formQuery ? (async () => {
        if (!formSources.length) return { documents: [], references: [], failure: false };
        const named = exactLookupSources(formSources, formQuery);
        try {
          const result = await retrieveEvidence(formQuery, named.length ? named : formSources, [], "RETRIEVAL", randomUUID());
          const documents = result.orderedEvidenceSources.slice(0, 3).map((source) => ({
            documentId: source.draftId, publishedVersionId: source.publishedVersionId,
          }));
          const ids = new Set(documents.map((document) => document.publishedVersionId));
          return { documents, references: result.references.filter((reference) => ids.has(reference.publishedVersionId)),
            failure: false };
        } catch (error) {
          signal?.throwIfAborted();
          if (!(error instanceof ArdenAiAnswerError)) throw error;
          return { documents: [], references: [], failure: true };
        }
      })().then((result) => ({ result }), (error: unknown) => ({ error })) : null;
      const noMatch = noMatchAnswer(isFormLookup ? routedQuestion : route.query, focused ? "READER" : "COMPANY");
      const priorReferences = allReferences;
      const initialGenerations = new Set(searchSources.map((source) => source.generationId));
      let generationQuery = route.query;
      answer = noMatch;
      try {
        for (const [index, searchQuery] of [route.query, route.alternateQuery].entries()) {
          if (!searchQuery || !searchSources.length) break;
          const reformulated = index > 0;
          signal?.throwIfAborted();
          const retrievedFrom = reformulated
            ? (await this.sources(user, organization, focused?.references, focused ? undefined : scopeDocumentIds))
              .filter((source) => initialGenerations.has(source.generationId))
            : searchSources;
          if (!retrievedFrom.length) throw unavailable();
          const { retrieval, references, current, evidence, orderedEvidenceSources } = await retrieveEvidence(
            searchQuery, retrievedFrom, reformulated || route.resolved ? [] : context.history,
            reformulated ? "REFORMULATED_RETRIEVAL" : "RETRIEVAL");
          if (!reformulated) generationQuery = retrieval.standaloneQuery;
          answer = noMatch;
          boundSurface = null;
          allReferences = uniqueReferences([...priorReferences, ...context.references, ...references]);
          if (allReferences.length > 64 || !await this.referencesAvailable(user, organization, allReferences)) throw unavailable();
          if (evidence.length) {
            const evidenceDocs: SurfaceDocumentHandle[] = orderedEvidenceSources.map((source) => ({
              documentId: source.draftId,
              publishedVersionId: source.publishedVersionId,
            }));
            const allowedEvidenceKeys = new Set(evidenceDocs.map((d) => `${d.documentId}:${d.publishedVersionId}`));

            if (isLookup) {
              const matches = evidenceDocs.slice(0, 3);
              const ids = new Set(matches.map((doc) => doc.publishedVersionId));
              allReferences = uniqueReferences([...context.references, ...references.filter((ref) => ids.has(ref.publishedVersionId))]);
              const titles = orderedEvidenceSources.slice(0, matches.length).map((source) => "- " + source.title);
              answer = { status: "ANSWERED", answer: ["Documents found", ...titles].join("\n"), citations: [] };
              const canPrepare = wantsFill && searchSources.length === 1 && matches.length === 1
                && orderedEvidenceSources[0]!.canFillForm === true;
              boundSurface = documentResultsSurface(matches, canPrepare ? "FORM_FILL" : "DOCUMENT_RESULTS");
            } else {
              const useV3 = typeof ai.generateV3 === "function" && this.options?.useUiSurfaceV3 !== false;
              if (useV3) {
                const uiSurfaceMode = formQuery || route.answerStyle === "DIRECT" ? "DISABLED" : "AUTO";
                const catalogMetadata = uiSurfaceMode === "AUTO" && this.repository.uiSurfaceHydrator
                  ? await this.repository.uiSurfaceHydrator.loadCatalogMetadata(
                    user,
                    organization,
                    orderedEvidenceSources.map((s) => s.publishedVersionId),
                  )
                  : new Map();
                const { sourceCatalog, handleMap } = buildSourceCatalogAndHandleMap(orderedEvidenceSources, catalogMetadata);
                const v3Request: GenerationV3Request = {
                  contractVersion: 3,
                  purpose: "PUBLISHED_CHAT",
                  requestId: input.requestId,
                  organizationId: organization,
                  query: generationQuery,
                  history: context.history,
                  evidence,
                  sourceCatalog,
                  uiSurfaceMode,
                };
                signal?.throwIfAborted();
                const generatedV3 = parseGenerationV3Response(await measureQuestionStage(observe, "GENERATION",
                  () => ai.generateV3!(v3Request, signal)), v3Request);
                await this.recordUsage(user, organization, input.requestId, generatedV3.usageEvents);
                if (!await this.referencesAvailable(user, organization, allReferences)) throw unavailable();
                const citations = this.buildCitations(generatedV3.citations, evidence, current);
                answer = { status: generatedV3.status, answer: generatedV3.answer, citations };

                if (generatedV3.status === "INSUFFICIENT_EVIDENCE") {
                  boundSurface = synthesizeFallbackSurface("INSUFFICIENT_EVIDENCE", generatedV3.answer, [], []);
                } else if (uiSurfaceMode === "DISABLED") {
                  boundSurface = synthesizeFallbackSurface("ANSWERED", generatedV3.answer, citations, evidenceDocs);
                } else if (generatedV3.uiSurfaceStatus === "GENERATED" && generatedV3.uiSurface !== null) {
                  const normalized = normalizeAndValidateSurface(generatedV3.uiSurface, handleMap, citations.length);
                  const bindingsWithinEvidence = normalized.ok && normalized.surface.bindings.documents.every(
                    (doc) => allowedEvidenceKeys.has(`${doc.documentId}:${doc.publishedVersionId}`),
                  );
                  if (normalized.ok && bindingsWithinEvidence) {
                    boundSurface = normalized.surface;
                  } else {
                    this.options?.onSurfaceFallback?.(normalized.ok ? "BINDINGS_OUTSIDE_EVIDENCE" : normalized.error.code);
                    boundSurface = synthesizeFallbackSurface("ANSWERED", generatedV3.answer, citations, evidenceDocs);
                  }
                } else {
                  this.options?.onSurfaceFallback?.(generatedV3.uiSurfaceStatus);
                  boundSurface = synthesizeFallbackSurface("ANSWERED", generatedV3.answer, citations, evidenceDocs);
                }
              } else {
                const request = {
                  contractVersion: 2 as const,
                  purpose: "PUBLISHED_CHAT" as const,
                  requestId: input.requestId,
                  organizationId: organization,
                  query: generationQuery,
                  history: context.history,
                  evidence,
                };
                signal?.throwIfAborted();
                const generated = parseGenerationResponse(await measureQuestionStage(observe, "GENERATION",
                  () => ai.generate(request, signal)), request);
                await this.recordUsage(user, organization, input.requestId, generated.usageEvents);
                if (!await this.referencesAvailable(user, organization, allReferences)) throw unavailable();
                const citations = this.buildCitations(generated.citations, evidence, current);
                answer = { status: generated.status, answer: generated.answer, citations };
                boundSurface = synthesizeFallbackSurface(generated.status, generated.answer, citations, evidenceDocs);
              }
            }
          }
          if (answer.status === "ANSWERED") break;
        }
      } catch (error) {
        signal?.throwIfAborted();
        if (!combinedFormSearch || !(error instanceof ArdenAiAnswerError)) throw error;
        answer = { ...noMatch, answer: "The policy search is temporarily unavailable. Please try again." };
        allReferences = priorReferences;
        boundSurface = null;
      }
      if (combinedFormSearch && formQuery) {
        const combined = await combinedFormSearch;
        if ("error" in combined) throw combined.error;
        const { documents, references, failure } = combined.result;
        if (documents.length) {
          allReferences = uniqueReferences([...allReferences, ...references]);
          if (allReferences.length > 64) throw unavailable();
          answer = { ...answer, status: "ANSWERED" };
          boundSurface = documentResultsSurface(documents, "FORM_ASSISTANCE");
        } else {
          const note = failure ? "Form search is temporarily unavailable. Please try again."
            : noMatchAnswer(formQuery, "COMPANY").answer;
          answer = { ...answer, answer: answer.answer + "\n\n" + note };
          boundSurface = null;
        }
      }
    }

    const surfaceBindings: SurfaceBinding[] = (boundSurface?.bindings.documents ?? []).map((doc) => ({
      documentId: doc.documentId,
      publishedVersionId: doc.publishedVersionId,
    }));
    const bindingVersionIds = surfaceBindings.map((b) => b.publishedVersionId);

    if (!await this.referencesAvailable(user, organization, allReferences)) throw unavailable();
    if (bindingVersionIds.length > 0 && !await this.publishedVersionsAvailable(user, organization, bindingVersionIds)) {
      throw unavailable();
    }

    signal?.throwIfAborted();
    const saved = await this.store.append(user, organization, input.conversationId, input.expectedRevision, {
      ...answer,
      id: randomUUID(),
      requestId: input.requestId,
      question: input.query,
      evidence: allReferences,
      uiSurface: boundSurface,
      surfaceBindings,
      scopeFilterHash: currentScopeHash,
      ...(requestScopeHash && (target || focus) ? { documentFocus: { requestScopeHash, cleared: focusCleared } } : {}),
    });
    await this.recordAnswer(user, organization, saved);

    const hydrated = await this.hydrateSurfaces(user, organization, boundSurface && isEvidenceAnswer(answer.status) ? [{
      id: saved.id,
      status: answer.status,
      answer: answer.answer,
      citations: answer.citations,
      surface: boundSurface,
    }] : []);
    if (!await this.turnAvailable(user, organization, saved)) throw unavailable();
    const hydratedTurn = hydrated.turnsById.get(saved.id);

    return {
      ...answer,
      ...(focusCleared ? { documentFocusCleared: true } : {}),
      conversationId: input.conversationId,
      revision: saved.sequence,
      turnId: saved.id,
      uiSurface: hydratedTurn?.surface ?? boundSurface,
      hydratedDocuments: hydrated.hydratedDocuments,
      turnHydration: hydratedTurn?.turnHydration ?? null,
    };
  }
}
