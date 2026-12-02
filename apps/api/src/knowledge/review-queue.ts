import { canRespondToSubmission, canReviewSnapshot, type MembershipActor } from "./policy.js";

type ReviewAuthorization = Parameters<typeof canReviewSnapshot>[0];
type ReviewerGrant = NonNullable<ReviewAuthorization["grant"]>;

// Candidates and grants must be loaded from current server-side database state.
// A request body must never supply any of these authorization facts.
export type ReviewQueueCandidate = {
  submissionId: string;
  snapshotId: string;
  title: string;
  /** The frozen snapshot's draft version number (v1, v2…). */
  versionNo: number;
  submittedAt: Date;
  submission: ReviewAuthorization["submission"];
  reviewerGrants: readonly ReviewerGrant[];
  effectivePolicyVersion: number;
  readersEnforceable: boolean;
  /** T6.1: CONTENT, READER_CHANGE or WITHDRAWAL; omitted means CONTENT. */
  requestType?: "CONTENT" | "READER_CHANGE" | "WITHDRAWAL" | "RENEWAL";
};

export type AssignedReview = {
  submissionId: string;
  snapshotId: string;
  title: string;
  departmentId: string;
  classification: ReviewAuthorization["submission"]["classification"];
  submittedAt: Date;
  approvalBlocked: boolean;
  versionNo: number;
  requestType: "CONTENT" | "READER_CHANGE" | "WITHDRAWAL" | "RENEWAL";
  /** Filled by the repository after authorization; null when the name is unavailable. */
  authorName: string | null;
};

export function listAssignedReviews(input: {
  actor: MembershipActor | null;
  now: Date;
  candidates: readonly ReviewQueueCandidate[];
}): AssignedReview[] {
  if (!input.actor || input.actor.status !== "ACTIVE" || !Number.isFinite(input.now.getTime())) return [];

  const seen = new Set<string>();
  const assigned: AssignedReview[] = [];
  for (const candidate of input.candidates) {
    if (!candidate.submissionId || !candidate.snapshotId || !candidate.title.trim()
      || !Number.isFinite(candidate.submittedAt.getTime()) || seen.has(candidate.submissionId)) continue;

    const authorize = (grant: ReviewerGrant | null) => canRespondToSubmission({
      actor: input.actor,
      submission: candidate.submission,
      grant,
      now: input.now,
      effectivePolicyVersion: candidate.effectivePolicyVersion,
    });
    // Root, and Self-approval on one's own submission, need no grant (0041, 0043); otherwise a matching grant.
    const authorized = authorize(null) || candidate.reviewerGrants.some(authorize);
    if (!authorized) continue;

    seen.add(candidate.submissionId);
    assigned.push({
      submissionId: candidate.submissionId,
      snapshotId: candidate.snapshotId,
      title: candidate.title,
      departmentId: candidate.submission.departmentId,
      classification: candidate.submission.classification,
      submittedAt: candidate.submittedAt,
      approvalBlocked: !candidate.readersEnforceable,
      versionNo: candidate.versionNo,
      requestType: candidate.requestType ?? "CONTENT",
      authorName: null,
    });
  }

  return assigned.sort((left, right) => right.submittedAt.getTime() - left.submittedAt.getTime()
    || left.submissionId.localeCompare(right.submissionId));
}
