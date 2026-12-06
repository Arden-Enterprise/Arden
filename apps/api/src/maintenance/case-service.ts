import { randomUUID } from "node:crypto";
import {
  type ActorRecord, type AnchorRecord, type AuditItem, type CaseActivityFeed, type CaseEventDetails, type CaseEventRecord,
  type CaseLinkRecord, type CaseProjection, type CaseRecord, type DiscussionAnchor, type DiscussionAudience, type DiscussionInput, type DiscussionItem, type DiscussionRecipient,
    type CorrectionProgress, type CorrectionStatus, type CorrectionTask, type HistoryPage, type IntakeInput, type LinkableCaseItem,
    type MaintenanceCasePage, type MaintenanceVersionItem, type Resolution,
  type NotificationRecord, type PublicationSubmission, type RelatedCaseItem, type SuggestedCaseItem,
  MaintenanceError, assertUuid, commandHash, intakeHash, legacyRequestKey,
} from "./contracts.js";
import { AnalysisRejectedError, maintenanceSourceTextLimit, type AnalysisAdapter, type AnalysisFinding, type AnalysisRun } from "./analysis.js";
import { scoreDeterministicSimilarity, type SimilarityAdapter, type SimilarityCaseInput } from "./similarity.js";
import { incompleteUsageMarker, type ProviderUsageEvent } from "../answers/usage-contracts.js";
import { compareLines, type DiffRow } from "@arden/domain";
import { type PublicationProof } from "./publication-proof.js";
import { actorCanReviewCase, projectCase, type CaseAccess } from "./policy.js";
import { extractPdfCasePage, extractPdfReportText } from "../knowledge/pdf-text.js";
import { matchesReportPassage } from "./report-passage.js";

export interface MaintenanceTx {
  actor(): Promise<ActorRecord | null>;
  readAnchor(documentId: string, publishedVersionId: string): Promise<AnchorRecord | null>;
  readIntakeContent(anchor: AnchorRecord): Promise<string | Buffer | null>;
  /** The caller can read the document's current publication; a replaced pin does not hide the case. */
  canReadDocument(documentId: string): Promise<boolean>;
  /** The actor may review this exact published version (decision 0015/0043/0045). */
  hasReviewerGrant(publishedVersionId: string): Promise<boolean>;
  isAdmin(): Promise<boolean>;
  isRoot?(): Promise<boolean>;
  canSelfApprove?(): Promise<boolean>;
  isVersionExpired?(publishedVersionId: string): Promise<boolean>;
  recordRootDocumentView?(publishedVersionId: string): Promise<void>;
  recordResolutionAudit?(input: {
    actorMembershipId: string;
    caseId: string;
    documentId: string;
    publishedVersionId: string;
    outcome: "NO_CHANGE_NEEDED" | "UPDATED" | "WITHDRAWN";
    selfApproved: boolean;
  }): Promise<void>;
  lockRequest(membershipId: string, requestKey: string): Promise<void>;
  lockCaseEvent?(caseId: string): Promise<void>;
  lockDocument(documentId: string): Promise<boolean>;
  lockCasePair(caseId: string, relatedCaseId: string): Promise<void>;
  idempotency(membershipId: string, requestKey: string): Promise<{ payloadHash: string; caseId: string } | null>;
  saveIdempotency(membershipId: string, requestKey: string, payloadHash: string, caseId: string): Promise<void>;
  insertCase(row: CaseRecord): Promise<void>;
  readCase?(caseId: string): Promise<CaseRecord | null>;
  lockCase(caseId: string): Promise<CaseRecord | null>;
  listCases(): Promise<CaseRecord[]>;
  listCasesByIds?(caseIds: string[]): Promise<CaseRecord[]>;
  listCandidateCases?(documentId: string, limit: number): Promise<CaseRecord[]>;
  listCasesBatch?(options: {
    scope: "mine" | "queue";
    cursor?: { createdAt: string; caseId: string } | null;
    limit: number;
  }): Promise<CaseRecord[]>;
  batchCaseSignals?(rows: CaseRecord[], actorMembershipId: string): Promise<{
    readableDocs: Set<string>;
    reviewableVersions: Set<string>;
    unreadCases: Set<string>;
    expiredVersions: Set<string>;
  }>;
  nextSequence(caseId: string): Promise<number>;
  insertEvent(event: CaseEventRecord): Promise<void>;
  listEvents(caseId: string, sequence: number, limit: number, withDetails?: boolean, newestFirst?: boolean): Promise<CaseEventRecord[]>;
  supportsActivity?(): Promise<boolean>;
  canDiscuss?(caseId: string, audience: DiscussionAudience): Promise<boolean>;
  discussionRecipientName?(membershipId: string): Promise<string | null>;
  saveCase(row: CaseRecord): Promise<void>;
  listCorrectionTasks?(documentId: string): Promise<CorrectionTask[]>;
  takeCorrection?(documentId: string, requestId: string): Promise<boolean>;
  readCorrection?(caseId: string): Promise<CorrectionProgress | null>;
  readResolutionVersion?(documentId: string, versionId: string): Promise<Resolution["version"]>;
  insertNotification(notice: NotificationRecord): Promise<void>;
  eligibleReviewers(row: CaseRecord): Promise<Array<{ membershipId: string; displayName: string }>>;
  membershipHasGrant(membershipId: string, row: CaseRecord): Promise<boolean>;
  lockReaderIntake(documentId: string, reporterMembershipId: string): Promise<void>;
  hasOpenReaderReport(documentId: string, reporterMembershipId: string): Promise<boolean>;
  hasUnread(membershipId: string, caseId: string): Promise<boolean>;
  markRead(membershipId: string, caseId: string): Promise<void>;
  readVersionText(publishedVersionId: string): Promise<{ documentId: string; text: string | null } | null>;
  readVersionComparableText?(publishedVersionId: string): Promise<
    { documentId: string; text: string | null; isPdf?: boolean; reason?: "NO_TEXT" | "TOO_LARGE" } | null
  >;
  readVersionOriginal?(publishedVersionId: string): Promise<
    { documentId: string; text: string | null; mimeType?: string; pdfBase64?: string | null } | null
  >;
  listDocumentVersions(documentId: string, pinnedVersionId: string): Promise<Array<Omit<MaintenanceVersionItem, "versionLabel" | "expirationDate"> & { versionLabel?: string | null; expirationDate?: string | null }>>;
  readPublicationProof(documentId: string, publishedVersionId: string): Promise<PublicationProof>;
  canReadPublicationVersion?(publishedVersionId: string): Promise<boolean>;
  readPublicationSubmission(submissionId: string): Promise<PublicationSubmission | null>;
  listPublicationRequests?(caseId: string): Promise<Array<{
    submissionId: string;
    requestType: "CONTENT" | "WITHDRAWAL";
    status: "PENDING_REVIEW" | "APPROVED" | "REJECTED";
    publicationState: string;
    versionLabel: string | null;
    title: string;
    submittedAt: string;
  }>>;
  notifyOwnerDepartmentHandoff?(caseId: string, key: string, message: string): Promise<number>;
  autoLinkSimilarCases?(caseId: string): Promise<void>;
  saveLink(caseId: string, relatedCaseId: string, actorMembershipId?: string): Promise<void>;
  confirmLink?(caseId: string, relatedCaseId: string, actorMembershipId: string): Promise<void>;
  dismissLink?(caseId: string, relatedCaseId: string, actorMembershipId: string): Promise<void>;
  listLinks(caseId: string): Promise<string[]>;
  listLinkRecords?(caseId: string): Promise<CaseLinkRecord[]>;
  activeAnalysis(caseId: string): Promise<boolean>;
  queueAnalysis(caseId: string, run: { runId: string; versionIds: string[]; startedByMembershipId: string; attempt: number }): Promise<void>;
  cancelActiveAnalysis(caseId: string): Promise<void>;
  latestAnalysis(caseId: string): Promise<AnalysisRun | null>;
  claimAnalysis(caseId: string, fence: string): Promise<AnalysisRun | null>;
  commitAnalysis(caseId: string, fence: string, state: "succeeded" | "failed", findings: AnalysisFinding[]): Promise<boolean>;
  /** Best-effort usage write isolated from the analysis commit; false means it was not recorded. */
  recordAiUsageEvents?(requestId: string, events: ProviderUsageEvent[]): Promise<boolean>;
  failActiveAnalysis(caseId: string): Promise<void>;
  expireStaleAnalysis(caseId: string): Promise<void>;
}

export interface MaintenancePort {
  transaction<T>(userId: string, organizationId: string, work: (tx: MaintenanceTx) => Promise<T>): Promise<T>;
}


/** The linked version or request names exactly the applicable publication outcome. */
function publicationEvidenceMatches(row: CaseRecord, proof: PublicationProof, submission: PublicationSubmission | null,
  evidence: string | null, correction: CorrectionProgress | null = null): boolean {
  if (proof.state !== "applicable" || !proof.outcome || !evidence || proof.publishedVersionId !== evidence) return false;
  const approvedWithdrawal = submission?.requestType === "WITHDRAWAL" && submission.status === "APPROVED"
    && submission.targetPublishedVersionId === evidence && proof.outcome === "WITHDRAWN";
  const linkedRequest = !!submission && submission.documentId === row.documentId
    && (submission.producedVersionId === evidence || approvedWithdrawal);
  return row.publicationLinkVersionId === evidence || linkedRequest || correction?.publishedVersionId === evidence;
}

function correctionStatus(progress: CorrectionProgress, proof: PublicationProof, restricted: boolean): CorrectionStatus {
  if (restricted) return "NEEDS_ELIGIBLE_REVIEWER";
  if (progress.publishedVersionId) {
    return progress.publishedVersionId === proof.publishedVersionId && proof.outcome === "UPDATED" ? "PUBLISHED" : "SUPERSEDED";
  }
  if (progress.submissionStatus === "WITHDRAWN") return "SUBMISSION_WITHDRAWN";
  if (progress.submissionStatus === "REJECTED") return "REJECTED";
  if (progress.publicationState === "FAILED") return "FAILED";
  if (progress.publicationState === "SUPERSEDED") return "SUPERSEDED";
  if (progress.submissionStatus === "APPROVED") return "PREPARING";
  if (progress.submissionStatus === "PENDING_REVIEW") return "IN_REVIEW";
  if (progress.ownerName) return "EDITING";
  return progress.hasMaintainer ? "WAITING_FOR_OWNER" : "NO_ELIGIBLE_MAINTAINER";
}

function mayReplaceCorrection(progress: CorrectionProgress): boolean {
  return progress.publishedVersionId !== null || progress.submissionStatus === "REJECTED"
    || progress.submissionStatus === "WITHDRAWN" || progress.publicationState === "FAILED"
    || progress.publicationState === "SUPERSEDED";
}

function mayWithdrawCorrection(row: CaseRecord, progress: CorrectionProgress): boolean {
  return !row.publicationLinkVersionId && !progress.publishedVersionId
    && progress.submissionStatus !== "PENDING_REVIEW" && progress.publicationState !== "PREPARING";
}

function publicationBlocksNoChange(submission: PublicationSubmission | null): boolean {
  return !submission || submission.status === "PENDING_REVIEW" || submission.publicationState === "PREPARING"
    || publicationWasApplied(submission);
}

function publicationWasApplied(submission: PublicationSubmission | null): boolean {
  return Boolean(submission?.producedVersionId || submission?.publicationState === "ACTIVE"
    || submission?.publicationState === "SUPERSEDED"
    || (submission?.requestType === "WITHDRAWAL" && submission.status === "APPROVED"));
}

export class MaintenanceCaseService {
  private readonly pendingAnalyses = new Map<string, Promise<void>>();
  private closed = false;

  constructor(
    private readonly port: MaintenancePort,
    private readonly adapter: AnalysisAdapter | null = null,
    private readonly onUsageFailure?: (error: unknown) => void,
    private readonly options: {
      reviewerAiOrganizations?: ReadonlySet<string>;
      asyncAnalysisWorker?: boolean;
      similarityAdapter?: SimilarityAdapter | null;
    } = {},
  ) {}

  async close(): Promise<void> {
    this.closed = true;
    await this.drainAnalysisWorker();
  }

  async drainAnalysisWorker(): Promise<void> {
    while (this.pendingAnalyses.size > 0) {
      await Promise.allSettled([...this.pendingAnalyses.values()]);
    }
  }

  private isAnalysisAvailable(organizationId: string): boolean {
    if (!this.adapter) return false;
    if (this.options.reviewerAiOrganizations) {
      return this.options.reviewerAiOrganizations.has(organizationId.toLowerCase());
    }
    return true;
  }

