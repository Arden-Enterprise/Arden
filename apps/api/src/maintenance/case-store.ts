import type { PoolClient } from "pg";
import type {
  ActorRecord, AnchorRecord, CaseEventRecord, CaseLinkRecord, CaseRecord, DiscussionAudience, MaintenanceVersionItem,
  CorrectionProgress, CorrectionTask, NotificationRecord, PublicationProof, PublicationSubmission, Resolution,
} from "./contracts.js";
import { publicationProofFromPointer, type PublicationPointer } from "./publication-proof.js";
import type { AnalysisFinding, AnalysisRun, AnalysisState } from "./analysis.js";
import type { MaintenancePort, MaintenanceTx } from "./case-service.js";
import type { ProviderUsageEvent } from "../answers/usage-contracts.js";
import { insertAiUsageEvents } from "../db/ai-usage.js";
import { extractPdfComparisonText } from "../knowledge/pdf-text.js";
import { visibleVersionText } from "./version-text.js";

type MemberTransaction = <T>(userId: string, organizationId: string, work: (client: PoolClient) => Promise<T>) => Promise<T>;

type CaseRow = {
  id: string; organization_id: string; origin: CaseRecord["origin"]; reporter_id: string | null;
  document_id: string; published_version_id: string; content_hash: string; title: string; description: string;
  anchor_page: number | null; anchor_passage: string | null; review_department_id: string;
  classification: CaseRecord["classification"];
  author_id: string; assignee_id: string | null; reporter_status: CaseRecord["reporterStatus"];
  outcome: CaseRecord["outcome"]; reporter_explanation: string | null; reviewer_rationale: string | null;
  remedy_version_id: string | null; remedy_request_id: string | null; remedy_reason: string | null;
  correction_request_id: string | null; correction_owner_id: string | null; correction_was_published: boolean;
  revision: number; first_claimed_at: Date | null; created_at: Date; created_at_cursor?: string; resolved_at: Date | null;
};

type AnalysisRow = {
  run_id: string; state: AnalysisState; findings: AnalysisFinding[]; version_ids: string[];
  started_by_membership_id: string | null; fence: string | null; attempt: number;
};

function mapAnalysis(row: AnalysisRow): AnalysisRun {
  return {
    runId: row.run_id, state: row.state, findings: row.findings ?? [], versionIds: row.version_ids ?? [],
    startedByMembershipId: row.started_by_membership_id ?? "", fence: row.fence, attempt: row.attempt,
  };
}

function mapCase(row: CaseRow): CaseRecord {
  return {
    caseId: row.id, organizationId: row.organization_id, origin: row.origin,
    reporterMembershipId: row.reporter_id, documentId: row.document_id,
    publishedVersionId: row.published_version_id, contentHash: row.content_hash, title: row.title,
    description: row.description, anchorPage: row.anchor_page, anchorPassage: row.anchor_passage,
    routeDepartmentId: row.review_department_id, classification: row.classification, authorMembershipId: row.author_id,
    assigneeMembershipId: row.assignee_id, reporterStatus: row.reporter_status, outcome: row.outcome,
    reporterExplanation: row.reporter_explanation, reviewerRationale: row.reviewer_rationale,
    publicationLinkVersionId: row.remedy_version_id, publicationLinkSubmissionId: row.remedy_request_id,
    publicationLinkReason: row.remedy_reason,
    correctionRequestId: row.correction_request_id, correctionOwnerId: row.correction_owner_id,
    correctionWasPublished: row.correction_was_published,
    revision: row.revision,
    firstClaimedAt: row.first_claimed_at?.toISOString() ?? null,
    createdAt: row.created_at_cursor ?? row.created_at.toISOString(),
    resolvedAt: row.resolved_at?.toISOString() ?? null,
  };
}

const caseColumns = `id, organization_id, origin, reporter_id, document_id, published_version_id,
  content_hash, title, description, anchor_page, anchor_passage, review_department_id, classification, author_id, assignee_id, reporter_status, outcome, reporter_explanation,
  reviewer_rationale, remedy_version_id, remedy_request_id, remedy_reason, revision, first_claimed_at, created_at, resolved_at`;

const caseSelectColumns = `${caseColumns}, correction_request_id, correction_owner_id, correction_was_published,
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_cursor`;

export type VersionContentReader = {
  read(sourceUri: string, expectedHash: string): Promise<string>;
  readPdf?(sourceUri: string, expectedHash: string): Promise<Buffer>;
};

const maxMaintenancePdfBytes = 5 * 1024 * 1024;
const pdfMagicHeader = Buffer.from("%PDF-");

export class PgMaintenanceStore implements MaintenancePort {
  constructor(private readonly withMember: MemberTransaction, private readonly content?: VersionContentReader) {}

  transaction<T>(userId: string, organizationId: string, work: (tx: MaintenanceTx) => Promise<T>): Promise<T> {
    return this.withMember(userId, organizationId, async (client) => {
      const roles = await client.query<{ ok: boolean; is_root?: boolean; can_self_approve?: boolean }>(`
        SELECT maintenance_actor_is_admin($1) AS ok,
               iam_membership_has_permission(maintenance_actor_membership($1), $1, 'ROOT') AS is_root,
               (iam_membership_has_permission(maintenance_actor_membership($1), $1, 'ROOT')
                OR (org_admin_marker_held(maintenance_actor_membership($1), $1)
                    AND iam_membership_has_permission(maintenance_actor_membership($1), $1, 'IAM_SELF_APPROVAL'))) AS can_self_approve`,
        [organizationId]);
      const isAdmin = Boolean(roles.rows[0]?.ok);
      const isRoot = Boolean(roles.rows[0]?.is_root);
      const canSelfApprove = Boolean(roles.rows[0]?.can_self_approve);
      await client.query(`SELECT set_config('arden.org_admin', $1, true)`, [isAdmin ? "true" : "false"]);
      return work(new PgMaintenanceTx(client, organizationId, { isAdmin, isRoot, canSelfApprove }, this.content));
    });
  }
}

