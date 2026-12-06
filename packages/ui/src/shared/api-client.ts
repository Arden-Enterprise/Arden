import type { AnswerStatus } from "./question-context";
import { parsePublishedVersions, parseReviewChanges } from "../knowledge/versionHistoryResponse";
import type { Platform } from "./types";
import { rememberReturnPath } from "../app/workspaceRoute";
import type {
  AnswerScopeFilter,
  BoundUiSurface,
  DocumentContributor,
  DocumentRelationshipType,
  GraphRelationshipEdge,
  HydratedDocumentSummary,
  KnowledgeGraphPayload,
  KnowledgeGraphQuery,
  KnowledgeMetadata,
  KnowledgeType,
  PublicationScope,
  SubmissionReviewResult,
  TurnHydration,
} from "@arden/domain";

export type TargetReaders = { mode: "ORGANIZATION" | "DEPARTMENT" | "SELECTED_MEMBERS";
  departmentId: string | null; memberIds: string[] };
export type MaintenanceCorrectionLocation = { page: number; offset: number; length: number; contentHash: string };
export type NotificationTarget = { view: "review-queue"; id: string } | { view: "knowledge"; publicationId?: string }
  /** Decision 0032/0044: Submissions or direct draft editor when `openDraft` is set (Owner Dept handoff). */
  | { view: "contribution"; documentId: string; openDraft?: boolean; correction?: MaintenanceCorrectionLocation; correctionRequestId?: string }
  /** Decision 0034: a private item shared directly with this member. */
  | { view: "shared-item"; itemId: string }
  | { view: "reported-case"; caseId: string }
  | { view: "maintenance-case"; caseId: string };
export type NotificationItem = {
  id: string;
  type: "REVIEW_REQUESTED" | "REVIEW_APPROVED" | "REVIEW_REJECTED" | "PUBLICATION_ACTIVE"
    | "PUBLICATION_FAILED" | "DOCUMENT_SHARED_PERSONAL" | "DOCUMENT_SHARED_GROUP"
    | "PRIMARY_DEPARTMENT_CHANGED" | "REVIEWER_GRANT_CREATED" | "REVIEWER_GRANT_REVOKED" | "DOCUMENT_SHARED_DIRECT"
    | "MAINTENANCE_CASE_UPDATED" | "PUBLICATION_EXPIRING" | "PUBLICATION_RENEWAL_ON_BEHALF"
    | "DOCUMENT_INSPECTED" | "PUBLICATION_WITHDRAWN" | "ADMIN_DEPARTMENT_CHANGED" | "MEMBER_REMOVED";
  message: string;
  createdAt: string;
  readAt: string | null;
  target?: NotificationTarget;
};
export type NotificationPage = { items: NotificationItem[]; unreadCount: number; nextCursor: string | null };
export type NotificationRealtimeCredential = {
  endpoint: string; apiKey: string; accessToken: string; topic: string; expiresAt: string;
};
export type KnowledgeCatalogEntry = { id: string; name: string; description: string; status: "ACTIVE" | "INACTIVE"; version: number };
export type KnowledgeCollection = KnowledgeCatalogEntry & { cover: "handbook" | "production"; documentIds: string[]; allowedTypes?: KnowledgeType[] | null };
export type KnowledgeCatalog = { canManage: boolean; collections: KnowledgeCollection[] };
export type KnowledgeCatalogWrite = { name: string; description: string; status: "ACTIVE" | "INACTIVE";
  cover?: "handbook" | "production"; documentIds?: string[]; allowedTypes?: KnowledgeType[] };
export type CollectionPlacement = { documentId: string; collectionId: string | null; revision: number };
import type {} from "./desktop-session";
import { isKnowledgeClassification, type KnowledgeClassification } from "./knowledge-classification";

export type OrganizationMembership = {
  organization: { id: string; name: string };
  status: string;
  departmentId?: string | null;
  departmentName?: string | null;
  roleCodes: string[];
  /** Active role display names; older servers omit this field. Internal IAM permissions are excluded. */
  roleNames?: string[];
  canUsePrivateWorkspace: boolean;
  /** Organization Admin or an active reviewer grant. Older servers omit it; the UI then keeps Reviews visible. */
  canReview?: boolean;
};
export type CurrentSession = {
  actor: { id: string; email?: string; fullName?: string | null; emailVerified?: boolean };
  account: { passwordSetupRequired: boolean };
  sessionExpiresAt?: string;
  pendingInvitationToken?: string | null;
  memberships: OrganizationMembership[];
  testMode?: boolean;
};
export type OrganizationAdministration = {
  departments: Array<{ id: string; name: string; code?: string; isBase?: boolean; defaultRoleId: string; defaultRoleName: string }>;
  roles: Array<{ id: string; name: string; code: string; isDefault: boolean }>;
  members: Array<{ id: string; email: string; name: string; status: string; departmentId: string | null; departmentIds?: string[]; isOrganizationAdmin: boolean;
    /** Decision 0050: the server says whether the current administrator may remove this member. */
    canRemove?: boolean; roleIds: string[]; roleNames: string[] }>;
  invitations: Array<{ id: string; email: string; departmentId: string | null; status: string; expiresAt: string }>;
  /** Permissions Root turned on for the signed-in admin; absent from older servers, which means show everything. */
  permissions?: IamPermission[];
};

export type CreatedKnowledgeDraft = {
  id: string;
  organizationId: string;
  title: string;
  body: string;
  classification: KnowledgeClassification;
  version: number;
};

