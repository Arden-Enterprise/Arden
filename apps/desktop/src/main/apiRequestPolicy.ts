export type DesktopApiRequest = {
  path: string;
  method: "GET" | "POST" | "PATCH" | "PUT";
  body?: string;
  ifMatch?: string;
  idempotencyKey?: string;
  timeoutMs?: number;
};

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const uuidPattern = new RegExp(`^${uuid}$`);
const privateDraftPath = new RegExp(`^/api/v1/organizations/${uuid}/private-workspace/drafts(?:/${uuid})?$`);
const privateNoteQuestionPath = new RegExp(`^/api/v1/organizations/${uuid}/private-workspace/drafts/${uuid}/questions$`);
/** Decision 0034: original PDFs kept in Private (upload, read and replace the file). */
const privatePdfCreate = new RegExp(`^/api/v1/organizations/${uuid}/private-workspace/drafts/pdf$`);
const privatePdfFile = new RegExp(`^/api/v1/organizations/${uuid}/private-workspace/drafts/${uuid}/pdf$`);
/** Decision 0034: direct shares (owner list/share/revoke, recipient reads, organization setting). */
const directShareCollection = new RegExp(`^/api/v1/organizations/${uuid}/(?:private-workspace/drafts|knowledge/(?:drafts|uploaded-pdfs))/${uuid}/shares$`);
const directShareRevoke = new RegExp(`^/api/v1/organizations/${uuid}/(?:private-workspace/drafts|knowledge/(?:drafts|uploaded-pdfs))/${uuid}/shares/(${uuid}/revoke|revoke-all)$`);
const sharedWithMe = new RegExp(`^/api/v1/organizations/${uuid}/shared-with-me(?:/${uuid})?$`);
const sharedWithMePdf = new RegExp(`^/api/v1/organizations/${uuid}/shared-with-me/${uuid}/pdf$`);
const directSharingSetting = new RegExp(`^/api/v1/organizations/${uuid}/direct-sharing$`);
// Decision 0029 private notes organization: collections, favorites and trash; spec F03-ARR order and archive. No DELETE method.
const privateCollectionCollection = new RegExp(`^/api/v1/organizations/${uuid}/private-workspace/collections$`);
const privateCollectionItem = new RegExp(`^/api/v1/organizations/${uuid}/private-workspace/collections/${uuid}$`);
const privateFavoritePlacement = new RegExp(`^/api/v1/organizations/${uuid}/private-workspace/(drafts/${uuid}/(collection|favorite|archive)|collections/${uuid}/favorite)$`);
const privateItemAction = new RegExp(`^/api/v1/organizations/${uuid}/private-workspace/((drafts|collections)/${uuid}/(duplicate|trash)|trash/${uuid}/(restore|purge))$`);
const privateTrashCollection = new RegExp(`^/api/v1/organizations/${uuid}/private-workspace/(trash|archive)$`);
const sharedDraftPath = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/drafts$`);
const knowledgeCollection = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/(options|drafts|submissions|reviews|published|reviewer-grants)$`);
const publishingList = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/(drafts|submissions)$`);
const reviewerGrantCollection = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/reviewer-grants$`);
const newKnowledgeDraft = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/drafts/new$`);
const pdfKnowledgeDraft = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/drafts/pdf$`);
const uploadedPdfCollection = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/uploaded-pdfs$`);
const uploadedPdfItem = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/uploaded-pdfs/${uuid}$`);
const uploadedPdfDelete = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/uploaded-pdfs/${uuid}/delete$`);
const knowledgeDraftItem = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/drafts/${uuid}$`);
const knowledgeDraftVersions = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/drafts/${uuid}/versions(?:/${uuid})?$`);
const knowledgeDraftVersionItem = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/drafts/${uuid}/versions/${uuid}$`);
const knowledgeDraftSubmit = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/drafts/${uuid}/submit(?:/${uuid})?$`);
const knowledgeCorrections = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/drafts/${uuid}/corrections$`);
const knowledgeCorrectionClaim = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/drafts/${uuid}/corrections/${uuid}/claim$`);
const knowledgeDraftDelete = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/drafts/${uuid}/(delete|discard-update)$`);
const knowledgeDraftSummary = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/drafts/${uuid}/summary-draft$`);
const knowledgeSubmissionWithdraw = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/submissions/${uuid}/(withdraw|publication-retry)$`);
const knowledgeChangeRequest = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/documents/${uuid}/change-requests$`);
const knowledgeRenewals = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/renewals$`);
const knowledgeRenewalRequest = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/documents/${uuid}/renewal$`);
// Decision 0023/0044 governance: reads, and actions that carry a reason or message body.
const governanceRead = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/(governance/publications|governance/inspections/${uuid}|documents/${uuid}/responsible-view)$`);
const governanceWithBody = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/(governance/publications/${uuid}/inspections|documents/${uuid}/(withdrawal|transfer-department))$`);
const knowledgeReviewChanges = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/reviews/${uuid}/changes$`);
const knowledgeVersionHistory = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/(documents/${uuid}/versions|reviews/${uuid}/changes)$`);
const knowledgeReviewItem = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/reviews/${uuid}$`);
const knowledgeReviewDecision = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/reviews/${uuid}/decisions$`);
const knowledgeReviewAi = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/reviews/${uuid}/ai-review$`);
const publishedKnowledgeItem = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/published/${uuid}$`);
const readerSummaryPath = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/published/${uuid}/summary$`);
const readerSummaryAccess = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/published/${uuid}/summary/access$`);
const readerQuestionPath = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/published/${uuid}/questions$`);
const knowledgeCatalogRead = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/catalog(?:/readers)?$`);
const knowledgeCatalogCreate = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/catalog/collections$`);
const knowledgeCatalogItem = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/catalog/collections/${uuid}$`);
const knowledgePlacement = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/catalog/placements/${uuid}$`);
const knowledgeGraphPath = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/graph$`);
const knowledgeDocumentRelationshipsPath = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/documents/${uuid}/relationships$`);
const knowledgeDocumentRelationshipRemovePath = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/documents/${uuid}/relationships/${uuid}/remove$`);
const maintenanceCollection = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/maintenance/cases$`);
const maintenanceCase = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/maintenance/cases/${uuid}$`);
const maintenanceHistory = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/maintenance/cases/${uuid}/history$`);
const maintenanceActivity = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/maintenance/cases/${uuid}/activity$`);
const maintenanceReviewers = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/maintenance/cases/${uuid}/reviewers$`);
const maintenanceVersions = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/maintenance/cases/${uuid}/versions(?:/${uuid})?$`);
const maintenancePublicationRequests = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/maintenance/cases/${uuid}/publication-requests$`);
const maintenanceVersionItem = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/maintenance/cases/${uuid}/versions/${uuid}$`);
const maintenanceLinks = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/maintenance/cases/${uuid}/links$`);
const maintenanceLinkSuggestions = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/maintenance/cases/${uuid}/link-suggestions$`);
const maintenanceLinkAction = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/maintenance/cases/${uuid}/links/${uuid}/(confirm|dismiss)$`);
const maintenanceAnalysis = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/maintenance/cases/${uuid}/analysis$`);
const maintenanceCompare = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/maintenance/cases/${uuid}/compare$`);
const maintenanceCommand = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/maintenance/cases/${uuid}/(claim|reassign|decisions|compare|messages|discussion|handoff|correction-withdrawal|publication-confirmation|publication-link|links|analysis|analysis-cancellation)$`);
const closedReportQuery = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/reports$`);
const aiAnswerPath = new RegExp(`^/api/v1/organizations/${uuid}/ai/answers$`);
const writingActionPath = new RegExp(`^/api/v1/organizations/${uuid}/ai/writing-actions$`);
const guidedFormPath = new RegExp(`^/api/v1/organizations/${uuid}/ai/forms/(prepare|review|generate)$`);
const aiConversationListPath = new RegExp(`^/api/v1/organizations/${uuid}/ai/conversations$`);
const aiConversationItemPath = new RegExp(`^/api/v1/organizations/${uuid}/ai/conversations/${uuid}$`);
const aiFeedbackPath = new RegExp(`^/api/v1/organizations/${uuid}/ai/conversations/${uuid}/turns/${uuid}/feedback$`);
const privateFeedbackPath = new RegExp(`^/api/v1/organizations/${uuid}/ai/private-feedback$`);
const reviewerGrantDeactivate = new RegExp(`^/api/v1/organizations/${uuid}/knowledge/reviewer-grants/${uuid}/deactivate$`);
const administrationPath = new RegExp(`^/api/v1/organizations/${uuid}/administration$`);
const adminCreatePath = new RegExp(`^/api/v1/organizations/${uuid}/(departments|invitations)$`);
const adminMemberDepartmentPath = new RegExp(`^/api/v1/organizations/${uuid}/members/${uuid}/department$`);
// Decision 0050: removing a member carries exactly one reason.
const adminMemberRemovePath = new RegExp(`^/api/v1/organizations/${uuid}/members/${uuid}/remove$`);
const adminInvitationActionPath = new RegExp(`^/api/v1/organizations/${uuid}/invitations/${uuid}/(resend|revoke)$`);
const adminDepartmentActionPath = new RegExp(`^/api/v1/organizations/${uuid}/departments/${uuid}/delete$`);
const systemConsoleRead = new RegExp(`^/api/v1/system/(overview|organizations|organizations/${uuid}|reports/(knowledge|ai-usage|contributions|feedback|quality)|analytics/private-feedback|health)$`);
const systemSetupStatusPath = /^\/api\/v1\/system\/setup\/status$/;
// Decision 0041: Root's own routes, and Root's forwards of organization routes.
const rootOrganizationCollection = /^\/api\/v1\/root\/organizations$/;
const rootIamAdminCollection = new RegExp(`^/api/v1/root/organizations/${uuid}/iam-admins$`);
const rootIamAdminItem = new RegExp(`^/api/v1/root/organizations/${uuid}/iam-admins/${uuid}$`);
const rootOrganizationForward = new RegExp(`^/api/v1/root/organizations/${uuid}/.+$`);
// ADR 0044: Root's organization-deletion lifecycle routes; they are not forwards.
const rootDeletionRead = new RegExp(`^/api/v1/root/organizations/${uuid}/(deletion-preview|deletion)$`);
const rootDeletionSchedule = new RegExp(`^/api/v1/root/organizations/${uuid}/deletion$`);
const rootDeletionAction = new RegExp(`^/api/v1/root/organizations/${uuid}/deletion/(cancel|retry)$`);
const rootDeletionReceipts = new RegExp(`^/api/v1/root/organization-deletion-receipts(?:/${uuid})?$`);
const systemSetupPostPath = /^\/api\/v1\/system\/setup$/;
const systemAuthMePath = /^\/api\/v1\/system\/auth\/me$/;
const systemAuthSignInPath = /^\/api\/v1\/system\/auth\/sign-in$/;
const systemAuthSignOutPath = /^\/api\/v1\/system\/auth\/sign-out$/;
const aiAnswerFeedback = new RegExp(`^/api/v1/organizations/${uuid}/ai/feedback$`);
const invitationPreview = /^\/api\/v1\/invitations\/[A-Za-z0-9_-]{43}$/;
const invitationAccount = /^\/api\/v1\/invitations\/[A-Za-z0-9_-]{43}\/account$/;
const notificationCollection = new RegExp(`^/api/v1/organizations/${uuid}/notifications$`);
const notificationRead = new RegExp(`^/api/v1/organizations/${uuid}/notifications/${uuid}/read$`);
const notificationReadAll = new RegExp(`^/api/v1/organizations/${uuid}/notifications/read-all$`);

