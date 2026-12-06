import { apiRequest } from "../shared/api-client";
import type { Platform } from "../shared/types";
import type { DiffRow } from "@arden/domain";

export type ReporterStatus = "Submitted" | "In Progress" | "Resolved";
export type CorrectionStatus = "WAITING_FOR_OWNER" | "EDITING" | "NO_ELIGIBLE_MAINTAINER" | "IN_REVIEW"
  | "PREPARING" | "FAILED" | "REJECTED" | "SUBMISSION_WITHDRAWN" | "PUBLISHED" | "SUPERSEDED" | "NEEDS_ELIGIBLE_REVIEWER";
export type CorrectionTask = {
  requestId: string; instruction: string; page: number | null; contentHash: string; owned: boolean; canClaim: boolean;
};
export type MaintenanceCase = {
  kind: "minimal" | "reporter" | "queue" | "assigned";
  caseId: string;
  reporterStatus: ReporterStatus;
  documentId?: string;
  publishedVersionId?: string;
  title?: string | null;
  description?: string;
  anchorPage?: number | null;
  anchorPassage?: string | null;
  pinnedVersionExpired?: boolean;
  reporterExplanation?: string | null;
  reviewerRationale?: string | null;
  revision?: number;
  assigneeMembershipId?: string | null;
  canDecide?: boolean;
  canClaim?: boolean;
  needsReassignment?: boolean;
  canReassign?: boolean;
  unread?: boolean;
  publicationProof?: {
    state: "pending" | "applicable" | "rejected" | "upcoming";
    outcome: "UPDATED" | "WITHDRAWN" | null;
    publishedVersionId: string | null;
    currentAuthorId?: string | null;
    pinnedExpired?: boolean;
  };
  publicationLinkVersionId?: string | null;
  publicationLinkSubmissionId?: string | null;
  /** False when the server has no analysis adapter configured. */
  analysisAvailable?: boolean;
  /** The linked evidence names the applicable outcome; the confirmation write uses the same rule. */
  publicationReady?: boolean;
  canCloseWithoutChanges?: boolean;
  publicationNeedsReviewer?: boolean;
  correction?: { status: CorrectionStatus; ownerName: string | null; canWithdraw: boolean; canRequestAgain: boolean };
  resolution?: { outcome: "UPDATED" | "WITHDRAWN" | "NO_CHANGE_NEEDED"; version?: { publishedVersionId: string; label: string } };
  activityAvailable?: true;
  discussionAvailable?: true;
  hasReporter?: boolean;
};

export type DiscussionAudience = "REVIEWER" | "REPORTER";
export type DiscussionAnchor = { versionId: string; page?: number; passage?: string };
export type DiscussionRecipient = { role: "Reporter" | "Assigned reviewer"; displayName: string | null; assigned: boolean };
export type CaseActivityItem = {
  sequence: number;
  message: string;
  occurredAt: string;
} & ({ actor: "Reviewer" | "Reporter" | "System" } | {
  author: "Reviewer" | "Reporter";
  audience: DiscussionAudience | "OWNER_DEPARTMENT";
  mine: boolean;
  anchor?: DiscussionAnchor;
});

export type CaseActivityPage = { items: CaseActivityItem[]; nextCursor: string | null; recipient?: DiscussionRecipient };

export function listCaseActivity(platform: Platform, organizationId: string, caseId: string,
  feed: "discussion" | "audit", cursor?: string, channel?: DiscussionAudience): Promise<CaseActivityPage> {
  const query = new URLSearchParams({ feed });
  if (cursor) query.set("cursor", cursor);
  if (channel) query.set("channel", channel);
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/activity?${query}`);
}

export function postCaseDiscussion(platform: Platform, organizationId: string, caseId: string,
  input: { expectedRevision: number; audience: DiscussionAudience; message: string; anchor?: DiscussionAnchor },
  idempotencyKey: string): Promise<MaintenanceCase> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/discussion`, {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input),
  });
}
export type MaintenanceCasePage = {
  items: MaintenanceCase[];
  nextCursor: string | null;
};
export type MaintenanceHistory = {
  items: Array<{ sequence: number; eventType: string; message: string; occurredAt: string }>;
  nextCursor: string | null;
};

const base = (organizationId: string) => `/api/v1/organizations/${organizationId}/knowledge/maintenance`;

export function listMaintenanceCases(platform: Platform, organizationId: string, scope: "mine" | "queue"): Promise<MaintenanceCase[]> {
  return apiRequest(platform, `${base(organizationId)}/cases?scope=${scope}`);
}

