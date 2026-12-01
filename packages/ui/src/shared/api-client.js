import { parsePublishedVersions, parseReviewChanges } from "../knowledge/versionHistoryResponse";
import { rememberReturnPath } from "../app/workspaceRoute";
import { isKnowledgeClassification } from "./knowledge-classification";
export function getSystemSetupStatus(platform) {
    return request(platform, "/api/v1/system/setup/status");
}
export function completeSystemSetup(platform, input) {
    return request(platform, "/api/v1/system/setup", {
        method: "POST",
        body: JSON.stringify(input),
    });
}
export function systemSignIn(platform, email, password) {
    return request(platform, "/api/v1/system/auth/sign-in", {
        method: "POST",
        body: JSON.stringify({ email, password }),
    });
}
/** Revokes the server-side System Admin session; on desktop the persisted cookies are always cleared. */
export async function systemSignOut(platform) {
    if (platform !== "desktop") {
        await request(platform, "/api/v1/system/auth/sign-out", { method: "POST" });
        return;
    }
    const bridge = requireDesktopBridge();
    try {
        await request(platform, "/api/v1/system/auth/sign-out", { method: "POST" });
    }
    finally {
        await bridge.clearSession();
    }
}
export async function restoreSystemSession(platform) {
    try {
        return await request(platform, "/api/v1/system/auth/me");
    }
    catch (error) {
        if (error instanceof ApiError && error.status === 401)
            return null;
        throw error;
    }
}
const systemConsoleReportPath = {
    overview: "overview", organizations: "organizations", health: "health", knowledge: "reports/knowledge",
    "ai-usage": "reports/ai-usage", contributions: "reports/contributions", feedback: "reports/feedback",
    quality: "reports/quality", "private-feedback": "analytics/private-feedback",
};
export function getSystemConsoleReport(platform, report, query) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query))
        if (value !== undefined && value !== "")
            params.set(key, String(value));
    return request(platform, `/api/v1/system/${systemConsoleReportPath[report]}?${params}`);
}
export function getSystemConsoleOrganization(platform, organizationId, query) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query))
        if (value !== undefined && value !== "")
            params.set(key, String(value));
    return request(platform, `/api/v1/system/organizations/${organizationId}?${params}`);
}
function knowledgePath(organizationId) {
    return `/api/v1/organizations/${organizationId}/knowledge`;
}
export function loadKnowledgeOptions(platform, organizationId) {
    return request(platform, `${knowledgePath(organizationId)}/options`);
}
export async function listKnowledgeDrafts(platform, organizationId) {
    return (await request(platform, `${knowledgePath(organizationId)}/drafts`)).items;
}
export function deleteKnowledgeDraft(platform, organizationId, draftId, version) {
    return request(platform, `${knowledgePath(organizationId)}/drafts/${draftId}/delete`, {
        method: "POST", headers: { "If-Match": `"${version}"` },
    });
}
export function loadKnowledgeDraft(platform, organizationId, draftId) {
    return request(platform, `${knowledgePath(organizationId)}/drafts/${draftId}`);
}
export async function listKnowledgeDraftVersions(platform, organizationId, draftId) {
    const response = await request(platform, `${knowledgePath(organizationId)}/drafts/${draftId}/versions`);
    return response.items;
}
export function loadKnowledgeDraftVersion(platform, organizationId, draftId, versionId) {
    return request(platform, `${knowledgePath(organizationId)}/drafts/${draftId}/versions/${versionId}`);
}
export function createNewKnowledgeDraft(platform, organizationId, 
// Decision 0013: classification is optional; the server defaults a new draft to INTERNAL.
input, idempotencyKey) {
    return request(platform, `${knowledgePath(organizationId)}/drafts/new`, {
        method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input),
    });
}
export async function createPdfKnowledgeDraft(platform, organizationId, input, idempotencyKey) {
    const source = "file" in input ? { pdfBase64: await encodeKnowledgePdf(input.file) } : { uploadedPdfId: input.uploadedPdfId };
    return request(platform, `${knowledgePath(organizationId)}/drafts/pdf`, {
        method: "POST", headers: { "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({ title: input.title, classification: input.classification, ...source }),
    });
}
const uploadedPdfsPath = (organizationId) => `${knowledgePath(organizationId)}/uploaded-pdfs`;
export async function listUploadedPdfs(platform, organizationId) {
    return (await request(platform, uploadedPdfsPath(organizationId))).items;
}
export async function uploadPdf(platform, organizationId, file, name, key) {
    const pdfBase64 = await encodeKnowledgePdf(file);
    return request(platform, uploadedPdfsPath(organizationId), {
        method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ name, pdfBase64 }),
    });
}
export function loadUploadedPdf(platform, organizationId, id) {
    return request(platform, `${uploadedPdfsPath(organizationId)}/${id}`);
}
export function renameUploadedPdf(platform, organizationId, id, name) {
    return request(platform, `${uploadedPdfsPath(organizationId)}/${id}`, { method: "PATCH", body: JSON.stringify({ name }) });
}
export function deleteUploadedPdf(platform, organizationId, id) {
    return request(platform, `${uploadedPdfsPath(organizationId)}/${id}/delete`, { method: "POST" });
}
async function encodeKnowledgePdf(file) {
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
export async function replaceKnowledgePdf(platform, organizationId, draftId, version, file, patch) {
    const pdfBase64 = await encodeKnowledgePdf(file);
    return request(platform, `${knowledgePath(organizationId)}/drafts/${draftId}`, {
        method: "PATCH", headers: { "If-Match": `"${version}"` }, body: JSON.stringify({ ...patch, pdfBase64 }),
    });
}
export function saveKnowledgeDraft(platform, organizationId, draftId, version, patch) {
    return request(platform, `${knowledgePath(organizationId)}/drafts/${draftId}`, {
        method: "PATCH", headers: { "If-Match": `"${version}"` }, body: JSON.stringify(patch),
    });
}
export function loadKnowledgeCatalog(platform, organizationId) {
    return request(platform, `${knowledgePath(organizationId)}/catalog`);
}
function parseCollectionPlacement(value) {
    if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error("Invalid document placement response.");
    const row = value;
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (typeof row.documentId !== "string" || !uuid.test(row.documentId)
        || !(row.collectionId === null || (typeof row.collectionId === "string" && uuid.test(row.collectionId)))
        || typeof row.revision !== "number" || !Number.isSafeInteger(row.revision) || row.revision < 0)
        throw new Error("Invalid document placement response.");
    return { documentId: row.documentId, collectionId: row.collectionId, revision: row.revision };
}
export async function loadCollectionPlacement(platform, organizationId, documentId) {
    return parseCollectionPlacement(await request(platform, `${knowledgePath(organizationId)}/catalog/placements/${documentId}`));
}
export async function saveCollectionPlacement(platform, organizationId, current, collectionId) {
    return parseCollectionPlacement(await request(platform, `${knowledgePath(organizationId)}/catalog/placements/${current.documentId}`, {
        method: "PATCH", headers: { "If-Match": `"placement-${current.revision}"` }, body: JSON.stringify({ collectionId }),
    }));
}
// Catalog configuration no longer changes document placement. Older picker payloads
// receive CATALOG_UPGRADE_REQUIRED until the management UI adopts this contract.
export function saveKnowledgeCatalogEntry(platform, organizationId, kind, entry, input) {
    return request(platform, `${knowledgePath(organizationId)}/catalog/${kind}${entry ? `/${entry.id}` : ""}`, {
        method: entry ? "PATCH" : "POST", body: JSON.stringify(input),
        headers: entry ? { "If-Match": `"catalog-${entry.version}"` } : {},
    });
}
export async function findKnowledgeReaders(platform, organizationId, query, ids = [], reviewId) {
    const reviewFilter = reviewId ? `&reviewId=${encodeURIComponent(reviewId)}` : "";
    return (await request(platform, `${knowledgePath(organizationId)}/catalog/readers?q=${encodeURIComponent(query)}&ids=${encodeURIComponent(ids.join(","))}${reviewFilter}`)).items;
}
export function submitKnowledgeDraft(platform, organizationId, draftId, version, idempotencyKey) {
    return request(platform, `${knowledgePath(organizationId)}/drafts/${draftId}/submit`, {
        method: "POST", headers: { "If-Match": `"${version}"`, "Idempotency-Key": idempotencyKey },
    });
}
/** T5.1: the author withdraws their own pending submission; it leaves the review queue. */
/** T6.3: prepare an approved snapshot again after a temporary failure. Idempotent by state; no new review. */
export function retryKnowledgePublication(platform, organizationId, submissionId) {
    return request(platform, `${knowledgePath(organizationId)}/submissions/${submissionId}/publication-retry`, { method: "POST" });
}
export function withdrawKnowledgeSubmission(platform, organizationId, submissionId) {
    return request(platform, `${knowledgePath(organizationId)}/submissions/${submissionId}/withdraw`, { method: "POST" });
}
export async function listKnowledgeSubmissions(platform, organizationId) {
    const result = await request(platform, `${knowledgePath(organizationId)}/submissions`);
    return result.items;
}
/** Pending queue plus the reviewer's decided submissions; servers before REV-02 return no history. */
export async function listKnowledgeReviewBoard(platform, organizationId) {
    const result = await request(platform, `${knowledgePath(organizationId)}/reviews`);
    return { items: result.items, decided: Array.isArray(result.decided) ? result.decided : [] };
}
export function loadKnowledgeReview(platform, organizationId, submissionId) {
    return request(platform, `${knowledgePath(organizationId)}/reviews/${submissionId}`);
}
export function runSubmissionReview(platform, organizationId, review, signal) {
    return request(platform, `${knowledgePath(organizationId)}/reviews/${review.id}/ai-review`, {
        method: "POST", signal,
        body: JSON.stringify({ snapshotVersionId: review.snapshotVersionId, snapshotContentHash: review.contentHash }),
    }, platform === "web" ? 85_000 : undefined);
}
/**
 * `approvedReaders` (T2.1) keeps or narrows the proposed readers on approval; omit it to approve them as proposed.
 * The server rejects widening (409 READERS_WIDENED) and invalid selections (400 INVALID_READERS).
 */
export function decideKnowledgeReview(platform, organizationId, detail, action, comment, idempotencyKey, approvedReaders) {
    return request(platform, `${knowledgePath(organizationId)}/reviews/${detail.id}/decisions`, {
        method: "POST", headers: { "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({ action, expectedSnapshotVersionId: detail.snapshotVersionId,
            expectedContentHash: detail.contentHash, comment, ...(approvedReaders ? { approvedReaders } : {}) }),
    });
}
export async function listGovernancePublications(platform, organizationId) {
    return (await request(platform, `${knowledgePath(organizationId)}/governance/publications`)).items;
}
/** Opens an audited inspection; the reason is recorded before any content is served. */
export async function openGovernanceInspection(platform, organizationId, documentId, reason) {
    return (await request(platform, `${knowledgePath(organizationId)}/governance/publications/${documentId}/inspections`, { method: "POST", body: JSON.stringify({ reason }) })).inspectionId;
}
export function loadGovernanceInspection(platform, organizationId, inspectionId) {
    return request(platform, `${knowledgePath(organizationId)}/governance/inspections/${inspectionId}`);
}
export function loadResponsiblePublication(platform, organizationId, documentId) {
    return request(platform, `${knowledgePath(organizationId)}/documents/${documentId}/responsible-view`);
}
/** Decision 0024: direct withdrawal only by a current Organization Admin. */
export async function withdrawPublication(platform, organizationId, documentId, reason) {
    await request(platform, `${knowledgePath(organizationId)}/documents/${documentId}/withdrawal`, { method: "POST", body: JSON.stringify({ reason }) });
}
export async function listClosedPublicationReports(platform, organizationId, cursor) {
    const query = new URLSearchParams({ disposition: "closed" });
    if (cursor)
        query.set("cursor", cursor);
    return request(platform, `${knowledgePath(organizationId)}/reports?${query}`);
}
/** T6.1: the author asks a reviewer to replace the readers of a published document, or to withdraw it. */
export function requestPublicationChange(platform, organizationId, documentId, input, idempotencyKey) {
    return request(platform, `${knowledgePath(organizationId)}/documents/${documentId}/change-requests`, {
        method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input),
    });
}
/** Decision 0032: the author approves or rejects a renewal asked on their behalf (same decision endpoint). */
export function decidePublicationRenewal(platform, organizationId, pending, action, comment, idempotencyKey) {
    return request(platform, `${knowledgePath(organizationId)}/reviews/${pending.submissionId}/decisions`, {
        method: "POST", headers: { "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({ action, expectedSnapshotVersionId: pending.snapshotVersionId,
            expectedContentHash: pending.contentHash, comment }),
    });
}
export async function listPublicationRenewals(platform, organizationId, documentId) {
    const query = documentId ? `?documentId=${encodeURIComponent(documentId)}` : "";
    const result = await request(platform, `${knowledgePath(organizationId)}/renewals${query}`);
    return result.items;
}
/** Decision 0032 B: asks a reviewer to renew the Valid until of the current publication (null = no expiry). */
export function requestPublicationRenewal(platform, organizationId, documentId, input, idempotencyKey) {
    return request(platform, `${knowledgePath(organizationId)}/documents/${documentId}/renewal`, {
        method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input),
    });
}
export async function listPublishedKnowledge(platform, organizationId, scope) {
    const path = `${knowledgePath(organizationId)}/published${scope ? `?scope=${encodeURIComponent(scope)}` : ""}`;
    const result = await request(platform, path);
    return result.items;
}
export function loadPublishedKnowledge(platform, organizationId, publishedVersionId) {
    return request(platform, `${knowledgePath(organizationId)}/published/${publishedVersionId}`);
}
/** Fetches the authorized Knowledge Graph projection for the active organization. */
export function getKnowledgeGraph(platform, organizationId, query) {
    const params = new URLSearchParams();
    if (query) {
        if (query.view)
            params.set("view", query.view);
        if (query.q && query.q.trim())
            params.set("q", query.q.trim().slice(0, 120));
        if (query.ownerDepartmentId)
            params.set("ownerDepartmentId", query.ownerDepartmentId);
        if (query.typeCode)
            params.set("typeCode", query.typeCode);
        if (query.collectionId)
            params.set("collectionId", query.collectionId);
        if (query.readerScope)
            params.set("readerScope", query.readerScope);
        if (query.validity)
            params.set("validity", query.validity);
        if (query.includeLinks)
            params.set("includeLinks", "true");
        if (query.relationshipTypes)
            params.set("relationshipTypes", query.relationshipTypes);
        if (query.monitor)
            params.set("monitor", "true");
        if (query.onlyOpenCases)
            params.set("onlyOpenCases", "true");
        if (query.onlyUnassignedOrg)
            params.set("onlyUnassignedOrg", "true");
        if (query.includeExpired)
            params.set("includeExpired", "true");
        if (query.focusDocumentId)
            params.set("focusDocumentId", query.focusDocumentId);
        if (query.limit !== undefined && Number.isInteger(query.limit))
            params.set("limit", String(query.limit));
    }
    const suffix = params.size > 0 ? `?${params.toString()}` : "";
    return request(platform, `${knowledgePath(organizationId)}/graph${suffix}`);
}
/** Declares an explicit governed relationship between two authorized published documents. */
export function createDocumentRelationship(platform, organizationId, sourceDocumentId, input, idempotencyKey) {
    return request(platform, `${knowledgePath(organizationId)}/documents/${encodeURIComponent(sourceDocumentId)}/relationships`, {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: JSON.stringify(input),
    });
}
/** Removes an explicit governed relationship from a published document. */
export function removeDocumentRelationship(platform, organizationId, sourceDocumentId, relationshipId, idempotencyKey) {
    return request(platform, `${knowledgePath(organizationId)}/documents/${encodeURIComponent(sourceDocumentId)}/relationships/${encodeURIComponent(relationshipId)}/remove`, {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: "{}",
    });
}
export function askArden(platform, organizationId, query, conversation) {
    // Answers can take up to the AI service's 120-second limit plus Core's own work; desktop's main process owns its deadline.
    return request(platform, `/api/v1/organizations/${organizationId}/ai/answers`, {
        method: "POST", body: JSON.stringify({ query, ...conversation }),
    }, platform === "web" ? 135_000 : undefined);
}
export function submitAiAnswerFeedback(platform, organizationId, requestId, rating) {
    return request(platform, `/api/v1/organizations/${organizationId}/ai/feedback`, {
        method: "POST", body: JSON.stringify({ requestId, rating }),
    });
}
export async function listAiConversations(platform, organizationId) {
    const result = await request(platform, `/api/v1/organizations/${organizationId}/ai/conversations`);
    return result.items;
}
export function loadAiConversation(platform, organizationId, id, options) {
    const query = new URLSearchParams();
    if (options?.beforeSequence !== undefined)
        query.set("beforeSequence", String(options.beforeSequence));
    if (options?.limit !== undefined)
        query.set("limit", String(options.limit));
    const search = query.size > 0 ? `?${query}` : "";
    return request(platform, `/api/v1/organizations/${organizationId}/ai/conversations/${id}${search}`);
}
export function rateAiAnswer(platform, organizationId, conversationId, turnId, feedback) {
    return request(platform, `/api/v1/organizations/${organizationId}/ai/conversations/${conversationId}/turns/${turnId}/feedback`, {
        method: "PUT", body: JSON.stringify({ feedback }),
    });
}
export async function listReviewerGrants(platform, organizationId) {
    const result = await request(platform, `${knowledgePath(organizationId)}/reviewer-grants`);
    return result.items;
}
export function createReviewerGrant(platform, organizationId, input) {
    return request(platform, `${knowledgePath(organizationId)}/reviewer-grants`, { method: "POST", body: JSON.stringify(input) });
}
export function deactivateReviewerGrant(platform, organizationId, grantId) {
    return request(platform, `${knowledgePath(organizationId)}/reviewer-grants/${grantId}/deactivate`, { method: "POST" });
}
const userErrorMessages = {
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
};
export class ApiError extends Error {
    status;
    code;
    retryAfterSeconds;
    retryable;
    constructor(status, message, code = null, retryAfterSeconds, retryable) {
        super(code && Object.hasOwn(userErrorMessages, code) ? userErrorMessages[code] : message);
        this.status = status;
        this.code = code;
        this.retryAfterSeconds = retryAfterSeconds;
        this.retryable = retryable;
        this.name = "ApiError";
    }
}
export async function signIn(platform, email, password) {
    await request(platform, "/api/v1/auth/sign-in", {
        method: "POST", body: JSON.stringify({ email, password }),
    });
    return currentSession(platform);
}
export async function beginGoogleSignIn(platform) {
    if (platform === "web") {
        // Google returns to `/`; keep the workspace page (and query string) the member was opening so sign-in lands there.
        rememberReturnPath(window.location.pathname, window.location.search);
        window.location.assign("/api/v1/auth/google/start?client=web");
        return null;
    }
    await requireDesktopBridge().startGoogleSignIn();
    return currentSession(platform);
}
export async function setAccountPassword(platform, password) {
    await request(platform, "/api/v1/auth/password", {
        method: "POST", body: JSON.stringify({ password }),
    });
    return currentSession(platform);
}
export async function requestPasswordReset(platform, email) {
    await request(platform, "/api/v1/auth/forgot-password", {
        method: "POST", body: JSON.stringify({ email }),
    });
}
export async function resetPasswordFromLink(platform, params) {
    await request(platform, "/api/v1/auth/reset-password", {
        method: "POST", body: JSON.stringify(params),
    });
}
/**
 * Updates the password for the currently authenticated account.
 */