class PgMaintenanceTx implements MaintenanceTx {
  constructor(
    private readonly client: PoolClient,
    private readonly organizationId: string,
    private readonly roles: { isAdmin: boolean; isRoot: boolean; canSelfApprove: boolean },
    private readonly content?: VersionContentReader,
  ) {}

  async actor(): Promise<ActorRecord | null> {
    const result = await this.client.query<{ membership_id: string; user_id: string; organization_id: string }>(`
      SELECT om.id AS membership_id, om.account_id AS user_id, om.organization_id
        FROM membership om
        JOIN account ua ON ua.id = om.account_id AND ua.status = 'ACTIVE'
       WHERE om.organization_id = $1 AND om.account_id = NULLIF(current_setting('arden.actor_id', true), '')::uuid
         AND om.status = 'ACTIVE'`, [this.organizationId]);
    const row = result.rows[0];
    return row ? { userId: row.user_id, organizationId: row.organization_id, membershipId: row.membership_id } : null;
  }

  async readAnchor(documentId: string, publishedVersionId: string): Promise<AnchorRecord | null> {
    const result = await this.client.query<{
      organization_id: string; document_id: string; published_version_id: string; content_hash: string; title: string;
      classification: AnchorRecord["classification"]; responsible_department_id: string; author_membership_id: string;
      is_expired: boolean;
    }>(`
      SELECT cp.organization_id, pv.document_id AS document_id, pv.id AS published_version_id, pv.content_hash, pv.title,
             pv.classification, pv.owner_department_id AS responsible_department_id, pv.author_id AS author_membership_id,
             (publication_expiration_date(pv.id, pv.metadata) IS NOT NULL
              AND publication_expiration_date(pv.id, pv.metadata) < (now() AT TIME ZONE 'UTC')::date) AS is_expired
        FROM published_version pv
        JOIN current_publication cp ON cp.published_version_id = pv.id
       WHERE pv.id = $1 AND pv.document_id = $2 AND cp.organization_id = $3`,
    [publishedVersionId, documentId, this.organizationId]);
    const row = result.rows[0];
    if (!row?.classification || !row.responsible_department_id) return null;
    return {
      organizationId: row.organization_id, documentId: row.document_id, publishedVersionId: row.published_version_id,
      contentHash: row.content_hash, title: row.title, classification: row.classification,
      departmentId: row.responsible_department_id,
      authorMembershipId: row.author_membership_id,
      isExpired: Boolean(row.is_expired),
    };
  }

  async readIntakeContent(anchor: AnchorRecord): Promise<string | Buffer | null> {
    if (!this.content) return null;
    // Intake runs before there is an assignee. Use the reader's current publication access.
    const result = await this.client.query<{ file_uri: string; content_hash: string }>(`
      SELECT pv.file_uri, pv.content_hash
        FROM published_version pv
        JOIN current_publication cp ON cp.published_version_id = pv.id
       WHERE pv.id = $1 AND pv.document_id = $2 AND cp.organization_id = $3 AND pv.content_hash = $4
         AND pv.id IN (SELECT id FROM readable_document_versions(pv.document_id))`,
    [anchor.publishedVersionId, anchor.documentId, this.organizationId, anchor.contentHash]);
    const row = result.rows[0];
    if (!row) return null;
    try {
      if (row.file_uri.endsWith(".pdf")) {
        const bytes = await this.content.readPdf?.(row.file_uri, row.content_hash);
        return bytes && bytes.length <= maxMaintenancePdfBytes && bytes.subarray(0, 5).equals(pdfMagicHeader) ? bytes : null;
      }
      return visibleVersionText(await this.content.read(row.file_uri, row.content_hash), "text/plain");
    } catch {
      return null;
    }
  }

  async canReadDocument(documentId: string): Promise<boolean> {
    // Runs under the caller's publication RLS: true only when they can read the document's current publication.
    const result = await this.client.query(`SELECT 1 FROM current_publication cp
      JOIN published_version pv ON pv.id = cp.published_version_id
      WHERE cp.document_id = $1 AND cp.organization_id = $2`, [documentId, this.organizationId]);
    return (result.rowCount ?? 0) > 0;
  }

  async hasReviewerGrant(publishedVersionId: string): Promise<boolean> {
    const result = await this.client.query<{ ok: boolean }>(
      `SELECT maintenance_actor_can_review_version($1) AS ok`, [publishedVersionId]);
    return Boolean(result.rows[0]?.ok);
  }

  async isAdmin(): Promise<boolean> {
    return this.roles.isAdmin;
  }

  async isRoot(): Promise<boolean> {
    return this.roles.isRoot;
  }

  async canSelfApprove(): Promise<boolean> {
    return this.roles.canSelfApprove;
  }

  async isVersionExpired(publishedVersionId: string): Promise<boolean> {
    const result = await this.client.query<{ published_version_id: string }>(
      `SELECT published_version_id FROM maintenance_versions_expired(ARRAY[$1]::uuid[])`, [publishedVersionId]);
    return (result.rowCount ?? 0) > 0;
  }

  async recordRootDocumentView(publishedVersionId: string): Promise<void> {
    if (!this.roles.isRoot) return;
    await this.client.query(`SELECT record_root_document_view($1)`, [publishedVersionId]);
  }

