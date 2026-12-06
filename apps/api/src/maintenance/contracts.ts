import { createHash } from "node:crypto";
import type { PublicationProof } from "./publication-proof.js";

export type { PublicationProof };

export type PublicationSubmission = {
  documentId: string;
  requestType: "CONTENT" | "READER_CHANGE" | "WITHDRAWAL" | "RENEWAL";
  status: string;
  producedVersionId: string | null;
  targetPublishedVersionId: string | null;
  withdrawn: boolean;
  publicationState?: string;
};

export type MaintenanceOrigin = "READER_REPORT" | "REVIEWER_INTAKE";
export type ReporterStatus = "Submitted" | "In Progress" | "Resolved";
export type CaseAudience = "PUBLIC" | "REVIEWER";
export type CaseEventType = "SUBMITTED" | "CLAIMED" | "REASSIGNED" | "RESOLVED" | "IMPORTED" | "MESSAGE" | "LINK_UPDATED";
export type DiscussionAudience = "REVIEWER" | "REPORTER";
export type DiscussionAnchor = { versionId: string; page?: number; passage?: string };
export type DiscussionInput = { expectedRevision: number; audience: DiscussionAudience; message: string; anchor?: DiscussionAnchor };
export type CaseEventDetails =
  | { kind: "COMMENT"; audience: DiscussionAudience; body: string; anchor?: DiscussionAnchor }
  | { kind: "PUBLICATION_LINK" }
  | { kind: "OWNER_HANDOFF"; body: string; anchor?: DiscussionAnchor; tracked?: boolean };
export type CorrectionProgress = {
  ownerName: string | null;
  hasMaintainer: boolean;
  submissionId: string | null;
  submissionStatus: string | null;
  publicationState: string | null;
  publishedVersionId: string | null;
};
export type CorrectionStatus = "WAITING_FOR_OWNER" | "EDITING" | "NO_ELIGIBLE_MAINTAINER" | "IN_REVIEW"
  | "PREPARING" | "FAILED" | "REJECTED" | "SUBMISSION_WITHDRAWN" | "PUBLISHED" | "SUPERSEDED" | "NEEDS_ELIGIBLE_REVIEWER";
export type CorrectionTask = {
  requestId: string;
  instruction: string;
  page: number | null;
  contentHash: string;
  owned: boolean;
  canClaim: boolean;
};
export type Resolution = {
  outcome: NonNullable<CaseRecord["outcome"]>;
  version?: { publishedVersionId: string; label: string };
};
export type CaseActivityFeed = "discussion" | "audit";
export type DiscussionRecipient = { role: "Reporter" | "Assigned reviewer"; displayName: string | null; assigned: boolean };
export type DiscussionItem = {
  sequence: number; audience: DiscussionAudience | "OWNER_DEPARTMENT"; message: string; occurredAt: string; author: "Reviewer" | "Reporter";
  mine: boolean;
  anchor?: DiscussionAnchor;
};
export type AuditItem = { sequence: number; message: string; occurredAt: string; actor: "Reviewer" | "Reporter" | "System" };
export type CaseLinkOrigin = "MANUAL" | "SYSTEM_SUGGESTED";
export type CaseLinkState = "ACTIVE" | "DISMISSED";

export type CaseLinkRecord = {
  relatedCaseId: string;
  linkOrigin: CaseLinkOrigin;
  state: CaseLinkState;
  similarityScore: number | null;
};

export type RelatedCaseItem = {
  caseId: string;
  reporterStatus: ReporterStatus;
  title: string | null;
  linkOrigin: CaseLinkOrigin;
  similarityScore: number | null;
};

export type SuggestedCaseItem = {
  caseId: string;
  reporterStatus: ReporterStatus;
  title: string | null;
  documentId: string | null;
  sameDocument: boolean;
  score: number;
  reason: string;
  source: "DETERMINISTIC" | "AI";
};

export type LinkableCaseItem = {
  caseId: string;
  reporterStatus: ReporterStatus;
  title: string | null;
  sameDocument: boolean;
};

export type IntakeInput = {
  origin: MaintenanceOrigin;
  documentId: string;
  publishedVersionId: string;
  description: string;
  anchor?: { page?: number; passage?: string };
};

export type ActorRecord = {
  userId: string;
  organizationId: string;
  membershipId: string;
};

export type AnchorRecord = {
  organizationId: string;
  documentId: string;
  publishedVersionId: string;
  contentHash: string;
  title: string;
  classification: "INTERNAL" | "CONFIDENTIAL" | "RESTRICTED";
  departmentId: string;
  authorMembershipId: string;
  isExpired?: boolean;
};