  private scheduleAnalysis(userId: string, organizationId: string, caseId: string, runId: string): void {
    if (this.closed || this.pendingAnalyses.has(runId) || !this.isAnalysisAvailable(organizationId)) return;
    const task = new Promise<void>((resolve) => {
      setImmediate(() => {
        if (this.closed) {
          resolve();
          return;
        }
        void this.advanceAnalysis(userId, organizationId, caseId)
          .catch(() => undefined)
          .finally(resolve);
      });
    });
    this.pendingAnalyses.set(runId, task);
    void task.finally(() => {
      if (this.pendingAnalyses.get(runId) === task) this.pendingAnalyses.delete(runId);
    });
  }

  private canTriageOrReview(
    row: Pick<CaseRecord, "authorMembershipId" | "reporterMembershipId">,
    actor: Pick<ActorRecord, "membershipId">,
    access: Pick<CaseAccess, "hasGrant" | "isAdmin" | "isRoot" | "canSelfApprove">,
  ): boolean {
    if (row.reporterMembershipId === actor.membershipId) return false;
    return actorCanReviewCase(row, actor, access)
      || (access.isAdmin && (row.authorMembershipId !== actor.membershipId || Boolean(access.isRoot)));
  }

  private readComparable(tx: MaintenanceTx, publishedVersionId: string): Promise<
    { documentId: string; text: string | null; isPdf?: boolean; reason?: "NO_TEXT" | "TOO_LARGE" } | null
  > {
    return tx.readVersionComparableText
      ? tx.readVersionComparableText(publishedVersionId)
      : tx.readVersionText(publishedVersionId);
  }

  private async verifyReportLocation(tx: MaintenanceTx, publication: AnchorRecord, location: IntakeInput["anchor"]): Promise<void> {
    const page = location?.page;
    const passage = location?.passage?.trim();
    if (page === undefined && !passage) return;

    const source = await tx.readIntakeContent(publication);
    let text = typeof source === "string" ? source : null;
    if (Buffer.isBuffer(source)) {
      const extracted = await extractPdfReportText(source, page, Boolean(passage));
      if ("reason" in extracted) {
        if (extracted.reason === "PAGE_OUT_OF_RANGE") throw new MaintenanceError("REPORT_PAGE_OUT_OF_RANGE");
        throw new MaintenanceError(page !== undefined && !passage ? "REPORT_PAGE_UNVERIFIABLE" : "REPORT_PASSAGE_UNVERIFIABLE");
      }
      text = extracted.text;
    } else if (page !== undefined) {
      throw new MaintenanceError("REPORT_PAGE_UNVERIFIABLE");
    }
    if (!passage) {
      if (source !== null && await tx.isRoot?.()) await tx.recordRootDocumentView?.(publication.publishedVersionId);
      return;
    }
    if (!text?.trim()) throw new MaintenanceError("REPORT_PASSAGE_UNVERIFIABLE");
    if (!text.split("\f").some(section => matchesReportPassage(section, passage))) {
      throw new MaintenanceError("REPORT_PASSAGE_MISMATCH");
    }
    if (await tx.isRoot?.()) await tx.recordRootDocumentView?.(publication.publishedVersionId);
  }

  createCase(userId: string, organizationId: string, input: IntakeInput, requestKey: string): Promise<CaseProjection> {
    assertUuid(organizationId);
    assertUuid(input.documentId);
    assertUuid(input.publishedVersionId);
    assertUuid(requestKey);
    const description = input.description.trim();
    if (description.length < 1 || description.length > 4000) throw new MaintenanceError("INVALID");
    if (input.anchor?.page !== undefined && (!Number.isInteger(input.anchor.page) || input.anchor.page < 1 || input.anchor.page > 10000)) {
      throw new MaintenanceError("INVALID");
    }
    if ((input.anchor?.passage?.trim().length ?? 0) > 500) throw new MaintenanceError("INVALID");
    const hash = intakeHash({ ...input, description });
    return this.port.transaction(userId, organizationId, async (tx) => {
      const actor = await this.requireActor(tx, organizationId);
      if (input.origin === "READER_REPORT") await tx.lockReaderIntake(input.documentId, actor.membershipId);
      await tx.lockRequest(actor.membershipId, requestKey);
      const prior = await tx.idempotency(actor.membershipId, requestKey);
      if (prior) {
        if (prior.payloadHash !== hash) throw new MaintenanceError("CONFLICT");
        return this.projectLocked(tx, actor, prior.caseId);
      }
      const anchor = await tx.readAnchor(input.documentId, input.publishedVersionId);
      if (!anchor || anchor.organizationId !== organizationId) throw new MaintenanceError("DENIED");
      if (anchor.isExpired) throw new MaintenanceError("EXPIRED");
      if (input.origin === "REVIEWER_INTAKE") {
        const isRoot = await tx.isRoot?.() ?? false;
        const canSelfApprove = await tx.canSelfApprove?.() ?? false;
        const grant = await tx.hasReviewerGrant(anchor.publishedVersionId);
        const allowed = actorCanReviewCase(
          { authorMembershipId: anchor.authorMembershipId, reporterMembershipId: null },
          actor,
          { hasGrant: grant, isRoot, canSelfApprove },
        );
        if (!allowed) throw new MaintenanceError("DENIED");
      }
      await this.verifyReportLocation(tx, anchor, input.anchor);
      const now = new Date().toISOString();
      const row: CaseRecord = {
        caseId: randomUUID(), organizationId, origin: input.origin,
        reporterMembershipId: input.origin === "READER_REPORT" ? actor.membershipId : null,
        documentId: anchor.documentId, publishedVersionId: anchor.publishedVersionId, contentHash: anchor.contentHash,
        title: anchor.title, description, anchorPage: input.anchor?.page ?? null,
        anchorPassage: input.anchor?.passage?.trim() || null, routeDepartmentId: anchor.departmentId,
        classification: anchor.classification,
        authorMembershipId: anchor.authorMembershipId, assigneeMembershipId: null, reporterStatus: "Submitted",
        outcome: null, reporterExplanation: null, reviewerRationale: null, publicationLinkVersionId: null,
        publicationLinkSubmissionId: null, publicationLinkReason: null, revision: 1,
        firstClaimedAt: null, createdAt: now, resolvedAt: null,
      };
      await tx.insertCase(row);
      await tx.insertEvent({
        eventId: randomUUID(), organizationId, caseId: row.caseId, sequence: await tx.nextSequence(row.caseId),
        actorMembershipId: actor.membershipId, eventType: "SUBMITTED", audience: "PUBLIC",
        message: "Report submitted.", occurredAt: now,
      });
      await tx.autoLinkSimilarCases?.(row.caseId);
      await tx.saveIdempotency(actor.membershipId, requestKey, hash, row.caseId);
      return this.projectRow(tx, actor, row);
    });
  }

  acceptLegacyReport(userId: string, organizationId: string, input: {
    documentId: string; publishedVersionId: string; message: string;
  }): Promise<CaseProjection> {
    const message = input.message.trim();
    if (message.length < 1 || [...message].length > 1000) throw new MaintenanceError("INVALID");
    return this.port.transaction(userId, organizationId, async (tx) => {
      const actor = await this.requireActor(tx, organizationId);
      await tx.lockReaderIntake(input.documentId, actor.membershipId);
      const anchor = await tx.readAnchor(input.documentId, input.publishedVersionId);
      if (!anchor || anchor.organizationId !== organizationId) throw new MaintenanceError("DENIED");
      if (anchor.isExpired) throw new MaintenanceError("EXPIRED");
      if (await tx.hasOpenReaderReport(input.documentId, actor.membershipId)) throw new MaintenanceError("CONFLICT");
      let keyMessage = message;
      let requestKey = legacyRequestKey(organizationId, actor.membershipId, input.documentId, input.publishedVersionId, keyMessage);
      let prior = await tx.idempotency(actor.membershipId, requestKey);
      while (prior) {
        const existing = await this.readCaseRow(tx, prior.caseId);
        if (!existing || existing.reporterStatus !== "Resolved") return this.projectReadable(tx, actor, prior.caseId);
        keyMessage = `${message}\n${prior.caseId}`;
        requestKey = legacyRequestKey(organizationId, actor.membershipId, input.documentId, input.publishedVersionId, keyMessage);
        prior = await tx.idempotency(actor.membershipId, requestKey);
      }
      const now = new Date().toISOString();
      const row = this.newCase(organizationId, anchor, {
        origin: "READER_REPORT", reporterMembershipId: actor.membershipId, description: message, createdAt: now,
      });
      await tx.insertCase(row);
      await tx.insertEvent({
        eventId: randomUUID(), organizationId, caseId: row.caseId, sequence: await tx.nextSequence(row.caseId),
        actorMembershipId: actor.membershipId, eventType: "SUBMITTED", audience: "PUBLIC",
        message: "Report submitted.", occurredAt: now,
      });
      await tx.autoLinkSimilarCases?.(row.caseId);
      await tx.saveIdempotency(actor.membershipId, requestKey, intakeHash({
        origin: "READER_REPORT", documentId: input.documentId, publishedVersionId: input.publishedVersionId, description: message,
      }), row.caseId);
      return this.projectRow(tx, actor, row);
    });
  }

  async listCases(userId: string, organizationId: string, scope: "mine" | "queue"): Promise<CaseProjection[]> {
    const items: CaseProjection[] = [];
    let cursor: string | null = null;
    do {
      const page = await this.listCasesPage(userId, organizationId, scope, { cursor, limit: 500 });
      items.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return items;
  }

  async listCasesPage(userId: string, organizationId: string, scope: "mine" | "queue",
    options: { cursor?: string | null; limit?: number } = {}): Promise<MaintenanceCasePage> {
    assertUuid(organizationId);
    const limit = options.limit ?? 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new MaintenanceError("INVALID");
    const parsedCursor = parseCaseCursor(options.cursor ?? null);
    return this.port.transaction(userId, organizationId, async (tx) => {
      const actor = await this.requireActor(tx, organizationId);
      const isAdmin = await tx.isAdmin();
      const isRoot = await tx.isRoot?.() ?? false;
      const canSelfApprove = await tx.canSelfApprove?.() ?? false;

      if (tx.listCasesBatch && tx.batchCaseSignals) {
        const items: CaseProjection[] = [];
        let cursor = parsedCursor;
        let lastEmitted: CaseRecord | null = null;
        let hasMore = false;
        while (items.length <= limit) {
          const batch = await tx.listCasesBatch({ scope, cursor, limit });
          if (batch.length === 0) break;
          const signals = await tx.batchCaseSignals(batch, actor.membershipId);
          for (const row of batch) {
            const view = projectCase(row, actor, {
              hasGrant: signals.reviewableVersions.has(row.publishedVersionId),
              isAdmin, isRoot, canSelfApprove,
              canReadDocument: signals.readableDocs.has(row.documentId),
              pinnedVersionExpired: signals.expiredVersions.has(row.publishedVersionId),
            });
            if (!view) continue;
            if (scope === "mine" && row.reporterMembershipId !== actor.membershipId) continue;
            if (scope === "queue" && (view.kind === "reporter" || view.kind === "minimal")) continue;
            if (items.length === limit) {
              hasMore = true;
              break;
            }
            items.push({ ...view, unread: signals.unreadCases.has(view.caseId) });
            lastEmitted = row;
          }
          if (hasMore || batch.length <= limit) break;
          const tail = batch[batch.length - 1]!;
          cursor = { createdAt: tail.createdAt, caseId: tail.caseId };
        }
        return {
          items,
          nextCursor: hasMore && lastEmitted ? encodeCaseCursor(lastEmitted) : null,
        };
      }

      const rows = [...(await tx.listCases())]
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.caseId.localeCompare(right.caseId))
        .filter((row) => {
          if (!parsedCursor) return true;
          return row.createdAt > parsedCursor.createdAt
            || (row.createdAt === parsedCursor.createdAt && row.caseId > parsedCursor.caseId);
        });
      const projected: Array<{ row: CaseRecord; view: CaseProjection }> = [];
      for (const row of rows) {
        const view = projectCase(row, actor, {
          hasGrant: await tx.hasReviewerGrant(row.publishedVersionId),
          isAdmin, isRoot, canSelfApprove,
          canReadDocument: await tx.canReadDocument(row.documentId),
          pinnedVersionExpired: await tx.isVersionExpired?.(row.publishedVersionId) ?? false,
        });
        if (!view) continue;
        if (scope === "mine" && row.reporterMembershipId === actor.membershipId) {
          projected.push({ row, view: await this.withUnread(tx, actor, view) });
        }
        if (scope === "queue" && view.kind !== "reporter" && view.kind !== "minimal") {
          projected.push({ row, view: await this.withUnread(tx, actor, view) });
        }
        if (projected.length > limit) break;
      }
      const hasMore = projected.length > limit;
      const page = projected.slice(0, limit);
      return {
        items: page.map((entry) => entry.view),
        nextCursor: hasMore && page.length > 0 ? encodeCaseCursor(page[page.length - 1]!.row) : null,
      };
    });
  }