  async recordResolutionAudit(input: {
    actorMembershipId: string;
    caseId: string;
    documentId: string;
    publishedVersionId: string;
    outcome: "NO_CHANGE_NEEDED" | "UPDATED" | "WITHDRAWN";
    selfApproved: boolean;
  }): Promise<void> {
    await this.client.query(`
      INSERT INTO audit_event (organization_id, actor_id, event_type, outcome, details)
      VALUES ($1, $2, 'MAINTENANCE_CASE_RESOLVED', 'SUCCESS', $3::jsonb)`, [
      this.organizationId,
      input.actorMembershipId,
      JSON.stringify({
        caseId: input.caseId,
        documentId: input.documentId,
        publishedVersionId: input.publishedVersionId,
        outcome: input.outcome,
        selfApproved: input.selfApproved,
      }),
    ]);
  }

  async lockRequest(membershipId: string, requestKey: string): Promise<void> {
    await this.client.query(`SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      concat_ws(':', 'maintenance-request', $1::uuid::text, $2::uuid::text, $3::uuid::text), 0))`,
    [this.organizationId, membershipId, requestKey]);
  }

  async lockCaseEvent(caseId: string): Promise<void> {
    await this.client.query(`SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      concat_ws(':', 'maintenance-event', $1::uuid::text, $2::uuid::text), 0))`,
    [this.organizationId, caseId.toLowerCase()]);
  }

  async lockCasePair(caseId: string, relatedCaseId: string): Promise<void> {
    const [left, right] = [caseId.toLowerCase(), relatedCaseId.toLowerCase()].sort();
    await this.client.query(`SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      concat_ws(':', 'maintenance-link', $1::uuid::text, $2::uuid::text, $3::uuid::text), 0))`,
    [this.organizationId, left, right]);
    // Lock both cases' event sequences in deterministic order so overlapping pair links cannot collide or deadlock.
    await this.lockCaseEvent(left!);
    if (right && right !== left) await this.lockCaseEvent(right);
  }

  async lockDocument(documentId: string): Promise<boolean> {
    const result = await this.client.query<{ ok: boolean }>(`SELECT maintenance_lock_document($1) AS ok`, [documentId]);
    return Boolean(result.rows[0]?.ok);
  }

  async idempotency(membershipId: string, requestKey: string) {
    const result = await this.client.query<{ payload_hash: string; case_id: string }>(`
      SELECT payload_hash, case_id FROM case_intake_key
       WHERE organization_id = $1 AND actor_id = $2 AND idempotency_key = $3`,
    [this.organizationId, membershipId, requestKey]);
    const row = result.rows[0];
    return row ? { payloadHash: row.payload_hash, caseId: row.case_id } : null;
  }

  async saveIdempotency(membershipId: string, requestKey: string, payloadHash: string, caseId: string) {
    await this.client.query(`INSERT INTO case_intake_key
      (organization_id, actor_id, idempotency_key, payload_hash, case_id)
      VALUES ($1, $2, $3, $4, $5)`, [this.organizationId, membershipId, requestKey, payloadHash, caseId]);
  }

  async insertCase(row: CaseRecord) {
    await this.client.query(`INSERT INTO maintenance_case (${caseColumns}) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)`,
    [row.caseId, row.organizationId, row.origin, row.reporterMembershipId, row.documentId, row.publishedVersionId,
      row.contentHash, row.title, row.description, row.anchorPage, row.anchorPassage, row.routeDepartmentId,
      row.classification, row.authorMembershipId, row.assigneeMembershipId,
      row.reporterStatus, row.outcome, row.reporterExplanation, row.reviewerRationale,
      row.publicationLinkVersionId, row.publicationLinkSubmissionId, row.publicationLinkReason, row.revision,
      row.firstClaimedAt, row.createdAt, row.resolvedAt]);
  }

  async readCase(caseId: string): Promise<CaseRecord | null> {
    const result = await this.client.query<CaseRow>(`SELECT ${caseSelectColumns} FROM maintenance_case
      WHERE id = $1 AND organization_id = $2`, [caseId, this.organizationId]);
    const row = result.rows[0];
    return row ? mapCase(row) : null;
  }

  async lockCase(caseId: string): Promise<CaseRecord | null> {
    const result = await this.client.query<CaseRow>(`SELECT ${caseSelectColumns} FROM maintenance_case
      WHERE id = $1 AND organization_id = $2 FOR UPDATE`, [caseId, this.organizationId]);
    const row = result.rows[0];
    return row ? mapCase(row) : null;
  }

  async listCases(): Promise<CaseRecord[]> {
    const result = await this.client.query<CaseRow>(`SELECT ${caseSelectColumns} FROM maintenance_case
      WHERE organization_id = $1 ORDER BY created_at, id`, [this.organizationId]);
    return result.rows.map(mapCase);
  }

  async listCasesByIds(caseIds: string[]): Promise<CaseRecord[]> {
    if (caseIds.length === 0) return [];
    const result = await this.client.query<CaseRow>(`SELECT ${caseSelectColumns} FROM maintenance_case
      WHERE organization_id = $1 AND id = ANY($2::uuid[])`, [this.organizationId, caseIds]);
    return result.rows.map(mapCase);
  }

  async listCandidateCases(documentId: string, limit = 200): Promise<CaseRecord[]> {
    const result = await this.client.query<CaseRow>(`
      SELECT ${caseSelectColumns}
        FROM maintenance_case
       WHERE organization_id = $1
       ORDER BY (document_id = $2) DESC, (reporter_status <> 'Resolved') DESC, created_at DESC, id DESC
       LIMIT $3`, [this.organizationId, documentId, limit]);
    return result.rows.map(mapCase);
  }