export type CaseRecord = {
  caseId: string;
  organizationId: string;
  origin: MaintenanceOrigin;
  reporterMembershipId: string | null;
  documentId: string;
  publishedVersionId: string;
  contentHash: string;
  title: string;
  description: string;
  anchorPage: number | null;
  anchorPassage: string | null;
  routeDepartmentId: string;
  classification: AnchorRecord["classification"];
  authorMembershipId: string;
  assigneeMembershipId: string | null;
  reporterStatus: ReporterStatus;
  outcome: "NO_CHANGE_NEEDED" | "UPDATED" | "WITHDRAWN" | null;
  reporterExplanation: string | null;
  reviewerRationale: string | null;
  publicationLinkVersionId: string | null;
  publicationLinkSubmissionId: string | null;
  publicationLinkReason: string | null;
  correctionRequestId?: string | null;
  correctionOwnerId?: string | null;
  correctionWasPublished?: boolean;
  revision: number;
  firstClaimedAt: string | null;
  createdAt: string;
  resolvedAt: string | null;
};

export type CaseEventRecord = {
  eventId: string;
  organizationId: string;
  caseId: string;
  sequence: number;
  actorMembershipId: string | null;
  eventType: CaseEventType;
  audience: CaseAudience;
  message: string;
  occurredAt: string;
  details?: CaseEventDetails;
};

export type NotificationRecord = {
  notificationId: string;
  organizationId: string;
  caseId: string;
  recipientMembershipId: string;
  logicalKey: string;
  message: string;
};

export type CaseProjection = (
  | { kind: "minimal"; caseId: string; reporterStatus: ReporterStatus; unread: boolean }
  | { kind: "reporter"; caseId: string; documentId: string; publishedVersionId: string; title: string;
      description: string; anchorPage: number | null; anchorPassage: string | null;
      pinnedVersionExpired?: boolean; reporterStatus: ReporterStatus; reporterExplanation: string | null;
      revision: number; unread: boolean }
  | { kind: "queue"; caseId: string; documentId?: string; reporterStatus: ReporterStatus; title: string | null; revision: number; unread: boolean;
      needsReassignment?: boolean }
  | { kind: "assigned"; caseId: string; documentId: string; publishedVersionId: string; title: string;
      description: string; anchorPage: number | null; anchorPassage: string | null;
      pinnedVersionExpired?: boolean; reporterStatus: ReporterStatus; reporterExplanation: string | null;
      reviewerRationale: string | null; revision: number; assigneeMembershipId: string | null;
      canDecide: boolean; canClaim?: boolean; needsReassignment: boolean; canReassign: boolean; unread: boolean;
      publicationLinkVersionId: string | null;
      publicationLinkSubmissionId: string | null;
      publicationProof?: PublicationProof; analysisAvailable?: boolean; publicationReady?: boolean;
      canCloseWithoutChanges?: boolean; publicationNeedsReviewer?: boolean;
      correction?: { status: CorrectionStatus; ownerName: string | null; canWithdraw: boolean; canRequestAgain: boolean } }
) & { activityAvailable?: true; discussionAvailable?: true; hasReporter?: boolean; resolution?: Resolution };

export type MaintenanceCasePage = {
  items: CaseProjection[];
  nextCursor: string | null;
};

export type MaintenanceVersionItem = {
  publishedVersionId: string;
  versionNo: number;
  versionLabel: string | null;
  publishedAt: string;
  current: boolean;
  expirationDate: string | null;
};

export type HistoryPage = {
  items: Array<{ sequence: number; eventType: CaseEventType; message: string; occurredAt: string }>;
  nextCursor: string | null;
};

export class MaintenanceError extends Error {
  constructor(readonly code: "DENIED" | "CONFLICT" | "STALE" | "INVALID" | "UNAVAILABLE" | "EXPIRED"
    | "REPORT_PAGE_OUT_OF_RANGE" | "REPORT_PAGE_UNVERIFIABLE" | "REPORT_PASSAGE_MISMATCH" | "REPORT_PASSAGE_UNVERIFIABLE") {
    super(code);
  }
}

export function commandHash(parts: readonly string[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export function legacyRequestKey(organizationId: string, membershipId: string, documentId: string,
  publishedVersionId: string, message: string): string {
  const bytes = Buffer.from(createHash("sha256").update([
    organizationId, membershipId, documentId, publishedVersionId, message.trim(),
  ].join("\u001f")).digest().subarray(0, 16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function intakeHash(input: IntakeInput): string {
  return createHash("sha256").update(JSON.stringify([
    input.origin,
    input.documentId,
    input.publishedVersionId,
    input.description.trim(),
    input.anchor?.page ?? null,
    input.anchor?.passage?.trim() ?? null,
  ])).digest("hex");
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Lowercases UUIDs in identifier fields (keys ending in `Id` or `Ids`) so comparisons and hashes use
 * PostgreSQL's canonical form. Free text such as a description or rationale is kept exactly as typed.
 */
export function canonicalIds<T>(value: T): T {
  const canonical = (item: unknown): unknown => typeof item === "string" && uuidPattern.test(item) ? item.toLowerCase()
    : Array.isArray(item) ? item.map(canonical) : item;
  if (typeof value === "string") return canonical(value) as T;
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, /Ids?$/.test(key) ? canonical(item) : item])) as T;
}

export function assertUuid(value: string): void {
  if (!uuidPattern.test(value)) throw new MaintenanceError("INVALID");
}