export type KnowledgeOptions = {
  departments: Array<{ id: string; name: string }>;
  /**
   * The member's primary department, which owns and reviews their drafts (decision 0014). Undefined means the
   * server predates that rule and still expects the author to choose a responsible department.
   */
  primaryDepartmentId?: string | null;
  /** Undefined means the server predates organization-scoped reviewer grants. */
  organizationReviewerAvailable?: boolean;
  audiences: Array<{ id: string; name: string; departmentId: string | null;
    kind: "ORGANIZATION_ALL" | "DEPARTMENT_ALL" | "GROUP" }>;
};
export type ActiveEditorState = {
  isSelf: boolean;
  displayName: string | null;
  updatedAt: string;
  stale: boolean;
};
export type KnowledgeDraftRecord = {
  management?: KnowledgeMetadata | null;
  hasPublishedVersion?: boolean;
  isOriginalAuthor?: boolean;
  originalAuthorDisplayName?: string | null;
  activeEditor?: ActiveEditorState | null;
  canDiscardUpdate?: boolean;
  targetReaders?: TargetReaders | null;
  id: string;
  organizationId: string;
  title: string;
  classification: KnowledgeClassification;
  status: "ACTIVE";
  hasPendingSubmission: boolean;
  body: string;
  pdfBase64?: string;
  responsibleDepartmentId: string | null;
  targetScopeType: "ORGANIZATION" | "DEPARTMENT" | null;
  currentVersion: { id: string; version: number; mimeType: "text/plain" | "application/pdf"; contentHash: string };
  createdAt: string;
  updatedAt: string;
};
export type KnowledgeDraftVersionSummary = {
  id: string;
  version: number;
  mimeType: "text/plain" | "application/pdf";
  createdAt: string;
};
export type KnowledgeDraftVersionRecord = KnowledgeDraftVersionSummary & { body: string; pdfBase64?: string };
export type KnowledgeDraftSummary = {
  canDelete?: boolean;
  isOriginalAuthor?: boolean;
  originalAuthorDisplayName?: string | null;
  activeEditor?: ActiveEditorState | null;
  canDiscardUpdate?: boolean;
  management?: KnowledgeMetadata | null;
  hasPublishedVersion?: boolean;
  targetReaders?: TargetReaders | null;
  id: string;
  organizationId: string;
  title: string;
  classification: KnowledgeClassification;
  responsibleDepartmentId: string | null;
  targetScopeType: "ORGANIZATION" | "DEPARTMENT" | null;
  versionId: string;
  mimeType: "text/plain" | "application/pdf";
  contentHash: string;
  currentVersion: number;
  hasPendingSubmission: boolean;
  createdAt: string;
  updatedAt: string;
};
export type KnowledgeSubmission = {
  management?: (KnowledgeMetadata & { releaseKind?: "NEW" | "UPDATED" }) | null;
  proposedTargetReaders?: TargetReaders | null;
  approvedTargetReaders?: TargetReaders | null;
  id: string;
  draftId: string;
  snapshotVersionId: string;
  title: string;
  classification: KnowledgeClassification;
  responsibleDepartmentId: string;
  targetScopeType: "ORGANIZATION" | "DEPARTMENT";
  targetDepartmentId: string | null;
  contentHash: string;
  status: "PENDING_REVIEW" | "APPROVED" | "REJECTED" | "WITHDRAWN";
  publicationState: "NONE" | "PREPARING" | "ACTIVE" | "FAILED" | "SUPERSEDED" | "WITHDRAWN";
  submittedAt: string;
  publishedVersionId: string | null;
  decisionComment: string | null;
  /** T6.1/T6.2: CONTENT, or a READER_CHANGE / WITHDRAWAL request about the current publication. */
  requestType?: "CONTENT" | "READER_CHANGE" | "WITHDRAWAL" | "RENEWAL";
  requestReason?: string | null;
  /** T6.3: why preparation failed, only while publicationState is FAILED. Only TEMPORARY can be retried. */
  publicationFailure?: "TEMPORARY" | "CONTENT" | "SYSTEM" | null;
  /** Historical provenance; new direct withdrawals require Organization Admin authority (0024). */
  withdrawal?: { by: "REVIEWER" | "ORGANIZATION_ADMIN"; reason: string; at: string } | null;
  /** RENEWAL only (decision 0032): the requested Valid until (null = no expiry). */
  renewal?: { expirationDate: string | null; onBehalfOfAuthor: boolean } | null;
};
export type AssignedKnowledgeReview = {
  submissionId: string;
  snapshotId: string;
  title: string;
  departmentId: string;
  classification: KnowledgeClassification;
  submittedAt: string;
  approvalBlocked: boolean;
  /** Snapshot draft version (v1, v2…); absent from older servers. */
  versionNo?: number;
  /** Submitter's display name, visible to reviewers; absent or null when unavailable. */
  authorName?: string | null;
  /** T6.1: what the request asks for; absent from older servers means CONTENT. */
  requestType?: "CONTENT" | "READER_CHANGE" | "WITHDRAWAL" | "RENEWAL";
};
/** A submission the signed-in reviewer already decided (REV-02 history). */
export type DecidedKnowledgeReview = {
  submissionId: string;
  title: string;
  departmentId: string;
  classification: KnowledgeClassification;
  versionNo: number;
  decision: "APPROVED" | "REJECTED";
  decidedAt: string;
  submittedAt: string;
  publicationState: KnowledgeSubmission["publicationState"];
  authorName: string | null;
};
/** Proposed readers resolved for the reviewer (T2.1/T2.2); members are listed only for a selected-member proposal. */
export type ProposedReadersDetail = {
  mode: TargetReaders["mode"];
  department: { id: string; name: string } | null;
  members: Array<{ membershipId: string; displayName: string | null }>;
};
export type KnowledgeReviewDetail = KnowledgeSubmission & {
  reviewAiAvailable?: boolean;
  /** Absent from older servers and null for a legacy audience submission. */
  proposedReaders?: ProposedReadersDetail | null;
  body: string;
  mimeType: "text/plain" | "application/pdf";
  pdfBase64?: string;
  submittedByMembershipId: string;
};
export type PublishedKnowledge = {
  /** Detail-only actor-relative authorship, computed by Core; no author identity is exposed. */
  isAuthor?: boolean;
  earlier?: boolean;
  currentPublishedVersionId?: string;
  id: string;
  draftId: string;
  title: string;
  classification: KnowledgeClassification;
  responsibleDepartmentId: string;
  /** Display metadata, independent of the author's permitted department choices. */
  responsibleDepartmentName?: string | null;
  management?: (KnowledgeMetadata & { releaseKind?: "NEW" | "UPDATED" }) | null;
  versionLabel?: string;
  summary?: string;
  /** Approved readers without member identities; null for publications from before Target Readers. */
  targetReaders?: { mode: TargetReaders["mode"]; departmentId: string | null } | null;
  contentHash: string;
  /** Published date of the current version (Home UPDATED column). */
  publishedAt: string;
  validFrom: string;
  validUntil: string | null;
  /** Home AUTHOR column: the active author's display name; null shows "—" (decision 0032). */
  authorName?: string | null;
  /** ADR 0044 provenance metadata (never includes reviewer identities). */
  originalAuthorId?: string | null;
  originalAuthorDisplayName?: string | null;
  contributors?: DocumentContributor[];
  canUpdate?: boolean;
  activeEditor?: ActiveEditorState | null;
  canEditRelationships?: boolean;
  body?: string;
  mimeType?: "text/plain" | "application/pdf";
  pdfBase64?: string;
};
export type ReviewerGrant = {
  id: string;
  reviewerMembershipId: string;
  scope: "DEPARTMENT" | "ORGANIZATION";
  departmentId: string | null;
  classifications: KnowledgeClassification[];
  level: "STANDARD" | "SPECIALIST" | "SENIOR";
  validFrom: string;
  validUntil: string | null;
  status: "ACTIVE" | "INACTIVE";
};
export type AnswerFeedback = "GOOD" | "BAD" | null;
export type AskArdenSummarySource = { sourceRequestId: string; documentId: string; publishedVersionId: string };
export type AskArdenAnswer = {
  requestId?: string;
  conversationId?: string;
  revision?: number;
  turnId?: string;
  feedback?: AnswerFeedback;
  feedbackToken?: string;
  noteCoverage?: "FULL" | "PARTIAL";
  documentFocusCleared?: boolean;
  status: AnswerStatus;
  answer: string;
  citations: Array<{
    documentId: string;
    versionId: string;
    blockId?: string;
    page?: number;
    excerpt: string;
    title: string;
    version: string;
    scope: string;
    classification: KnowledgeClassification;
    startOffset?: number;
    endOffset?: number;
  }>;
  uiSurface?: BoundUiSurface | null;
  turnHydration?: TurnHydration | null;
  hydratedDocuments?: Record<string, HydratedDocumentSummary>;
};
export type AiConversationSummary = { id: string; title: string; revision: number; updatedAt: string };
export type AiConversation = AiConversationSummary & {
  hasMore?: boolean;
  hydratedDocuments?: Record<string, HydratedDocumentSummary>;
  turns: Array<{
    id: string; requestId: string; question: string; sequence: number; answer: string;
    status: AnswerStatus | "UNAVAILABLE";
    citations: AskArdenAnswer["citations"];
    feedback?: AnswerFeedback;
    uiSurface?: BoundUiSurface | null;
    turnHydration?: TurnHydration | null;
  }>;
};

export type SystemConsoleQuery = { from: string; to: string; search?: string; status?: string; page?: number; pageSize?: number; organizationId?: string };
export type SystemConsoleReport = Record<string, unknown>;
export type SystemSetupStatus = { needsInitialSetup: boolean; hasOrganizations: boolean };
export type SystemAdminSession = {
  administrator: {
    id: string;
    email: string;
    fullName: string;
    canManageSystemAdmins: boolean;
  };
  sessionExpiresAt: string;
};

export function getSystemSetupStatus(platform: Platform): Promise<SystemSetupStatus> {
  return request(platform, "/api/v1/system/setup/status");
}