/** Decision 0041: a Root forward is governed by the organization route it forwards to. */
export function normalizeOrganizationPathname(pathname: string): string {
  return pathname.replace(/^\/api\/v1\/root\/organizations\//, "/api/v1/organizations/");
}

export function validateDesktopApiRequest(value: unknown): value is DesktopApiRequest {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const request = value as Record<string, unknown>;
  if (Object.keys(request).some((key) => !["path", "method", "body", "ifMatch", "idempotencyKey", "timeoutMs"].includes(key))) return false;
  if (typeof request.path !== "string" || request.path.length > 2048 || !request.path.startsWith("/") || request.path.startsWith("//")) return false;
  if (request.method !== "GET" && request.method !== "POST" && request.method !== "PATCH" && request.method !== "PUT") return false;
  // A Root forward (decision 0041) carries the same body limits as the organization route it forwards to.
  const policyPath = normalizeOrganizationPathname(request.path);
  const pdfUpload = pdfKnowledgeDraft.test(policyPath)
    || (request.method === "POST" && uploadedPdfCollection.test(policyPath))
    || (request.method === "PATCH" && knowledgeDraftItem.test(policyPath))
    || (request.method === "POST" && privatePdfCreate.test(policyPath))
    || (request.method === "PUT" && privatePdfFile.test(policyPath));
  if (request.body !== undefined && (typeof request.body !== "string" || Buffer.byteLength(request.body, "utf8") >
    (pdfUpload ? 7_100_000 : 128 * 1024))) return false;
  if (request.ifMatch !== undefined && (typeof request.ifMatch !== "string" || request.ifMatch.length > 80)) return false;
  if (request.idempotencyKey !== undefined && (typeof request.idempotencyKey !== "string" || !uuidPattern.test(request.idempotencyKey))) return false;
  if (request.timeoutMs !== undefined && (typeof request.timeoutMs !== "number"
    || !Number.isSafeInteger(request.timeoutMs) || request.timeoutMs < 1_000 || request.timeoutMs > 60_000)) return false;
  return isAllowedRequest(request as DesktopApiRequest);
}

function parseRequestPathname(path: string): string | null {
  try {
    const url = new URL(path, "https://arden.invalid");
    return url.origin === "https://arden.invalid" ? normalizeOrganizationPathname(url.pathname) : null;
  } catch {
    return null;
  }
}

export function desktopApiResponseLimit(request: DesktopApiRequest): number {
  const pathname = parseRequestPathname(request.path);
  if (!pathname) return 1024 * 1024;
  if ((request.method === "GET" && knowledgeReviewChanges.test(pathname))
    || (request.method === "POST" && maintenanceCompare.test(pathname))) return 24 * 1024 * 1024;
  const pdfCreate = request.method === "POST" && pdfKnowledgeDraft.test(pathname);
  const privatePdfRead = request.method === "GET" && (privatePdfFile.test(pathname) || sharedWithMePdf.test(pathname));
  const knowledgeDetail = ((request.method === "GET" || request.method === "PATCH")
    && (knowledgeDraftItem.test(pathname) || knowledgeDraftVersionItem.test(pathname)))
    || (request.method === "GET" && (knowledgeReviewItem.test(pathname)
      || publishedKnowledgeItem.test(pathname) || maintenanceVersionItem.test(pathname)));
  const readUpload = request.method === "GET" && uploadedPdfItem.test(pathname);
  if (pdfCreate || knowledgeDetail || privatePdfRead || readUpload) return 7_100_000;
  if (request.method === "GET" && aiConversationItemPath.test(pathname)) return 2 * 1024 * 1024;
  return 1024 * 1024;
}

/** AI and reader deadlines are main-owned; other routes retain the validated renderer bound. */
export function desktopApiTimeout(request: DesktopApiRequest): number | undefined {
  const pathname = parseRequestPathname(request.path);
  if (!pathname) return request.timeoutMs;
  if (request.method === "GET" && (knowledgeReviewChanges.test(pathname) || maintenanceLinkSuggestions.test(pathname))) return 45_000;
  if (request.method === "POST" && (maintenanceCompare.test(pathname) || maintenanceAnalysis.test(pathname) || knowledgeDraftSummary.test(pathname))) return 45_000;
  if (request.method === "POST" && knowledgeReviewAi.test(pathname)) return 85_000;
  if (request.method === "POST" && aiAnswerPath.test(pathname)) return 120_000;
  if (request.method === "POST" && writingActionPath.test(pathname)) return 90_000;
  if (request.method === "POST" && (readerQuestionPath.test(pathname) || privateNoteQuestionPath.test(pathname))) return 240_000;
  if (request.method === "POST" && readerSummaryPath.test(pathname)) return 300_000;
  if (request.method === "GET" && readerSummaryAccess.test(pathname)) return 30_000;
  return request.timeoutMs;
}

function reviewAiBody(body: string | undefined): boolean {
  if (!body || body.length > 200) return false;
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      && Object.keys(value).sort().join() === "snapshotContentHash,snapshotVersionId"
      && "snapshotVersionId" in value && typeof value.snapshotVersionId === "string" && uuidPattern.test(value.snapshotVersionId)
      && "snapshotContentHash" in value && typeof value.snapshotContentHash === "string"
      && /^[0-9a-f]{64}$/.test(value.snapshotContentHash);
  } catch { return false; }
}