  claimCase(userId: string, organizationId: string, caseId: string, expectedRevision: number, commandKey: string): Promise<CaseProjection> {
    return this.withCommand(userId, organizationId, caseId, commandKey, ["claim", String(expectedRevision)], async (tx, actor, row) => {
      const canReview = await this.canActorReview(tx, actor, row);
      if (!canReview) throw new MaintenanceError("DENIED");
      if (row.assigneeMembershipId && row.assigneeMembershipId !== actor.membershipId) throw new MaintenanceError("CONFLICT");
      if (row.revision !== expectedRevision) throw new MaintenanceError("STALE");
      if (row.assigneeMembershipId === actor.membershipId) return;
      const now = new Date().toISOString();
      row.assigneeMembershipId = actor.membershipId;
      row.reporterStatus = "In Progress";
      row.firstClaimedAt = row.firstClaimedAt ?? now;
      row.revision += 1;
      await tx.saveCase(row);
      await this.append(tx, row, actor.membershipId, "CLAIMED", "PUBLIC", "Review started.", now);
      if (row.reporterMembershipId) await this.notify(tx, row, row.reporterMembershipId, `claimed:${row.caseId}`, "Your report is in progress.");
    }, undefined, {
      onLockMissed: async (tx, actor) => {
        // Under hardened maintenance_case_update RLS, a concurrent claim loser's FOR UPDATE returns 0 rows.
        const visible = await this.readCaseRow(tx, caseId);
        if (visible && visible.assigneeMembershipId && visible.assigneeMembershipId !== actor.membershipId
          && await this.canActorReview(tx, actor, visible)) {
          throw new MaintenanceError("CONFLICT");
        }
      },
    });
  }

  listEligibleReviewers(userId: string, organizationId: string, caseId: string): Promise<Array<{ membershipId: string; displayName: string }>> {
    assertUuid(organizationId);
    assertUuid(caseId);
    return this.port.transaction(userId, organizationId, async (tx) => {
      const actor = await this.requireActor(tx, organizationId);
      const isAdmin = await tx.isAdmin();
      const isRoot = await tx.isRoot?.() ?? false;
      if (!isAdmin) throw new MaintenanceError("DENIED");
      const row = await this.readCaseRow(tx, caseId);
      if (!row || row.reporterMembershipId === actor.membershipId || (row.authorMembershipId === actor.membershipId && !isRoot)) {
        throw new MaintenanceError("DENIED");
      }
      return (await tx.eligibleReviewers(row)).filter((reviewer) => reviewer.membershipId !== row.reporterMembershipId);
    });
  }

  reassignCase(userId: string, organizationId: string, caseId: string, expectedRevision: number,
    membershipId: string, reason: string, commandKey: string): Promise<CaseProjection> {
    assertUuid(membershipId);
    const cleanReason = reason.trim();
    if (cleanReason.length < 1 || cleanReason.length > 500) throw new MaintenanceError("INVALID");
    return this.withCommand(userId, organizationId, caseId, commandKey,
      ["reassign", String(expectedRevision), membershipId, cleanReason], async (tx, actor, row) => {
        const isAdmin = await tx.isAdmin();
        const isRoot = await tx.isRoot?.() ?? false;
        if (!isAdmin || row.reporterMembershipId === actor.membershipId || (row.authorMembershipId === actor.membershipId && !isRoot)) {
          throw new MaintenanceError("DENIED");
        }
        if (row.revision !== expectedRevision) throw new MaintenanceError("STALE");
        if (row.reporterStatus === "Resolved") throw new MaintenanceError("CONFLICT");
        if (membershipId === row.authorMembershipId || membershipId === row.reporterMembershipId
          || !(await tx.membershipHasGrant(membershipId, row))) throw new MaintenanceError("DENIED");
        const now = new Date().toISOString();
        const previous = row.assigneeMembershipId;
        row.assigneeMembershipId = membershipId;
        row.reporterStatus = "In Progress";
        row.firstClaimedAt = row.firstClaimedAt ?? now;
        row.revision += 1;
        await tx.saveCase(row);
        await this.append(tx, row, actor.membershipId, "REASSIGNED", "PUBLIC", "Review was reassigned.", now);
        await this.append(tx, row, actor.membershipId, "REASSIGNED", "REVIEWER", cleanReason, now);
        if (previous && previous !== membershipId) {
          await this.notify(tx, row, previous, `reassigned-from:${row.caseId}:${row.revision}`, "This case was reassigned.");
        }
        await this.notify(tx, row, membershipId, `reassigned-to:${row.caseId}:${row.revision}`, "A maintenance case was assigned to you.");
      });
  }

  postMessage(userId: string, organizationId: string, caseId: string, expectedRevision: number, message: string, commandKey: string): Promise<CaseProjection> {
    const text = message.trim();
    if (text.length < 1 || text.length > 2000) throw new MaintenanceError("INVALID");
    return this.withCommand(userId, organizationId, caseId, commandKey, ["message", String(expectedRevision), text], async (tx, actor, row) => {
      if (row.reporterStatus === "Resolved") throw new MaintenanceError("CONFLICT");
      const reviewer = row.assigneeMembershipId === actor.membershipId && await this.canActorReview(tx, actor, row);
      const reporter = row.reporterMembershipId === actor.membershipId;
      if (!reviewer && !reporter) throw new MaintenanceError("DENIED");
      if (row.revision !== expectedRevision) throw new MaintenanceError("STALE");
      // Messages leave the revision unchanged, so each notice is keyed by its own event.
      const sequence = await this.append(tx, row, actor.membershipId, "MESSAGE", "PUBLIC", text, new Date().toISOString());
      if (reporter && row.assigneeMembershipId) await this.notify(tx, row, row.assigneeMembershipId, `reply:${row.caseId}:${sequence}`, "A reply is waiting.");
      if (reviewer && row.reporterMembershipId) await this.notify(tx, row, row.reporterMembershipId, `question:${row.caseId}:${sequence}`, "A reviewer asked a question.");
    }, undefined, { lockForUpdate: false });
  }

  postDiscussion(userId: string, organizationId: string, caseId: string, input: DiscussionInput, commandKey: string): Promise<CaseProjection> {
    const body = input.message.trim();
    if (body.length < 1 || body.length > 2000 || !["REPORTER", "REVIEWER"].includes(input.audience)) {
      throw new MaintenanceError("INVALID");
    }
    const anchor = cleanDiscussionAnchor(input.anchor);
    return this.withCommand(userId, organizationId, caseId, commandKey,
      ["discussion", String(input.expectedRevision), input.audience, body, JSON.stringify(anchor ?? null)], async (tx, actor, row) => {
        if (!(await tx.supportsActivity?.()) || !(await tx.canDiscuss?.(caseId, input.audience))) throw new MaintenanceError("DENIED");
        if (row.reporterStatus === "Resolved") throw new MaintenanceError("CONFLICT");
        if (row.revision !== input.expectedRevision) throw new MaintenanceError("STALE");
        const reporter = row.reporterMembershipId === actor.membershipId;
        if (reporter && (input.audience !== "REPORTER" || anchor)) throw new MaintenanceError("DENIED");
        if (input.audience === "REPORTER" && !row.reporterMembershipId) throw new MaintenanceError("INVALID");
        if (anchor) await this.verifyDiscussionAnchor(tx, row, anchor);
        const label = input.audience === "REVIEWER" ? "Review note added." : reporter ? "Reporter replied." : "Message sent to reporter.";
        const sequence = await this.append(tx, row, actor.membershipId, "MESSAGE",
          input.audience === "REPORTER" ? "PUBLIC" : "REVIEWER", label, new Date().toISOString(),
          { kind: "COMMENT", audience: input.audience, body, ...(anchor ? { anchor } : {}) });
        const recipient = reporter ? row.assigneeMembershipId : row.reporterMembershipId;
        if (input.audience === "REPORTER" && recipient) {
          await this.notify(tx, row, recipient, `discussion:${row.caseId}:${sequence}`,
            reporter ? "A reply is waiting." : "A reviewer sent you a message.");
        }
      }, undefined, { lockForUpdate: false });
  }

  private async verifyDiscussionAnchor(tx: MaintenanceTx, row: CaseRecord, anchor: DiscussionAnchor): Promise<number | null> {
    if (anchor.versionId !== row.publishedVersionId) throw new MaintenanceError("INVALID");
    let text: string | null;
    if (anchor.page === undefined) {
      const source = await tx.readVersionText(anchor.versionId);
      text = source?.documentId === row.documentId ? source.text : null;
    } else {
      const source = await tx.readVersionOriginal?.(anchor.versionId);
      if (!source?.pdfBase64 || source.documentId !== row.documentId) throw new MaintenanceError("INVALID");
      const page = await extractPdfCasePage(Buffer.from(source.pdfBase64, "base64"), anchor.page);
      text = "text" in page ? page.text : null;
    }
    if (text === null) throw new MaintenanceError("INVALID");
    const normalized = normalizeDiscussionText(text);
    const offset = anchor.passage ? normalized.indexOf(anchor.passage) : -1;
    if (anchor.passage && offset < 0) throw new MaintenanceError("INVALID");
    if (await tx.isRoot?.()) await tx.recordRootDocumentView?.(anchor.versionId);
    return anchor.passage && normalized.indexOf(anchor.passage, offset + 1) === -1 ? offset : null;
  }

  linkPublication(userId: string, organizationId: string, caseId: string, expectedRevision: number,
    reference: { publishedVersionId?: string | null; submissionId?: string | null }, reason: string, commandKey: string): Promise<CaseProjection> {
    const cleanReason = reason.trim();
    const publishedVersionId = reference.publishedVersionId || null;
    const submissionId = reference.submissionId || null;
    if (cleanReason.length < 1 || cleanReason.length > 2000 || (publishedVersionId === null) === (submissionId === null)) throw new MaintenanceError("INVALID");
    if (publishedVersionId) assertUuid(publishedVersionId);
    if (submissionId) assertUuid(submissionId);
    return this.withCommand(userId, organizationId, caseId, commandKey,
      ["publication-link", String(expectedRevision), publishedVersionId ?? "", submissionId ?? "", cleanReason], async (tx, actor, row) => {
        if (row.assigneeMembershipId !== actor.membershipId || !(await this.canActorReview(tx, actor, row))) throw new MaintenanceError("DENIED");
        if (row.revision !== expectedRevision || row.reporterStatus === "Resolved") throw new MaintenanceError("CONFLICT");
        if (!await tx.lockDocument(row.documentId)) throw new MaintenanceError("CONFLICT");
        const prior = row.publicationLinkSubmissionId ? await tx.readPublicationSubmission(row.publicationLinkSubmissionId) : null;
        const correction = row.correctionRequestId ? await tx.readCorrection?.(caseId) : null;
        const priorUnavailable = Boolean(row.publicationLinkSubmissionId && !prior);
        if ((row.correctionRequestId || priorUnavailable) && !publishedVersionId) throw new MaintenanceError("CONFLICT");
        row.correctionWasPublished = Boolean(row.correctionWasPublished || row.publicationLinkVersionId
          || publicationWasApplied(prior) || priorUnavailable);
        if (publishedVersionId) {
          const proof = await tx.readPublicationProof(row.documentId, row.publishedVersionId);
          const source = await tx.readVersionText(publishedVersionId);
          if (proof.state !== "applicable" || proof.publishedVersionId !== publishedVersionId
            || !source || source.documentId !== row.documentId) throw new MaintenanceError("CONFLICT");
          if (row.correctionRequestId && proof.outcome === "UPDATED" && !correction?.publishedVersionId) {
            throw new MaintenanceError("CONFLICT");
          }
          row.publicationLinkVersionId = publishedVersionId;
          row.publicationLinkSubmissionId = null;
        } else {
          const submission = await tx.readPublicationSubmission(submissionId!);
          if (!submission || submission.documentId !== row.documentId
            || (submission.requestType !== "CONTENT" && submission.requestType !== "WITHDRAWAL")) throw new MaintenanceError("CONFLICT");
          row.publicationLinkVersionId = null;
          row.publicationLinkSubmissionId = submissionId;
        }
        row.publicationLinkReason = cleanReason;
        row.revision += 1;
        await tx.saveCase(row);
        await this.append(tx, row, actor.membershipId, "MESSAGE", "REVIEWER",
          publishedVersionId ? "Linked the published version." : "Linked the Publishing request.", new Date().toISOString(),
          await tx.supportsActivity?.() ? { kind: "PUBLICATION_LINK" } : undefined);
      });
  }

  listPublicationRequests(userId: string, organizationId: string, caseId: string): Promise<{
    items: Array<{
      submissionId: string;
      requestType: "CONTENT" | "WITHDRAWAL";
      status: "PENDING_REVIEW" | "APPROVED" | "REJECTED";
      publicationState: string;
      versionLabel: string | null;
      title: string;
      submittedAt: string;
    }>;
  }> {
    assertUuid(organizationId);
    assertUuid(caseId);
    return this.port.transaction(userId, organizationId, async (tx) => {
      const actor = await this.requireActor(tx, organizationId);
      const row = await this.readCaseRow(tx, caseId);
      if (!row) throw new MaintenanceError("DENIED");
      const access = await this.accessFor(tx, row);
      const view = projectCase(row, actor, access);
      if (!view || view.kind === "minimal" || view.kind === "reporter"
        || (!actorCanReviewCase(row, actor, access) && !access.isAdmin)) {
        throw new MaintenanceError("DENIED");
      }
      const items = tx.listPublicationRequests ? await tx.listPublicationRequests(caseId) : [];
      return { items };
    });
  }