export function completeSystemSetup(
  platform: Platform,
  input: { setupToken: string; email: string; fullName: string; password: string },
): Promise<SystemAdminSession> {
  return request(platform, "/api/v1/system/setup", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function systemSignIn(platform: Platform, email: string, password: string): Promise<SystemAdminSession> {
  return request(platform, "/api/v1/system/auth/sign-in", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export type SystemConsoleReportName = "overview" | "organizations" | "knowledge" | "ai-usage" | "contributions"
  | "feedback" | "quality" | "health" | "private-feedback";

/** Revokes the server-side System Admin session; on desktop the persisted cookies are always cleared. */
export async function systemSignOut(platform: Platform): Promise<void> {
  if (platform !== "desktop") {
    await request<void>(platform, "/api/v1/system/auth/sign-out", { method: "POST" });
    return;
  }
  const bridge = requireDesktopBridge();
  try { await request<void>(platform, "/api/v1/system/auth/sign-out", { method: "POST" }); }
  finally { await bridge.clearSession(); }
}

export async function restoreSystemSession(platform: Platform): Promise<SystemAdminSession | null> {
  try {
    return await request<SystemAdminSession>(platform, "/api/v1/system/auth/me");
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

const systemConsoleReportPath: Record<SystemConsoleReportName, string> = {
  overview: "overview", organizations: "organizations", health: "health", knowledge: "reports/knowledge",
  "ai-usage": "reports/ai-usage", contributions: "reports/contributions", feedback: "reports/feedback",
  quality: "reports/quality", "private-feedback": "analytics/private-feedback",
};

export function getSystemConsoleReport(platform: Platform, report: SystemConsoleReportName,
  query: SystemConsoleQuery): Promise<SystemConsoleReport> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== "") params.set(key, String(value));
  return request(platform, `/api/v1/system/${systemConsoleReportPath[report]}?${params}`);
}
export function getSystemConsoleOrganization(platform: Platform, organizationId: string,
  query: SystemConsoleQuery): Promise<SystemConsoleReport> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== "") params.set(key, String(value));
  return request(platform, `/api/v1/system/organizations/${organizationId}?${params}`);
}

function knowledgePath(organizationId: string): string {
  return `/api/v1/organizations/${organizationId}/knowledge`;
}

export function loadKnowledgeOptions(platform: Platform, organizationId: string): Promise<KnowledgeOptions> {
  return request(platform, `${knowledgePath(organizationId)}/options`);
}

async function loadPublishingList<T extends { id: string }>(platform: Platform, path: string): Promise<T[]> {
  const items = new Map<string, T>();
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const separator = path.includes("?") ? "&" : "?";
    const page: { items: T[]; nextCursor?: string } = await request(platform,
      cursor ? `${path}${separator}${new URLSearchParams({ cursor })}` : path);
    for (const item of page.items) if (!items.has(item.id)) items.set(item.id, item);
    cursor = page.nextCursor;
    if (cursor) {
      if (seen.has(cursor)) throw new Error("The list couldn’t be loaded. Try again.");
      seen.add(cursor);
    }
  } while (cursor);
  return [...items.values()];
}

export function listKnowledgeDrafts(platform: Platform, organizationId: string, scope: "MY" | "DEPARTMENT" = "MY"): Promise<KnowledgeDraftSummary[]> {
  const suffix = scope === "DEPARTMENT" ? "?scope=DEPARTMENT" : "";
  return loadPublishingList(platform, `${knowledgePath(organizationId)}/drafts${suffix}`);
}

export function discardUpdateDraft(platform: Platform, organizationId: string,
  draftId: string, version: number): Promise<{ discarded: true }> {
  return request(platform, `${knowledgePath(organizationId)}/drafts/${draftId}/discard-update`, {
    method: "POST", headers: { "If-Match": `"${version}"` },
  });
}

export function transferDocumentOwnerDepartment(platform: Platform, organizationId: string,
  documentId: string, targetDepartmentId: string, reason: string): Promise<{ transferred: true }> {
  return request(platform, `${knowledgePath(organizationId)}/documents/${documentId}/transfer-department`, {
    method: "POST", body: JSON.stringify({ targetDepartmentId, reason }),
  });
}

export function deleteKnowledgeDraft(platform: Platform, organizationId: string,
  draftId: string, version: number): Promise<{ deleted: true }> {
  return request(platform, `${knowledgePath(organizationId)}/drafts/${draftId}/delete`, {
    method: "POST", headers: { "If-Match": `"${version}"` },
  });
}

export function loadKnowledgeDraft(platform: Platform, organizationId: string, draftId: string): Promise<KnowledgeDraftRecord> {
  return request(platform, `${knowledgePath(organizationId)}/drafts/${draftId}`);
}

export async function listKnowledgeDraftVersions(platform: Platform, organizationId: string,
  draftId: string): Promise<KnowledgeDraftVersionSummary[]> {
  const response = await request<{ items: KnowledgeDraftVersionSummary[] }>(platform,
    `${knowledgePath(organizationId)}/drafts/${draftId}/versions`);
  return response.items;
}

export function loadKnowledgeDraftVersion(platform: Platform, organizationId: string,
  draftId: string, versionId: string): Promise<KnowledgeDraftVersionRecord> {
  return request(platform, `${knowledgePath(organizationId)}/drafts/${draftId}/versions/${versionId}`);
}

export function createNewKnowledgeDraft(platform: Platform, organizationId: string,
  // Decision 0013: classification is optional; the server defaults a new draft to INTERNAL.
  input: { title: string; body: string; classification?: KnowledgeClassification }, idempotencyKey: string): Promise<KnowledgeDraftRecord> {
  return request(platform, `${knowledgePath(organizationId)}/drafts/new`, {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input),
  });
}

export async function createPdfKnowledgeDraft(platform: Platform, organizationId: string,
  input: { title: string; classification?: KnowledgeClassification } & ({ file: File } | { uploadedPdfId: string }),
  idempotencyKey: string): Promise<KnowledgeDraftRecord> {
  const source = "file" in input ? { pdfBase64: await encodeKnowledgePdf(input.file) } : { uploadedPdfId: input.uploadedPdfId };
  return request(platform, `${knowledgePath(organizationId)}/drafts/pdf`, {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ title: input.title, classification: input.classification, ...source }),
  });
}

export type UploadedPdf = { id: string; name: string; sizeBytes: number | null; createdAt: string };
export type UploadedPdfContent = UploadedPdf & { pdfBase64: string };
const uploadedPdfsPath = (organizationId: string) => `${knowledgePath(organizationId)}/uploaded-pdfs`;

export async function listUploadedPdfs(platform: Platform, organizationId: string): Promise<UploadedPdf[]> {
  return (await request<{ items: UploadedPdf[] }>(platform, uploadedPdfsPath(organizationId))).items;
}

export async function uploadPdf(platform: Platform, organizationId: string, file: File, name: string, key: string): Promise<UploadedPdf> {
  const pdfBase64 = await encodeKnowledgePdf(file);
  return request(platform, uploadedPdfsPath(organizationId), {
    method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ name, pdfBase64 }),
  });
}

export function loadUploadedPdf(platform: Platform, organizationId: string, id: string): Promise<UploadedPdfContent> {
  return request(platform, `${uploadedPdfsPath(organizationId)}/${id}`);
}

export function deleteUploadedPdf(platform: Platform, organizationId: string, id: string): Promise<{ deleted: true }> {
  return request(platform, `${uploadedPdfsPath(organizationId)}/${id}/delete`, { method: "POST" });
}