  async listCasesBatch(options: {
    scope: "mine" | "queue";
    cursor?: { createdAt: string; caseId: string } | null;
    limit: number;
  }): Promise<CaseRecord[]> {
    const params: unknown[] = [this.organizationId, options.limit + 1];
    const scopeClause = options.scope === "mine"
      ? "AND reporter_id = maintenance_actor_membership($1)"
      : "AND reporter_id IS DISTINCT FROM maintenance_actor_membership($1)";
    let cursorClause = "";
    if (options.cursor) {
      params.push(options.cursor.createdAt, options.cursor.caseId);
      cursorClause = `AND (created_at, id) > ($3::timestamptz, $4::uuid)`;
    }
    const result = await this.client.query<CaseRow>(`
      SELECT ${caseSelectColumns}
        FROM maintenance_case
       WHERE organization_id = $1
         ${scopeClause}
         ${cursorClause}
       ORDER BY created_at, id
       LIMIT $2`, params);
    return result.rows.map(mapCase);
  }

  async batchCaseSignals(rows: CaseRecord[], actorMembershipId: string): Promise<{
    readableDocs: Set<string>;
    reviewableVersions: Set<string>;
    unreadCases: Set<string>;
    expiredVersions: Set<string>;
  }> {
    if (rows.length === 0) {
      return { readableDocs: new Set(), reviewableVersions: new Set(), unreadCases: new Set(), expiredVersions: new Set() };
    }
    const docIds = [...new Set(rows.map((r) => r.documentId))];
    const versionIds = [...new Set(rows.map((r) => r.publishedVersionId))];
    const caseIds = rows.map((r) => r.caseId);
    const readableRes = await this.client.query<{ document_id: string }>(`
      SELECT DISTINCT cp.document_id
        FROM current_publication cp
        JOIN published_version pv ON pv.id = cp.published_version_id
       WHERE cp.organization_id = $1 AND cp.document_id = ANY($2::uuid[])`, [this.organizationId, docIds]);
    const reviewableRes = await this.client.query<{ id: string }>(`
      SELECT v.id
        FROM unnest($1::uuid[]) AS v(id)
       WHERE maintenance_actor_can_review_version(v.id)`, [versionIds]);
    const unreadRes = await this.client.query<{ resource_id: string }>(`
      SELECT DISTINCT resource_id
        FROM notification
       WHERE organization_id = $1 AND recipient_id = $2
         AND event_type = 'MAINTENANCE_CASE_UPDATED' AND read_at IS NULL
         AND resource_id = ANY($3::uuid[])`, [this.organizationId, actorMembershipId, caseIds]);
    const expiredRes = await this.client.query<{ published_version_id: string }>(
      `SELECT published_version_id FROM maintenance_versions_expired($1::uuid[])`, [versionIds]);
    return {
      readableDocs: new Set(readableRes.rows.map((r) => r.document_id)),
      reviewableVersions: new Set(reviewableRes.rows.map((r) => r.id)),
      unreadCases: new Set(unreadRes.rows.map((r) => r.resource_id)),
      expiredVersions: new Set(expiredRes.rows.map((r) => r.published_version_id)),
    };
  }

  async nextSequence(caseId: string): Promise<number> {
    await this.lockCaseEvent(caseId);
    const result = await this.client.query<{ sequence: string }>(
      `SELECT maintenance_next_event_sequence($1) AS sequence`, [caseId]);
    return Number(result.rows[0]?.sequence ?? 1);
  }

  async insertEvent(event: CaseEventRecord) {
    const columns = event.details ? ", details" : "";
    const detailsValue = event.details ? ", $10::jsonb" : "";
    const values = [event.eventId, event.organizationId, event.caseId, event.sequence, event.actorMembershipId,
      event.eventType, event.audience, event.message, event.occurredAt];
    if (event.details) values.push(JSON.stringify(event.details));
    await this.client.query(`INSERT INTO case_event
      (id, organization_id, case_id, sequence, actor_id, event_type, visibility, message, occurred_at${columns})
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9${detailsValue})`, values);
  }

  async supportsActivity(): Promise<boolean> {
    const result = await this.client.query<{ supported: boolean }>(`
      SELECT EXISTS (SELECT 1 FROM pg_attribute
        WHERE attrelid = 'arden.case_event'::regclass AND attname = 'details' AND NOT attisdropped) AS supported`);
    return result.rows[0]?.supported === true;
  }

  async canDiscuss(caseId: string, audience: DiscussionAudience): Promise<boolean> {
    const result = await this.client.query<{ allowed: boolean }>(
      `SELECT maintenance_discussion_visible($1, $2, $3) AS allowed`,
      [caseId, this.organizationId, audience]);
    return result.rows[0]?.allowed === true;
  }

  async discussionRecipientName(membershipId: string): Promise<string | null> {
    const result = await this.client.query<{ display_name: string }>(`
      SELECT display_name FROM knowledge_reader_directory('', ARRAY[$1::uuid])
      WHERE email NOT LIKE 'root+%@root.arden.invalid'`, [membershipId]);
    return result.rows[0]?.display_name ?? null;
  }

  async listEvents(caseId: string, sequence: number, limit: number, withDetails = false, newestFirst = false): Promise<CaseEventRecord[]> {
    const detailsColumn = withDetails ? ", details" : "";
    const result = await this.client.query<{
      event_id: string; organization_id: string; case_id: string; sequence: string; actor_membership_id: string | null;
      event_type: CaseEventRecord["eventType"]; audience: CaseEventRecord["audience"]; message: string; occurred_at: Date;
      details?: CaseEventRecord["details"];
    }>(`SELECT id AS event_id, organization_id, case_id, sequence, actor_id AS actor_membership_id,
        event_type, visibility AS audience, message, occurred_at${detailsColumn}
      FROM case_event WHERE case_id = $1 AND organization_id = $2 AND sequence ${newestFirst ? "<" : ">"} $3
      ORDER BY sequence ${newestFirst ? "DESC" : "ASC"} LIMIT $4`, [caseId, this.organizationId, sequence, limit]);
    return result.rows.map((row) => ({
      eventId: row.event_id, organizationId: row.organization_id, caseId: row.case_id, sequence: Number(row.sequence),
      actorMembershipId: row.actor_membership_id, eventType: row.event_type, audience: row.audience,
      message: row.message, occurredAt: row.occurred_at.toISOString(), ...(row.details ? { details: row.details } : {}),
    }));
  }