  correctionTasks(userId: string, organizationId: string, documentId: string, takeRequestId?: string): Promise<{ items: CorrectionTask[] }> {
    assertUuid(organizationId);
    assertUuid(documentId);
    if (takeRequestId) assertUuid(takeRequestId);
    return this.port.transaction(userId, organizationId, async (tx) => {
      await this.requireActor(tx, organizationId);
      if (takeRequestId && !await tx.takeCorrection?.(documentId, takeRequestId)) throw new MaintenanceError("CONFLICT");
      return { items: await tx.listCorrectionTasks?.(documentId) ?? [] };
    });
  }

  withdrawCorrection(userId: string, organizationId: string, caseId: string, expectedRevision: number,
    reason: string, commandKey: string): Promise<CaseProjection> {
    const note = reason.trim();
    if (note.length < 1 || note.length > 2000) throw new MaintenanceError("INVALID");
    return this.withCommand(userId, organizationId, caseId, commandKey, ["withdraw-correction", String(expectedRevision), note],
      async (tx, actor, row) => {
        if (row.assigneeMembershipId !== actor.membershipId || !await this.canActorReview(tx, actor, row)) throw new MaintenanceError("DENIED");
        if (row.revision !== expectedRevision) throw new MaintenanceError("STALE");
        if (!row.correctionRequestId || row.reporterStatus === "Resolved" || !await tx.lockDocument(row.documentId)) {
          throw new MaintenanceError("CONFLICT");
        }
        const progress = await tx.readCorrection?.(caseId);
        if (!progress || !mayWithdrawCorrection(row, progress)) throw new MaintenanceError("CONFLICT");
        row.correctionRequestId = null;
        row.correctionOwnerId = null;
        row.revision += 1;
        await tx.saveCase(row);
        await this.append(tx, row, actor.membershipId, "MESSAGE", "REVIEWER",
          `Correction request withdrawn: ${note.slice(0, 1970)}`, new Date().toISOString());
      });
  }

  handoffToOwnerDepartment(userId: string, organizationId: string, caseId: string, expectedRevision: number,
    note: string, commandKey: string, selection?: DiscussionAnchor): Promise<CaseProjection & { handoffNotifiedCount?: number }> {
    const cleanNote = note.trim();
    if (cleanNote.length < 1 || cleanNote.length > 2000) throw new MaintenanceError("INVALID");
    const anchor = cleanDiscussionAnchor(selection);
    if (anchor && !anchor.page) throw new MaintenanceError("INVALID");
    let notifiedCount: number | undefined;
    return this.withCommand(userId, organizationId, caseId, commandKey,
      ["handoff", String(expectedRevision), cleanNote, ...(anchor ? [JSON.stringify(anchor)] : [])], async (tx, actor, row) => {
        if (row.assigneeMembershipId !== actor.membershipId || !(await this.canActorReview(tx, actor, row))) {
          throw new MaintenanceError("DENIED");
        }
        if (row.revision !== expectedRevision || row.reporterStatus === "Resolved") {
          throw new MaintenanceError("CONFLICT");
        }
        if (row.correctionRequestId || row.publicationLinkSubmissionId || row.publicationLinkVersionId) {
          if (!await tx.lockDocument(row.documentId)) throw new MaintenanceError("CONFLICT");
        }
        if (row.correctionRequestId) {
          const progress = await tx.readCorrection?.(caseId);
          if (!progress || !mayReplaceCorrection(progress)) throw new MaintenanceError("CONFLICT");
          row.correctionWasPublished = Boolean(row.correctionWasPublished || progress.publishedVersionId);
        }
        const prior = row.publicationLinkSubmissionId ? await tx.readPublicationSubmission(row.publicationLinkSubmissionId) : null;
        if (row.publicationLinkSubmissionId && (!prior || prior.status === "PENDING_REVIEW" || prior.publicationState === "PREPARING")) {
          throw new MaintenanceError("CONFLICT");
        }
        row.correctionWasPublished = Boolean(row.correctionWasPublished || row.publicationLinkVersionId || publicationWasApplied(prior));
        row.publicationLinkVersionId = null;
        row.publicationLinkSubmissionId = null;
        row.publicationLinkReason = null;
        const offset = anchor ? await this.verifyDiscussionAnchor(tx, row, anchor) : null;
        // The notice carries a locator. The recipient can read the passage from the authorized PDF.
        const locator = anchor ? `:v${anchor.versionId}:p${anchor.page}:o${offset ?? 0}:n${offset === null ? 0 : anchor.passage?.length ?? 0}` : "";
        const requestId = randomUUID();
        row.revision += 1;
        await this.append(tx, row, actor.membershipId, "MESSAGE", "REVIEWER",
          `Requested Owner Department update: ${cleanNote.slice(0, 1965)}`, new Date().toISOString(),
          { kind: "OWNER_HANDOFF", body: cleanNote, tracked: true, ...(anchor ? { anchor } : {}) }, requestId);
        row.correctionRequestId = requestId;
        row.correctionOwnerId = null;
        await tx.saveCase(row);
        if (tx.notifyOwnerDepartmentHandoff) {
          notifiedCount = await tx.notifyOwnerDepartmentHandoff(
            row.caseId,
            `${row.caseId}:r${row.revision}:c${requestId}${locator}`,
            formatOwnerDepartmentHandoffMessage(cleanNote),
          );
        }
      }).then((projection) => notifiedCount === undefined
      ? projection
      : { ...projection, handoffNotifiedCount: notifiedCount });
  }

  confirmPublication(userId: string, organizationId: string, caseId: string, expectedRevision: number,
    reporterExplanation: string, reviewerRationale: string, evidencePublishedVersionId: string, commandKey: string): Promise<CaseProjection> {
    const explanation = reporterExplanation.trim();
    const rationale = reviewerRationale.trim();
    if (explanation.length < 1 || explanation.length > 2000 || rationale.length < 1 || rationale.length > 2000) throw new MaintenanceError("INVALID");
    assertUuid(evidencePublishedVersionId);
    return this.withCommand(userId, organizationId, caseId, commandKey,
      ["confirm-publication", String(expectedRevision), explanation, rationale, evidencePublishedVersionId], async (tx, actor, row) => {
        if (row.assigneeMembershipId !== actor.membershipId || !(await this.canActorReview(tx, actor, row))) throw new MaintenanceError("DENIED");
        if (row.revision !== expectedRevision) throw new MaintenanceError("STALE");
        if (row.reporterStatus === "Resolved") throw new MaintenanceError("CONFLICT");
        // Holds Flow 2's document lock until the decision commits, so the proof cannot go stale.
        if (!(await tx.lockDocument(row.documentId))) throw new MaintenanceError("CONFLICT");
        const proof = await tx.readPublicationProof(row.documentId, row.publishedVersionId);
        const submission = row.publicationLinkSubmissionId ? await tx.readPublicationSubmission(row.publicationLinkSubmissionId) : null;
        const correction = row.correctionRequestId ? await tx.readCorrection?.(caseId) ?? null : null;
        if (!publicationEvidenceMatches(row, proof, submission, evidencePublishedVersionId, correction) || !proof.outcome) {
          throw new MaintenanceError("CONFLICT");
        }
        if (proof.outcome === "UPDATED" && tx.canReadPublicationVersion
            && !await tx.canReadPublicationVersion(evidencePublishedVersionId)) {
          throw new MaintenanceError("DENIED");
        }
        const isRoot = await tx.isRoot?.() ?? false;
        const canSelfApprove = await tx.canSelfApprove?.() ?? false;
        if (proof.outcome === "UPDATED" && proof.currentAuthorId === actor.membershipId && !isRoot && !canSelfApprove) {
          throw new MaintenanceError("DENIED");
        }
        const now = new Date().toISOString();
        row.reporterStatus = "Resolved";
        row.outcome = proof.outcome;
        row.publicationLinkVersionId = evidencePublishedVersionId;
        row.publicationLinkSubmissionId = null;
        row.publicationLinkReason ??= "Reviewer confirmed the applied publication.";
        row.reporterExplanation = explanation;
        row.reviewerRationale = rationale;
        row.resolvedAt = now;
        row.revision += 1;
        await tx.saveCase(row);
        await this.append(tx, row, actor.membershipId, "RESOLVED", "PUBLIC", explanation, now);
        await this.append(tx, row, actor.membershipId, "RESOLVED", "REVIEWER", rationale, now);
        await tx.recordResolutionAudit?.({
          actorMembershipId: actor.membershipId,
          caseId: row.caseId,
          documentId: row.documentId,
          publishedVersionId: row.publishedVersionId,
          outcome: proof.outcome,
          selfApproved: actor.membershipId === row.authorMembershipId
            || (proof.outcome === "UPDATED" && proof.currentAuthorId === actor.membershipId),
        });
        if (row.reporterMembershipId) await this.notify(tx, row, row.reporterMembershipId, `resolved:${row.caseId}`, "Your report was resolved.");
      });
  }

  decideNoChange(userId: string, organizationId: string, caseId: string, expectedRevision: number,
    reporterExplanation: string, reviewerRationale: string, commandKey: string): Promise<CaseProjection> {
    const explanation = reporterExplanation.trim();
    const rationale = reviewerRationale.trim();
    if (explanation.length < 1 || explanation.length > 2000 || rationale.length < 1 || rationale.length > 2000) throw new MaintenanceError("INVALID");
    return this.withCommand(userId, organizationId, caseId, commandKey,
      ["no-change", String(expectedRevision), explanation, rationale], async (tx, actor, row) => {
        if (row.assigneeMembershipId !== actor.membershipId || !(await this.canActorReview(tx, actor, row))) throw new MaintenanceError("DENIED");
        if (row.revision !== expectedRevision) throw new MaintenanceError("STALE");
        if (row.reporterStatus === "Resolved") throw new MaintenanceError("CONFLICT");
        if (row.correctionRequestId || row.correctionWasPublished) throw new MaintenanceError("CONFLICT");
        if (row.publicationLinkVersionId || row.publicationLinkSubmissionId) {
          if (!await tx.lockDocument(row.documentId)) throw new MaintenanceError("CONFLICT");
          const linked = row.publicationLinkSubmissionId ? await tx.readPublicationSubmission(row.publicationLinkSubmissionId) : null;
          if (row.publicationLinkVersionId || publicationBlocksNoChange(linked)) {
            throw new MaintenanceError("CONFLICT");
          }
        }
        const proof = await tx.readPublicationProof(row.documentId, row.publishedVersionId);
        if (proof.pinnedExpired) throw new MaintenanceError("EXPIRED");
        const now = new Date().toISOString();
        row.reporterStatus = "Resolved";
        row.outcome = "NO_CHANGE_NEEDED";
        row.reporterExplanation = explanation;
        row.reviewerRationale = rationale;
        row.resolvedAt = now;
        row.revision += 1;
        await tx.saveCase(row);
        await this.append(tx, row, actor.membershipId, "RESOLVED", "PUBLIC", explanation, now);
        await this.append(tx, row, actor.membershipId, "RESOLVED", "REVIEWER", rationale, now);
        await tx.recordResolutionAudit?.({
          actorMembershipId: actor.membershipId,
          caseId: row.caseId,
          documentId: row.documentId,
          publishedVersionId: row.publishedVersionId,
          outcome: "NO_CHANGE_NEEDED",
          selfApproved: actor.membershipId === row.authorMembershipId,
        });
        if (row.reporterMembershipId) await this.notify(tx, row, row.reporterMembershipId, `resolved:${row.caseId}`, "Your report was resolved.");
      });
  }

  listHistory(userId: string, organizationId: string, caseId: string, cursor: string | null): Promise<HistoryPage> {
    assertUuid(organizationId);
    assertUuid(caseId);
    const after = cursor === null || cursor === "" ? 0 : Number(cursor);
    if (!Number.isSafeInteger(after) || after < 0) throw new MaintenanceError("INVALID");
    return this.port.transaction(userId, organizationId, async (tx) => {
      const actor = await this.requireActor(tx, organizationId);
      const row = await this.readCaseRow(tx, caseId);
      const view = row ? await this.safeView(tx, actor, row) : null;
      if (!row || !view) throw new MaintenanceError("DENIED");
      if (view.kind === "minimal") return { items: [], nextCursor: null };
      const visible: CaseEventRecord[] = [];
      for (let from = after; visible.length < 21;) {
        const events = await tx.listEvents(caseId, from, 50);
        visible.push(...events.filter((event) => event.audience === "PUBLIC" || view.kind === "assigned"));
        if (events.length < 50) break;
        from = events[events.length - 1]!.sequence;
      }
      const page = visible.slice(0, 20);
      return {
        items: page.map((event) => ({
          sequence: event.sequence, eventType: event.eventType, occurredAt: event.occurredAt,
          message: /^Linked publication (?:request )?[a-f0-9-]{36}\.$/i.test(event.message) ? "Publication evidence linked." : event.message,
        })),
        nextCursor: visible.length > 20 ? String(page[page.length - 1]?.sequence ?? after) : null,
      };
    });
  }

