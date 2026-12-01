import { apiRequest } from "./api-client";
import type { Platform } from "./types";

/** Decision 0034 (spec F03-SHR): unreviewed, view-only sharing of a private item with named members. */
export type DirectShareSettings = { enabled: boolean; recipientLimit: number };
export type DirectShareRecipient = { shareId: string; membershipId: string; name: string; email: string | null;
  /** False when the person is no longer an active member; the share then gives no access. */
  active: boolean; sharedAt: string };
export type ItemShares = DirectShareSettings & { recipients: DirectShareRecipient[] };
export type SharedItemSummary = { id: string; title: string; kind: "note" | "pdf"; ownerName: string;
  sharedAt: string; updatedAt: string; reviewed: false };
export type SharedItem = SharedItemSummary & { version: number; body: string };

const organization = (organizationId: string) => `/api/v1/organizations/${organizationId}`;
export type ShareScope = "private-workspace" | "knowledge" | "uploaded-pdfs";
const shares = (organizationId: string, itemId: string, scope: ShareScope) =>
  `${organization(organizationId)}/${scope === "uploaded-pdfs" ? "knowledge/uploaded-pdfs" : scope + "/drafts"}/${itemId}/shares`;

export function listItemShares(platform: Platform, organizationId: string, itemId: string, scope: ShareScope = "private-workspace"): Promise<ItemShares> {
  return apiRequest<ItemShares>(platform, shares(organizationId, itemId, scope));
}

export function shareItem(platform: Platform, organizationId: string, itemId: string, recipientMembershipIds: string[],
  scope: ShareScope = "private-workspace"): Promise<ItemShares> {
  return apiRequest<ItemShares>(platform, shares(organizationId, itemId, scope),
    { method: "POST", body: JSON.stringify({ recipientMembershipIds }) });
}

/** Revokes one share, or every share of the item when `shareId` is null. */
export function revokeItemShare(platform: Platform, organizationId: string, itemId: string, shareId: string | null,
  scope: ShareScope = "private-workspace"): Promise<ItemShares> {
  return apiRequest<ItemShares>(platform, `${shares(organizationId, itemId, scope)}/${shareId ? `${shareId}/revoke` : "revoke-all"}`, { method: "POST" });
}

export async function listSharedWithMe(platform: Platform, organizationId: string): Promise<SharedItemSummary[]> {
  return (await apiRequest<{ items: SharedItemSummary[] }>(platform, `${organization(organizationId)}/shared-with-me`)).items;
}

export function loadSharedItem(platform: Platform, organizationId: string, itemId: string, signal?: AbortSignal): Promise<SharedItem> {
  return apiRequest<SharedItem>(platform, `${organization(organizationId)}/shared-with-me/${itemId}`, { signal }, 10_000);
}

export async function loadSharedPdf(platform: Platform, organizationId: string, itemId: string, signal?: AbortSignal): Promise<string> {
  return (await apiRequest<{ pdfBase64: string }>(platform, `${organization(organizationId)}/shared-with-me/${itemId}/pdf`, { signal }, 10_000)).pdfBase64;
}

export function loadDirectSharing(platform: Platform, organizationId: string): Promise<DirectShareSettings> {
  return apiRequest<DirectShareSettings>(platform, `${organization(organizationId)}/direct-sharing`);
}

/** Organization Admin only. */
export function saveDirectSharing(platform: Platform, organizationId: string, settings: DirectShareSettings): Promise<DirectShareSettings> {
  return apiRequest<DirectShareSettings>(platform, `${organization(organizationId)}/direct-sharing`,
    { method: "PUT", body: JSON.stringify(settings) });
}
