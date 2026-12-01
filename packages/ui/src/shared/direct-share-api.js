import { apiRequest } from "./api-client";
const organization = (organizationId) => `/api/v1/organizations/${organizationId}`;
const shares = (organizationId, itemId, scope) => `${organization(organizationId)}/${scope === "uploaded-pdfs" ? "knowledge/uploaded-pdfs" : scope + "/drafts"}/${itemId}/shares`;
export function listItemShares(platform, organizationId, itemId, scope = "private-workspace") {
    return apiRequest(platform, shares(organizationId, itemId, scope));
}
export function shareItem(platform, organizationId, itemId, recipientMembershipIds, scope = "private-workspace") {
    return apiRequest(platform, shares(organizationId, itemId, scope), { method: "POST", body: JSON.stringify({ recipientMembershipIds }) });
}
/** Revokes one share, or every share of the item when `shareId` is null. */
export function revokeItemShare(platform, organizationId, itemId, shareId, scope = "private-workspace") {
    return apiRequest(platform, `${shares(organizationId, itemId, scope)}/${shareId ? `${shareId}/revoke` : "revoke-all"}`, { method: "POST" });
}
export async function listSharedWithMe(platform, organizationId) {
    return (await apiRequest(platform, `${organization(organizationId)}/shared-with-me`)).items;
}
export function loadSharedItem(platform, organizationId, itemId) {
    return apiRequest(platform, `${organization(organizationId)}/shared-with-me/${itemId}`);
}
export async function loadSharedPdf(platform, organizationId, itemId) {
    return (await apiRequest(platform, `${organization(organizationId)}/shared-with-me/${itemId}/pdf`)).pdfBase64;
}
export function loadDirectSharing(platform, organizationId) {
    return apiRequest(platform, `${organization(organizationId)}/direct-sharing`);
}
/** Organization Admin only. */
export function saveDirectSharing(platform, organizationId, settings) {
    return apiRequest(platform, `${organization(organizationId)}/direct-sharing`, { method: "PUT", body: JSON.stringify(settings) });
}