  listActivity(userId: string, organizationId: string, caseId: string, feed: CaseActivityFeed, cursor: string | null,
    channel?: DiscussionAudience): Promise<{ items: Array<DiscussionItem | AuditItem>; nextCursor: string | null; recipient?: DiscussionRecipient }> {
    assertUuid(organizationId);
    assertUuid(caseId);
    if (channel && feed !== "discussion") throw new MaintenanceError("INVALID");
    const boundary = cursor === null ? (channel ? Number.MAX_SAFE_INTEGER : 0) : Number(cursor);
    if (!Number.isSafeInteger(boundary) || boundary < 0) throw new MaintenanceError("INVALID");
    return this.port.transaction(userId, organizationId, async (tx) => {
      const actor = await this.requireActor(tx, organizationId);
      const row = await this.readCaseRow(tx, caseId);
      const view = row ? await this.safeView(tx, actor, row) : null;
      if (!row || !view || !(await tx.supportsActivity?.())) throw new MaintenanceError("DENIED");
      if (view.kind === "minimal") return { items: [], nextCursor: null };
      const canReadReporter = await tx.canDiscuss?.(caseId, "REPORTER");
      const canReadReviewer = await tx.canDiscuss?.(caseId, "REVIEWER");
      if (feed === "discussion" && !canReadReporter && !canReadReviewer) throw new MaintenanceError("DENIED");
      if ((channel === "REVIEWER" && !canReadReviewer) || (channel === "REPORTER" && !canReadReporter)) {
        throw new MaintenanceError("DENIED");
      }
      let recipient: DiscussionRecipient | undefined;
      if (channel === "REPORTER") {
        const reporting = view.kind === "reporter";
        const member = reporting ? row.assigneeMembershipId : row.reporterMembershipId;
        recipient = { role: reporting ? "Assigned reviewer" : "Reporter", assigned: member !== null,
          displayName: member ? await tx.discussionRecipientName?.(member) ?? null : null };
      }

      const items: Array<DiscussionItem | AuditItem> = [];
      for (let from = boundary; items.length < 21;) {
        const events = await tx.listEvents(caseId, from, 50, true, Boolean(channel));
        for (const event of events) {
          if (event.audience !== "PUBLIC" && view.kind !== "assigned") continue;
          const author = event.actorMembershipId === row.reporterMembershipId && event.actorMembershipId ? "Reporter" : "Reviewer";
          const base = { sequence: event.sequence, occurredAt: event.occurredAt };
          if (feed === "discussion") {
            const details = event.details;
            const message = { ...base, author, mine: event.actorMembershipId === actor.membershipId } as const;
            if (details?.kind === "COMMENT" && (!channel || channel === details.audience)
              && (details.audience === "REPORTER" ? canReadReporter : canReadReviewer)) {
              items.push({ ...message, audience: details.audience, message: details.body, ...(details.anchor ? { anchor: details.anchor } : {}) });
            } else if (details?.kind === "OWNER_HANDOFF" && canReadReviewer && channel !== "REPORTER") {
              items.push({ ...message, audience: "OWNER_DEPARTMENT", message: details.body, ...(details.anchor ? { anchor: details.anchor } : {}) });
            } else if (!details && event.eventType === "MESSAGE" && event.audience === "PUBLIC" && canReadReporter && channel !== "REVIEWER") {
              items.push({ ...message, audience: "REPORTER", message: event.message });
            }
          } else {
            const message = auditLabel(event);
            if (message) items.push({ ...base, message, actor: event.actorMembershipId ? author : "System" });
          }
        }
        if (events.length < 50) break;
        from = events[events.length - 1]!.sequence;
      }
      const page = items.slice(0, 20);
      const nextCursor = items.length > 20 ? String(page.at(-1)!.sequence) : null;
      return { items: channel ? page.reverse() : page, nextCursor, ...(recipient ? { recipient } : {}) };
    });
  }

  startAnalysis(userId: string, organizationId: string, caseId: string, versionIds: string[], commandKey: string): Promise<AnalysisRun> {
    if (versionIds.length < 1 || versionIds.length > 4 || new Set(versionIds).size !== versionIds.length) {
      throw new MaintenanceError("INVALID");
    }
    for (const versionId of versionIds) assertUuid(versionId);
    if (!this.isAnalysisAvailable(organizationId)) throw new MaintenanceError("UNAVAILABLE");
    return this.withCommand(userId, organizationId, caseId, commandKey, ["analyze", ...versionIds], async (tx, actor, row) => {
      if (row.assigneeMembershipId !== actor.membershipId || !(await this.canActorReview(tx, actor, row))) throw new MaintenanceError("DENIED");
      if (row.reporterStatus === "Resolved") throw new MaintenanceError("CONFLICT");
      await tx.expireStaleAnalysis(row.caseId);
      if (await tx.activeAnalysis(row.caseId)) throw new MaintenanceError("CONFLICT");
      const sourceLimit = this.adapter?.sourceTextLimit ?? maintenanceSourceTextLimit;
      for (const versionId of versionIds) {
        const source = await this.readComparable(tx, versionId);
        if (!source || source.documentId !== row.documentId || source.text === null) throw new MaintenanceError("DENIED");
        if (!source.text.trim() || source.text.length > sourceLimit) throw new MaintenanceError("INVALID");
      }
      const prior = await tx.latestAnalysis(row.caseId);
      await tx.queueAnalysis(row.caseId, {
        runId: randomUUID(), versionIds, startedByMembershipId: actor.membershipId, attempt: (prior?.attempt ?? 0) + 1,
      });
    }, undefined, { lockForUpdate: false }).then(() => this.port.transaction(userId, organizationId, async (tx) => {
      const actor = await this.requireActor(tx, organizationId);
      const latest = await this.visibleRun(tx, actor, await this.readCaseRow(tx, caseId), await tx.latestAnalysis(caseId));
      if (!latest) throw new MaintenanceError("DENIED");
      return latest;
    })).then((latest) => {
      if (this.options.asyncAnalysisWorker && latest.state === "queued") {
        this.scheduleAnalysis(userId, organizationId, caseId, latest.runId);
      }
      return latest;
    });
  }

  async readAnalysis(userId: string, organizationId: string, caseId: string): Promise<AnalysisRun> {
    assertUuid(organizationId);
    assertUuid(caseId);
    const { current, actorMembershipId } = await this.port.transaction(userId, organizationId, async (tx) => {
      const actor = await this.requireActor(tx, organizationId);
      const row = await this.readCaseRow(tx, caseId);
      if (!row || row.assigneeMembershipId !== actor.membershipId || !(await this.canActorReview(tx, actor, row))) {
        throw new MaintenanceError("DENIED");
      }
      await tx.expireStaleAnalysis(caseId);
      const latest = await tx.latestAnalysis(caseId);
      if (!latest?.findings.length) return { current: latest, actorMembershipId: actor.membershipId };
      // Stored findings derive from their sources; losing any source withholds them.
      for (const versionId of latest.versionIds) {
        const source = await this.readComparable(tx, versionId);
        if (!source || source.documentId !== row.documentId || source.text === null) {
          return { current: { ...latest, findings: [] }, actorMembershipId: actor.membershipId };
        }
      }
      return { current: latest, actorMembershipId: actor.membershipId };
    });
    if (!current) throw new MaintenanceError("DENIED");
    if (current.state !== "queued" || !this.isAnalysisAvailable(organizationId)) return current;
    if (this.options.asyncAnalysisWorker) {
      if (current.startedByMembershipId === actorMembershipId) {
        this.scheduleAnalysis(userId, organizationId, caseId, current.runId);
      }
      return current;
    }
    return this.advanceAnalysis(userId, organizationId, caseId);
  }

  /** Findings derive from their sources: the caller needs active review authority and every source, or they are withheld. */
  private async visibleRun(tx: MaintenanceTx, actor: ActorRecord, row: CaseRecord | null, run: AnalysisRun | null): Promise<AnalysisRun | null> {
    if (!run?.findings.length) return run;
    if (!row || !(await this.canActorReview(tx, actor, row))) return { ...run, findings: [] };
    for (const versionId of run.versionIds) {
      const source = await this.readComparable(tx, versionId);
      if (!source || source.documentId !== row.documentId || source.text === null) return { ...run, findings: [] };
    }
    return run;
  }

  private async advanceAnalysis(userId: string, organizationId: string, caseId: string): Promise<AnalysisRun> {
    const sourceLimit = this.adapter?.sourceTextLimit ?? maintenanceSourceTextLimit;
    const { run: prepared, sources, context, claimed = false } = await this.port.transaction(userId, organizationId, async (tx) => {
      const actor = await this.requireActor(tx, organizationId);
      const row = await this.readCaseRow(tx, caseId);
      if (!row || row.assigneeMembershipId !== actor.membershipId) throw new MaintenanceError("DENIED");
      const latest = await tx.latestAnalysis(caseId);
      // Another poll may have finished the run meanwhile; return it with the same visibility gate as a read.
      if (!latest || latest.state !== "queued") return { run: await this.visibleRun(tx, actor, row, latest) };
      if (latest.startedByMembershipId !== actor.membershipId || !(await this.canActorReview(tx, actor, row))) {
        await tx.failActiveAnalysis(caseId);
        return { run: await tx.latestAnalysis(caseId) };
      }
      const isRoot = await tx.isRoot?.() ?? false;
      const versions = await tx.listDocumentVersions(row.documentId, row.publishedVersionId);
      const labels = new Map(versions.map((v) => [v.publishedVersionId, v.versionLabel ?? null]));
      const sources: NonNullable<Parameters<AnalysisAdapter>[0]["sources"]> = [];
      for (const versionId of latest.versionIds) {
        const source = await this.readComparable(tx, versionId);
        if (!source || source.documentId !== row.documentId || typeof source.text !== "string"
          || !source.text.trim() || source.text.length > sourceLimit) {
          await tx.failActiveAnalysis(caseId);
          return { run: await tx.latestAnalysis(caseId) };
        }
        if (isRoot) await tx.recordRootDocumentView?.(versionId);
        sources.push({ versionId, versionLabel: labels.get(versionId) ?? null, text: source.text });
      }
      const run = await tx.claimAnalysis(caseId, randomUUID());
      return {
        run,
        sources,
        context: {
          reportedDescription: row.description,
          anchorPage: row.anchorPage,
          anchorPassage: row.anchorPassage,
        },
        claimed: run !== null,
      };
    });
    if (!claimed || !prepared || prepared.state !== "running" || !prepared.fence || !this.adapter) {
      return prepared ?? { runId: "", state: "failed", findings: [], versionIds: [], startedByMembershipId: "", fence: null, attempt: 0 };
    }
    const fence = prepared.fence;
    let result: { findings: AnalysisFinding[] } | null = null;
    // Provider usage is kept even when the findings are rejected or the run is later fenced out.
    let usageEvents: ProviderUsageEvent[] = [];
    try {
      const response = await this.adapter({
        contractVersion: 1,
        requestId: prepared.runId,
        caseId,
        versionIds: prepared.versionIds,
        reportedDescription: context?.reportedDescription,
        anchorPage: context?.anchorPage ?? null,
        anchorPassage: context?.anchorPassage ?? null,
        sources,
      });
      const valid = response.contractVersion === 1 && response.state === "succeeded"
        && response.findings.length >= 1 && response.findings.length <= 4
        && response.findings.every((item) => prepared.versionIds.includes(item.versionId)
          && item.summary.trim().length > 0 && item.summary.length <= 350
          && (item.quote === undefined || (item.quote.trim().length > 0 && [...item.quote].length <= 240)));
      usageEvents = response.usageEvents;
      result = valid
        ? {
          findings: response.findings.map((item) => ({
            versionId: item.versionId,
            summary: item.summary,
            ...(item.quote !== undefined ? { quote: item.quote } : {}),
          })),
        }
        : null;
    } catch (error) {
      if (error instanceof AnalysisRejectedError) usageEvents = error.usageEvents;
      result = null;
    }
    return this.port.transaction(userId, organizationId, async (tx) => {
      const actor = await this.requireActor(tx, organizationId);
      const row = await this.readCaseRow(tx, caseId);
      const latest = await tx.latestAnalysis(caseId);
      if (!latest) throw new MaintenanceError("DENIED");
      if (usageEvents.length && tx.recordAiUsageEvents && !await tx.recordAiUsageEvents(prepared.runId, usageEvents)) {
        this.onUsageFailure?.(new Error("Maintenance analysis usage was not recorded"));
      }
      if (latest.state !== "running" || latest.fence !== fence) return (await this.visibleRun(tx, actor, row, latest))!;
      let sourcesReady = Boolean(row);
      for (const versionId of prepared.versionIds) {
        if (!sourcesReady) break;
        const source = await this.readComparable(tx, versionId);
        if (!source || !row || source.documentId !== row.documentId || source.text === null) sourcesReady = false;
      }
      const stillAssigned = Boolean(row && row.assigneeMembershipId === actor.membershipId && row.assigneeMembershipId === prepared.startedByMembershipId
        && await this.canActorReview(tx, actor, row));
      await tx.commitAnalysis(caseId, fence, result && sourcesReady && stillAssigned ? "succeeded" : "failed", result && sourcesReady && stillAssigned ? result.findings : []);
      const saved = await tx.latestAnalysis(caseId);
      if (!saved) throw new MaintenanceError("DENIED");
      return saved;
    });
  }