export async function updateAccountPassword(platform, currentPassword, newPassword) {
    await request(platform, "/api/v1/auth/change-password", {
        method: "POST", body: JSON.stringify({ currentPassword, newPassword }),
    });
}
/**
 * Attempts to restore an existing authenticated session, returning null if unauthenticated.
 */
export async function restoreSession(platform) {
    try {
        return await currentSession(platform);
    }
    catch (error) {
        if (error instanceof ApiError && error.status === 401)
            return null;
        throw error;
    }
}
export async function signOut(platform) {
    if (platform === "web") {
        await request(platform, "/api/v1/auth/sign-out", { method: "POST" });
        return;
    }
    const bridge = requireDesktopBridge();
    try {
        await request(platform, "/api/v1/auth/sign-out", { method: "POST" });
    }
    finally {
        await bridge.clearSession();
    }
}
/**
 * Retrieves the current authenticated user session and organizations from the server.
 */
export async function currentSession(platform) {
    const load = () => request(platform, "/api/v1/me");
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
export async function createOrganization(platform, name, departmentName) {
    await request(platform, "/api/v1/organizations", {
        method: "POST", body: JSON.stringify({ name, ...(departmentName ? { departmentName } : {}) }),
    });
}
/**
 * Submits new user account registration with optional post-confirmation redirect target.
 */
export async function signUp(platform, email, password, fullName, redirectTo) {
    await request(platform, "/api/v1/auth/sign-up", {
        method: "POST", body: JSON.stringify({ email, password, fullName, ...(redirectTo ? { redirectTo } : {}) }),
    });
}
export async function getInvitationPreview(platform, token) {
    return request(platform, `/api/v1/invitations/${encodeURIComponent(token)}`);
}
export async function acceptInvitation(platform, token) {
    await request(platform, "/api/v1/invitations/accept", {
        method: "POST", body: JSON.stringify({ token }),
    });
}
export async function loadOrganizationAdministration(platform, organizationId) {
    return request(platform, `/api/v1/organizations/${organizationId}/administration`);
}
export async function createDepartment(platform, organizationId, name) {
    await request(platform, `/api/v1/organizations/${organizationId}/departments`, { method: "POST", body: JSON.stringify({ name }) });
}
export async function deleteDepartment(platform, organizationId, departmentId) {
    await request(platform, `/api/v1/organizations/${organizationId}/departments/${departmentId}/delete`, {
        method: "POST",
        body: "{}",
    });
}
export async function changePrimaryDepartment(platform, organizationId, membershipId, departmentId) {
    await request(platform, `/api/v1/organizations/${organizationId}/members/${membershipId}/department`, { method: "POST", body: JSON.stringify({ departmentId }) });
}
export async function inviteOrganizationMember(platform, organizationId, departmentId, email) {
    return request(platform, `/api/v1/organizations/${organizationId}/invitations`, {
        method: "POST",
        body: JSON.stringify({ email, ...(departmentId ? { departmentId } : {}) }),
    }, 30_000);
}
export async function resendOrganizationInvitation(platform, organizationId, invitationId) {
    return request(platform, `/api/v1/organizations/${organizationId}/invitations/${invitationId}/resend`, { method: "POST" });
}
export async function revokeOrganizationInvitation(platform, organizationId, invitationId) {
    await request(platform, `/api/v1/organizations/${organizationId}/invitations/${invitationId}/revoke`, { method: "POST" });
}
/** `classification` may be omitted (decision 0013); the server then stores INTERNAL. */
export async function createKnowledgeDraft(platform, organizationId, sourcePrivateVersionId, classification, idempotencyKey) {
    let response;
    try {
        response = await request(platform, `/api/v1/organizations/${organizationId}/knowledge/drafts`, {
            method: "POST",
            headers: { "Idempotency-Key": idempotencyKey },
            body: JSON.stringify({ sourcePrivateVersionId, classification }),
        });
    }
    catch (cause) {
        if (cause instanceof ApiError && cause.status === 0) {
            throw new ApiError(0, "Couldn’t confirm draft creation.");
        }
        throw cause;
    }
    if (typeof response !== "object" || response === null || Array.isArray(response))
        throw new ApiError(0, "Couldn’t confirm draft creation.");
    const draft = response;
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
export async function apiRequest(platform, path, init = {}) {
    return request(platform, path, init);
}
export const iamPermissionOptions = [
    { id: "MEMBERS", label: "Members", description: "Invite and deactivate members, assign departments" },
    { id: "DEPARTMENTS", label: "Departments", description: "Create, edit and delete departments" },
    { id: "REVIEWER_GRANTS", label: "Reviewer grants", description: "Grant and revoke other members' review permission" },
    { id: "DOCUMENT_GOVERNANCE", label: "Document governance", description: "Catalog, audited inspection, direct withdrawal" },
    { id: "SHARING", label: "Sharing configuration", description: "Direct-share settings" },
];
/** Decision 0041 Root route group; these calls need the isolated Root session. */
export async function listRootOrganizations(platform) {
    return (await request(platform, "/api/v1/root/organizations")).items;
}
export async function createRootOrganization(platform, input) {
    return (await request(platform, "/api/v1/root/organizations", {
        method: "POST", body: JSON.stringify(input)
    })).organization;
}
export async function listIamAdmins(platform, organizationId) {
    return (await request(platform, `/api/v1/root/organizations/${organizationId}/iam-admins`)).items;
}
/** An empty list removes IAM admin status. */
export async function setIamAdminPermissions(platform, organizationId, membershipId, permissions) {
    await request(platform, `/api/v1/root/organizations/${organizationId}/iam-admins/${membershipId}`, {
        method: "PUT", body: JSON.stringify({ permissions })
    });
}
export async function listNotifications(platform, organizationId, input = {}) {
    const query = new URLSearchParams();
    if (input.cursor)
        query.set("cursor", input.cursor);
    if (input.unreadOnly)
        query.set("unreadOnly", "true");
    if (input.limit !== undefined)
        query.set("limit", String(input.limit));
    const suffix = query.size ? `?${query}` : "";
    return apiRequest(platform, `/api/v1/organizations/${organizationId}/notifications${suffix}`);
}
export async function markNotificationRead(platform, organizationId, notificationId) {
    await apiRequest(platform, `/api/v1/organizations/${organizationId}/notifications/${notificationId}/read`, { method: "PATCH" });
}
export async function markAllNotificationsRead(platform, organizationId) {
    return apiRequest(platform, `/api/v1/organizations/${organizationId}/notifications/read-all`, { method: "POST" });
}
export async function getNotificationRealtimeCredential(platform, organizationId) {
    return apiRequest(platform, `/api/v1/organizations/${organizationId}/notifications/realtime-credential`);
}
/**
 * Decision 0041: the Root console reuses the organization screens through Root's own route group. While it is
 * mounted, organization-scoped paths are sent to `/api/v1/root/organizations/...`; member screens never set it.
 */
let organizationApiScope = "member";
const memberOrganizationPrefix = "/api/v1/organizations/";
const rootOrganizationPrefix = "/api/v1/root/organizations/";
export function setOrganizationApiScope(scope) {
    organizationApiScope = scope;
}
export function scopedOrganizationPath(path) {
    return organizationApiScope === "root" && path.startsWith(memberOrganizationPrefix)
        ? `${rootOrganizationPrefix}${path.slice(memberOrganizationPrefix.length)}` : path;
}
async function request(platform, rawPath, init = {}, timeoutMs) {
    const path = scopedOrganizationPath(rawPath);
    const rawMethod = init.method ?? "GET";
    if (rawMethod !== "GET" && rawMethod !== "POST" && rawMethod !== "PATCH" && rawMethod !== "PUT") {
        throw new ApiError(0, "This request method is not available in the Arden client.");
    }
    const method = rawMethod;
    const headers = new Headers(init.headers);
    let response;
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
                ...(headers.has("idempotency-key") ? { idempotencyKey: headers.get("idempotency-key") } : {}),
                ...(timeoutMs === undefined ? {} : { timeoutMs }),
            });
        }
        else {
            const requestHeaders = { ...Object.fromEntries(headers.entries()) };
            if (init.body !== undefined) {
                requestHeaders["Content-Type"] = "application/json";
            }
            const controller = timeoutMs === undefined ? undefined : new AbortController();
            const abortFromCaller = () => controller?.abort(init.signal?.reason);
            if (controller && init.signal) {
                if (init.signal.aborted)
                    abortFromCaller();
                else
                    init.signal.addEventListener("abort", abortFromCaller, { once: true });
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
            }
            finally {
                if (timeout !== undefined)
                    clearTimeout(timeout);
                if (controller && init.signal)
                    init.signal.removeEventListener("abort", abortFromCaller);
            }
        }
    }
    catch (cause) {
        if (cause instanceof ApiError)
            throw cause;
        throw new ApiError(0, method === "GET" ? "Connection unavailable." : "Couldn’t confirm this action.");
    }
    if (response.status < 200 || response.status >= 300) {
        let code = null;
        let retryAfterSeconds, retryable;
        let message = response.status === 401 ? "Sign in to continue." : "The request could not be completed.";
        try {
            const data = JSON.parse(response.body);
            if (typeof data === "object" && data !== null) {
                if ("error" in data) {
                    const error = data.error;
                    if (typeof error === "object" && error !== null) {
                        if ("code" in error && typeof error.code === "string")
                            code = error.code;
                        if ("message" in error && typeof error.message === "string")
                            message = error.message;
                        if ("retryAfterSeconds" in error && Number.isSafeInteger(error.retryAfterSeconds)
                            && typeof error.retryAfterSeconds === "number" && error.retryAfterSeconds > 0 && error.retryAfterSeconds <= 300)
                            retryAfterSeconds = error.retryAfterSeconds;
                        if ("retryable" in error && typeof error.retryable === "boolean")
                            retryable = error.retryable;
                    }
                }
                else if ("message" in data && typeof data.message === "string") {
                    message = data.message;
                }
            }
        }
        catch { /* Keep the stable generic message when the server body is not JSON. */ }
        throw new ApiError(response.status, message, code, retryAfterSeconds, retryable);
    }
    if (response.status === 204 || response.body.length === 0)
        return undefined;
    try {
        return JSON.parse(response.body);
    }
    catch {
        throw new ApiError(response.status, method === "GET" ? "Couldn’t load this information." : "Couldn’t confirm this action.");
    }
}
function requireDesktopBridge() {
    if (!window.ardenDesktop)
        throw new ApiError(0, "Secure desktop session storage is unavailable.");
    return window.ardenDesktop;
}
export async function listPublishedVersions(platform, organizationId, documentId) {
    return parsePublishedVersions(await request(platform, `${knowledgePath(organizationId)}/documents/${documentId}/versions`));
}
export async function loadReviewChanges(platform, organizationId, submissionId) {
    return parseReviewChanges(await request(platform, `${knowledgePath(organizationId)}/reviews/${submissionId}/changes`, {}, platform === "web" ? 45_000 : undefined));
}
