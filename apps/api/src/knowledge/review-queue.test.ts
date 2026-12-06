import { describe, expect, it } from "vitest";
import { listAssignedReviews, type ReviewQueueCandidate } from "./review-queue.js";
import type { MembershipActor } from "./policy.js";

const now = new Date("2026-10-11T10:00:00Z");
const reviewer: MembershipActor = { membershipId: "reviewer", organizationId: "org", status: "ACTIVE" };
const grant = {
  membershipId: "reviewer", organizationId: "org", scope: "DEPARTMENT" as const,
  departmentId: "engineering", status: "ACTIVE" as const,
  classifications: ["INTERNAL" as const], level: "STANDARD" as const,
  validFrom: new Date("2026-10-01T00:00:00Z"), validUntil: null,
};
const candidate: ReviewQueueCandidate = {
  submissionId: "submission-1", snapshotId: "snapshot-1", title: "Recovery guide", versionNo: 3,
  submittedAt: new Date("2026-10-10T12:00:00Z"),
  submission: {
    organizationId: "org", submittedByMembershipId: "author", departmentId: "engineering",
    status: "PENDING_REVIEW", classification: "INTERNAL", policyVersion: 1,
    readerBreadth: "LIMITED", reviewRule: "GRANT_SCOPE",
  },
  reviewerGrants: [grant], effectivePolicyVersion: 1, readersEnforceable: true,
};