  cancelAnalysis(userId: string, organizationId: string, caseId: string, commandKey: string): Promise<AnalysisRun> {
    return this.withCommand(userId, organizationId, caseId, commandKey, ["cancel-analysis"], async (tx, actor, row) => {
      if (row.assigneeMembershipId !== actor.membershipId) throw new MaintenanceError("DENIED");
      await tx.cancelActiveAnalysis(row.caseId);
    }, undefined, { lockForUpdate: false }).then(() => this.port.transaction(userId, organizationId, async (tx) => {
      const actor = await this.requireActor(tx, organizationId);
      const latest = await this.visibleRun(tx, actor, await this.readCaseRow(tx, caseId), await tx.latestAnalysis(caseId));
      if (!latest) throw new MaintenanceError("DENIED");
      return latest;
    }));
  }

  listRelated(userId: string, organizationId: string, caseId: string): Promise<RelatedCaseItem[]> {
    assertUuid(organizationId);
    assertUuid(caseId);
    return this.port.transaction(userId, organizationId, async (tx) => {
      const actor = await this.requireActor(tx, organizationId);
      const source = await this.readCaseRow(tx, caseId);
      if (!source) throw new MaintenanceError("DENIED");
      const sourceAccess = await this.accessFor(tx, source);
      if (!this.canTriageOrReview(source, actor, sourceAccess)) throw new MaintenanceError("DENIED");
      const records: CaseLinkRecord[] = tx.listLinkRecords
        ? (await tx.listLinkRecords(caseId)).filter((item) => item.state === "ACTIVE")
        : (await tx.listLinks(caseId)).map((relatedCaseId) => ({
          relatedCaseId, linkOrigin: "MANUAL" as const, state: "ACTIVE" as const, similarityScore: null,
        }));
      if (records.length === 0) return [];
      const linkedIds = records.map((item) => item.relatedCaseId);
      const rows = tx.listCasesByIds ? await tx.listCasesByIds(linkedIds) : await tx.listCases();
      const byId = new Map(rows.map((item) => [item.caseId, item]));
      const matched = records.map((link) => ({ link, row: byId.get(link.relatedCaseId) }))
        .filter((entry): entry is { link: CaseLinkRecord; row: CaseRecord } => Boolean(entry.row));
      const signals = tx.batchCaseSignals ? await tx.batchCaseSignals(matched.map((m) => m.row), actor.membershipId) : null;
      const visible: RelatedCaseItem[] = [];
      for (const { link, row: related } of matched) {
        const access: CaseAccess = signals
          ? {
            hasGrant: signals.reviewableVersions.has(related.publishedVersionId),
            isAdmin: sourceAccess.isAdmin,
            isRoot: sourceAccess.isRoot,
            canSelfApprove: sourceAccess.canSelfApprove,
            canReadDocument: signals.readableDocs.has(related.documentId),
          }
          : await this.accessFor(tx, related);
        if (!this.canTriageOrReview(related, actor, access)) continue;
        const view = projectCase(related, actor, access);
        if (!view || view.kind === "reporter" || view.kind === "minimal") continue;
        visible.push({
          caseId: view.caseId,
          reporterStatus: view.reporterStatus,
          title: view.title,
          linkOrigin: link.linkOrigin,
          similarityScore: link.similarityScore,
        });
      }
      return visible;
    });
  }

  linkRelated(userId: string, organizationId: string, caseId: string, relatedCaseId: string, commandKey: string): Promise<CaseProjection> {
    assertUuid(relatedCaseId);
    if (caseId === relatedCaseId) throw new MaintenanceError("INVALID");
    return this.withCommand(userId, organizationId, caseId, commandKey, ["link", relatedCaseId], async (tx, actor, row) => {
      const related = await this.readCaseRow(tx, relatedCaseId);
      if (!related) throw new MaintenanceError("DENIED");
      const leftAccess = await this.accessFor(tx, row);
      const rightAccess = await this.accessFor(tx, related);
      if (!this.canTriageOrReview(row, actor, leftAccess) || !this.canTriageOrReview(related, actor, rightAccess)) {
        throw new MaintenanceError("DENIED");
      }
      const before = { left: row.reporterStatus, right: related.reporterStatus, outcome: row.outcome };
      await tx.saveLink(row.caseId, related.caseId, actor.membershipId);
      const now = new Date().toISOString();
      await this.append(tx, row, actor.membershipId, "LINK_UPDATED", "REVIEWER", `Linked case ${related.caseId}.`, now);
      await this.append(tx, related, actor.membershipId, "LINK_UPDATED", "REVIEWER", `Linked case ${row.caseId}.`, now);
      if (row.reporterStatus !== before.left || related.reporterStatus !== before.right || row.outcome !== before.outcome) {
        throw new MaintenanceError("CONFLICT");
      }
    }, (tx) => tx.lockCasePair(caseId, relatedCaseId), { lockForUpdate: false });
  }

  confirmRelatedLink(userId: string, organizationId: string, caseId: string, relatedCaseId: string, commandKey: string): Promise<CaseProjection> {
    assertUuid(relatedCaseId);
    if (caseId === relatedCaseId) throw new MaintenanceError("INVALID");
    return this.withCommand(userId, organizationId, caseId, commandKey, ["confirm-link", relatedCaseId], async (tx, actor, row) => {
      const related = await this.readCaseRow(tx, relatedCaseId);
      if (!related) throw new MaintenanceError("DENIED");
      const leftAccess = await this.accessFor(tx, row);
      const rightAccess = await this.accessFor(tx, related);
      if (!this.canTriageOrReview(row, actor, leftAccess) || !this.canTriageOrReview(related, actor, rightAccess)) {
        throw new MaintenanceError("DENIED");
      }
      if (tx.confirmLink) await tx.confirmLink(row.caseId, related.caseId, actor.membershipId);
      else await tx.saveLink(row.caseId, related.caseId, actor.membershipId);
      const now = new Date().toISOString();
      await this.append(tx, row, actor.membershipId, "LINK_UPDATED", "REVIEWER", `Confirmed suggested link to case ${related.caseId}.`, now);
      await this.append(tx, related, actor.membershipId, "LINK_UPDATED", "REVIEWER", `Confirmed suggested link to case ${row.caseId}.`, now);
    }, (tx) => tx.lockCasePair(caseId, relatedCaseId), { lockForUpdate: false });
  }

  dismissRelatedLink(userId: string, organizationId: string, caseId: string, relatedCaseId: string, commandKey: string): Promise<CaseProjection> {
    assertUuid(relatedCaseId);
    if (caseId === relatedCaseId) throw new MaintenanceError("INVALID");
    return this.withCommand(userId, organizationId, caseId, commandKey, ["dismiss-link", relatedCaseId], async (tx, actor, row) => {
      const related = await this.readCaseRow(tx, relatedCaseId);
      if (!related) throw new MaintenanceError("DENIED");
      const leftAccess = await this.accessFor(tx, row);
      const rightAccess = await this.accessFor(tx, related);
      if (!this.canTriageOrReview(row, actor, leftAccess) || !this.canTriageOrReview(related, actor, rightAccess)) {
        throw new MaintenanceError("DENIED");
      }
      if (tx.dismissLink) await tx.dismissLink(row.caseId, related.caseId, actor.membershipId);
      const now = new Date().toISOString();
      await this.append(tx, row, actor.membershipId, "LINK_UPDATED", "REVIEWER", `Dismissed suggested link to case ${related.caseId}.`, now);
      await this.append(tx, related, actor.membershipId, "LINK_UPDATED", "REVIEWER", `Dismissed suggested link to case ${row.caseId}.`, now);
    }, (tx) => tx.lockCasePair(caseId, relatedCaseId), { lockForUpdate: false });
  }