export async function listMaintenanceCasesPage(platform: Platform, organizationId: string, scope: "mine" | "queue",
  options: { cursor?: string | null; limit?: number } = {}): Promise<MaintenanceCasePage> {
  const params = new URLSearchParams({ scope, limit: String(options.limit ?? 50) });
  if (options.cursor) params.set("cursor", options.cursor);
  const response = await apiRequest<MaintenanceCasePage | MaintenanceCase[]>(
    platform, `${base(organizationId)}/cases?${params.toString()}`,
  );
  return Array.isArray(response) ? { items: response, nextCursor: null } : response;
}

export function createMaintenanceCase(platform: Platform, organizationId: string, input: {
  origin?: "READER_REPORT" | "REVIEWER_INTAKE";
  documentId: string; publishedVersionId: string; description: string;
  anchor?: { page?: number; passage?: string };
}, idempotencyKey: string): Promise<MaintenanceCase> {
  const { origin = "READER_REPORT", anchor, ...rest } = input;
  return apiRequest(platform, `${base(organizationId)}/cases`, {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ origin, ...rest, ...(anchor ? { anchor } : {}) }),
  });
}

export function getMaintenanceCase(platform: Platform, organizationId: string, caseId: string): Promise<MaintenanceCase> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}`);
}

export function claimMaintenanceCase(platform: Platform, organizationId: string, caseId: string,
  expectedRevision: number, idempotencyKey: string): Promise<MaintenanceCase> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/claim`, {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ expectedRevision }),
  });
}

export type EligibleReviewer = { membershipId: string; displayName: string };

export function listEligibleReviewers(platform: Platform, organizationId: string, caseId: string): Promise<EligibleReviewer[]> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/reviewers`);
}

export function reassignMaintenanceCase(platform: Platform, organizationId: string, caseId: string,
  input: { expectedRevision: number; membershipId: string; reason: string }, idempotencyKey: string): Promise<MaintenanceCase> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/reassign`, {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input),
  });
}

export function postMaintenanceMessage(platform: Platform, organizationId: string, caseId: string,
  input: { expectedRevision: number; message: string }, idempotencyKey: string): Promise<MaintenanceCase> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/messages`, {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input),
  });
}

export function linkMaintenancePublication(platform: Platform, organizationId: string, caseId: string,
  input: { expectedRevision: number; reason: string; publishedVersionId?: string; submissionId?: string }, idempotencyKey: string): Promise<MaintenanceCase> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/publication-link`, {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input),
  });
}

export function confirmMaintenancePublication(platform: Platform, organizationId: string, caseId: string,
  input: { expectedRevision: number; reporterExplanation: string; reviewerRationale: string; evidencePublishedVersionId: string }, idempotencyKey: string): Promise<MaintenanceCase> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/publication-confirmation`, {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input),
  });
}

export function resolveMaintenanceCase(platform: Platform, organizationId: string, caseId: string,
  input: { expectedRevision: number; reporterExplanation: string; reviewerRationale: string }, idempotencyKey: string): Promise<MaintenanceCase> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/decisions`, {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input),
  });
}

export function withdrawMaintenanceCorrection(platform: Platform, organizationId: string, caseId: string,
  input: { expectedRevision: number; reason: string }, idempotencyKey: string): Promise<MaintenanceCase> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/correction-withdrawal`, {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input),
  });
}

export function maintenanceCorrectionTasks(platform: Platform, organizationId: string, draftId: string, requestId?: string):
Promise<{ items: CorrectionTask[] }> {
  const url = `/api/v1/organizations/${organizationId}/knowledge/drafts/${draftId}/corrections`;
  return requestId ? apiRequest(platform, `${url}/${requestId}/claim`, { method: "POST" }) : apiRequest(platform, url);
}

export type RelatedCase = {
  caseId: string;
  reporterStatus: ReporterStatus;
  title: string | null;
  linkOrigin?: "MANUAL" | "SYSTEM_SUGGESTED";
  similarityScore?: number | null;
};
export type SuggestedCase = {
  caseId: string;
  reporterStatus: ReporterStatus;
  title: string | null;
  documentId: string | null;
  sameDocument: boolean;
  score: number;
  reason: string;
  source: "DETERMINISTIC" | "AI";
};
export type LinkableCase = {
  caseId: string;
  reporterStatus: ReporterStatus;
  title: string | null;
  sameDocument: boolean;
};

export function listMaintenanceLinks(platform: Platform, organizationId: string, caseId: string): Promise<{ items: RelatedCase[] }> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/links`);
}

