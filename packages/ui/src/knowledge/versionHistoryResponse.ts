import type { PublishedVersionChoice, ReviewChanges } from "../shared/api-client";

const object = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const id = (value: unknown) => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const date = (value: unknown) => typeof value === "string" && value.length <= 40 && Number.isFinite(Date.parse(value));
const label = (value: unknown) => value === null || (typeof value === "string" && value.length <= 1000);
const nullableShortText = (value: unknown) => value === undefined || value === null || (typeof value === "string" && value.length <= 200);
const nullableId = (value: unknown) => value === undefined || value === null || id(value);
function publication(value: unknown): value is Record<string, unknown> {
  return object(value) && id(value.publishedVersionId) && label(value.label) && date(value.publishedAt)
    && nullableId(value.authorId) && nullableShortText(value.authorDisplayName);
}
function original(value: unknown): value is Record<string, unknown> {
  return object(value) && typeof value.body === "string" && value.body.length <= 5_242_880
    && (value.mimeType === "text/plain" || (value.mimeType === "application/pdf"
      && typeof value.pdfBase64 === "string" && value.pdfBase64.length <= 6_990_508 && /^[A-Za-z0-9+/]*={0,2}$/.test(value.pdfBase64)));
}
export function parsePublishedVersions(value: unknown): { items: PublishedVersionChoice[] } {
  if (!object(value) || !Array.isArray(value.items) || value.items.length > 100_000
    || !value.items.every(item => publication(item) && typeof item.current === "boolean")) throw new Error("Invalid version history response");
  return value as { items: PublishedVersionChoice[] };
}
export function parseReviewChanges(value: unknown): ReviewChanges {
  if (!object(value)) throw new Error("Invalid changes response");
  if (value.status === "FIRST_PUBLICATION" || value.status === "NOT_RECORDED") return { status: value.status };
  const originalsValid = publication(value.base) && original(value.base) && original(value.proposed) && id(value.proposed.snapshotVersionId);
  if (value.status === "UNAVAILABLE" && (value.reason === "NO_TEXT" || value.reason === "TOO_LARGE") && originalsValid) return value as ReviewChanges;
  if (value.status === "AVAILABLE" && publication(value.base) && Array.isArray(value.rows) && value.rows.length <= 400_002
    && value.rows.every(row => object(row) && typeof row.kind === "string" && ["added", "removed", "context", "collapsed"].includes(row.kind)
      && typeof row.text === "string" && row.text.length <= 200_000
      && (row.hidden === undefined || (Array.isArray(row.hidden) && row.hidden.length <= 200_001
        && row.hidden.every(text => typeof text === "string" && text.length <= 200_000))))
    && (value.proposed === undefined || originalsValid)) return value as ReviewChanges;
  throw new Error("Invalid changes response");
}