  async saveCase(row: CaseRecord) {
    await this.client.query(`UPDATE maintenance_case SET assignee_id = $3, reporter_status = $4,
      outcome = $5, reporter_explanation = $6, reviewer_rationale = $7, remedy_version_id = $8,
      remedy_request_id = $9, remedy_reason = $10, revision = $11, first_claimed_at = $12,
      resolved_at = $13, correction_request_id = $14, correction_owner_id = $15, correction_was_published = $16
      WHERE id = $1 AND organization_id = $2`,
    [row.caseId, row.organizationId, row.assigneeMembershipId, row.reporterStatus, row.outcome,
      row.reporterExplanation, row.reviewerRationale, row.publicationLinkVersionId, row.publicationLinkSubmissionId,
      row.publicationLinkReason, row.revision, row.firstClaimedAt, row.resolvedAt, row.correctionRequestId ?? null,
      row.correctionOwnerId ?? null, row.correctionWasPublished ?? false]);
  }

  async listCorrectionTasks(documentId: string): Promise<CorrectionTask[]> {
    const result = await this.client.query<{
      request_id: string; instruction: string; page: number | null; content_hash: string; owned: boolean; can_claim: boolean;
    }>(`SELECT * FROM list_maintenance_correction_tasks($1)`, [documentId]);
    return result.rows.map(row => ({ requestId: row.request_id, instruction: row.instruction, page: row.page,
      contentHash: row.content_hash, owned: row.owned, canClaim: row.can_claim }));
  }

  async takeCorrection(documentId: string, requestId: string): Promise<boolean> {
    const result = await this.client.query<{ taken: boolean }>(
      `SELECT lock_maintenance_correction($1, $2, true) AS taken`, [documentId, requestId]);
    return result.rows[0]?.taken === true;
  }

  async readCorrection(caseId: string): Promise<CorrectionProgress | null> {
    const result = await this.client.query<{
      owner_name: string | null; has_maintainer: boolean; submission_id: string | null;
      submission_status: string | null; publication_state: string | null; published_version_id: string | null;
    }>(`SELECT * FROM read_maintenance_correction($1)`, [caseId]);
    const row = result.rows[0];
    return row ? { ownerName: row.owner_name, hasMaintainer: row.has_maintainer, submissionId: row.submission_id,
      submissionStatus: row.submission_status, publicationState: row.publication_state,
      publishedVersionId: row.published_version_id } : null;
  }

  async readResolutionVersion(documentId: string, versionId: string): Promise<Resolution["version"]> {
    const result = await this.client.query<{ id: string; label: string }>(`
      SELECT pv.id, COALESCE(NULLIF(pv.metadata->>'version', ''), pv.version_no::text) AS label
        FROM published_version pv
       WHERE pv.id = $2 AND pv.id IN (SELECT id FROM readable_document_versions($1))`, [documentId, versionId]);
    const row = result.rows[0];
    return row ? { publishedVersionId: row.id, label: row.label } : undefined;
  }

  async insertNotification(notice: NotificationRecord) {
    await this.client.query(`SELECT enqueue_maintenance_case_notice($1,$2,$3,$4,$5)`,
      [notice.notificationId, notice.caseId, notice.recipientMembershipId, notice.logicalKey, notice.message]);
  }


  async eligibleReviewers(row: CaseRecord): Promise<Array<{ membershipId: string; displayName: string }>> {
    const result = await this.client.query<{ membership_id: string; display_name: string }>(
      `SELECT membership_id, display_name FROM list_maintenance_eligible_reviewers($1)`, [row.publishedVersionId]);
    return result.rows.map((item) => ({ membershipId: item.membership_id, displayName: item.display_name }));
  }

  async membershipHasGrant(membershipId: string, row: CaseRecord): Promise<boolean> {
    const result = await this.client.query<{ ok: boolean }>(
      `SELECT maintenance_membership_can_review_version($1, $2) AS ok`, [membershipId, row.publishedVersionId]);
    return Boolean(result.rows[0]?.ok);
  }

  async lockReaderIntake(documentId: string, reporterMembershipId: string): Promise<void> {
    await this.client.query(`SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      concat_ws(':', 'maintenance-reader-intake', $1::uuid::text, $2::uuid::text, $3::uuid::text), 0))`,
    [this.organizationId, documentId, reporterMembershipId]);
  }

  async hasOpenReaderReport(documentId: string, reporterMembershipId: string): Promise<boolean> {
    const result = await this.client.query<{ has_open: boolean }>(`SELECT EXISTS (
      SELECT 1 FROM maintenance_case
      WHERE organization_id = $1 AND document_id = $2 AND reporter_id = $3
        AND origin = 'READER_REPORT' AND reporter_status <> 'Resolved'
    ) AS has_open`,
    [this.organizationId, documentId, reporterMembershipId]);
    return result.rows[0]?.has_open ?? false;
  }

  async hasUnread(membershipId: string, caseId: string): Promise<boolean> {
    const result = await this.client.query(`SELECT 1 FROM notification
      WHERE organization_id = $1 AND resource_id = $2 AND recipient_id = $3
        AND event_type = 'MAINTENANCE_CASE_UPDATED' AND read_at IS NULL LIMIT 1`,
    [this.organizationId, caseId, membershipId]);
    return (result.rowCount ?? 0) > 0;
  }