describe("listAssignedReviews", () => {
  it("returns only currently authorized pending submissions", () => {
    const result = listAssignedReviews({ actor: reviewer, now, candidates: [
      candidate,
      { ...candidate, submissionId: "self", submission: { ...candidate.submission, submittedByMembershipId: "reviewer" } },
      { ...candidate, submissionId: "other-org", submission: { ...candidate.submission, organizationId: "other" } },
      { ...candidate, submissionId: "other-dept", submission: { ...candidate.submission, departmentId: "hr" } },
      { ...candidate, submissionId: "finished", submission: { ...candidate.submission, status: "APPROVED" } },
      { ...candidate, submissionId: "stale-policy", effectivePolicyVersion: 2 },
      { ...candidate, submissionId: "revoked", reviewerGrants: [{ ...grant, status: "INACTIVE" }] },
      { ...candidate, submissionId: "expired", reviewerGrants: [{ ...grant, validUntil: now }] },
    ] });
    // Decision 0043: a reviewer's own submission is never listed, even when the grant matches.
    expect(result.map((item) => item.submissionId)).toEqual(["submission-1"]);
    expect(result.find((item) => item.submissionId === "submission-1")).toEqual({
      submissionId: "submission-1", snapshotId: "snapshot-1", title: "Recovery guide",
      departmentId: "engineering", classification: "INTERNAL", submittedAt: candidate.submittedAt,
      approvalBlocked: false, versionNo: 3, requestType: "CONTENT", authorName: null,
    });
  });

  it("keeps an invalid-audience submission visible so the reviewer can reject it", () => {
    expect(listAssignedReviews({ actor: reviewer, now, candidates: [{ ...candidate, readersEnforceable: false }] }))
      .toEqual([{ submissionId: "submission-1", snapshotId: "snapshot-1", title: "Recovery guide",
        departmentId: "engineering", classification: "INTERNAL", submittedAt: candidate.submittedAt,
        approvalBlocked: true, versionNo: 3, requestType: "CONTENT", authorName: null }]);
  });

  it("lists an admin's own pending submission only for Root or with Self-approval (decision 0043)", () => {
    const self = { ...candidate, submission: { ...candidate.submission, submittedByMembershipId: "admin" },
      reviewerGrants: [] };
    const admin = { membershipId: "admin", organizationId: "org", status: "ACTIVE" as const, isOrganizationAdmin: true };
    const withGrant = { ...self, reviewerGrants: candidate.reviewerGrants.map((grant) => ({ ...grant, membershipId: "admin" })) };
    // An IAM admin without Self-approval: not listed, even with a matching grant.
    expect(listAssignedReviews({ actor: admin, now, candidates: [self, withGrant] })).toEqual([]);
    expect(listAssignedReviews({ actor: { ...admin, canSelfApprove: true }, now, candidates: [self] })
      .map((item) => item.submissionId)).toEqual(["submission-1"]);
    expect(listAssignedReviews({ actor: { ...admin, isRoot: true }, now, candidates: [self] })
      .map((item) => item.submissionId)).toEqual(["submission-1"]);
    // Self-approval does not cover other people's submissions.
    const other = { ...self, submission: { ...self.submission, submittedByMembershipId: "author" } };
    expect(listAssignedReviews({ actor: { ...admin, canSelfApprove: true }, now, candidates: [other] })).toEqual([]);
  });

  it("lists every department's pending submissions for an IAM admin with Review all submissions (decision 0048)", () => {
    const admin = { membershipId: "admin", organizationId: "org", status: "ACTIVE" as const, isOrganizationAdmin: true };
    const candidates = [
      { ...candidate, reviewerGrants: [] },
      { ...candidate, submissionId: "hr", reviewerGrants: [], submission: { ...candidate.submission, departmentId: "hr" } },
      { ...candidate, submissionId: "org-wide", reviewerGrants: [],
        submission: { ...candidate.submission, departmentId: "hr", readerBreadth: "ORGANIZATION_WIDE" as const } },
      { ...candidate, submissionId: "own", reviewerGrants: [],
        submission: { ...candidate.submission, submittedByMembershipId: "admin" } },
    ];
    expect(listAssignedReviews({ actor: admin, now, candidates })).toEqual([]);
    expect(listAssignedReviews({ actor: { ...admin, canReviewAll: true }, now, candidates })
      .map((item) => item.submissionId).sort()).toEqual(["hr", "org-wide", "submission-1"]);
  });

  it("accepts a live grant that matches the classification and frozen scope", () => {
    const matching = { ...grant, classifications: ["CONFIDENTIAL" as const] };
    const item: ReviewQueueCandidate = {
      ...candidate,
      submission: { ...candidate.submission, classification: "CONFIDENTIAL" },
      reviewerGrants: [grant, matching],
    };
    expect(listAssignedReviews({ actor: reviewer, now, candidates: [item] })).toHaveLength(1);
    expect(listAssignedReviews({ actor: reviewer, now, candidates: [{ ...item, reviewerGrants: [grant] }] }))
      .toEqual([]);
  });

  it("requires a specialist or senior grant for restricted material", () => {
    const item: ReviewQueueCandidate = { ...candidate,
      submission: { ...candidate.submission, classification: "RESTRICTED" },
      reviewerGrants: [{ ...grant, classifications: ["RESTRICTED"], level: "STANDARD" }],
    };
    expect(listAssignedReviews({ actor: reviewer, now, candidates: [item] })).toEqual([]);
    expect(listAssignedReviews({ actor: reviewer, now, candidates: [{ ...item,
      reviewerGrants: [{ ...grant, classifications: ["RESTRICTED"], level: "SPECIALIST" }],
    }] })).toHaveLength(1);
  });

  it("shows an organization-wide submission only to an organization reviewer", () => {
    const organizationWide = { ...candidate,
      submission: { ...candidate.submission, readerBreadth: "ORGANIZATION_WIDE" as const },
    };
    expect(listAssignedReviews({ actor: reviewer, now, candidates: [organizationWide] })).toEqual([]);
    expect(listAssignedReviews({ actor: reviewer, now, candidates: [{ ...organizationWide,
      reviewerGrants: [{ ...grant, scope: "ORGANIZATION", departmentId: null }],
    }] })).toHaveLength(1);
  });

  it("fails closed for inactive actors and invalid queue data", () => {
    expect(listAssignedReviews({ actor: null, now, candidates: [candidate] })).toEqual([]);
    expect(listAssignedReviews({ actor: { ...reviewer, status: "SUSPENDED" }, now, candidates: [candidate] })).toEqual([]);
    expect(listAssignedReviews({ actor: reviewer, now: new Date(Number.NaN), candidates: [candidate] })).toEqual([]);
    expect(listAssignedReviews({ actor: reviewer, now, candidates: [{ ...candidate, submittedAt: new Date(Number.NaN) }] })).toEqual([]);
  });

  it("deduplicates join results after authorization and sorts newest first", () => {
    const older = { ...candidate, submissionId: "older", submittedAt: new Date("2026-10-09T12:00:00Z") };
    const result = listAssignedReviews({ actor: reviewer, now, candidates: [older, candidate, candidate] });
    expect(result.map((item) => item.submissionId)).toEqual(["submission-1", "older"]);
  });
});