const answerBodyKeys = new Set(["query", "conversationId", "requestId", "expectedRevision", "scopeFilter"]);

function answerBody(body: string | undefined): boolean {
  if (!body || Buffer.byteLength(body, "utf8") > 32_768) return false;
  try {
    const value: unknown = JSON.parse(body);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
    const data = value as Record<string, unknown>;
    if (Object.keys(data).some((key) => !answerBodyKeys.has(key))) return false;
    if (!Object.hasOwn(data, "query") || typeof data.query !== "string"
      || !data.query.trim() || Array.from(data.query).length > 4_000) return false;
    if (Object.hasOwn(data, "conversationId")
      && (typeof data.conversationId !== "string" || !uuidPattern.test(data.conversationId))) return false;
    if (Object.hasOwn(data, "requestId")
      && (typeof data.requestId !== "string" || !uuidPattern.test(data.requestId))) return false;
    if (Object.hasOwn(data, "expectedRevision")
      && (typeof data.expectedRevision !== "number" || !Number.isSafeInteger(data.expectedRevision)
        || data.expectedRevision < 0 || data.expectedRevision > 1_000_000)) return false;
    if (Object.hasOwn(data, "scopeFilter")) {
      const scopeFilter = data.scopeFilter;
      if (typeof scopeFilter !== "object" || scopeFilter === null || Array.isArray(scopeFilter)) return false;
      const scopeKeys = Object.keys(scopeFilter);
      if (scopeKeys.length !== 1 || scopeKeys[0] !== "documentIds") return false;
      const documentIds = (scopeFilter as Record<string, unknown>).documentIds;
      if (!Array.isArray(documentIds) || documentIds.length < 1 || documentIds.length > 50) return false;
      const seen = new Set<string>();
      for (const id of documentIds) {
        if (typeof id !== "string" || !uuidPattern.test(id) || seen.has(id)) return false;
        seen.add(id);
      }
    }
    return true;
  } catch { return false; }
}

function memberRemovalBody(body: string | undefined): boolean {
  if (!body || Buffer.byteLength(body, "utf8") > 32_768) return false;
  try {
    const value: unknown = JSON.parse(body);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
    const data = value as Record<string, unknown>;
    return Object.keys(data).join() === "reason" && typeof data.reason === "string"
      && data.reason.length >= 1 && data.reason.length <= 4_000;
  } catch { return false; }
}