export function listMaintenanceLinkSuggestions(platform: Platform, organizationId: string, caseId: string): Promise<{
  suggestions: SuggestedCase[];
  linkableCases: LinkableCase[];
}> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/link-suggestions`);
}

export function linkMaintenanceCase(platform: Platform, organizationId: string, caseId: string,
  relatedCaseId: string, idempotencyKey: string): Promise<MaintenanceCase> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/links`, {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify({ relatedCaseId }),
  });
}

export function confirmMaintenanceLink(platform: Platform, organizationId: string, caseId: string,
  relatedCaseId: string, idempotencyKey: string): Promise<MaintenanceCase> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/links/${relatedCaseId}/confirm`, {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify({}),
  });
}

export function dismissMaintenanceLink(platform: Platform, organizationId: string, caseId: string,
  relatedCaseId: string, idempotencyKey: string): Promise<MaintenanceCase> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/links/${relatedCaseId}/dismiss`, {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify({}),
  });
}

export function listMaintenanceHistory(platform: Platform, organizationId: string, caseId: string, cursor?: string): Promise<MaintenanceHistory> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/history${query}`);
}

export type MaintenanceVersion = {
  publishedVersionId: string;
  versionNo: number;
  versionLabel?: string | null;
  publishedAt: string;
  current: boolean;
  expirationDate?: string | null;
};
export type MaintenanceComparison =
  | { unavailable: true; reason?: "NO_TEXT" | "TOO_LARGE" }
  | {
    unavailable: false; fromVersionId: string; toVersionId: string;
    rows: DiffRow[];
  };

export function listMaintenanceVersions(platform: Platform, organizationId: string, caseId: string): Promise<{
  items: MaintenanceVersion[]; currentPublishedVersionId: string | null;
}> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/versions`);
}

export type MaintenanceOriginal =
  | { unavailable: true; publishedVersionId: string }
  | { unavailable: false; publishedVersionId: string; text: string; mimeType?: string; pdfBase64?: undefined }
  | { unavailable: false; publishedVersionId: string; mimeType: "application/pdf"; pdfBase64: string; text?: undefined };

export function readMaintenanceOriginal(platform: Platform, organizationId: string, caseId: string, publishedVersionId: string): Promise<MaintenanceOriginal> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/versions/${publishedVersionId}`);
}

export type AnalysisRun = {
  runId: string;
  state: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  findings: Array<{ versionId: string; summary: string; quote?: string }>;
  attempt: number;
};

export function startMaintenanceAnalysis(platform: Platform, organizationId: string, caseId: string,
  versionIds: string[], idempotencyKey: string): Promise<AnalysisRun> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/analysis`, {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify({ versionIds }),
  });
}

export function readMaintenanceAnalysis(platform: Platform, organizationId: string, caseId: string): Promise<AnalysisRun> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/analysis`);
}

export function cancelMaintenanceAnalysis(platform: Platform, organizationId: string, caseId: string, idempotencyKey: string): Promise<AnalysisRun> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/analysis-cancellation`, {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify({}),
  });
}

export type MaintenancePublicationRequest = {
  submissionId: string;
  requestType: "CONTENT" | "WITHDRAWAL";
  status: "PENDING_REVIEW" | "APPROVED" | "REJECTED";
  publicationState: string;
  versionLabel: string | null;
  title: string;
  submittedAt: string;
};

export function listMaintenancePublicationRequests(platform: Platform, organizationId: string, caseId: string): Promise<{
  items: MaintenancePublicationRequest[];
}> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/publication-requests`);
}

export function handoffMaintenanceToOwnerDepartment(platform: Platform, organizationId: string, caseId: string,
  input: { expectedRevision: number; note: string; anchor?: DiscussionAnchor }, idempotencyKey: string): Promise<MaintenanceCase & { handoffNotifiedCount?: number }> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/handoff`, {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input),
  });
}

export function compareMaintenanceCase(platform: Platform, organizationId: string, caseId: string,
  fromPublishedVersionId: string, toPublishedVersionId: string): Promise<MaintenanceComparison> {
  return apiRequest(platform, `${base(organizationId)}/cases/${caseId}/compare`, {
    method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({ fromPublishedVersionId, toPublishedVersionId }),
  });
}
