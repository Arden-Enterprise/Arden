import { apiRequest } from "./api-client";
export function askPrivateNote(platform, organizationId, noteId, expectedVersion, query, requestId) {
    return apiRequest(platform, `/api/v1/organizations/${organizationId}/private-workspace/drafts/${noteId}/questions`, {
        method: "POST", body: JSON.stringify({ expectedVersion, query, requestId }),
    });
}
export function ratePrivateAnswer(platform, organizationId, token, feedback) {
    return apiRequest(platform, `/api/v1/organizations/${organizationId}/ai/private-feedback`, {
        method: "PUT", body: JSON.stringify({ token, feedback }),
    });
}
function base(organizationId) {
    return `/api/v1/organizations/${organizationId}/private-workspace`;
}
const json = (method, body) => body === undefined ? { method } : { method, body: JSON.stringify(body) };
export function listPrivateNotes(platform, organizationId, cursor) {
    const query = new URLSearchParams({ limit: "100" });
    if (cursor)
        query.set("cursor", cursor);
    return apiRequest(platform, `${base(organizationId)}/drafts?${query}`);
}
export function loadPrivateNote(platform, organizationId, noteId) {
    return apiRequest(platform, `${base(organizationId)}/drafts/${noteId}`);
}
export function createPrivateNote(platform, organizationId, input) {
    const body = input.collectionId ? input : { title: input.title, body: input.body };
    return apiRequest(platform, `${base(organizationId)}/drafts`, json("POST", body));
}
/** Content edits and renames create a new version and must carry the version they were based on. A PDF item takes a title only. */
export function updatePrivateNote(platform, organizationId, noteId, version, input) {
    return apiRequest(platform, `${base(organizationId)}/drafts/${noteId}`, {
        ...json("PATCH", input), headers: { "If-Match": `"${version}"` },
    });
}
export function createPrivatePdf(platform, organizationId, input) {
    const body = input.collectionId ? input : { title: input.title, pdfBase64: input.pdfBase64, text: input.text };
    return apiRequest(platform, `${base(organizationId)}/drafts/pdf`, json("POST", body));
}
/** Replaces a PDF item's file; the item keeps its title unless one is given. */
export function replacePrivatePdf(platform, organizationId, noteId, version, input) {
    return apiRequest(platform, `${base(organizationId)}/drafts/${noteId}/pdf`, {
        ...json("PUT", input), headers: { "If-Match": `"${version}"` },
    });
}
export async function loadPrivatePdf(platform, organizationId, noteId) {
    return (await apiRequest(platform, `${base(organizationId)}/drafts/${noteId}/pdf`)).pdfBase64;
}
export async function listPrivateCollections(platform, organizationId) {
    return (await apiRequest(platform, `${base(organizationId)}/collections`)).items;
}
export function createPrivateCollection(platform, organizationId, input) {
    return apiRequest(platform, `${base(organizationId)}/collections`, json("POST", input));
}
export function updatePrivateCollection(platform, organizationId, collectionId, input) {
    return apiRequest(platform, `${base(organizationId)}/collections/${collectionId}`, json("PATCH", input));
}
/** Moves a note into a collection (null = root) at a 0-based `index` of its order, or last when no index is given. */
export function movePrivateNote(platform, organizationId, noteId, collectionId, index = null) {
    return apiRequest(platform, `${base(organizationId)}/drafts/${noteId}/collection`, json("PUT", index === null ? { collectionId } : { collectionId, index }));
}
export function setPrivateNoteArchived(platform, organizationId, noteId, archived) {
    return apiRequest(platform, `${base(organizationId)}/drafts/${noteId}/archive`, json("PUT", { archived }));
}
export function listPrivateArchive(platform, organizationId) {
    return apiRequest(platform, `${base(organizationId)}/archive`);
}
export function setPrivateNoteFavorite(platform, organizationId, noteId, favorite) {
    return apiRequest(platform, `${base(organizationId)}/drafts/${noteId}/favorite`, json("PUT", { favorite }));
}
export function setPrivateCollectionFavorite(platform, organizationId, collectionId, favorite) {
    return apiRequest(platform, `${base(organizationId)}/collections/${collectionId}/favorite`, json("PUT", { favorite }));
}
export function duplicatePrivateNote(platform, organizationId, noteId) {
    return apiRequest(platform, `${base(organizationId)}/drafts/${noteId}/duplicate`, json("POST"));
}
export function duplicatePrivateCollection(platform, organizationId, collectionId) {
    return apiRequest(platform, `${base(organizationId)}/collections/${collectionId}/duplicate`, json("POST"));
}
export function trashPrivateNote(platform, organizationId, noteId) {
    return apiRequest(platform, `${base(organizationId)}/drafts/${noteId}/trash`, json("POST"));
}
export function trashPrivateCollection(platform, organizationId, collectionId) {
    return apiRequest(platform, `${base(organizationId)}/collections/${collectionId}/trash`, json("POST"));
}
export async function listPrivateTrash(platform, organizationId) {
    return (await apiRequest(platform, `${base(organizationId)}/trash`)).items;
}
export function restorePrivateTrash(platform, organizationId, batchId) {
    return apiRequest(platform, `${base(organizationId)}/trash/${batchId}/restore`, json("POST"));
}
/** Permanent: erases the batch's content; there is no undo. */
export async function purgePrivateTrash(platform, organizationId, batchId) {
    await apiRequest(platform, `${base(organizationId)}/trash/${batchId}/purge`, json("POST"));
}
