import { apiRequest } from "../shared/api-client";
const base = (organizationId) => `/api/v1/organizations/${organizationId}/knowledge/maintenance`;
export function listMaintenanceCases(platform, organizationId, scope) {
    return apiRequest(platform, `${base(organizationId)}/cases?scope=${scope}`);
}
export function createMaintenanceCase(platform, organizationId, input, idempotencyKey) {
    const { origin = "READER_REPORT", anchor, ...rest } = input;
    return apiRequest(platform, `${base(organizationId)}/cases`, {
        method: "POST", headers: { "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({ origin, ...rest, ...(anchor ? { anchor } : {}) }),
    });
}
export function getMaintenanceCase(platform, organizationId, caseId) {
    return apiRequest(platform, `${base(organizationId)}/cases/${caseId}`);
}
export function claimMaintenanceCase(platform, organizationId, caseId, expectedRevision, idempotencyKey) {
    return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/claim`, {
        method: "POST", headers: { "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({ expectedRevision }),
    });
}
export function listEligibleReviewers(platform, organizationId, caseId) {
    return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/reviewers`);
}
export function reassignMaintenanceCase(platform, organizationId, caseId, input, idempotencyKey) {
    return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/reassign`, {
        method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input),
    });
}
export function postMaintenanceMessage(platform, organizationId, caseId, input, idempotencyKey) {
    return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/messages`, {
        method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input),
    });
}
export function linkMaintenancePublication(platform, organizationId, caseId, input, idempotencyKey) {
    return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/publication-link`, {
        method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input),
    });
}
export function confirmMaintenancePublication(platform, organizationId, caseId, input, idempotencyKey) {
    return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/publication-confirmation`, {
        method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input),
    });
}
export function resolveMaintenanceCase(platform, organizationId, caseId, input, idempotencyKey) {
    return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/decisions`, {
        method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input),
    });
}
export function listMaintenanceLinks(platform, organizationId, caseId) {
    return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/links`);
}
export function linkMaintenanceCase(platform, organizationId, caseId, relatedCaseId, idempotencyKey) {
    return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/links`, {
        method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify({ relatedCaseId }),
    });
}
export function listMaintenanceHistory(platform, organizationId, caseId, cursor) {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
    return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/history${query}`);
}
export function listMaintenanceVersions(platform, organizationId, caseId) {
    return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/versions`);
}
export function readMaintenanceOriginal(platform, organizationId, caseId, publishedVersionId) {
    return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/versions/${publishedVersionId}`);
}
export function startMaintenanceAnalysis(platform, organizationId, caseId, versionIds, idempotencyKey) {
    return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/analysis`, {
        method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify({ versionIds }),
    });
}
export function readMaintenanceAnalysis(platform, organizationId, caseId) {
    return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/analysis`);
}
export function cancelMaintenanceAnalysis(platform, organizationId, caseId, idempotencyKey) {
    return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/analysis-cancellation`, {
        method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify({}),
    });
}
export function compareMaintenanceCase(platform, organizationId, caseId, fromPublishedVersionId, toPublishedVersionId) {
    return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/compare`, {
        method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ fromPublishedVersionId, toPublishedVersionId }),
    });
}
