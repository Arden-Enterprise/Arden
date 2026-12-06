/** Business metadata, independent of save revisions and publication/index timestamps. */
export const knowledgeTypes = ["Policy & Standard", "Procedure", "Guide", "Reference", "Lessons Learned"] as const;
export type KnowledgeType = typeof knowledgeTypes[number];
/** Display labels change independently of the values stored in reviews, publications and API payloads. */
export const knowledgeTypeLabels: Record<KnowledgeType, string> = {
  "Policy & Standard": "Policy",
  Procedure: "Procedure",
  Guide: "Guide",
  Reference: "Reference",
  "Lessons Learned": "Case Study",
};
export const knowledgeTypeDescriptions: Record<KnowledgeType, string> = {
  "Policy & Standard": "Rules and requirements people must follow.",
  Procedure: "Required steps, owners and handoffs.",
  Guide: "Practical instructions for doing a task.",
  Reference: "Facts, definitions or limits to look up.",
  "Lessons Learned": "A real case, its outcome and what we learned.",
};
export function knowledgeTypeLabel(value: string): string {
  const type = knowledgeTypes.find(candidate => candidate === value);
  return type ? knowledgeTypeLabels[type] : value;
}
export const MAX_DOCUMENT_SUMMARY_LENGTH = 600;
export type KnowledgeMetadata = {
  type: KnowledgeType | null;
  version: string;
  expirationDate: string | null;
  changeNote: string;
  summary?: string | null;
};
export const emptyKnowledgeMetadata = (): KnowledgeMetadata => ({
  type: null, version: "", expirationDate: null, changeNote: "",
});
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
/** Drafts may be incomplete, but never store malformed values. */
export function validKnowledgeMetadata(value: KnowledgeMetadata): boolean {
  const validSummary = value.summary === undefined || value.summary === null
    || (typeof value.summary === "string" && [...value.summary.trim()].length <= MAX_DOCUMENT_SUMMARY_LENGTH);
  return (value.type === null || knowledgeTypes.includes(value.type))
    && value.version.length <= 30 && (!value.version || /^[\w][\w.\- ]{0,29}$/.test(value.version))
    && value.changeNote.length <= 1000
    && (value.expirationDate === null || isCalendarDate(value.expirationDate))
    && validSummary;
}
/** Versions move in steps of 0.1 and are kept as tenths, so 1.9 + 0.1 is exactly 2.0. */
const firstVersionTenths = 10;
export const maximumVersionTenths = 9999;
export function parseVersionTenths(label: string | null | undefined): number | null {
  const match = /^\s*v?(\d{1,3})(?:\.(\d))?\s*$/i.exec(label ?? "");
  return match ? Number(match[1]) * 10 + Number(match[2] ?? 0) : null;
}
export function formatVersionTenths(tenths: number): string {
  return `${Math.floor(tenths / 10)}.${tenths % 10}`;
}
/** The lowest version a submission may use: 1.0 for a new document, otherwise 0.1 above the highest published label. */
export function minimumVersion(publishedLabels: ReadonlyArray<string | null | undefined>): string {
  const published = publishedLabels.map(parseVersionTenths).filter((value): value is number => value !== null);
  return formatVersionTenths(published.length ? Math.min(Math.max(...published) + 1, maximumVersionTenths) : firstVersionTenths);
}
/** A submitted version is exactly `N.N` and never lower than or equal to a published version of the same document. */
export function submittableVersion(version: string, publishedLabels: ReadonlyArray<string | null | undefined>): boolean {
  if (!/^\d{1,3}\.\d$/.test(version)) return false;
  const candidate = parseVersionTenths(version) ?? 0;
  return candidate >= (parseVersionTenths(minimumVersion(publishedLabels)) ?? firstVersionTenths)
    && publishedLabels.every(label => candidate > (parseVersionTenths(label) ?? -1));
}
/** The expiration date must be a later day than `today` (YYYY-MM-DD), like a renewal (decision 0032, migration 0068). */
export function expirationDateError(value: KnowledgeMetadata, today: string): string | null {
  return value.expirationDate && isCalendarDate(value.expirationDate) && value.expirationDate <= today
    ? "Choose an expiration date after today." : null;
}
export function metadataSubmissionErrors(value: KnowledgeMetadata, isUpdate: boolean, today?: string): string[] {
  const errors: string[] = [];
  if (!validKnowledgeMetadata(value)) errors.push("Check document details.");
  const expiration = today ? expirationDateError(value, today) : null;
  if (expiration) errors.push(expiration);
  if (!value.type) errors.push("Choose a type.");
  if (!value.version.trim()) errors.push("Enter a version.");
  if (isUpdate && !value.changeNote.trim()) errors.push("Add a change note.");
  return errors;
}
/** Days before the expiration date at which readers see "Expires in N days". */
export const expiringSoonDays = 30;
export type ValidityStatus = "Current" | "Expiring soon" | "Expired";
/** Reader validity follows publication; only the optional expiration date changes this status. */
export function validityStatus(metadata: KnowledgeMetadata | null | undefined, today: string):
  { status: ValidityStatus; daysLeft: number | null } {
  const expiration = metadata?.expirationDate;
  if (!expiration) return { status: "Current", daysLeft: null };
  if (today > expiration) return { status: "Expired", daysLeft: 0 };
  const daysLeft = Math.round((Date.parse(`${expiration}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return { status: daysLeft <= expiringSoonDays ? "Expiring soon" : "Current", daysLeft };
}