async function encodeKnowledgePdf(file: File): Promise<string> {
  if (!/\.pdf$/i.test(file.name) || file.size === 0 || file.size > 5 * 1024 * 1024) {
    throw new ApiError(0, "Choose a PDF file up to 5 MB.");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

export async function replaceKnowledgePdf(platform: Platform, organizationId: string, draftId: string, version: number,
  file: File, patch: Parameters<typeof saveKnowledgeDraft>[4]): Promise<KnowledgeDraftRecord> {
  const pdfBase64 = await encodeKnowledgePdf(file);
  return request(platform, `${knowledgePath(organizationId)}/drafts/${draftId}`, {
    method: "PATCH", headers: { "If-Match": `"${version}"` }, body: JSON.stringify({ ...patch, pdfBase64 }),
  });
}

export function saveKnowledgeDraft(platform: Platform, organizationId: string, draftId: string, version: number,
  patch: Partial<Pick<KnowledgeDraftRecord, "title" | "body" | "classification" | "responsibleDepartmentId" | "targetScopeType">> & {
    management?: KnowledgeMetadata; targetReaders?: TargetReaders; pdfBase64?: string }): Promise<KnowledgeDraftRecord> {
  return request(platform, `${knowledgePath(organizationId)}/drafts/${draftId}`, {
    method: "PATCH", headers: { "If-Match": `"${version}"` }, body: JSON.stringify(patch),
  });
}

export function generateDraftSummary(
  platform: Platform,
  organizationId: string,
  draftId: string,
  signal?: AbortSignal,
): Promise<{ summary: string }> {
  return request(
    platform,
    `${knowledgePath(organizationId)}/drafts/${draftId}/summary-draft`,
    { method: "POST", ...(signal ? { signal } : {}) },
    platform === "web" ? 45_000 : undefined,
  );
}

export function loadKnowledgeCatalog(platform: Platform, organizationId: string): Promise<KnowledgeCatalog> {
  return request(platform, `${knowledgePath(organizationId)}/catalog`);
}
function parseCollectionPlacement(value: unknown): CollectionPlacement {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid document placement response.");
  const row = value as Record<string, unknown>;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (typeof row.documentId !== "string" || !uuid.test(row.documentId)
    || !(row.collectionId === null || (typeof row.collectionId === "string" && uuid.test(row.collectionId)))
    || typeof row.revision !== "number" || !Number.isSafeInteger(row.revision) || row.revision < 0) throw new Error("Invalid document placement response.");
  return { documentId: row.documentId, collectionId: row.collectionId, revision: row.revision };
}
export async function loadCollectionPlacement(platform: Platform, organizationId: string, documentId: string): Promise<CollectionPlacement> {
  return parseCollectionPlacement(await request(platform, `${knowledgePath(organizationId)}/catalog/placements/${documentId}`));
}
export async function saveCollectionPlacement(platform: Platform, organizationId: string, current: CollectionPlacement,
  collectionId: string | null): Promise<CollectionPlacement> {
  return parseCollectionPlacement(await request(platform, `${knowledgePath(organizationId)}/catalog/placements/${current.documentId}`, {
    method: "PATCH", headers: { "If-Match": `"placement-${current.revision}"` }, body: JSON.stringify({ collectionId }),
  }));
}
// Catalog configuration no longer changes document placement. Older picker payloads
// receive CATALOG_UPGRADE_REQUIRED until the management UI adopts this contract.
export function saveKnowledgeCatalogEntry(platform: Platform, organizationId: string, kind: "collections",
  entry: KnowledgeCatalogEntry | null, input: KnowledgeCatalogWrite): Promise<KnowledgeCatalogEntry> {
  return request(platform, `${knowledgePath(organizationId)}/catalog/${kind}${entry ? `/${entry.id}` : ""}`, {
    method: entry ? "PATCH" : "POST", body: JSON.stringify(input),
    headers: entry ? { "If-Match": `"catalog-${entry.version}"` } : {},
  });
}
/** Decision 0021: a member of the organization found by name or email (Google Drive style). */
export type KnowledgeReaderMatch = { id: string; name: string; email?: string; department?: string | null };
export async function findKnowledgeReaders(platform: Platform, organizationId: string, query: string, ids: string[] = [], reviewId?: string) {
  const reviewFilter = reviewId ? `&reviewId=${encodeURIComponent(reviewId)}` : "";
  return (await request<{ items: KnowledgeReaderMatch[] }>(platform,
    `${knowledgePath(organizationId)}/catalog/readers?q=${encodeURIComponent(query)}&ids=${encodeURIComponent(ids.join(","))}${reviewFilter}`)).items;
}

export function submitKnowledgeDraft(platform: Platform, organizationId: string, draftId: string,
  version: number, idempotencyKey: string, correctionRequestId?: string): Promise<KnowledgeSubmission> {
  const correction = correctionRequestId ? `/${encodeURIComponent(correctionRequestId)}` : "";
  return request(platform, `${knowledgePath(organizationId)}/drafts/${draftId}/submit${correction}`, {
    method: "POST", headers: { "If-Match": `"${version}"`, "Idempotency-Key": idempotencyKey },
  });
}

/** T5.1: the author withdraws their own pending submission; it leaves the review queue. */
/** T6.3: prepare an approved snapshot again after a temporary failure. Idempotent by state; no new review. */
export function retryKnowledgePublication(platform: Platform, organizationId: string,
  submissionId: string): Promise<KnowledgeSubmission> {
  return request(platform, `${knowledgePath(organizationId)}/submissions/${submissionId}/publication-retry`, { method: "POST" });
}

export function withdrawKnowledgeSubmission(platform: Platform, organizationId: string,
  submissionId: string): Promise<KnowledgeSubmission> {
  return request(platform, `${knowledgePath(organizationId)}/submissions/${submissionId}/withdraw`, { method: "POST" });
}

export function listKnowledgeSubmissions(platform: Platform, organizationId: string): Promise<KnowledgeSubmission[]> {
  return loadPublishingList(platform, `${knowledgePath(organizationId)}/submissions`);
}

/** Pending queue plus the reviewer's decided submissions; servers before REV-02 return no history. */
export async function listKnowledgeReviewBoard(platform: Platform, organizationId: string):
  Promise<{ items: AssignedKnowledgeReview[]; decided: DecidedKnowledgeReview[] }> {
  const result = await request<{ items: AssignedKnowledgeReview[]; decided?: DecidedKnowledgeReview[] }>(
    platform, `${knowledgePath(organizationId)}/reviews`);
  return { items: result.items, decided: Array.isArray(result.decided) ? result.decided : [] };
}

export function loadKnowledgeReview(platform: Platform, organizationId: string, submissionId: string): Promise<KnowledgeReviewDetail> {
  return request(platform, `${knowledgePath(organizationId)}/reviews/${submissionId}`);
}

export function runSubmissionReview(platform: Platform, organizationId: string, review: KnowledgeReviewDetail,
  signal: AbortSignal): Promise<SubmissionReviewResult> {
  return request(platform, `${knowledgePath(organizationId)}/reviews/${review.id}/ai-review`, {
    method: "POST", signal,
    body: JSON.stringify({ snapshotVersionId: review.snapshotVersionId, snapshotContentHash: review.contentHash }),
  }, platform === "web" ? 85_000 : undefined);
}

/**
 * `approvedReaders` (T2.1) keeps or narrows the proposed readers on approval; omit it to approve them as proposed.
 * The server rejects widening (409 READERS_WIDENED) and invalid selections (400 INVALID_READERS).
 */
export function decideKnowledgeReview(platform: Platform, organizationId: string, detail: KnowledgeReviewDetail,
  action: "APPROVE" | "REJECT", comment: string | null, idempotencyKey: string,
  approvedReaders?: TargetReaders): Promise<KnowledgeSubmission> {
  return request(platform, `${knowledgePath(organizationId)}/reviews/${detail.id}/decisions`, {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ action, expectedSnapshotVersionId: detail.snapshotVersionId,
      expectedContentHash: detail.contentHash, comment, ...(approvedReaders ? { approvedReaders } : {}) }),
  });
}

export type GovernanceReaderMode = "ORGANIZATION" | "DEPARTMENT" | "SELECTED_MEMBERS";
/** Decision 0023 catalog row: metadata only. */
export type GovernancePublication = {
  documentId: string; publishedVersionId: string; title: string; responsibleDepartmentId: string | null;
  readerMode: GovernanceReaderMode; readerDepartmentId: string | null; versionLabel: string | null;
  snapshotVersionNo: number | null; publishedAt: string; openReports: number;
  /** The Admin already reads it in the Library, so no inspection is needed. */
  readable: boolean;
};
export type GovernanceDocument = {
  documentId: string; publishedVersionId: string; title: string; mimeType: string; contentHash: string;
  body: string; pdfBase64?: string; responsibleDepartmentId: string | null;
  readers: { mode: GovernanceReaderMode; departmentId: string | null; names?: string[] };
};
export type GovernanceInspection = GovernanceDocument & { inspectionId: string; reason: string; expiresAt: string };
export type PublicationReport = {
  id: string; documentId: string; publishedVersionId: string; title: string; message: string; reporterName: string;
  createdAt: string; stillCurrent: boolean;
  /** The actor is the responsible reviewer and can open the responsible view. */
  canView: boolean;
  resolution?: "DISMISSED" | "WITHDRAWN" | null;
};

export async function listGovernancePublications(platform: Platform, organizationId: string): Promise<GovernancePublication[]> {
  return (await request<{ items: GovernancePublication[] }>(platform, `${knowledgePath(organizationId)}/governance/publications`)).items;
}

/** Opens an audited inspection; the reason is recorded before any content is served. */
export async function openGovernanceInspection(platform: Platform, organizationId: string, documentId: string,
  reason: string): Promise<string> {
  return (await request<{ inspectionId: string }>(platform,
    `${knowledgePath(organizationId)}/governance/publications/${documentId}/inspections`,
    { method: "POST", body: JSON.stringify({ reason }) })).inspectionId;
}

export function loadGovernanceInspection(platform: Platform, organizationId: string, inspectionId: string): Promise<GovernanceInspection> {
  return request(platform, `${knowledgePath(organizationId)}/governance/inspections/${inspectionId}`);
}

export function loadResponsiblePublication(platform: Platform, organizationId: string, documentId: string): Promise<GovernanceDocument> {
  return request(platform, `${knowledgePath(organizationId)}/documents/${documentId}/responsible-view`);
}

/** Decision 0024: direct withdrawal only by a current Organization Admin. */
export async function withdrawPublication(platform: Platform, organizationId: string, documentId: string, reason: string): Promise<void> {
  await request(platform, `${knowledgePath(organizationId)}/documents/${documentId}/withdrawal`,
    { method: "POST", body: JSON.stringify({ reason }) });
}

export async function listClosedPublicationReports(platform: Platform, organizationId: string, cursor?: string): Promise<{
  items: PublicationReport[]; nextCursor: string | null;
}> {
  const query = new URLSearchParams({ disposition: "closed" });
  if (cursor) query.set("cursor", cursor);
  return request(platform, `${knowledgePath(organizationId)}/reports?${query}`);
}

export type PublicationChangeRequest =
  | { type: "READER_CHANGE"; reason: string; targetReaders: TargetReaders }
  | { type: "WITHDRAWAL"; reason: string };

/** T6.1: the author asks a reviewer to replace the readers of a published document, or to withdraw it. */
export function requestPublicationChange(platform: Platform, organizationId: string, documentId: string,
  input: PublicationChangeRequest, idempotencyKey: string): Promise<KnowledgeSubmission> {
  return request(platform, `${knowledgePath(organizationId)}/documents/${documentId}/change-requests`, {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input),
  });
}