  async readVersionText(publishedVersionId: string): Promise<{ documentId: string; text: string | null } | null> {
    const result = await this.client.query<{ document_id: string; content_uri: string; content_hash: string; mime_type: string }>(
      `SELECT document_id, content_uri, content_hash, mime_type FROM maintenance_version_source($1)`, [publishedVersionId]);
    const row = result.rows[0];
    if (!row || !this.content || row.mime_type === "application/pdf") return row ? { documentId: row.document_id, text: null } : null;
    try {
      const body = await this.content.read(row.content_uri, row.content_hash);
      return { documentId: row.document_id, text: visibleVersionText(body, row.mime_type) };
    } catch {
      return { documentId: row.document_id, text: null };
    }
  }

  async readVersionComparableText(publishedVersionId: string): Promise<
    { documentId: string; text: string | null; isPdf?: boolean; reason?: "NO_TEXT" | "TOO_LARGE" } | null
  > {
    const result = await this.client.query<{ document_id: string; content_uri: string; content_hash: string; mime_type: string }>(
      `SELECT document_id, content_uri, content_hash, mime_type FROM maintenance_version_source($1)`, [publishedVersionId]);
    const row = result.rows[0];
    if (!row) return null;
    if (row.mime_type === "application/pdf") {
      if (!this.content?.readPdf) return { documentId: row.document_id, text: null, isPdf: true, reason: "NO_TEXT" };
      try {
        const bytes = await this.content.readPdf(row.content_uri, row.content_hash);
        if (bytes.length > maxMaintenancePdfBytes) return { documentId: row.document_id, text: null, isPdf: true, reason: "TOO_LARGE" };
        if (bytes.length === 0 || !bytes.subarray(0, 5).equals(pdfMagicHeader)) {
          return { documentId: row.document_id, text: null, isPdf: true, reason: "NO_TEXT" };
        }
        const extracted = await extractPdfComparisonText(bytes);
        if ("text" in extracted) return { documentId: row.document_id, text: extracted.text, isPdf: true };
        return { documentId: row.document_id, text: null, isPdf: true, reason: extracted.reason };
      } catch {
        return { documentId: row.document_id, text: null, isPdf: true, reason: "NO_TEXT" };
      }
    }
    if (!this.content) return { documentId: row.document_id, text: null, isPdf: false };
    try {
      const body = await this.content.read(row.content_uri, row.content_hash);
      return { documentId: row.document_id, text: visibleVersionText(body, row.mime_type), isPdf: false };
    } catch {
      return { documentId: row.document_id, text: null, isPdf: false };
    }
  }

  async readVersionOriginal(publishedVersionId: string): Promise<
    { documentId: string; text: string | null; mimeType?: string; pdfBase64?: string | null } | null
  > {
    const result = await this.client.query<{ document_id: string; content_uri: string; content_hash: string; mime_type: string }>(
      `SELECT document_id, content_uri, content_hash, mime_type FROM maintenance_version_source($1)`, [publishedVersionId]);
    const row = result.rows[0];
    if (!row) return null;
    if (row.mime_type === "application/pdf") {
      if (!this.content?.readPdf) return { documentId: row.document_id, text: null };
      try {
        const bytes = await this.content.readPdf(row.content_uri, row.content_hash);
        if (bytes.length === 0 || bytes.length > maxMaintenancePdfBytes || !bytes.subarray(0, 5).equals(pdfMagicHeader)) {
          return { documentId: row.document_id, text: null };
        }
        return { documentId: row.document_id, mimeType: "application/pdf", pdfBase64: bytes.toString("base64"), text: null };
      } catch {
        return { documentId: row.document_id, text: null };
      }
    }
    if (!this.content) return { documentId: row.document_id, text: null };
    try {
      const body = await this.content.read(row.content_uri, row.content_hash);
      return { documentId: row.document_id, mimeType: row.mime_type, text: visibleVersionText(body, row.mime_type) };
    } catch {
      return { documentId: row.document_id, text: null };
    }
  }

  async listDocumentVersions(documentId: string, pinnedVersionId: string): Promise<MaintenanceVersionItem[]> {
    const result = await this.client.query<{
      published_version_id: string; version_no: number; version_label: string | null;
      published_at: Date; is_current: boolean; expiration_date: string | Date | null;
    }>(
      `SELECT published_version_id, version_no, version_label, published_at, is_current, expiration_date
         FROM list_maintenance_document_versions($1, $2) AS v
        WHERE EXISTS (SELECT 1 FROM maintenance_version_source(v.published_version_id))`,
      [documentId, pinnedVersionId]);
    return result.rows.map((row) => ({
      publishedVersionId: row.published_version_id,
      versionNo: row.version_no,
      versionLabel: row.version_label ?? null,
      publishedAt: row.published_at.toISOString(),
      current: row.is_current,
      expirationDate: row.expiration_date instanceof Date
        ? row.expiration_date.toISOString().slice(0, 10)
        : row.expiration_date ?? null,
    }));
  }

  async readPublicationSubmission(submissionId: string): Promise<PublicationSubmission | null> {
    const result = await this.client.query<{
      document_id: string; request_type: PublicationSubmission["requestType"]; status: string;
      produced_version_id: string | null; target_published_version_id: string | null; publication_state: string;
    }>(`
      SELECT s.document_id AS document_id, s.request_type, s.status, s.target_published_version_id,
             (SELECT pv.id AS published_version_id FROM published_version pv
               WHERE pv.review_submission_id = s.id ORDER BY pv.version_no DESC LIMIT 1) AS produced_version_id,
             s.publication_state
        FROM review_submission s
       WHERE s.id = $1 AND s.organization_id = $2`, [submissionId, this.organizationId]);
    const row = result.rows[0];
    return row ? {
      documentId: row.document_id, requestType: row.request_type, status: row.status,
      producedVersionId: row.produced_version_id, targetPublishedVersionId: row.target_published_version_id,
      withdrawn: row.publication_state === "WITHDRAWN", publicationState: row.publication_state,
    } : null;
  }