function renewalBody(body: string | undefined): boolean {
  if (!body || Buffer.byteLength(body, "utf8") > 32_768) return false;
  try {
    const value: unknown = JSON.parse(body);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
    const data = value as Record<string, unknown>;
    if (Object.keys(data).sort().join() !== "expirationDate,reason") return false;
    const validDate = data.expirationDate === null
      || (typeof data.expirationDate === "string" && data.expirationDate.length <= 10);
    return validDate && typeof data.reason === "string" && data.reason.length >= 1 && data.reason.length <= 4_000;
  } catch { return false; }
}

function summaryBody(body: string | undefined): boolean {
  if (!body || body.length > 100) return false;
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      && Object.keys(value).join() === "requestId" && "requestId" in value
      && typeof value.requestId === "string" && uuidPattern.test(value.requestId);
  } catch { return false; }
}

function questionText(value: unknown, limit: number): boolean {
  return typeof value === "string" && Boolean(value.trim()) && Array.from(value).length <= limit;
}

function questionContext(value: unknown): boolean {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    && Object.keys(value).every(key => key === "question" || key === "clarification")
    && "question" in value && questionText(value.question, 4_000)
    && (!("clarification" in value) || questionText(value.clarification, 500));
}

function questionBody(body: string | undefined, versioned = false): boolean {
  if (!body || body.length > 51_100) return false;
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      && Object.keys(value).every(key => ["query", "requestId", "context"].includes(key) || (versioned && key === "expectedVersion"))
      && (!("context" in value) || questionContext(value.context))
      && (!versioned || ("expectedVersion" in value && typeof value.expectedVersion === "number"
        && Number.isInteger(value.expectedVersion) && value.expectedVersion >= 1 && value.expectedVersion <= 2_147_483_647))
      && "requestId" in value && "query" in value
      && typeof value.requestId === "string" && uuidPattern.test(value.requestId)
      && questionText(value.query, 4_000);
  } catch { return false; }
}

function feedbackBody(body: string | undefined, privateAnswer: boolean): boolean {
  if (!body || body.length > (privateAnswer ? 200 : 60)) return false;
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      && Object.keys(value).length === (privateAnswer ? 2 : 1) && "feedback" in value
      && (!privateAnswer || ("token" in value && typeof value.token === "string"
        && /^[0-9a-f-]{36}\.[0-9]{13}\.[A-Za-z0-9_-]{43}$/.test(value.token)))
      && (value.feedback === "GOOD" || value.feedback === "BAD" || value.feedback === null);
  } catch { return false; }
}

function organizationSources(value: unknown): boolean {
  // Match the Core writing contract at the desktop request boundary.
  if (!Array.isArray(value) || value.length === 0 || value.length > 160) return false;
  const ids = new Set<string>();
  let length = 0;
  let hasContent = false;
  for (const source of value as unknown[]) {
    if (!source || typeof source !== "object" || Array.isArray(source)
      || Object.keys(source).sort().join() !== "id,text") return false;
    const { id, text } = source as Record<string, unknown>;
    if (typeof id !== "string" || !/^S[1-9][0-9]{0,2}$/.test(id) || ids.has(id)
      || typeof text !== "string") return false;
    ids.add(id);
    length += text.length;
    if (length > 12_000) return false;
    hasContent ||= Boolean(text.trim());
  }
  return hasContent;
}

function guidedFormBody(body: string | undefined, step: string): boolean {
  if (!body || Buffer.byteLength(body, "utf8") > 16 * 1024) return false;
  try {
    const parsed: unknown = JSON.parse(body);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
    const target = parsed as Record<string, unknown>;
    const keys = ["conversationId", "sourceRequestId", "documentId", "publishedVersionId"];
    if (!keys.every((key) => typeof target[key] === "string" && uuidPattern.test(target[key]))) return false;
    if (step !== "prepare") {
      keys.push("values");
      if (!target.values || typeof target.values !== "object" || Array.isArray(target.values)) return false;
      const values = Object.entries(target.values);
      if (values.length > 16 || !values.every(([key, value]) => /^[a-z][a-zA-Z0-9]{0,29}$/.test(key)
        && typeof value === "string" && value.length <= 160)) return false;
    }
    if (step === "generate") {
      keys.push("confirmation");
      if (typeof target.confirmation !== "string" || !/^\d{13}\.[0-9a-f]{64}$/.test(target.confirmation)) return false;
    }
    return Object.keys(target).every((key) => keys.includes(key));
  } catch { return false; }
}

function writingBody(body: string | undefined): boolean {
  if (!body || body.length > 90_000) return false;
  try {
    const value: unknown = JSON.parse(body);
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const data = value as Record<string, unknown>;
    const keys = Object.keys(data).sort().join();
    if (typeof data.requestId !== "string" || !uuidPattern.test(data.requestId)) return false;
    if (data.action === "ORGANIZE") {
      return keys === "action,requestId,sources" && organizationSources(data.sources);
    }
    if (data.action === "REWRITE") {
      return keys === "action,instruction,requestId,scope,text" && data.scope === "SELECTION"
        && typeof data.text === "string" && Boolean(data.text.trim()) && data.text.length <= 12_000
        && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(data.text)
        && typeof data.instruction === "string" && Boolean(data.instruction.trim()) && data.instruction.length <= 1_000;
    }
    return body.length <= 25_000 && keys === "action,requestId,scope,text"
      && (data.action === "IMPROVE" || data.action === "REFORMAT" || data.action === "EXPLAIN")
      && (data.scope === "SELECTION" || data.scope === "PAGE")
      && typeof data.text === "string" && Boolean(data.text.trim()) && data.text.length <= 12_000;
  } catch { return false; }
}

function relationshipCreateBody(body: string | undefined): boolean {
  if (!body || Buffer.byteLength(body, "utf8") > 1_024) return false;
  try {
    const value: unknown = JSON.parse(body);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
    const data = value as Record<string, unknown>;
    if (Object.keys(data).sort().join() !== "relationshipType,targetDocumentId") return false;
    return typeof data.targetDocumentId === "string" && uuidPattern.test(data.targetDocumentId)
      && typeof data.relationshipType === "string" && graphRelationshipTypes.has(data.relationshipType);
  } catch { return false; }
}