/** Decision 0032: validity of current publications the caller is responsible for (author, reviewer, Admin). */
export type PublicationRenewalState = {
  documentId: string; publishedVersionId: string; title: string; responsibleDepartmentId: string | null;
  /** Effective Valid until (YYYY-MM-DD); null means no expiry. */
  expirationDate: string | null; renewalPending: boolean; authorActive: boolean; isAuthor: boolean; canRenew: boolean;
  /** Active author's display name; null when the author is no longer active. */
  authorName?: string | null;
  /** The renewal waiting for review. `canDecide`: you are the author of a request made on your behalf (0032). */
  pending?: { submissionId: string; snapshotVersionId: string; contentHash: string; onBehalfOfAuthor: boolean;
    requestedByName: string | null; reason: string; expirationDate: string | null; requestedAt: string;
    authorWindowUntil: string | null; canDecide: boolean } | null;
};

/** Decision 0032: the author approves or rejects a renewal asked on their behalf (same decision endpoint). */
export function decidePublicationRenewal(platform: Platform, organizationId: string,
  pending: NonNullable<PublicationRenewalState["pending"]>, action: "APPROVE" | "REJECT", comment: string | null,
  idempotencyKey: string): Promise<KnowledgeSubmission> {
  return request(platform, `${knowledgePath(organizationId)}/reviews/${pending.submissionId}/decisions`, {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ action, expectedSnapshotVersionId: pending.snapshotVersionId,
      expectedContentHash: pending.contentHash, comment }),
  });
}

export async function listPublicationRenewals(
  platform: Platform,
  organizationId: string,
  documentId?: string,
): Promise<PublicationRenewalState[]> {
  const query = documentId ? `?documentId=${encodeURIComponent(documentId)}` : "";
  const result = await request<{ items: PublicationRenewalState[] }>(platform, `${knowledgePath(organizationId)}/renewals${query}`);
  return result.items;
}

/** Decision 0032 B: asks a reviewer to renew the Valid until of the current publication (null = no expiry). */
export function requestPublicationRenewal(platform: Platform, organizationId: string, documentId: string,
  input: { expirationDate: string | null; reason: string }, idempotencyKey: string): Promise<KnowledgeSubmission> {
  return request(platform, `${knowledgePath(organizationId)}/documents/${documentId}/renewal`, {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input),
  });
}

export async function listPublishedKnowledge(platform: Platform, organizationId: string,
  scope?: PublicationScope): Promise<PublishedKnowledge[]> {
  const path = `${knowledgePath(organizationId)}/published${scope ? `?scope=${encodeURIComponent(scope)}` : ""}`;
  const result = await request<{ items: PublishedKnowledge[] }>(platform, path);
  return result.items;
}

export function loadPublishedKnowledge(platform: Platform, organizationId: string, publishedVersionId: string, signal?: AbortSignal): Promise<PublishedKnowledge> {
  return request(platform, `${knowledgePath(organizationId)}/published/${publishedVersionId}`, { signal });
}

/** Fetches the authorized Knowledge Graph projection for the active organization. */
export function getKnowledgeGraph(
  platform: Platform,
  organizationId: string,
  query?: KnowledgeGraphQuery,
): Promise<KnowledgeGraphPayload> {
  const params = new URLSearchParams();
  if (query) {
    if (query.view) params.set("view", query.view);
    if (query.q && query.q.trim()) params.set("q", query.q.trim().slice(0, 120));
    if (query.ownerDepartmentId) params.set("ownerDepartmentId", query.ownerDepartmentId);
    if (query.contributorId) params.set("contributorId", query.contributorId);
    if (query.typeCode) params.set("typeCode", query.typeCode);
    if (query.collectionId) params.set("collectionId", query.collectionId);
    if (query.readerScope) params.set("readerScope", query.readerScope);
    if (query.validity) params.set("validity", query.validity);
    if (query.includeLinks) params.set("includeLinks", "true");
    if (query.relationshipTypes) params.set("relationshipTypes", query.relationshipTypes);
    if (query.monitor) params.set("monitor", "true");
    if (query.onlyOpenCases) params.set("onlyOpenCases", "true");
    if (query.onlyUnassignedOrg) params.set("onlyUnassignedOrg", "true");
    if (query.includeExpired) params.set("includeExpired", "true");
    if (query.focusDocumentId) params.set("focusDocumentId", query.focusDocumentId);
    if (query.limit !== undefined && Number.isInteger(query.limit)) params.set("limit", String(query.limit));
  }
  const suffix = params.size > 0 ? `?${params.toString()}` : "";
  return request<KnowledgeGraphPayload>(platform, `${knowledgePath(organizationId)}/graph${suffix}`);
}

/** Declares an explicit governed relationship between two authorized published documents. */
export function createDocumentRelationship(
  platform: Platform,
  organizationId: string,
  sourceDocumentId: string,
  input: { targetDocumentId: string; relationshipType: DocumentRelationshipType },
  idempotencyKey: string,
): Promise<GraphRelationshipEdge> {
  return request<GraphRelationshipEdge>(
    platform,
    `${knowledgePath(organizationId)}/documents/${encodeURIComponent(sourceDocumentId)}/relationships`,
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify(input),
    },
  );
}

/** Removes an explicit governed relationship from a published document. */
export function removeDocumentRelationship(
  platform: Platform,
  organizationId: string,
  sourceDocumentId: string,
  relationshipId: string,
  idempotencyKey: string,
): Promise<{ removed: boolean }> {
  return request<{ removed: boolean }>(
    platform,
    `${knowledgePath(organizationId)}/documents/${encodeURIComponent(sourceDocumentId)}/relationships/${encodeURIComponent(relationshipId)}/remove`,
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: "{}",
    },
  );
}

export function askArden(platform: Platform, organizationId: string, query: string, conversation?: {
  conversationId: string; requestId: string; expectedRevision: number; scopeFilter?: AnswerScopeFilter;
  summarySource?: AskArdenSummarySource;
  focusSource?: AskArdenSummarySource;
}): Promise<AskArdenAnswer> {
  // Answers can take up to the AI service's 120-second limit plus Core's own work; desktop's main process owns its deadline.
  return request(platform, `/api/v1/organizations/${organizationId}/ai/answers`, {
    method: "POST", body: JSON.stringify({ query, ...conversation }),
  }, platform === "web" ? 135_000 : undefined);
}
export function submitAiAnswerFeedback(platform: Platform, organizationId: string, requestId: string,
  rating: "POSITIVE" | "NEGATIVE"): Promise<void> {
  return request(platform, `/api/v1/organizations/${organizationId}/ai/feedback`, {
    method: "POST", body: JSON.stringify({ requestId, rating }),
  });
}
export async function listAiConversations(platform: Platform, organizationId: string): Promise<AiConversationSummary[]> {
  const result = await request<{ items: AiConversationSummary[] }>(platform,
    `/api/v1/organizations/${organizationId}/ai/conversations`);
  return result.items;
}
export function loadAiConversation(
  platform: Platform, organizationId: string, id: string, options?: { beforeSequence?: number; limit?: number },
): Promise<AiConversation> {
  const query = new URLSearchParams();
  if (options?.beforeSequence !== undefined) query.set("beforeSequence", String(options.beforeSequence));
  if (options?.limit !== undefined) query.set("limit", String(options.limit));
  const search = query.size > 0 ? `?${query}` : "";
  return request(platform, `/api/v1/organizations/${organizationId}/ai/conversations/${id}${search}`);
}

export function rateAiAnswer(platform: Platform, organizationId: string, conversationId: string, turnId: string,
  feedback: AnswerFeedback): Promise<{ feedback: AnswerFeedback }> {
  return request(platform, `/api/v1/organizations/${organizationId}/ai/conversations/${conversationId}/turns/${turnId}/feedback`, {
    method: "PUT", body: JSON.stringify({ feedback }),
  });
}


export async function listReviewerGrants(platform: Platform, organizationId: string): Promise<ReviewerGrant[]> {
  const result = await request<{ items: ReviewerGrant[] }>(platform, `${knowledgePath(organizationId)}/reviewer-grants`);
  return result.items;
}

export function createReviewerGrant(platform: Platform, organizationId: string,
  input: Pick<ReviewerGrant, "reviewerMembershipId" | "scope" | "departmentId" | "validUntil">): Promise<ReviewerGrant> {
  return request(platform, `${knowledgePath(organizationId)}/reviewer-grants`, { method: "POST", body: JSON.stringify(input) });
}

export function deactivateReviewerGrant(platform: Platform, organizationId: string, grantId: string): Promise<void> {
  return request(platform, `${knowledgePath(organizationId)}/reviewer-grants/${grantId}/deactivate`, { method: "POST" });
}