  async canReadPublicationVersion(versionId: string): Promise<boolean> {
    const result = await this.client.query<{ readable: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM maintenance_version_source($1)) AS readable`, [versionId]);
    return result.rows[0]?.readable === true;
  }

  async readPublicationProof(documentId: string, publishedVersionId: string): Promise<PublicationProof> {
    const result = await this.client.query<{
      current_version_id: string | null; current_version_no: number | null; reported_version_no: number | null;
      valid_from: Date | null; valid_until: Date | null; status: string | null; request_type: string | null;
      publication_state: string | null; rejected: boolean; withdrawn_version_id: string | null;
      current_author_id: string | null; pinned_expired: boolean;
    }>(`SELECT current_version_id, current_version_no, reported_version_no, valid_from, valid_until,
              status, request_type, publication_state, rejected, withdrawn_version_id,
              current_author_id, pinned_expired
         FROM maintenance_publication_proof($1, $2)`, [documentId, publishedVersionId]);
    const row = result.rows[0];
    if (!row) return { state: "pending", outcome: null, publishedVersionId: null };
    const meta = {
      currentAuthorId: row.current_author_id ?? null,
      pinnedExpired: Boolean(row.pinned_expired),
    };
    const pointer: PublicationPointer | null = row.current_version_id ? {
      currentVersionId: row.current_version_id,
      currentVersionNo: row.current_version_no ?? 0,
      reportedVersionNo: row.reported_version_no ?? 0,
      validFrom: row.valid_from?.toISOString() ?? new Date(0).toISOString(),
      validUntil: row.valid_until?.toISOString() ?? null,
      status: row.status ?? "",
      requestType: row.request_type ?? "",
      publicationState: row.publication_state ?? "",
      rejected: row.rejected,
      withdrawn: false,
    } : null;
    if (!pointer && row.withdrawn_version_id) {
      return { state: "applicable", outcome: "WITHDRAWN", publishedVersionId: row.withdrawn_version_id, ...meta };
    }
    return { ...publicationProofFromPointer(publishedVersionId, pointer), ...meta };
  }

  async autoLinkSimilarCases(caseId: string): Promise<void> {
    await this.client.query(`SELECT maintenance_auto_link_similar_cases($1)`, [caseId]);
  }

  async saveLink(caseId: string, relatedCaseId: string, actorMembershipId?: string): Promise<void> {
    const [left, right] = [caseId.toLowerCase(), relatedCaseId.toLowerCase()].sort();
    await this.client.query(`
      INSERT INTO case_link (
        organization_id, left_case_id, right_case_id,
        link_origin, state, confirmed_by_id, confirmed_at
      ) VALUES ($1, $2, $3, 'MANUAL', 'ACTIVE', $4, now())
      ON CONFLICT (organization_id, left_case_id, right_case_id) DO UPDATE SET
        link_origin = 'MANUAL',
        state = 'ACTIVE',
        confirmed_by_id = EXCLUDED.confirmed_by_id,
        confirmed_at = now(),
        dismissed_by_id = NULL,
        dismissed_at = NULL`, [this.organizationId, left, right, actorMembershipId ?? null]);
  }

  async confirmLink(caseId: string, relatedCaseId: string, actorMembershipId: string): Promise<void> {
    await this.saveLink(caseId, relatedCaseId, actorMembershipId);
  }

  async dismissLink(caseId: string, relatedCaseId: string, actorMembershipId: string): Promise<void> {
    const [left, right] = [caseId.toLowerCase(), relatedCaseId.toLowerCase()].sort();
    await this.client.query(`
      INSERT INTO case_link (
        organization_id, left_case_id, right_case_id,
        link_origin, state, dismissed_by_id, dismissed_at
      ) VALUES ($1, $2, $3, 'SYSTEM_SUGGESTED', 'DISMISSED', $4, now())
      ON CONFLICT (organization_id, left_case_id, right_case_id) DO UPDATE SET
        state = 'DISMISSED',
        dismissed_by_id = EXCLUDED.dismissed_by_id,
        dismissed_at = now()`, [this.organizationId, left, right, actorMembershipId]);
  }

  async activeAnalysis(caseId: string): Promise<boolean> {
    const result = await this.client.query(`SELECT 1 FROM case_analysis
      WHERE organization_id = $1 AND case_id = $2 AND status IN ('queued', 'running')`, [this.organizationId, caseId]);
    return (result.rowCount ?? 0) > 0;
  }

  async queueAnalysis(caseId: string, run: { runId: string; versionIds: string[]; startedByMembershipId: string; attempt: number }): Promise<void> {
    await this.client.query(`INSERT INTO case_analysis
      (id, organization_id, case_id, status, findings, attempt, input_version_ids, started_by_id)
      VALUES ($1, $2, $3, 'queued', '[]'::jsonb, $4, $5::jsonb, $6)`,
    [run.runId, this.organizationId, caseId, run.attempt, JSON.stringify(run.versionIds), run.startedByMembershipId]);
  }

  async cancelActiveAnalysis(caseId: string): Promise<void> {
    await this.client.query(`UPDATE case_analysis SET status = 'cancelled', findings = '[]'::jsonb, fence_token = NULL
      WHERE organization_id = $1 AND case_id = $2 AND status IN ('queued', 'running')`, [this.organizationId, caseId]);
  }

  async expireStaleAnalysis(caseId: string): Promise<void> {
    await this.client.query(`UPDATE case_analysis SET status = 'failed', findings = '[]'::jsonb, fence_token = NULL
      WHERE organization_id = $1 AND case_id = $2 AND status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at <= now()`,
    [this.organizationId, caseId]);
  }

  async failActiveAnalysis(caseId: string): Promise<void> {
    await this.client.query(`UPDATE case_analysis SET status = 'failed', findings = '[]'::jsonb, fence_token = NULL
      WHERE organization_id = $1 AND case_id = $2 AND status IN ('queued', 'running')`, [this.organizationId, caseId]);
  }

  async claimAnalysis(caseId: string, fence: string): Promise<AnalysisRun | null> {
    const result = await this.client.query<AnalysisRow>(`UPDATE case_analysis
      SET status = 'running', fence_token = $3, lease_expires_at = now() + interval '30 seconds'
      WHERE organization_id = $1 AND case_id = $2 AND status = 'queued'
      RETURNING id AS run_id, status AS state, findings, input_version_ids AS version_ids, started_by_id AS started_by_membership_id, fence_token AS fence, attempt`,
    [this.organizationId, caseId, fence]);
    return result.rows[0] ? mapAnalysis(result.rows[0]) : null;
  }

  async recordAiUsageEvents(requestId: string, events: ProviderUsageEvent[]): Promise<boolean> {
    if (events.some((event) => event.operation !== "MAINTENANCE_ANALYSIS" && event.operation !== "MAINTENANCE_SIMILARITY")) return false;
    return insertAiUsageEvents(this.client, this.organizationId, requestId, events);
  }

  async commitAnalysis(caseId: string, fence: string, state: "succeeded" | "failed", findings: AnalysisFinding[]): Promise<boolean> {
    const result = await this.client.query(`UPDATE case_analysis
      SET status = CASE WHEN lease_expires_at IS NOT NULL AND lease_expires_at <= now() THEN 'failed' ELSE $4 END,
          findings = CASE WHEN lease_expires_at IS NOT NULL AND lease_expires_at <= now() THEN '[]'::jsonb ELSE $5::jsonb END
      WHERE organization_id = $1 AND case_id = $2 AND fence_token = $3 AND status = 'running'`,
    [this.organizationId, caseId, fence, state, JSON.stringify(findings)]);
    return (result.rowCount ?? 0) === 1;
  }

  async latestAnalysis(caseId: string): Promise<AnalysisRun | null> {
    const result = await this.client.query<AnalysisRow>(`SELECT id AS run_id, status AS state, findings, input_version_ids AS version_ids, started_by_id AS started_by_membership_id, fence_token AS fence, attempt
      FROM case_analysis WHERE organization_id = $1 AND case_id = $2
      ORDER BY created_at DESC LIMIT 1`, [this.organizationId, caseId]);
    return result.rows[0] ? mapAnalysis(result.rows[0]) : null;
  }

  async listLinks(caseId: string): Promise<string[]> {
    const rows = await this.listLinkRecords(caseId);
    return rows.filter((row) => row.state === "ACTIVE").map((row) => row.relatedCaseId);
  }

  async listLinkRecords(caseId: string): Promise<CaseLinkRecord[]> {
    const result = await this.client.query<{
      related: string;
      link_origin: CaseLinkRecord["linkOrigin"];
      state: CaseLinkRecord["state"];
      similarity_score: number | null;
    }>(`
      SELECT CASE WHEN left_case_id = $2 THEN right_case_id ELSE left_case_id END AS related,
             link_origin,
             state,
             similarity_score
        FROM case_link
       WHERE organization_id = $1 AND (left_case_id = $2 OR right_case_id = $2)
       ORDER BY created_at DESC`,
    [this.organizationId, caseId]);
    return result.rows.map((row) => ({
      relatedCaseId: row.related,
      linkOrigin: row.link_origin,
      state: row.state,
      similarityScore: row.similarity_score,
    }));
  }

  async listPublicationRequests(caseId: string) {
    const result = await this.client.query<{
      submission_id: string;
      request_type: "CONTENT" | "WITHDRAWAL";
      status: "PENDING_REVIEW" | "APPROVED" | "REJECTED";
      publication_state: string;
      version_label: string | null;
      title: string;
      submitted_at: Date;
    }>(`SELECT r.submission_id, r.request_type, r.status, r.publication_state, r.version_label, r.title, r.submitted_at
        FROM list_maintenance_publication_requests($1::uuid) r
        JOIN review_submission s ON s.id = r.submission_id
       WHERE s.organization_id = $2`, [caseId, this.organizationId]);
    return result.rows.map((row) => ({
      submissionId: row.submission_id,
      requestType: row.request_type,
      status: row.status,
      publicationState: row.publication_state,
      versionLabel: row.version_label,
      title: row.title,
      submittedAt: row.submitted_at.toISOString(),
    }));
  }

  async notifyOwnerDepartmentHandoff(caseId: string, key: string, message: string): Promise<number> {
    const result = await this.client.query<{ notified: number }>(
      `SELECT notify_owner_department_handoff($1::uuid, $2::text, $3::text) AS notified`,
      [caseId, key, message],
    );
    return result.rows[0]?.notified ?? 0;
  }

  async markRead(membershipId: string, caseId: string): Promise<void> {
    await this.client.query(`UPDATE notification SET read_at = now()
      WHERE organization_id = $1 AND resource_id = $2 AND recipient_id = $3
        AND event_type = 'MAINTENANCE_CASE_UPDATED' AND read_at IS NULL`, [this.organizationId, caseId, membershipId]);
  }
}