function isAllowedRequest(request: DesktopApiRequest): boolean {
  let url: URL;
  try { url = new URL(request.path, "https://arden.invalid"); }
  catch { return false; }
  if (url.origin !== "https://arden.invalid" || url.hash) return false;

  if (url.pathname.startsWith("/api/v1/root/")) {
    // Only the canonical spelling is accepted; for example a backslash would otherwise parse to the same pathname.
    if (!request.path.startsWith(`${url.pathname}`) && request.path !== `${url.pathname}${url.search}`) return false;
    const plain = !url.search && !request.ifMatch && !request.idempotencyKey;
    if (rootOrganizationCollection.test(url.pathname)) {
      return plain && ((request.method === "GET" && !request.body) || (request.method === "POST" && Boolean(request.body)));
    }
    if (rootIamAdminCollection.test(url.pathname)) return plain && request.method === "GET" && !request.body;
    if (rootIamAdminItem.test(url.pathname)) return plain && request.method === "PUT" && Boolean(request.body);
    if (rootDeletionSchedule.test(url.pathname) && request.method === "POST") {
      return !url.search && !request.ifMatch && Boolean(request.idempotencyKey) && Boolean(request.body);
    }
    if (rootDeletionRead.test(url.pathname)) return plain && request.method === "GET" && !request.body;
    if (rootDeletionAction.test(url.pathname)) return plain && request.method === "POST" && Boolean(request.body);
    if (rootDeletionReceipts.test(url.pathname)) return plain && request.method === "GET" && !request.body;
    // A Root forward is allowed exactly when the same organization request would be.
    // The forwarded path is built from the parsed URL, so it can never re-enter this Root branch.
    return rootOrganizationForward.test(url.pathname) && isAllowedRequest({ ...request,
      path: `${normalizeOrganizationPathname(url.pathname)}${url.search}` });
  }

  const isPrivateDraft = privateDraftPath.test(url.pathname);
  const collection = isPrivateDraft && url.pathname.endsWith("/drafts");
  const privateDraftRequest = isPrivateDraft && (
    (request.method === "GET" && !request.body && !request.ifMatch) ||
    (collection && request.method === "POST" && Boolean(request.body) && !request.ifMatch) ||
    (!collection && request.method === "PATCH" && Boolean(request.body) && Boolean(request.ifMatch))
  );
  const privateOrganizationRequest = !request.ifMatch && !request.idempotencyKey && !url.search && (
    ((privateCollectionCollection.test(url.pathname) || privateTrashCollection.test(url.pathname)) && request.method === "GET" && request.body === undefined)
    || (privateCollectionCollection.test(url.pathname) && request.method === "POST" && Boolean(request.body))
    || (privateCollectionItem.test(url.pathname) && request.method === "PATCH" && Boolean(request.body))
    || (privateFavoritePlacement.test(url.pathname) && request.method === "PUT" && Boolean(request.body))
    || (privateItemAction.test(url.pathname) && request.method === "POST" && (request.body === undefined || request.body === "{}")));
  const privatePdfRequest = !request.idempotencyKey && !url.search && (
    (privatePdfCreate.test(url.pathname) && request.method === "POST" && Boolean(request.body) && !request.ifMatch)
    || (privatePdfFile.test(url.pathname) && request.method === "GET" && request.body === undefined && !request.ifMatch)
    || (privatePdfFile.test(url.pathname) && request.method === "PUT" && Boolean(request.body) && Boolean(request.ifMatch)));
  const directShareRequest = !request.ifMatch && !request.idempotencyKey && !url.search && (
    ((directShareCollection.test(url.pathname) || sharedWithMe.test(url.pathname) || sharedWithMePdf.test(url.pathname)
      || directSharingSetting.test(url.pathname)) && request.method === "GET" && request.body === undefined)
    || (directShareCollection.test(url.pathname) && request.method === "POST" && Boolean(request.body))
    || (directShareRevoke.test(url.pathname) && request.method === "POST" && request.body === undefined)
    || (directSharingSetting.test(url.pathname) && request.method === "PUT" && Boolean(request.body)));
  const sharedDraftCreate = sharedDraftPath.test(url.pathname) && request.method === "POST" &&
    Boolean(request.body) && Boolean(request.idempotencyKey) && !request.ifMatch && !url.search;
  const knowledgeGet = (knowledgeCollection.test(url.pathname) || knowledgeDraftItem.test(url.pathname)
    || knowledgeDraftVersions.test(url.pathname)
    || knowledgeReviewItem.test(url.pathname) || (knowledgeVersionHistory.test(url.pathname) && request.timeoutMs === undefined) || publishedKnowledgeItem.test(url.pathname))
    && request.method === "GET" && !request.body && !request.ifMatch && !request.idempotencyKey;
  const knowledgeCreate = newKnowledgeDraft.test(url.pathname) && request.method === "POST"
    && Boolean(request.body) && Boolean(request.idempotencyKey) && !request.ifMatch;
  const knowledgePdfCreate = pdfKnowledgeDraft.test(url.pathname) && request.method === "POST"
    && Boolean(request.body) && Boolean(request.idempotencyKey) && !request.ifMatch;
  const uploadedPdfRequest = !request.ifMatch && !url.search && (
    ((uploadedPdfCollection.test(url.pathname) || uploadedPdfItem.test(url.pathname))
      && request.method === "GET" && request.body === undefined && !request.idempotencyKey)
    || (uploadedPdfCollection.test(url.pathname) && request.method === "POST" && Boolean(request.body) && Boolean(request.idempotencyKey))
    || (uploadedPdfItem.test(url.pathname) && request.method === "PATCH" && Boolean(request.body) && !request.idempotencyKey)
    || (uploadedPdfDelete.test(url.pathname) && request.method === "POST" && request.body === undefined && !request.idempotencyKey));
  const knowledgePatch = knowledgeDraftItem.test(url.pathname) && request.method === "PATCH"
    && Boolean(request.body) && Boolean(request.ifMatch) && !request.idempotencyKey;
  const knowledgeSubmit = knowledgeDraftSubmit.test(url.pathname) && request.method === "POST"
    && !request.body && Boolean(request.ifMatch) && Boolean(request.idempotencyKey);
  const knowledgeDelete = knowledgeDraftDelete.test(url.pathname) && request.method === "POST"
    && request.body === undefined && Boolean(request.ifMatch) && !request.idempotencyKey && !url.search
    && request.timeoutMs === undefined;
  const knowledgeDecision = knowledgeReviewDecision.test(url.pathname) && request.method === "POST"
    && Boolean(request.body) && Boolean(request.idempotencyKey) && !request.ifMatch;
  // T5.1 withdrawal and T6.3 publication retry: bodyless author actions that are idempotent by state.
  const knowledgeWithdraw = knowledgeSubmissionWithdraw.test(url.pathname) && request.method === "POST"
    && !request.body && !request.ifMatch && !request.idempotencyKey;
  // T6.1/T6.4: an author's reader-change or withdrawal request carries a body and an idempotency key.
  const knowledgeChange = knowledgeChangeRequest.test(url.pathname) && request.method === "POST"
    && Boolean(request.body) && Boolean(request.idempotencyKey) && !request.ifMatch;
  // Decision 0032: renewal validity list (optional exact documentId lookup) and reviewed renewal request with idempotency key.
  const renewalsDocumentIds = url.searchParams.getAll("documentId");
  const knowledgeRenewalsQuery = !url.search
    || ([...url.searchParams.keys()].every((key) => key === "documentId")
      && renewalsDocumentIds.length === 1
      && uuidPattern.test(renewalsDocumentIds[0] ?? ""));
  const knowledgeRenewalsGet = knowledgeRenewals.test(url.pathname) && request.method === "GET"
    && knowledgeRenewalsQuery && !request.body && !request.ifMatch && !request.idempotencyKey;
  const knowledgeRenewalPost = knowledgeRenewalRequest.test(url.pathname) && request.method === "POST"
    && !url.search && renewalBody(request.body) && Boolean(request.idempotencyKey) && !request.ifMatch;
  const reportCursors = url.searchParams.getAll("cursor");
  const closedReports = closedReportQuery.test(url.pathname)
    && [...url.searchParams.keys()].every((key) => key === "disposition" || key === "cursor")
    && url.searchParams.getAll("disposition").length === 1 && url.searchParams.get("disposition") === "closed"
    && reportCursors.length <= 1 && reportCursors.every((value) => new RegExp(`^${uuid}$`, "i").test(value));
  const governance = ((governanceRead.test(url.pathname) || closedReports) && request.method === "GET" && !request.body)
    || (governanceWithBody.test(url.pathname) && request.method === "POST" && Boolean(request.body));
  const governanceAllowed = governance && !request.ifMatch && !request.idempotencyKey;
  const grantCreate = reviewerGrantCollection.test(url.pathname)
    && request.method === "POST" && Boolean(request.body) && !request.ifMatch && !request.idempotencyKey;
  const grantDeactivate = reviewerGrantDeactivate.test(url.pathname) && request.method === "POST"
    && !request.body && !request.ifMatch && !request.idempotencyKey;
  const aiAnswer = aiAnswerPath.test(url.pathname) && request.method === "POST" && !url.search
    && answerBody(request.body) && !request.ifMatch && !request.idempotencyKey && request.timeoutMs === undefined;
  const writingAction = writingActionPath.test(url.pathname) && request.method === "POST" && !url.search
    && writingBody(request.body) && !request.ifMatch && !request.idempotencyKey && request.timeoutMs === undefined;
  const guidedFormStep = guidedFormPath.exec(url.pathname)?.[1];
  const guidedForm = guidedFormStep !== undefined && request.method === "POST" && !url.search
    && guidedFormBody(request.body, guidedFormStep) && !request.ifMatch && !request.idempotencyKey && request.timeoutMs === undefined;
  const reviewAi = knowledgeReviewAi.test(url.pathname) && request.method === "POST" && !url.search
    && reviewAiBody(request.body) && !request.ifMatch && !request.idempotencyKey && request.timeoutMs === undefined;
  const draftSummaryAi = knowledgeDraftSummary.test(url.pathname) && request.method === "POST" && !url.search
    && (request.body === undefined || request.body === "{}")
    && !request.ifMatch && !request.idempotencyKey && request.timeoutMs === undefined;
  const aiConversationListGet = aiConversationListPath.test(url.pathname) && request.method === "GET"
    && !url.search && !request.body && !request.ifMatch && !request.idempotencyKey;
  const aiConversationItemGet = aiConversationItemPath.test(url.pathname) && request.method === "GET"
    && !request.body && !request.ifMatch && !request.idempotencyKey && conversationQuery(url);
  const privateAnswerFeedback = privateFeedbackPath.test(url.pathname);
  const aiFeedback = (aiFeedbackPath.test(url.pathname) || privateAnswerFeedback) && request.method === "PUT" && !url.search
    && !request.ifMatch && !request.idempotencyKey && feedbackBody(request.body, privateAnswerFeedback);
  const readerSummary = ((readerSummaryPath.test(url.pathname) && request.method === "POST" && summaryBody(request.body))
    || (readerQuestionPath.test(url.pathname) && request.method === "POST" && questionBody(request.body))
    || (privateNoteQuestionPath.test(url.pathname) && request.method === "POST" && !url.search && questionBody(request.body, true))
    || (readerSummaryAccess.test(url.pathname) && request.method === "GET" && request.body === undefined))
    && !request.ifMatch && !request.idempotencyKey && request.timeoutMs === undefined;
  const adminGet = administrationPath.test(url.pathname) && request.method === "GET"
    && !request.body && !request.ifMatch && !request.idempotencyKey;
  const systemConsoleQueryKeys = new Set(["from", "to", "search", "status", "page", "pageSize", "organizationId"]);
  const systemConsoleGet = systemConsoleRead.test(url.pathname) && request.method === "GET"
    && !request.body && !request.ifMatch && !request.idempotencyKey
    && [...url.searchParams.keys()].every(key => systemConsoleQueryKeys.has(key));
  const systemAuthRequest = !url.search && !request.ifMatch && !request.idempotencyKey && (
    ((systemSetupStatusPath.test(url.pathname) || systemAuthMePath.test(url.pathname)) && request.method === "GET" && !request.body)
    || ((systemSetupPostPath.test(url.pathname) || systemAuthSignInPath.test(url.pathname)) && request.method === "POST" && Boolean(request.body))
    || (systemAuthSignOutPath.test(url.pathname) && request.method === "POST" && !request.body)
  );
  const systemAiFeedback = aiAnswerFeedback.test(url.pathname) && request.method === "POST"
    && Boolean(request.body) && !request.ifMatch && !request.idempotencyKey;
  const adminPost = (adminCreatePath.test(url.pathname) || adminMemberDepartmentPath.test(url.pathname)
    || (adminMemberRemovePath.test(url.pathname) && memberRemovalBody(request.body)))
    && request.method === "POST" && Boolean(request.body) && !request.ifMatch && !request.idempotencyKey;
  const adminAction = ((adminInvitationActionPath.test(url.pathname) && !request.body)
    || (adminDepartmentActionPath.test(url.pathname) && (!request.body || request.body === "{}")))
    && request.method === "POST" && !request.ifMatch && !request.idempotencyKey;
  const accountPost = (url.pathname === "/api/v1/auth/sign-up" || url.pathname === "/api/v1/organizations"
    || url.pathname === "/api/v1/invitations/accept" || url.pathname === "/api/v1/auth/password"
    || url.pathname === "/api/v1/auth/change-password" || url.pathname === "/api/v1/account/profile"
    || invitationAccount.test(url.pathname)) && request.method === "POST"
    && Boolean(request.body) && !request.ifMatch && !request.idempotencyKey;
  const invitationGet = invitationPreview.test(url.pathname) && request.method === "GET"
    && !request.body && !request.ifMatch && !request.idempotencyKey;
  const notificationsGet = notificationCollection.test(url.pathname) && request.method === "GET"
    && !request.body && !request.ifMatch && !request.idempotencyKey && notificationQuery(url);
  const notificationReadRequest = notificationRead.test(url.pathname) && request.method === "PATCH"
    && !url.search && !request.body && !request.ifMatch && !request.idempotencyKey;
  const notificationReadAllRequest = notificationReadAll.test(url.pathname) && request.method === "POST"
    && !url.search && !request.body && !request.ifMatch && !request.idempotencyKey;
  const otherRequest = (
    (url.pathname === "/api/v1/auth/sign-in" && request.method === "POST") ||
    (url.pathname === "/api/v1/auth/sign-out" && request.method === "POST") ||
    (url.pathname === "/api/v1/me" && request.method === "GET") ||
    privateDraftRequest || privatePdfRequest || directShareRequest
  ) && !request.idempotencyKey;
  const draftScopeValues = url.searchParams.getAll("scope");
  const validDraftScope = draftScopeValues.length === 0
    || (url.pathname.endsWith("/knowledge/drafts") && draftScopeValues.length === 1
      && (draftScopeValues[0] === "MY" || draftScopeValues[0] === "DEPARTMENT"));
  const queryAllowed = (collection || (knowledgeGet && publishingList.test(url.pathname)))
    && [...url.searchParams.keys()].every((key) => key === "limit" || key === "cursor" || (key === "scope" && url.pathname.endsWith("/knowledge/drafts")))
    && validDraftScope;
  const catalogGet = knowledgeCatalogRead.test(url.pathname) && request.method === "GET"
    && !request.body && !request.ifMatch && !request.idempotencyKey;
  const placementGet = knowledgePlacement.test(url.pathname) && request.method === "GET"
    && !request.body && !request.ifMatch && !request.idempotencyKey;
  const placementPatch = knowledgePlacement.test(url.pathname) && request.method === "PATCH"
    && Boolean(request.body) && typeof request.ifMatch === "string" && /^"placement-(0|[1-9][0-9]*)"$/.test(request.ifMatch)
    && Number.isSafeInteger(Number(request.ifMatch.slice(11, -1))) && !request.idempotencyKey;
  const catalogPost = knowledgeCatalogCreate.test(url.pathname) && request.method === "POST"
    && Boolean(request.body) && !request.ifMatch && !request.idempotencyKey;
  const catalogPatch = knowledgeCatalogItem.test(url.pathname) && request.method === "PATCH"
    && Boolean(request.body) && typeof request.ifMatch === "string" && /^"catalog-[1-9][0-9]*"$/.test(request.ifMatch) && !request.idempotencyKey;
  const catalogQuery = catalogGet && url.pathname.endsWith("/readers")
    && [...url.searchParams.keys()].every(key => key === "q" || key === "ids");
  const publicationScopeQuery = knowledgeGet && url.pathname.endsWith("/knowledge/published")
    && [...url.searchParams.keys()].every(key => key === "scope")
    && url.searchParams.getAll("scope").length === 1
    && ["ALL_READABLE", "ORGANIZATION", "SHARED"].includes(url.searchParams.get("scope") ?? "");
  const maintenanceList = maintenanceCollection.test(url.pathname) && request.method === "GET"
    && !request.body && !request.ifMatch && !request.idempotencyKey
    && maintenanceListQuery(url);
  const maintenanceCreate = maintenanceCollection.test(url.pathname) && request.method === "POST"
    && Boolean(request.body) && Boolean(request.idempotencyKey) && !request.ifMatch && !url.search;
  const activityQuery = maintenanceActivity.test(url.pathname)
    && url.searchParams.getAll("feed").length === 1 && ["discussion", "audit"].includes(url.searchParams.get("feed") ?? "")
    && url.searchParams.getAll("cursor").length <= 1 && /^[0-9]{1,16}$/.test(url.searchParams.get("cursor") ?? "0")
    && url.searchParams.getAll("channel").length <= 1
    && (!url.searchParams.has("channel") || (url.searchParams.get("feed") === "discussion"
      && ["REPORTER", "REVIEWER"].includes(url.searchParams.get("channel") ?? "")))
    && [...url.searchParams.keys()].every((key) => key === "feed" || key === "cursor" || key === "channel");
  const maintenanceRead = (activityQuery || maintenanceCase.test(url.pathname) || maintenanceHistory.test(url.pathname) || maintenanceReviewers.test(url.pathname) || maintenanceVersions.test(url.pathname) || maintenancePublicationRequests.test(url.pathname) || maintenanceLinks.test(url.pathname) || maintenanceLinkSuggestions.test(url.pathname) || maintenanceAnalysis.test(url.pathname))
    && request.method === "GET" && !request.body && !request.ifMatch && !request.idempotencyKey
    && (!url.search || activityQuery || (maintenanceHistory.test(url.pathname) && [...url.searchParams.keys()].every((key) => key === "cursor")));
  const knowledgeGraphGet = knowledgeGraphPath.test(url.pathname) && request.method === "GET"
    && request.body === undefined && !request.ifMatch && !request.idempotencyKey && graphQuery(url);
  const knowledgeDocumentRelationshipCreate = knowledgeDocumentRelationshipsPath.test(url.pathname)
    && request.method === "POST" && !url.search && !request.ifMatch && Boolean(request.idempotencyKey)
    && relationshipCreateBody(request.body);
  const knowledgeDocumentRelationshipRemove = knowledgeDocumentRelationshipRemovePath.test(url.pathname)
    && request.method === "POST" && !url.search && !request.ifMatch && Boolean(request.idempotencyKey)
    && request.body === "{}";
  const maintenanceWrite = (maintenanceCommand.test(url.pathname) || maintenanceLinkAction.test(url.pathname)) && request.method === "POST"
    && Boolean(request.body) && Boolean(request.idempotencyKey) && !request.ifMatch && !url.search;
  const correctionTask = !request.body && !request.ifMatch && !request.idempotencyKey && !url.search
    && ((request.method === "GET" && knowledgeCorrections.test(url.pathname))
      || (request.method === "POST" && knowledgeCorrectionClaim.test(url.pathname)));
  return (uploadedPdfRequest || privateOrganizationRequest || placementGet || placementPatch || catalogGet || catalogPost || catalogPatch || otherRequest || sharedDraftCreate || knowledgeGet || knowledgeGraphGet || knowledgeDocumentRelationshipCreate || knowledgeDocumentRelationshipRemove || knowledgeCreate || knowledgePdfCreate || knowledgePatch
    || knowledgeSubmit || knowledgeDelete || knowledgeDecision || knowledgeWithdraw || knowledgeChange || knowledgeRenewalsGet || knowledgeRenewalPost || governanceAllowed || grantCreate || grantDeactivate || aiAnswer || writingAction || guidedForm || reviewAi || draftSummaryAi || aiConversationListGet || aiConversationItemGet || aiFeedback || readerSummary || adminGet
    || adminPost || adminAction || accountPost || invitationGet
    || maintenanceList || maintenanceCreate || maintenanceRead || maintenanceWrite || correctionTask
    || systemConsoleGet || systemAuthRequest || systemAiFeedback
    || notificationsGet || notificationReadRequest || notificationReadAllRequest)
    && (!url.search || queryAllowed || catalogQuery || notificationsGet || publicationScopeQuery || maintenanceList || maintenanceRead
      || closedReports || aiConversationItemGet || knowledgeGraphGet || knowledgeRenewalsGet || systemConsoleGet);
}