const userErrorMessages: Record<string, string> = {
  AUTH_UNAVAILABLE: "Sign-in unavailable.",
  AI_UNAVAILABLE: "Ask Arden is unavailable.",
  INVALID_DOCUMENT: "Unsupported document format.",
  INVALID_METADATA: "Check document details.",
  SOURCE_NOT_SUPPORTED: "Couldn’t copy this note.",
  IDEMPOTENCY_CONFLICT: "Request changed. Reopen to try again.",
  INVALID_EMAIL: "Enter a valid email address.",
  COLLECTION_CYCLE: "A collection can’t move into itself or a collection inside it.",
  RELATIONSHIP_CYCLE: "This supersedes link would create a cycle between documents.",
  RELATIONSHIP_EXISTS: "This relationship already exists between these documents.",
  REVIEWER_GRANT_EXISTS: "This member already has review permission for this scope.",
};

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly code: string | null = null,
    readonly retryAfterSeconds?: number, readonly retryable?: boolean) {
    super(code && Object.hasOwn(userErrorMessages, code) ? userErrorMessages[code] : message);
    this.name = "ApiError";
  }
}

export async function signIn(platform: Platform, email: string, password: string): Promise<CurrentSession> {
  await request<unknown>(platform, "/api/v1/auth/sign-in", {
    method: "POST", body: JSON.stringify({ email, password }),
  });
  return currentSession(platform);
}

export async function beginGoogleSignIn(platform: Platform): Promise<CurrentSession | null> {
  if (platform === "web") {
    // Google returns to `/`; keep the workspace page (and query string) the member was opening so sign-in lands there.
    rememberReturnPath(window.location.pathname, window.location.search);
    window.location.assign("/api/v1/auth/google/start?client=web");
    return null;
  }
  await requireDesktopBridge().startGoogleSignIn();
  return currentSession(platform);
}

export async function setAccountPassword(platform: Platform, password: string): Promise<CurrentSession> {
  await request(platform, "/api/v1/auth/password", {
    method: "POST", body: JSON.stringify({ password }),
  });
  return currentSession(platform);
}

export async function requestPasswordReset(platform: Platform, email: string): Promise<void> {
  await request(platform, "/api/v1/auth/forgot-password", {
    method: "POST", body: JSON.stringify({ email }),
  });
}

export async function resetPasswordFromLink(
  platform: Platform,
  params: { accessToken: string; refreshToken: string; newPassword: string }
): Promise<void> {
  await request(platform, "/api/v1/auth/reset-password", {
    method: "POST", body: JSON.stringify(params),
  });
}

/**
 * Updates the password for the currently authenticated account.
 */
export async function updateAccountPassword(platform: Platform, currentPassword: string, newPassword: string): Promise<void> {
  await request(platform, "/api/v1/auth/change-password", {
    method: "POST", body: JSON.stringify({ currentPassword, newPassword }),
  });
}

/**
 * Attempts to restore an existing authenticated session, returning null if unauthenticated.
 */
export async function restoreSession(platform: Platform): Promise<CurrentSession | null> {
  try { return await currentSession(platform); }
  catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export async function signOut(platform: Platform): Promise<void> {
  if (platform === "web") {
    await request(platform, "/api/v1/auth/sign-out", { method: "POST" });
    return;
  }
  const bridge = requireDesktopBridge();
  try { await request(platform, "/api/v1/auth/sign-out", { method: "POST" }); }
  finally { await bridge.clearSession(); }
}

/**
 * Retrieves the current authenticated user session and organizations from the server.
 */
export async function currentSession(platform: Platform): Promise<CurrentSession> {
  const load = () => request<Omit<CurrentSession, "account"> & {
    account?: { passwordSetupRequired?: boolean };
    pendingInvitationToken?: string | null;
  }>(platform, "/api/v1/me");
  let session = await load();
  // A member account already has its profile; only a verified account with no organization
  // yet registers it, so ordinary sign-in and reload make one request.
  if (session.actor.emailVerified === true && session.memberships.length === 0) {
    await request(platform, "/api/v1/account/profile", { method: "POST", body: "{}" });
    session = await load();
  }
  return {
    ...session,
    account: { passwordSetupRequired: session.account?.passwordSetupRequired === true },
    ...(session.pendingInvitationToken ? { pendingInvitationToken: session.pendingInvitationToken } : {}),
  };
}

export async function createOrganization(platform: Platform, name: string, departmentName?: string): Promise<void> {
  await request(platform, "/api/v1/organizations", {
    method: "POST", body: JSON.stringify({ name, ...(departmentName ? { departmentName } : {}) }),
  });
}

/**
 * Submits new user account registration with optional post-confirmation redirect target.
 */
export async function signUp(platform: Platform, email: string, password: string, fullName: string, redirectTo?: string): Promise<void> {
  await request(platform, "/api/v1/auth/sign-up", {
    method: "POST", body: JSON.stringify({ email, password, fullName, ...(redirectTo ? { redirectTo } : {}) }),
  });
}

export type InvitationPreview = {
  organizationName: string;
  email: string;
  expiresAt: string;
  /** Present only when the server can route the invitation to sign-in or registration (decision 0038). */
  accountStatus?: "existing" | "new";
};

export async function getInvitationPreview(platform: Platform, token: string): Promise<InvitationPreview> {
  return request<InvitationPreview>(platform, `/api/v1/invitations/${encodeURIComponent(token)}`);
}

/** Creates an already-confirmed account for the invited address; the person signs in next to accept. */
export async function createInvitationAccount(platform: Platform, token: string, fullName: string, password: string): Promise<{ created: true }> {
  return request<{ created: true }>(platform, `/api/v1/invitations/${encodeURIComponent(token)}/account`, {
    method: "POST", body: JSON.stringify({ fullName, password }),
  });
}

export async function acceptInvitation(platform: Platform, token: string): Promise<void> {
  await request(platform, "/api/v1/invitations/accept", {
    method: "POST", body: JSON.stringify({ token }),
  });
}

export async function loadOrganizationAdministration(platform: Platform, organizationId: string): Promise<OrganizationAdministration> {
  return request(platform, `/api/v1/organizations/${organizationId}/administration`);
}

export async function createDepartment(platform: Platform, organizationId: string, name: string): Promise<void> {
  await request(platform, `/api/v1/organizations/${organizationId}/departments`, { method: "POST", body: JSON.stringify({ name }) });
}

export async function deleteDepartment(platform: Platform, organizationId: string, departmentId: string): Promise<void> {
  await request(platform, `/api/v1/organizations/${organizationId}/departments/${departmentId}/delete`, {
    method: "POST",
    body: "{}",
  });
}

export async function changePrimaryDepartment(platform: Platform, organizationId: string, membershipId: string, departmentId: string): Promise<void> {
  await request(platform, `/api/v1/organizations/${organizationId}/members/${membershipId}/department`, { method: "POST", body: JSON.stringify({ departmentId }) });
}

/** Decision 0050: removes a member from the organization; the reason is recorded in the audit event. */
export async function removeOrganizationMember(platform: Platform, organizationId: string, membershipId: string, reason: string): Promise<void> {
  await request(platform, `/api/v1/organizations/${organizationId}/members/${membershipId}/remove`, { method: "POST", body: JSON.stringify({ reason }) });
}

export async function inviteOrganizationMember(platform: Platform, organizationId: string, departmentId: string | null | undefined, email: string): Promise<{ deliveryMode: "email" | "local-test-no-email" }> {
  return request(platform, `/api/v1/organizations/${organizationId}/invitations`, {
    method: "POST",
    body: JSON.stringify({ email, ...(departmentId ? { departmentId } : {}) }),
  }, 30_000);
}

export async function resendOrganizationInvitation(platform: Platform, organizationId: string, invitationId: string): Promise<{ deliveryMode: "email" | "local-test-no-email" }> {
  return request(platform, `/api/v1/organizations/${organizationId}/invitations/${invitationId}/resend`, { method: "POST" });
}

export async function revokeOrganizationInvitation(platform: Platform, organizationId: string, invitationId: string): Promise<void> {
  await request(platform, `/api/v1/organizations/${organizationId}/invitations/${invitationId}/revoke`, { method: "POST" });
}

/** `classification` may be omitted (decision 0013); the server then stores INTERNAL. */
export async function createKnowledgeDraft(platform: Platform, organizationId: string, sourcePrivateVersionId: string, classification: KnowledgeClassification | undefined, idempotencyKey: string): Promise<CreatedKnowledgeDraft> {
  let response: unknown;
  try {
    response = await request<unknown>(platform, `/api/v1/organizations/${organizationId}/knowledge/drafts`, {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ sourcePrivateVersionId, classification }),
    });
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 0) {
      throw new ApiError(0, "Couldn’t confirm draft creation.");
    }
    throw cause;
  }
  if (typeof response !== "object" || response === null || Array.isArray(response)) throw new ApiError(0, "Couldn’t confirm draft creation.");
  const draft = response as Record<string, unknown>;
  const currentVersion = draft.currentVersion;
  if (typeof draft.id !== "string" || draft.organizationId !== organizationId ||
    typeof draft.title !== "string" || typeof draft.body !== "string" ||
    !isKnowledgeClassification(draft.classification) || (classification !== undefined && draft.classification !== classification) ||
    draft.status !== "ACTIVE" || typeof currentVersion !== "object" || currentVersion === null ||
    !("version" in currentVersion) || typeof currentVersion.version !== "number" ||
    !Number.isSafeInteger(currentVersion.version) || currentVersion.version < 1) {
    throw new ApiError(0, "Couldn’t confirm draft creation.");
  }
  return {
    id: draft.id,
    organizationId,
    title: draft.title,
    body: draft.body,
    classification: draft.classification,
    version: currentVersion.version,
  };
}