  async listRelatedSuggestions(userId: string, organizationId: string, caseId: string): Promise<{
    suggestions: SuggestedCaseItem[];
    linkableCases: LinkableCaseItem[];
  }> {
    assertUuid(organizationId);
    assertUuid(caseId);
    const prepared = await this.port.transaction(userId, organizationId, async (tx) => {
      const actor = await this.requireActor(tx, organizationId);
      const source = await this.readCaseRow(tx, caseId);
      if (!source) throw new MaintenanceError("DENIED");
      const sourceAccess = await this.accessFor(tx, source);
      if (!this.canTriageOrReview(source, actor, sourceAccess)) throw new MaintenanceError("DENIED");
      const sourceCanReview = actorCanReviewCase(source, actor, sourceAccess);
      const existingRecords: CaseLinkRecord[] = tx.listLinkRecords
        ? await tx.listLinkRecords(caseId)
        : (await tx.listLinks(caseId)).map((relatedCaseId) => ({
          relatedCaseId, linkOrigin: "MANUAL" as const, state: "ACTIVE" as const, similarityScore: null,
        }));
      const activeIds = new Set(existingRecords.filter((item) => item.state === "ACTIVE").map((item) => item.relatedCaseId));
      const suppressedIds = new Set(existingRecords.map((item) => item.relatedCaseId));

      const rawCandidates = tx.listCandidateCases
        ? await tx.listCandidateCases(source.documentId, 200)
        : await tx.listCases();
      const candidates = rawCandidates.filter((item) => item.caseId !== source.caseId);
      const signals = tx.batchCaseSignals ? await tx.batchCaseSignals(candidates, actor.membershipId) : null;
      const sourceInput: SimilarityCaseInput = {
        caseId: source.caseId,
        documentId: source.documentId,
        title: source.title,
        description: source.description,
        anchorPage: source.anchorPage,
        anchorPassage: source.anchorPassage,
      };
      const deterministic: SuggestedCaseItem[] = [];
      const aiCandidates: Array<{ input: SimilarityCaseInput; meta: { reporterStatus: CaseRecord["reporterStatus"]; title: string | null; documentId: string; sameDocument: boolean } }> = [];
      const linkableCases: LinkableCaseItem[] = [];

      for (const candidate of candidates) {
        const candAccess: CaseAccess = signals
          ? {
            hasGrant: signals.reviewableVersions.has(candidate.publishedVersionId),
            isAdmin: sourceAccess.isAdmin,
            isRoot: sourceAccess.isRoot,
            canSelfApprove: sourceAccess.canSelfApprove,
            canReadDocument: signals.readableDocs.has(candidate.documentId),
          }
          : await this.accessFor(tx, candidate);
        if (!this.canTriageOrReview(candidate, actor, candAccess)) continue;
        const view = projectCase(candidate, actor, candAccess);
        if (!view || view.kind === "reporter" || view.kind === "minimal") continue;
        const sameDocument = candidate.documentId === source.documentId;
        if (!activeIds.has(candidate.caseId)) {
          linkableCases.push({
            caseId: view.caseId,
            reporterStatus: view.reporterStatus,
            title: view.title,
            sameDocument,
          });
        }
        if (candidate.reporterStatus === "Resolved" || suppressedIds.has(candidate.caseId)) continue;
        const candInput: SimilarityCaseInput = {
          caseId: candidate.caseId,
          documentId: candidate.documentId,
          title: candidate.title,
          description: candidate.description,
          anchorPage: candidate.anchorPage,
          anchorPassage: candidate.anchorPassage,
        };
        const scored = scoreDeterministicSimilarity(sourceInput, candInput);
        if (scored) {
          deterministic.push({
            caseId: view.caseId,
            reporterStatus: view.reporterStatus,
            title: view.title,
            documentId: view.kind === "assigned" ? view.documentId : (view.documentId ?? null),
            sameDocument,
            score: scored.score,
            reason: scored.reason,
            source: "DETERMINISTIC",
          });
        }
        if (sourceCanReview && actorCanReviewCase(candidate, actor, candAccess)) {
          aiCandidates.push({
            input: candInput,
            meta: {
              reporterStatus: view.reporterStatus,
              title: view.title,
              documentId: candidate.documentId,
              sameDocument,
            },
          });
        }
      }

      linkableCases.sort((a, b) => Number(b.sameDocument) - Number(a.sameDocument));
      aiCandidates.sort((a, b) => Number(b.meta.sameDocument) - Number(a.meta.sameDocument));
      return {
        sourceInput,
        sourceCanReview,
        deterministic,
        aiCandidates: aiCandidates.slice(0, 25),
        linkableCases: linkableCases.slice(0, 50),
      };
    });

    const merged = new Map<string, SuggestedCaseItem>(
      prepared.deterministic.map((item) => [item.caseId, item]),
    );
    const similarityAdapter = this.options.similarityAdapter;
    const ranAi = Boolean(
      similarityAdapter && prepared.sourceCanReview && prepared.aiCandidates.length > 0
      && (!this.options.reviewerAiOrganizations || this.options.reviewerAiOrganizations.has(organizationId.toLowerCase())),
    );
    let aiRequestId: string | null = null;
    let aiUsageEvents: ProviderUsageEvent[] = [];
    if (ranAi && similarityAdapter) {
      aiRequestId = randomUUID();
      try {
        const aiResult = await similarityAdapter({
          requestId: aiRequestId,
          sourceCase: prepared.sourceInput,
          candidates: prepared.aiCandidates.map((item) => item.input),
        });
        aiUsageEvents = aiResult.usageEvents;
        const byId = new Map(prepared.aiCandidates.map((item) => [item.input.caseId.toLowerCase(), item.meta]));
        for (const suggestion of aiResult.suggestions) {
          const meta = byId.get(suggestion.caseId.toLowerCase());
          if (!meta) continue;
          const prior = merged.get(suggestion.caseId);
          if (!prior || suggestion.score >= prior.score) {
            merged.set(suggestion.caseId, {
              caseId: suggestion.caseId,
              reporterStatus: meta.reporterStatus,
              title: meta.title,
              documentId: meta.documentId,
              sameDocument: meta.sameDocument,
              score: suggestion.score,
              reason: suggestion.reason,
              source: "AI",
            });
          }
        }
      } catch {
        // Record incomplete usage so failed/rejected provider calls are never dropped from usage accounting.
        aiUsageEvents = [incompleteUsageMarker(aiRequestId, "MAINTENANCE_SIMILARITY")];
      }
    }

    if (!ranAi) {
      const suggestions = [...merged.values()]
        .sort((a, b) => b.score - a.score || Number(b.sameDocument) - Number(a.sameDocument))
        .slice(0, 10);
      return { suggestions, linkableCases: prepared.linkableCases };
    }

    // Record AI usage independently so a usage-store failure cannot abort authorization re-checks
    // and an access revocation cannot roll back provider cost accounting.
    if (aiRequestId && aiUsageEvents.length > 0) {
      const usageScopeId = aiRequestId;
      await this.port.transaction(userId, organizationId, async (tx) => {
        if (tx.recordAiUsageEvents && !await tx.recordAiUsageEvents(usageScopeId, aiUsageEvents)) {
          this.onUsageFailure?.(new Error("Maintenance similarity usage was not recorded"));
        }
      }).catch((error) => this.onUsageFailure?.(error));
    }

    // Re-authorize the caller, source case, and every returned candidate after the AI wait (fail closed on revocation).
    return this.port.transaction(userId, organizationId, async (tx) => {
      const actor = await this.requireActor(tx, organizationId);
      const source = await this.readCaseRow(tx, caseId);
      if (!source) throw new MaintenanceError("DENIED");
      const sourceAccess = await this.accessFor(tx, source);
      if (!this.canTriageOrReview(source, actor, sourceAccess)) throw new MaintenanceError("DENIED");
      const existingRecords: CaseLinkRecord[] = tx.listLinkRecords
        ? await tx.listLinkRecords(caseId)
        : (await tx.listLinks(caseId)).map((relatedCaseId) => ({
          relatedCaseId, linkOrigin: "MANUAL" as const, state: "ACTIVE" as const, similarityScore: null,
        }));
      const activeIds = new Set(existingRecords.filter((item) => item.state === "ACTIVE").map((item) => item.relatedCaseId));
      const suppressedIds = new Set(existingRecords.map((item) => item.relatedCaseId));
      const candidateIds = [...new Set([
        ...merged.keys(),
        ...prepared.linkableCases.map((item) => item.caseId),
      ])];
      const rows = candidateIds.length === 0 ? []
        : tx.listCasesByIds ? await tx.listCasesByIds(candidateIds) : await tx.listCases();
      const rowById = new Map(rows.map((item) => [item.caseId, item]));
      const presentRows = candidateIds.map((id) => rowById.get(id)).filter((item): item is CaseRecord => Boolean(item));
      const signals = tx.batchCaseSignals ? await tx.batchCaseSignals(presentRows, actor.membershipId) : null;
      const authorizedViews = new Map<string, {
        row: CaseRecord;
        reporterStatus: CaseRecord["reporterStatus"];
        title: string | null;
        documentId: string | null;
        sameDocument: boolean;
      }>();
      for (const candidate of presentRows) {
        if (candidate.caseId === source.caseId) continue;
        const candAccess: CaseAccess = signals
          ? {
            hasGrant: signals.reviewableVersions.has(candidate.publishedVersionId),
            isAdmin: sourceAccess.isAdmin,
            isRoot: sourceAccess.isRoot,
            canSelfApprove: sourceAccess.canSelfApprove,
            canReadDocument: signals.readableDocs.has(candidate.documentId),
          }
          : await this.accessFor(tx, candidate);
        if (!this.canTriageOrReview(candidate, actor, candAccess)) continue;
        const view = projectCase(candidate, actor, candAccess);
        if (!view || view.kind === "reporter" || view.kind === "minimal") continue;
        authorizedViews.set(candidate.caseId, {
          row: candidate,
          reporterStatus: view.reporterStatus,
          title: view.title,
          documentId: view.kind === "assigned" ? view.documentId : (view.documentId ?? null),
          sameDocument: candidate.documentId === source.documentId,
        });
      }
      const suggestions: SuggestedCaseItem[] = [];
      for (const item of merged.values()) {
        if (suppressedIds.has(item.caseId)) continue;
        const current = authorizedViews.get(item.caseId);
        if (!current || current.row.reporterStatus === "Resolved") continue;
        suggestions.push({
          ...item,
          reporterStatus: current.reporterStatus,
          title: current.title,
          documentId: current.documentId,
          sameDocument: current.sameDocument,
        });
      }
      suggestions.sort((a, b) => b.score - a.score || Number(b.sameDocument) - Number(a.sameDocument));
      const linkableCases: LinkableCaseItem[] = [];
      for (const item of prepared.linkableCases) {
        if (activeIds.has(item.caseId)) continue;
        const current = authorizedViews.get(item.caseId);
        if (!current) continue;
        linkableCases.push({
          caseId: item.caseId,
          reporterStatus: current.reporterStatus,
          title: current.title,
          sameDocument: current.sameDocument,
        });
      }
      return { suggestions: suggestions.slice(0, 10), linkableCases };
    });
  }

  compareCase(userId: string, organizationId: string, caseId: string, fromVersionId: string, toVersionId: string): Promise<
    | { unavailable: true; fromVersionId: string; toVersionId: string; reason?: "NO_TEXT" | "TOO_LARGE" }
    | { unavailable: false; fromVersionId: string; toVersionId: string; rows: DiffRow[] }
  > {
    assertUuid(organizationId);
    assertUuid(caseId);
    assertUuid(fromVersionId);
    assertUuid(toVersionId);
    return this.port.transaction(userId, organizationId, async (tx) => {
      const actor = await this.requireActor(tx, organizationId);
      const row = await this.readCaseRow(tx, caseId);
      if (!row) throw new MaintenanceError("DENIED");
      const access = await this.accessFor(tx, row);
      const view = projectCase(row, actor, access);
      // Sources need active review authority (grant, Root, or self-approval on own version); IAM admin alone reads metadata only.
      if (!view || view.kind === "minimal" || view.kind === "reporter" || !actorCanReviewCase(row, actor, access)) {
        throw new MaintenanceError("DENIED");
      }
      const from = await this.readComparable(tx, fromVersionId);
      const to = await this.readComparable(tx, toVersionId);
      if (!from || !to || from.documentId !== row.documentId || to.documentId !== row.documentId) {
        return { unavailable: true as const, fromVersionId, toVersionId };
      }
      const fromLimit = from.isPdf ? 200_000 : 20_000;
      const toLimit = to.isPdf ? 200_000 : 20_000;
      if (from.text === null || to.text === null) {
        const reason = from.reason === "TOO_LARGE" || to.reason === "TOO_LARGE"
          ? "TOO_LARGE" as const
          : from.reason ?? to.reason;
        return { unavailable: true as const, fromVersionId, toVersionId, ...(reason ? { reason } : {}) };
      }
      if (from.text.length > fromLimit || to.text.length > toLimit) {
        return { unavailable: true as const, fromVersionId, toVersionId, reason: "TOO_LARGE" as const };
      }
      const rows = compareLines(from.text, to.text, { ignoreTrailingPadding: Boolean(from.isPdf && to.isPdf) });
      if (!rows) {
        return { unavailable: true as const, fromVersionId, toVersionId, reason: "TOO_LARGE" as const };
      }
      if (access.isRoot) {
        await tx.recordRootDocumentView?.(fromVersionId);
        if (toVersionId !== fromVersionId) await tx.recordRootDocumentView?.(toVersionId);
      }
      return { unavailable: false as const, fromVersionId, toVersionId, rows };
    });
  }

  readOriginal(userId: string, organizationId: string, caseId: string, publishedVersionId: string): Promise<
    | { unavailable: true; publishedVersionId: string }
    | { unavailable: false; publishedVersionId: string; text: string }
    | { unavailable: false; publishedVersionId: string; mimeType: "application/pdf"; pdfBase64: string }
  > {
    assertUuid(organizationId);
    assertUuid(caseId);
    assertUuid(publishedVersionId);
    return this.port.transaction(userId, organizationId, async (tx) => {
      const actor = await this.requireActor(tx, organizationId);
      const row = await this.readCaseRow(tx, caseId);
      if (!row) throw new MaintenanceError("DENIED");
      const access = await this.accessFor(tx, row);
      const view = projectCase(row, actor, access);
      // Sources need active review authority (grant, Root, or self-approval on own version); IAM admin alone reads metadata only.
      if (!view || view.kind === "minimal" || view.kind === "reporter" || !actorCanReviewCase(row, actor, access)) {
        throw new MaintenanceError("DENIED");
      }
      const source: { documentId: string; text: string | null; mimeType?: string; pdfBase64?: string | null } | null = tx.readVersionOriginal
        ? await tx.readVersionOriginal(publishedVersionId)
        : await tx.readVersionText(publishedVersionId);
      if (!source || source.documentId !== row.documentId) {
        return { unavailable: true as const, publishedVersionId };
      }
      if (source.mimeType === "application/pdf" && typeof source.pdfBase64 === "string" && source.pdfBase64.length > 0) {
        if (access.isRoot) await tx.recordRootDocumentView?.(publishedVersionId);
        return { unavailable: false as const, publishedVersionId, mimeType: "application/pdf" as const, pdfBase64: source.pdfBase64 };
      }
      if (source.text === null || source.text.length > 20_000) {
        return { unavailable: true as const, publishedVersionId };
      }
      if (access.isRoot) await tx.recordRootDocumentView?.(publishedVersionId);
      return { unavailable: false as const, publishedVersionId, text: source.text };
    });
  }

  listVersions(userId: string, organizationId: string, caseId: string): Promise<{
    items: MaintenanceVersionItem[];
    currentPublishedVersionId: string | null;
  }> {
    assertUuid(organizationId);
    assertUuid(caseId);
    return this.port.transaction(userId, organizationId, async (tx) => {
      const actor = await this.requireActor(tx, organizationId);
      const row = await this.readCaseRow(tx, caseId);
      if (!row) throw new MaintenanceError("DENIED");
      const access = await this.accessFor(tx, row);
      const view = projectCase(row, actor, access);
      if (!view || view.kind === "minimal" || view.kind === "reporter"
        || (!actorCanReviewCase(row, actor, access) && !access.isAdmin)) {
        throw new MaintenanceError("DENIED");
      }
      const raw = await tx.listDocumentVersions(row.documentId, row.publishedVersionId);
      const items: MaintenanceVersionItem[] = raw.map((item) => ({
        publishedVersionId: item.publishedVersionId,
        versionNo: item.versionNo,
        versionLabel: item.versionLabel ?? null,
        publishedAt: item.publishedAt,
        current: item.current,
        expirationDate: item.expirationDate ?? null,
      }));
      return { items, currentPublishedVersionId: items.find((item) => item.current)?.publishedVersionId ?? null };
    });
  }