const graphViewModes = new Set(["accountability", "collections"]);
const graphTypeCodes = new Set([
  "POLICY_AND_STANDARD",
  "PROCEDURE",
  "GUIDE",
  "REFERENCE",
  "LESSONS_LEARNED",
  "UNCATEGORIZED",
]);
const graphReaderScopes = new Set([
  "ORGANIZATION",
  "DEPARTMENT",
  "SELECTED_MEMBERS",
  "LEGACY_AUDIENCE",
]);
const graphValidityFilters = new Set(["CURRENT", "EXPIRING_SOON", "EXPIRED"]);
const graphRelationshipTypes = new Set(["REFERENCES", "RELATED", "SUPERSEDES"]);
const graphQueryKeys = new Set([
  "view",
  "q",
  "ownerDepartmentId",
  "typeCode",
  "collectionId",
  "readerScope",
  "validity",
  "contributorId",
  "includeLinks",
  "relationshipTypes",
  "monitor",
  "onlyOpenCases",
  "onlyUnassignedOrg",
  "includeExpired",
  "focusDocumentId",
  "limit",
]);

function graphQuery(url: URL): boolean {
  const seen = new Set<string>();
  for (const [key, value] of url.searchParams) {
    if (!graphQueryKeys.has(key) || seen.has(key)) return false;
    seen.add(key);
    switch (key) {
      case "view":
        if (!graphViewModes.has(value)) return false;
        break;
      case "q":
        if (Array.from(value).length > 120) return false;
        break;
      case "ownerDepartmentId":
      case "contributorId":
      case "focusDocumentId":
        if (!uuidPattern.test(value)) return false;
        break;
      case "typeCode":
        if (!graphTypeCodes.has(value)) return false;
        break;
      case "collectionId":
        if (value !== "UNASSIGNED" && !uuidPattern.test(value)) return false;
        break;
      case "readerScope":
        if (!graphReaderScopes.has(value)) return false;
        break;
      case "validity":
        if (!graphValidityFilters.has(value)) return false;
        break;
      case "includeLinks":
      case "monitor":
      case "onlyOpenCases":
      case "onlyUnassignedOrg":
      case "includeExpired":
        if (value !== "true" && value !== "false") return false;
        break;
      case "relationshipTypes": {
        if (!value) return false;
        const parts = value.split(",");
        if (parts.length > graphRelationshipTypes.size) return false;
        const seenTypes = new Set<string>();
        for (const part of parts) {
          if (!graphRelationshipTypes.has(part) || seenTypes.has(part)) return false;
          seenTypes.add(part);
        }
        break;
      }
      case "limit":
        if (!/^[1-9][0-9]{0,2}$/.test(value) || Number(value) > 500) return false;
        break;
      default:
        return false;
    }
  }
  return true;
}