export async function apiRequest<T>(platform: Platform, path: string, init: RequestInit = {}, timeoutMs?: number): Promise<T> {
  return request<T>(platform, path, init, timeoutMs);
}

export type IamPermission = "MEMBERS" | "DEPARTMENTS" | "REVIEWER_GRANTS" | "DOCUMENT_GOVERNANCE" | "SHARING" | "SELF_APPROVAL"
  | "REVIEW_ALL";
export const iamPermissionOptions: ReadonlyArray<{ id: IamPermission; label: string; description: string }> = [
  { id: "MEMBERS", label: "Members", description: "Invite and deactivate members, assign departments" },
  { id: "DEPARTMENTS", label: "Departments", description: "Create, edit and delete departments" },
  { id: "REVIEWER_GRANTS", label: "Reviewer grants", description: "Grant and revoke other members' review permission" },
  { id: "DOCUMENT_GOVERNANCE", label: "Document governance", description: "Catalog, audited inspection, direct withdrawal" },
  { id: "SHARING", label: "Sharing configuration", description: "Direct-share settings" },
  { id: "SELF_APPROVAL", label: "Self-approval", description: "Approve or reject their own submissions without a reviewer grant" },
  { id: "REVIEW_ALL", label: "Review all submissions", description: "Act as a reviewer for every department without a reviewer grant (never for their own submissions)" },
];
/** Decisions 0043 and 0048: a new Organization admin receives every permission except Self-approval and Review all submissions. */
export const defaultIamPermissions: readonly IamPermission[] = iamPermissionOptions
  .map((option) => option.id).filter((id) => id !== "SELF_APPROVAL" && id !== "REVIEW_ALL");
export type RootOrganization = { id: string; name: string; status: string; createdAt: string; memberCount: number; departmentCount: number; pendingReviewCount: number;
  unreadNoticeCount: number; iamAdminCount: number };
export type IamAdmin = { membershipId: string; fullName: string; email: string; permissions: IamPermission[] };

/** Decision 0041 Root route group; these calls need the isolated Root session. */
export async function listRootOrganizations(platform: Platform): Promise<RootOrganization[]> {
  return (await request<{ items: RootOrganization[] }>(platform, "/api/v1/root/organizations")).items;
}

export async function createRootOrganization(platform: Platform, input: { name: string; departmentName?: string }):
  Promise<{ id: string; name: string }> {
  return (await request<{ organization: { id: string; name: string } }>(platform, "/api/v1/root/organizations", {
    method: "POST", body: JSON.stringify(input) })).organization;
}

export async function listIamAdmins(platform: Platform, organizationId: string): Promise<IamAdmin[]> {
  return (await request<{ items: IamAdmin[] }>(platform, `/api/v1/root/organizations/${organizationId}/iam-admins`)).items;
}

/** An empty list removes Organization admin status. */
export async function setIamAdminPermissions(platform: Platform, organizationId: string, membershipId: string,
  permissions: readonly IamPermission[]): Promise<void> {
  await request<void>(platform, `/api/v1/root/organizations/${organizationId}/iam-admins/${membershipId}`, {
    method: "PUT", body: JSON.stringify({ permissions }) });
}

/** ADR 0044 organization deletion (Root only). Counts are aggregate; no titles or per-owner inventory. */
export type OrganizationLifecycleStatus = "ACTIVE" | "SUSPENDED" | "ARCHIVED" | "PENDING_DELETION" | "PURGING";
export type OrganizationDeletionPreview = {
  organization: { id: string; name: string; status: OrganizationLifecycleStatus };
  revision: string;
  recoveryWindowHours: number;
  scheduling: { available: true } | { available: false; reason: string };
  impact: { memberCount: number; departmentCount: number; documentCount: number; publishedVersionCount: number;
    privateItemCount: number; pendingReviewCount: number; activeIndexJobCount: number;
    conversationCount: number; pendingInvitationCount: number };
};
export type OrganizationDeletionState = {
  organization: { id: string; name: string; status: OrganizationLifecycleStatus };
  revision: string;
  operation: null | { id: string; requestedAt: string; deleteAfter: string; previousStatus: OrganizationLifecycleStatus;
    stage: string | null; canCancel: boolean };
  /** Scheduling emails for the current operation: waiting, accepted by the mail server, or not sent. */
  notices?: null | { queued: number; accepted: number; failed: number };
  checkedAt: string;
};
export type ScheduledOrganizationDeletion = { id: string; status: string; requestedAt: string; deleteAfter: string;
  replayed: boolean };

function organizationDeletionPath(organizationId: string, suffix: string): string {
  return `/api/v1/root/organizations/${encodeURIComponent(organizationId)}/${suffix}`;
}

function validInstant(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

export async function getOrganizationDeletionPreview(platform: Platform, organizationId: string):
  Promise<OrganizationDeletionPreview> {
  const preview = await request<OrganizationDeletionPreview>(platform, organizationDeletionPath(organizationId, "deletion-preview"));
  if (preview?.organization?.id !== organizationId || typeof preview.revision !== "string"
    || typeof preview.impact !== "object" || preview.impact === null
    || Object.values(preview.impact).some((count) => !Number.isSafeInteger(count) || count < 0)) {
    throw new ApiError(0, "Couldn’t load this information.");
  }
  return preview;
}

export async function getOrganizationDeletionState(platform: Platform, organizationId: string):
  Promise<OrganizationDeletionState> {
  const state = await request<OrganizationDeletionState>(platform, organizationDeletionPath(organizationId, "deletion"));
  if (state?.organization?.id !== organizationId || !validInstant(state.checkedAt)
    || (state.operation !== null && (!validInstant(state.operation?.requestedAt) || !validInstant(state.operation.deleteAfter)))) {
    throw new ApiError(0, "Couldn’t load this information.");
  }
  return state;
}

/** Reuse the same idempotency key when retrying an uncertain result, so the server returns the original operation. */
export async function scheduleOrganizationDeletion(platform: Platform, organizationId: string, input: {
  confirmationName: string; reason: string; password: string; acknowledgePrivateItems: true; expectedRevision: string;
}, idempotencyKey: string): Promise<ScheduledOrganizationDeletion> {
  const result = await request<{ operation: ScheduledOrganizationDeletion }>(platform,
    organizationDeletionPath(organizationId, "deletion"), {
      method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input) });
  if (!result?.operation || !validInstant(result.operation.deleteAfter)) throw new ApiError(0, "Couldn’t confirm this action.");
  return result.operation;
}

export async function cancelOrganizationDeletion(platform: Platform, organizationId: string, operationId: string,
  password: string): Promise<{ status: OrganizationLifecycleStatus }> {
  const result = await request<{ organization: { id: string; status: OrganizationLifecycleStatus } }>(platform,
    organizationDeletionPath(organizationId, "deletion/cancel"), {
      method: "POST", body: JSON.stringify({ operationId, password }) });
  if (result?.organization?.id !== organizationId) throw new ApiError(0, "Couldn’t confirm this action.");
  return { status: result.organization.status };
}

export type OrganizationDeletionReceipt = {
  organizationId: string; operationId: string; completedAt: string; backupExpiresAt: string;
};

export async function listOrganizationDeletionReceipts(platform: Platform): Promise<OrganizationDeletionReceipt[]> {
  const result = await request<{ receipts: OrganizationDeletionReceipt[] }>(platform,
    "/api/v1/root/organization-deletion-receipts");
  if (!Array.isArray(result?.receipts) || result.receipts.some(receipt =>
    !receipt || typeof receipt.organizationId !== "string" || typeof receipt.operationId !== "string"
    || !validInstant(receipt.completedAt) || !validInstant(receipt.backupExpiresAt))) {
    throw new ApiError(0, "Could not load deletion receipts.");
  }
  return result.receipts;
}

