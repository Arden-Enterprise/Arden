import type { ActorRecord, CaseProjection, CaseRecord } from "./contracts.js";

export type CaseAccess = {
  hasGrant: boolean;
  isAdmin: boolean;
  canReadDocument: boolean;
  isRoot?: boolean;
  canSelfApprove?: boolean;
  pinnedVersionExpired?: boolean;
};

/** Whether the actor has active review authority over this case's pinned version (ADR 0041, 0043, 0045). */
export function actorCanReviewCase(row: Pick<CaseRecord, "authorMembershipId" | "reporterMembershipId">,
  actor: Pick<ActorRecord, "membershipId">, access: Pick<CaseAccess, "hasGrant" | "isRoot" | "canSelfApprove">): boolean {
  if (row.reporterMembershipId === actor.membershipId) return false;
  if (access.isRoot) return true;
  if (row.authorMembershipId === actor.membershipId) return Boolean(access.canSelfApprove);
  return access.hasGrant;
}

/** Role-safe view. A reporter who lost the source sees only the case id and status. */
export function projectCase(row: CaseRecord, actor: ActorRecord, access: CaseAccess): CaseProjection | null {
  if (actor.organizationId !== row.organizationId) return null;
  if (row.reporterMembershipId === actor.membershipId) {
    if (!access.canReadDocument) return { kind: "minimal", caseId: row.caseId, reporterStatus: row.reporterStatus, unread: false };
    return {
      kind: "reporter", caseId: row.caseId, documentId: row.documentId, publishedVersionId: row.publishedVersionId,
      title: row.title, description: row.description,
      anchorPage: row.anchorPage, anchorPassage: access.canReadDocument ? row.anchorPassage : null,
      ...(access.pinnedVersionExpired ? { pinnedVersionExpired: true } : {}),
      reporterStatus: row.reporterStatus,
      reporterExplanation: row.reporterExplanation, revision: row.revision, unread: false,
    };
  }
  const canReview = actorCanReviewCase(row, actor, access);
  const canTriage = access.isAdmin && (actor.membershipId !== row.authorMembershipId || Boolean(access.isRoot));
  const assignee = row.assigneeMembershipId === actor.membershipId;
  if (!canReview && !canTriage && !assignee) return null;

  // An unassigned queue reviewer, or an assignee who lost the grant, keeps only queue facts until claimed/reassigned.
  if (!canTriage && !(assignee && canReview)) {
    return {
      kind: "queue", caseId: row.caseId, reporterStatus: row.reporterStatus, revision: row.revision,
      title: access.canReadDocument ? row.title : null, unread: false,
      ...(access.canReadDocument ? { documentId: row.documentId } : {}),
      ...(assignee ? { needsReassignment: true } : {}),
    };
  }
  const canClaim = row.reporterStatus !== "Resolved" && row.assigneeMembershipId === null && canReview;
  return {
    kind: "assigned", caseId: row.caseId, documentId: row.documentId, publishedVersionId: row.publishedVersionId,
    title: row.title, description: row.description,
    anchorPage: row.anchorPage, anchorPassage: access.canReadDocument ? row.anchorPassage : null,
    ...(access.pinnedVersionExpired ? { pinnedVersionExpired: true } : {}),
    reporterStatus: row.reporterStatus,
    reporterExplanation: row.reporterExplanation, reviewerRationale: row.reviewerRationale, revision: row.revision,
    assigneeMembershipId: row.assigneeMembershipId,
    canDecide: assignee && canReview && row.reporterStatus !== "Resolved",
    ...(canClaim ? { canClaim: true } : {}),
    needsReassignment: assignee && !canReview,
    canReassign: canTriage, unread: false,
    publicationLinkVersionId: row.publicationLinkVersionId,
    publicationLinkSubmissionId: row.publicationLinkSubmissionId,
  };
}