function conversationQuery(url: URL): boolean {
  const allowed = new Set(["limit", "beforeSequence"]);
  const seen = new Set<string>();
  for (const [key, value] of url.searchParams) {
    if (!allowed.has(key) || seen.has(key)) return false;
    seen.add(key);
    if (key === "limit" && (!/^[1-9][0-9]?$/.test(value) || Number(value) > 50)) return false;
    if (key === "beforeSequence") {
      if (!/^[1-9][0-9]{0,9}$/.test(value)) return false;
      const parsed = Number(value);
      if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 2_147_483_647) return false;
    }
  }
  return true;
}

function notificationQuery(url: URL): boolean {
  const allowed = new Set(["cursor", "unreadOnly", "limit"]);
  const seen = new Set<string>();
  for (const [key, value] of url.searchParams) {
    if (!allowed.has(key) || seen.has(key)) return false;
    seen.add(key);
    if (key === "cursor" && (!/^[A-Za-z0-9_-]{1,180}$/.test(value))) return false;
    if (key === "unreadOnly" && value !== "true" && value !== "false") return false;
    if (key === "limit" && (!/^[1-9][0-9]?$/.test(value) || Number(value) > 50)) return false;
  }
  return true;
}

function maintenanceListQuery(url: URL): boolean {
  const allowed = new Set(["scope", "cursor", "limit"]);
  const seen = new Set<string>();
  for (const [key, value] of url.searchParams) {
    if (!allowed.has(key) || seen.has(key)) return false;
    seen.add(key);
    if (key === "scope" && value !== "mine" && value !== "queue") return false;
    if (key === "cursor" && (value.length < 1 || value.length > 120 || !/^[0-9T:.+Z|\-a-fA-F]+$/.test(value))) return false;
    if (key === "limit" && (!/^[1-9][0-9]{0,2}$/.test(value) || Number(value) > 100)) return false;
  }
  return seen.has("scope");
}