export async function retryOrganizationDeletion(platform: Platform, organizationId: string, operationId: string,
  password: string): Promise<void> {
  const result = await request<{ operationId: string }>(platform, organizationDeletionPath(organizationId, "deletion/retry"), {
    method: "POST", body: JSON.stringify({ operationId, password }),
  });
  if (result?.operationId !== operationId) throw new ApiError(0, "Could not confirm the retry.");
}

export async function listNotifications(platform: Platform, organizationId: string, input: {
  cursor?: string | null; unreadOnly?: boolean; limit?: number;
} = {}): Promise<NotificationPage> {
  const query = new URLSearchParams();
  if (input.cursor) query.set("cursor", input.cursor);
  if (input.unreadOnly) query.set("unreadOnly", "true");
  if (input.limit !== undefined) query.set("limit", String(input.limit));
  const suffix = query.size ? `?${query}` : "";
  return apiRequest<NotificationPage>(platform, `/api/v1/organizations/${organizationId}/notifications${suffix}`);
}

export async function markNotificationRead(platform: Platform, organizationId: string, notificationId: string): Promise<void> {
  await apiRequest<void>(platform, `/api/v1/organizations/${organizationId}/notifications/${notificationId}/read`, { method: "PATCH" });
}

export async function markAllNotificationsRead(platform: Platform, organizationId: string): Promise<{ updated: number }> {
  return apiRequest<{ updated: number }>(platform, `/api/v1/organizations/${organizationId}/notifications/read-all`, { method: "POST" });
}

export async function getNotificationRealtimeCredential(platform: Platform, organizationId: string): Promise<NotificationRealtimeCredential> {
  return apiRequest<NotificationRealtimeCredential>(platform, `/api/v1/organizations/${organizationId}/notifications/realtime-credential`);
}

type ApiResponse = { status: number; body: string; etag?: string; location?: string };

/**
 * Decision 0041: the Root console reuses the organization screens through Root's own route group. While it is
 * mounted, organization-scoped paths are sent to `/api/v1/root/organizations/...`; member screens never set it.
 */
let organizationApiScope: "member" | "root" = "member";
const memberOrganizationPrefix = "/api/v1/organizations/";
const rootOrganizationPrefix = "/api/v1/root/organizations/";

export function setOrganizationApiScope(scope: "member" | "root"): void {
  organizationApiScope = scope;
}

export function scopedOrganizationPath(path: string): string {
  return organizationApiScope === "root" && path.startsWith(memberOrganizationPrefix)
    ? `${rootOrganizationPrefix}${path.slice(memberOrganizationPrefix.length)}` : path;
}

async function request<T>(platform: Platform, rawPath: string, init: RequestInit = {}, timeoutMs?: number): Promise<T> {
  const path = scopedOrganizationPath(rawPath);
  const rawMethod = init.method ?? "GET";
  if (rawMethod !== "GET" && rawMethod !== "POST" && rawMethod !== "PATCH" && rawMethod !== "PUT") {
    throw new ApiError(0, "This request method is not available in the Arden client.");
  }
  const method = rawMethod;
  const headers = new Headers(init.headers);
  let response: ApiResponse;
  try {
    if (platform === "desktop") {
      const bridge = requireDesktopBridge();
      if (init.body !== undefined && typeof init.body !== "string") {
        throw new ApiError(0, "Desktop requests require a JSON body.");
      }
      if ([...headers.keys()].some((header) => header !== "if-match" && header !== "idempotency-key")) {
        throw new ApiError(0, "This request header is not available in the Arden desktop client.");
      }
      response = await bridge.requestApi({
        path,
        method,
        body: typeof init.body === "string" ? init.body : undefined,
        ifMatch: headers.get("if-match") ?? undefined,
        ...(headers.has("idempotency-key") ? { idempotencyKey: headers.get("idempotency-key")! } : {}),
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
      });
    } else {
      const requestHeaders: Record<string, string> = { ...Object.fromEntries(headers.entries()) };
      if (init.body !== undefined) {
        requestHeaders["Content-Type"] = "application/json";
      }
      const controller = timeoutMs === undefined ? undefined : new AbortController();
      const abortFromCaller = () => controller?.abort(init.signal?.reason);
      if (controller && init.signal) {
        if (init.signal.aborted) abortFromCaller();
        else init.signal.addEventListener("abort", abortFromCaller, { once: true });
      }
      const timeout = timeoutMs === undefined ? undefined : setTimeout(() => controller?.abort(), timeoutMs);
      try {
        const webResponse = await fetch(`${window.location.origin}${path}`, {
          ...init,
          ...(controller ? { signal: controller.signal } : {}),
          credentials: "include",
          headers: requestHeaders,
        });
        response = {
          status: webResponse.status,
          body: await webResponse.text(),
          etag: webResponse.headers.get("etag") ?? undefined,
          location: webResponse.headers.get("location") ?? undefined,
        };
      } finally {
        if (timeout !== undefined) clearTimeout(timeout);
        if (controller && init.signal) init.signal.removeEventListener("abort", abortFromCaller);
      }
    }
  } catch (cause) {
    if (cause instanceof ApiError) throw cause;
    throw new ApiError(0, method === "GET" ? "Connection unavailable." : "Couldn’t confirm this action.");
  }

  if (response.status < 200 || response.status >= 300) {
    let code: string | null = null;
    let retryAfterSeconds: number | undefined, retryable: boolean | undefined;
    let message = response.status === 401 ? "Sign in to continue." : "The request could not be completed.";
    try {
      const data: unknown = JSON.parse(response.body);
      if (typeof data === "object" && data !== null) {
        if ("error" in data) {
          const error = data.error;
          if (typeof error === "object" && error !== null) {
            if ("code" in error && typeof error.code === "string") code = error.code;
            if ("message" in error && typeof error.message === "string") message = error.message;
            if ("retryAfterSeconds" in error && Number.isSafeInteger(error.retryAfterSeconds)
              && typeof error.retryAfterSeconds === "number" && error.retryAfterSeconds > 0 && error.retryAfterSeconds <= 300)
              retryAfterSeconds = error.retryAfterSeconds;
            if ("retryable" in error && typeof error.retryable === "boolean") retryable = error.retryable;
          }
        } else if ("message" in data && typeof data.message === "string") {
          message = data.message;
        }
      }
    } catch { /* Keep the stable generic message when the server body is not JSON. */ }
    throw new ApiError(response.status, message, code, retryAfterSeconds, retryable);
  }
  if (response.status === 204 || response.body.length === 0) return undefined as T;
  try { return JSON.parse(response.body) as T; }
  catch { throw new ApiError(response.status, method === "GET" ? "Couldn’t load this information." : "Couldn’t confirm this action."); }
}

function requireDesktopBridge() {
  if (!window.ardenDesktop) throw new ApiError(0, "Secure desktop session storage is unavailable.");
  return window.ardenDesktop;
}

export type PublishedVersionChoice = {
  publishedVersionId: string;
  label: string | null;
  publishedAt: string;
  current: boolean;
  authorId?: string | null;
  authorDisplayName?: string | null;
};
export async function listPublishedVersions(platform: Platform, organizationId: string, documentId: string): Promise<{ items: PublishedVersionChoice[] }> {
  return parsePublishedVersions(await request<unknown>(platform, `${knowledgePath(organizationId)}/documents/${documentId}/versions`));
}
export type ReviewOriginal = { mimeType: "text/plain" | "application/pdf"; body: string; pdfBase64?: string };
export type ReviewChanges =
  | { status: "FIRST_PUBLICATION" | "NOT_RECORDED" }
  | { status: "AVAILABLE"; base: { publishedVersionId: string; label: string | null; publishedAt: string } & Partial<ReviewOriginal>;
      rows: import("../maintenance/VersionChanges").VersionRow[]; proposed?: ReviewOriginal & { snapshotVersionId: string } }
  | { status: "UNAVAILABLE"; reason: "TOO_LARGE" | "NO_TEXT"; base: ReviewOriginal & { publishedVersionId: string; label: string | null; publishedAt: string };
      proposed: ReviewOriginal & { snapshotVersionId: string } };
export async function loadReviewChanges(platform: Platform, organizationId: string, submissionId: string): Promise<ReviewChanges> {
  return parseReviewChanges(await request<unknown>(platform, `${knowledgePath(organizationId)}/reviews/${submissionId}/changes`, {}, platform === "web" ? 45_000 : undefined));
}