  getCase(userId: string, organizationId: string, caseId: string): Promise<CaseProjection> {
    assertUuid(organizationId);
    assertUuid(caseId);
    return this.port.transaction(userId, organizationId, async (tx) => {
      const actor = await this.requireActor(tx, organizationId);
      const view = await this.projectReadable(tx, actor, caseId);
      await tx.markRead(actor.membershipId, caseId);
      return { ...view, unread: false };
    });
  }

  private withCommand(userId: string, organizationId: string, caseId: string, commandKey: string, parts: string[],
    mutate: (tx: MaintenanceTx, actor: ActorRecord, row: CaseRecord) => Promise<void>,
    beforeLock?: (tx: MaintenanceTx) => Promise<void>,
    options: { lockForUpdate?: boolean; onLockMissed?: (tx: MaintenanceTx, actor: ActorRecord) => Promise<void> } = {}): Promise<CaseProjection> {
    assertUuid(organizationId);
    assertUuid(caseId);
    assertUuid(commandKey);
    const lockForUpdate = options.lockForUpdate ?? true;
    const hash = commandHash([caseId, ...parts]);
    return this.port.transaction(userId, organizationId, async (tx) => {
      const actor = await this.requireActor(tx, organizationId);
      // Serializes overlapping retries of one key, so the second replays the first instead of failing.
      await tx.lockRequest(actor.membershipId, commandKey);
      const prior = await tx.idempotency(actor.membershipId, commandKey);
      if (prior) {
        if (prior.payloadHash !== hash || prior.caseId !== caseId) throw new MaintenanceError("CONFLICT");
        return this.projectReadable(tx, actor, caseId);
      }
      await beforeLock?.(tx);
      await tx.lockCaseEvent?.(caseId);
      const row = lockForUpdate ? await tx.lockCase(caseId) : await this.readCaseRow(tx, caseId);
      if (!row) {
        await options.onLockMissed?.(tx, actor);
        throw new MaintenanceError("DENIED");
      }
      await mutate(tx, actor, row);
      await tx.saveIdempotency(actor.membershipId, commandKey, hash, caseId);
      return this.projectRow(tx, actor, row);
    });
  }

  private newCase(organizationId: string, anchor: AnchorRecord, input: {
    origin: CaseRecord["origin"]; reporterMembershipId: string | null; description: string; createdAt: string;
  }): CaseRecord {
    return {
      caseId: randomUUID(), organizationId, origin: input.origin, reporterMembershipId: input.reporterMembershipId,
      documentId: anchor.documentId, publishedVersionId: anchor.publishedVersionId, contentHash: anchor.contentHash,
      title: anchor.title, description: input.description, anchorPage: null, anchorPassage: null,
      routeDepartmentId: anchor.departmentId, classification: anchor.classification,
      authorMembershipId: anchor.authorMembershipId, assigneeMembershipId: null,
      reporterStatus: "Submitted", outcome: null, reporterExplanation: null, reviewerRationale: null,
      publicationLinkVersionId: null, publicationLinkSubmissionId: null, publicationLinkReason: null, revision: 1,
      firstClaimedAt: null, createdAt: input.createdAt, resolvedAt: null,
    };
  }

  private async readCaseRow(tx: MaintenanceTx, caseId: string): Promise<CaseRecord | null> {
    return tx.readCase ? tx.readCase(caseId) : tx.lockCase(caseId);
  }

  private async accessFor(tx: MaintenanceTx, row: CaseRecord): Promise<CaseAccess> {
    return {
      hasGrant: await tx.hasReviewerGrant(row.publishedVersionId),
      isAdmin: await tx.isAdmin(),
      isRoot: await tx.isRoot?.() ?? false,
      canSelfApprove: await tx.canSelfApprove?.() ?? false,
      canReadDocument: await tx.canReadDocument(row.documentId),
    };
  }

  private async canActorReview(tx: MaintenanceTx, actor: ActorRecord, row: CaseRecord): Promise<boolean> {
    const isRoot = await tx.isRoot?.() ?? false;
    const canSelfApprove = await tx.canSelfApprove?.() ?? false;
    const hasGrant = await tx.hasReviewerGrant(row.publishedVersionId);
    return actorCanReviewCase(row, actor, { hasGrant, isRoot, canSelfApprove });
  }

  private async append(tx: MaintenanceTx, row: CaseRecord, actorMembershipId: string, eventType: CaseEventRecord["eventType"],
    audience: CaseEventRecord["audience"], message: string, occurredAt: string, details?: CaseEventDetails, eventId = randomUUID()): Promise<number> {
    const sequence = await tx.nextSequence(row.caseId);
    await tx.insertEvent({
      eventId, organizationId: row.organizationId, caseId: row.caseId,
      sequence, actorMembershipId, eventType, audience, message, occurredAt, ...(details ? { details } : {}),
    });
    return sequence;
  }

  private async requireActor(tx: MaintenanceTx, organizationId: string): Promise<ActorRecord> {
    const actor = await tx.actor();
    if (!actor || actor.organizationId !== organizationId.toLowerCase()) throw new MaintenanceError("DENIED");
    return actor;
  }

  private async safeView(tx: MaintenanceTx, actor: ActorRecord, row: CaseRecord): Promise<CaseProjection | null> {
    return projectCase(row, actor, await this.accessFor(tx, row));
  }

  private async projectLocked(tx: MaintenanceTx, actor: ActorRecord, caseId: string): Promise<CaseProjection> {
    return this.projectReadable(tx, actor, caseId);
  }

  private async projectReadable(tx: MaintenanceTx, actor: ActorRecord, caseId: string): Promise<CaseProjection> {
    const row = await this.readCaseRow(tx, caseId);
    if (!row) throw new MaintenanceError("DENIED");
    return this.projectRow(tx, actor, row);
  }

  private async projectRow(tx: MaintenanceTx, actor: ActorRecord, row: CaseRecord): Promise<CaseProjection> {
    const access = await this.accessFor(tx, row);
    const view = projectCase(row, actor, access);
    if (!view) throw new MaintenanceError("DENIED");
    const resolution = (view.kind === "reporter" || view.kind === "assigned") && row.outcome
      ? {
        outcome: row.outcome,
        ...(row.outcome === "UPDATED" && row.publicationLinkVersionId
          ? { version: await tx.readResolutionVersion?.(row.documentId, row.publicationLinkVersionId) } : {}),
      } : undefined;
    const activity = view.kind !== "minimal" && await tx.supportsActivity?.()
      ? {
        activityAvailable: true as const,
        ...(await tx.canDiscuss?.(row.caseId, "REPORTER") ? { discussionAvailable: true as const } : {}),
        ...(view.kind === "assigned" ? { hasReporter: Boolean(row.reporterMembershipId) } : {}),
      } : {};
    if (view.kind === "reporter") {
      const pinnedVersionExpired = await tx.isVersionExpired?.(row.publishedVersionId) ?? false;
      return { ...view, ...activity, ...(resolution ? { resolution } : {}),
        ...(pinnedVersionExpired ? { pinnedVersionExpired: true } : {}) };
    }
    if (view.kind !== "assigned") return { ...view, ...activity };
    if (row.reporterStatus === "Resolved") return { ...view, ...activity, ...(resolution ? { resolution } : {}) };
    const proof = await tx.readPublicationProof(row.documentId, row.publishedVersionId);
    const progress = row.correctionRequestId ? await tx.readCorrection?.(row.caseId) ?? null : null;
    const linkedId = row.publicationLinkSubmissionId ?? progress?.submissionId;
    const submission = linkedId ? await tx.readPublicationSubmission(linkedId) : null;
    const versionId = proof.publishedVersionId;
    const restricted = Boolean(versionId && versionId !== row.publishedVersionId
      && tx.canReadPublicationVersion && !await tx.canReadPublicationVersion(versionId));
    const linkedVersion = row.publicationLinkVersionId;
    const linkedVersionReadable = linkedVersion === versionId ? !restricted
      : !linkedVersion || !tx.canReadPublicationVersion || await tx.canReadPublicationVersion(linkedVersion);
    const isCorrectionAuthor = proof.outcome === "UPDATED" && proof.currentAuthorId === actor.membershipId
      && !access.isRoot && !access.canSelfApprove;
    const publicationNeedsReviewer = restricted || isCorrectionAuthor;
    const state = restricted || (proof.state === "rejected" && submission?.status !== "REJECTED") ? "pending" : proof.state;
    return {
      ...view, ...activity,
      ...(progress ? { correction: { status: correctionStatus(progress, proof, publicationNeedsReviewer),
        ownerName: progress.ownerName, canWithdraw: mayWithdrawCorrection(row, progress),
        canRequestAgain: !publicationNeedsReviewer && mayReplaceCorrection(progress) } } : {}),
      ...(proof.pinnedExpired ? { pinnedVersionExpired: true } : {}),
      publicationProof: { state, outcome: restricted ? null : proof.outcome, publishedVersionId: restricted ? null : versionId },
      publicationLinkSubmissionId: submission ? linkedId ?? null : null,
      publicationLinkVersionId: linkedVersionReadable ? linkedVersion : null,
      publicationNeedsReviewer,
      canCloseWithoutChanges: !proof.pinnedExpired && !row.correctionRequestId && !row.correctionWasPublished && !row.publicationLinkVersionId
        && (!row.publicationLinkSubmissionId || !publicationBlocksNoChange(submission)),
      analysisAvailable: this.isAnalysisAvailable(row.organizationId),
      publicationReady: !publicationNeedsReviewer && publicationEvidenceMatches(row, proof, submission, versionId, progress),
    };
  }

  private async withUnread(tx: MaintenanceTx, actor: ActorRecord, view: CaseProjection): Promise<CaseProjection> {
    return { ...view, unread: await tx.hasUnread(actor.membershipId, view.caseId) };
  }

  /** Logical keys are unique per event (messages) or per revision, so each notice is inserted once. */
  private async notify(tx: MaintenanceTx, row: CaseRecord, recipient: string, logicalKey: string, message: string): Promise<void> {
    await tx.insertNotification({
      notificationId: randomUUID(), organizationId: row.organizationId, caseId: row.caseId,
      recipientMembershipId: recipient, logicalKey, message,
    });
  }
}

function normalizeDiscussionText(value: string): string {
  return value.normalize("NFKC").replace(/\s+/g, " ").trim();
}

function cleanDiscussionAnchor(anchor: DiscussionAnchor | undefined): DiscussionAnchor | undefined {
  if (!anchor) return undefined;
  assertUuid(anchor.versionId);
  const versionId = anchor.versionId.toLowerCase();
  const passage = anchor.passage === undefined ? undefined : normalizeDiscussionText(anchor.passage);
  if ((passage?.length ?? 0) > 500 || (!passage && anchor.page === undefined)
      || (anchor.page !== undefined && (!Number.isInteger(anchor.page) || anchor.page < 1 || anchor.page > 500))) {
    throw new MaintenanceError("INVALID");
  }
  return { versionId, ...(anchor.page === undefined ? {} : { page: anchor.page }), ...(passage ? { passage } : {}) };
}

function auditLabel(event: CaseEventRecord): string | null {
  switch (event.eventType) {
    case "SUBMITTED": return "Case submitted.";
    case "IMPORTED": return "Report imported.";
    case "CLAIMED": return "Review claimed.";
    case "REASSIGNED": return event.audience === "PUBLIC" ? "Review reassigned." : null;
    case "RESOLVED": return event.audience === "PUBLIC" ? "Case resolved." : null;
    case "LINK_UPDATED": return "Related case link updated.";
    case "MESSAGE": {
      if (event.details?.kind === "COMMENT") return null;
      if (event.details?.kind === "PUBLICATION_LINK") return "Publication evidence linked.";
      if (event.details?.kind === "OWNER_HANDOFF") return "Owner Department update requested.";
      return event.audience === "REVIEWER" ? "Earlier review activity recorded." : null;
    }
  }
}

function formatOwnerDepartmentHandoffMessage(note: string): string {
  const compact = note.replace(/\s+/g, " ").trim();
  const prefix = "Update requested: ";
  const maxBody = 200 - prefix.length;
  if (compact.length <= maxBody) return `${prefix}${compact}`;
  return `${prefix}${compact.slice(0, maxBody - 1).trimEnd()}…`;
}

function encodeCaseCursor(row: Pick<CaseRecord, "createdAt" | "caseId">): string {
  return `${row.createdAt}|${row.caseId}`;
}

function parseCaseCursor(cursor: string | null): { createdAt: string; caseId: string } | null {
  if (cursor === null || cursor === "") return null;
  const sep = cursor.indexOf("|");
  if (sep <= 0 || sep !== cursor.lastIndexOf("|")) throw new MaintenanceError("INVALID");
  const createdAt = cursor.slice(0, sep);
  const caseId = cursor.slice(sep + 1);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/.test(createdAt)
    || !Number.isFinite(Date.parse(createdAt))) throw new MaintenanceError("INVALID");
  assertUuid(caseId);
  return { createdAt, caseId: caseId.toLowerCase() };
}
