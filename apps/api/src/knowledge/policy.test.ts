import { describe, expect, it } from "vitest";
import { canContributePrivateDocument, canRespondToSubmission, canReviewSnapshot,
  canSubmitReaderSnapshot, resolveResponsibleDepartment, resolveRootResponsibleDepartment, type MembershipActor } from "./policy.js";

const actor: MembershipActor = { membershipId: "author", organizationId: "org", status: "ACTIVE" };
const now = new Date("2026-10-09T00:00:00Z");
const draft = { organizationId: "org", authorMembershipId: "author", status: "ACTIVE" as const,
  currentVersionId: "v2" };
const snapshot = { versionId: "v2", contentHash: "a".repeat(64), classification: "INTERNAL" as const };
const submissionInput = { actor, draft, snapshot, responsibleDepartmentId: "dept", authorPrimaryDepartmentId: "dept" };

describe("submission and review policy", () => {
  it("contributes a copy only from the author's private document", () => {
    const source = { organizationId: "org", ownerMembershipId: "author" };
    expect(canContributePrivateDocument(actor, source)).toBe(true);
    expect(canContributePrivateDocument(actor, { ...source, ownerMembershipId: "other" })).toBe(false);
    expect(canContributePrivateDocument({ ...actor, status: "SUSPENDED" }, source)).toBe(false);
  });

  it("submits only the author's current snapshot with a valid content hash", () => {
    expect(canSubmitReaderSnapshot(submissionInput)).toBe(true);
    expect(canSubmitReaderSnapshot({ ...submissionInput, snapshot: { ...snapshot, versionId: "v1" } })).toBe(false);
    expect(canSubmitReaderSnapshot({ ...submissionInput, snapshot: { ...snapshot, contentHash: "invalid" } })).toBe(false);
    expect(canSubmitReaderSnapshot({ ...submissionInput, actor: { ...actor, status: "SUSPENDED" } })).toBe(false);
  });

  it("requires the author's current primary department on unpublished drafts and allows Owner Department members on published docs (decision 0044)", () => {
    expect(canSubmitReaderSnapshot({ ...submissionInput, responsibleDepartmentId: "other-dept" })).toBe(false);
    expect(canSubmitReaderSnapshot({ ...submissionInput, authorPrimaryDepartmentId: "moved-dept" })).toBe(false);
    expect(canSubmitReaderSnapshot({ ...submissionInput, responsibleDepartmentId: null, authorPrimaryDepartmentId: null })).toBe(false);
    // Unpublished initial drafts stay Original-author-only even if a teammate is in the department.
    const teammate: MembershipActor = { membershipId: "teammate", organizationId: "org", status: "ACTIVE" };
    expect(canSubmitReaderSnapshot({
      ...submissionInput, actor: teammate, hasPublishedVersion: false, actorInOwnerDepartment: true,
    })).toBe(false);
    // Active Owner Department member (primary or secondary) may submit updates on a published document.
    expect(canSubmitReaderSnapshot({
      ...submissionInput, actor: teammate, authorPrimaryDepartmentId: "other-dept",
      hasPublishedVersion: true, actorInOwnerDepartment: true,
    })).toBe(true);
    // Non-member of Owner Department cannot submit.
    expect(canSubmitReaderSnapshot({
      ...submissionInput, actor: teammate, authorPrimaryDepartmentId: "other-dept",
      hasPublishedVersion: true, actorInOwnerDepartment: false,
    })).toBe(false);
    // Root can submit on a published document with an active Owner Department.
    expect(canSubmitReaderSnapshot({
      ...submissionInput, actor: { ...teammate, isRoot: true }, authorPrimaryDepartmentId: null,
      hasPublishedVersion: true, actorIsRoot: true,
    })).toBe(true);
  });

  it("derives the responsible department from the author and rejects any other department (decision 0014)", () => {
    expect(resolveResponsibleDepartment(undefined, "dept")).toEqual({ ok: true, departmentId: "dept" });
    expect(resolveResponsibleDepartment(null, "dept")).toEqual({ ok: true, departmentId: "dept" });
    expect(resolveResponsibleDepartment("dept", "dept")).toEqual({ ok: true, departmentId: "dept" });
    expect(resolveResponsibleDepartment("other-dept", "dept")).toEqual({ ok: false });
    expect(resolveResponsibleDepartment(undefined, null)).toEqual({ ok: true, departmentId: null });
    expect(resolveResponsibleDepartment("dept", null)).toEqual({ ok: false });
  });

  it("requires a matching Reviewer Grant with an elevated level for Restricted", () => {
    const submission = { organizationId: "org", submittedByMembershipId: "author", departmentId: "dept",
      status: "PENDING_REVIEW" as const, classification: "RESTRICTED" as const, policyVersion: 2,
      readerBreadth: "LIMITED" as const, reviewRule: "GRANT_SCOPE" as const };
    const grant = { membershipId: "reviewer", organizationId: "org", scope: "DEPARTMENT" as const,
      departmentId: "dept", status: "ACTIVE" as const,
      classifications: ["RESTRICTED" as const], level: "SPECIALIST" as const, teamTag: "alpha", projectTag: null,
      validFrom: new Date("2026-10-01T00:00:00Z"), validUntil: null };
    const input = { actor: { ...actor, membershipId: "reviewer" }, submission, grant,
      effectivePolicyVersion: 2, readersEnforceable: true, now };
    expect(canReviewSnapshot(input)).toBe(true);
    expect(canReviewSnapshot({ ...input, actor })).toBe(false);
    expect(canReviewSnapshot({ ...input, grant: { ...grant, level: "STANDARD" } })).toBe(false);
    expect(canReviewSnapshot({ ...input, readersEnforceable: false })).toBe(false);
    expect(canRespondToSubmission(input)).toBe(true);
  });

  it("lets only Root review others without a grant, and Root decide its own submissions (decisions 0041, 0043)", () => {
    const submission = { organizationId: "org", submittedByMembershipId: "author", departmentId: "dept",
      status: "PENDING_REVIEW" as const, classification: "RESTRICTED" as const, policyVersion: 2,
      readerBreadth: "ORGANIZATION_WIDE" as const, reviewRule: "GRANT_SCOPE" as const };
    const root = { ...actor, membershipId: "root", isOrganizationAdmin: true, isRoot: true };
    expect(canRespondToSubmission({ actor: root, submission, grant: null, effectivePolicyVersion: 2, now })).toBe(true);
    // An IAM admin is an ordinary reviewer here: no grant, no decision.
    expect(canRespondToSubmission({ actor: { ...actor, membershipId: "admin", isOrganizationAdmin: true }, submission,
      grant: null, effectivePolicyVersion: 2, now })).toBe(false);
    expect(canRespondToSubmission({ actor: { ...root, membershipId: "author" }, submission,
      grant: null, effectivePolicyVersion: 2, now })).toBe(true);
  });

  it("lets an IAM admin decide their own submission only with Self-approval, without a grant (decision 0043)", () => {
    const submission = { organizationId: "org", submittedByMembershipId: "author", departmentId: "dept",
      status: "PENDING_REVIEW" as const, classification: "RESTRICTED" as const, policyVersion: 1,
      readerBreadth: "ORGANIZATION_WIDE" as const, reviewRule: "GRANT_SCOPE" as const };
    const admin = { ...actor, membershipId: "author", isOrganizationAdmin: true };
    const matchingGrant = { membershipId: "author", organizationId: "org", scope: "ORGANIZATION" as const,
      departmentId: null, status: "ACTIVE" as const, classifications: ["RESTRICTED" as const], level: "SENIOR" as const,
      validFrom: new Date("2026-10-01T00:00:00Z"), validUntil: null };
    const input = { submission, effectivePolicyVersion: 1, now };
    expect(canRespondToSubmission({ ...input, actor: { ...admin, canSelfApprove: true }, grant: null })).toBe(true);
    // Without the permission, a matching grant does not help with one's own submission.
    expect(canRespondToSubmission({ ...input, actor: admin, grant: matchingGrant })).toBe(false);
    // Self-approval counts only for an IAM admin, and never for other people's submissions.
    expect(canRespondToSubmission({ ...input, actor: { ...actor, membershipId: "author", canSelfApprove: true },
      grant: null })).toBe(false);
    expect(canRespondToSubmission({ ...input, actor: { ...admin, membershipId: "other", canSelfApprove: true },
      grant: null })).toBe(false);
  });

  it("lets an IAM admin with Review all submissions decide others' submissions in every department, never their own (decision 0048)", () => {
    const submission = { organizationId: "org", submittedByMembershipId: "author", departmentId: "dept",
      status: "PENDING_REVIEW" as const, classification: "RESTRICTED" as const, policyVersion: 1,
      readerBreadth: "LIMITED" as const, reviewRule: "GRANT_SCOPE" as const };
    const admin = { ...actor, membershipId: "admin", isOrganizationAdmin: true, canReviewAll: true };
    const input = { submission, grant: null, effectivePolicyVersion: 1, now };
    expect(canRespondToSubmission({ ...input, actor: admin })).toBe(true);
    expect(canRespondToSubmission({ ...input, actor: admin,
      submission: { ...submission, departmentId: "other", readerBreadth: "ORGANIZATION_WIDE" } })).toBe(true);
    expect(canReviewSnapshot({ ...input, actor: admin, readersEnforceable: true })).toBe(true);
    // The permission counts only for an IAM admin, only in their organization and only while the submission is pending.
    expect(canRespondToSubmission({ ...input, actor: { ...admin, isOrganizationAdmin: false } })).toBe(false);
    expect(canRespondToSubmission({ ...input, actor: { ...admin, organizationId: "other-org" } })).toBe(false);
    expect(canRespondToSubmission({ ...input, actor: admin, submission: { ...submission, status: "APPROVED" } })).toBe(false);
    // It never covers their own submission: that still needs Self-approval (decision 0043).
    expect(canRespondToSubmission({ ...input, actor: { ...admin, membershipId: "author" } })).toBe(false);
    expect(canRespondToSubmission({ ...input, actor: { ...admin, membershipId: "author", canSelfApprove: true } })).toBe(true);
  });

  describe("reviewer grant scope derived from frozen readers (decision 0015)", () => {
    const submission = { organizationId: "org", submittedByMembershipId: "author", departmentId: "dept",
      status: "PENDING_REVIEW" as const, classification: "INTERNAL" as const, policyVersion: 1,
      readerBreadth: "LIMITED" as const, reviewRule: "GRANT_SCOPE" as const };
    const grant = { membershipId: "reviewer", organizationId: "org", scope: "DEPARTMENT" as const,
      departmentId: "dept", status: "ACTIVE" as const,
      classifications: ["INTERNAL" as const, "CONFIDENTIAL" as const, "RESTRICTED" as const], level: "STANDARD" as const,
      validFrom: new Date("2026-10-01T00:00:00Z"), validUntil: null };
    const input = { actor: { ...actor, membershipId: "reviewer" }, submission, grant, effectivePolicyVersion: 1, now };
    const organizationWide = { ...submission, readerBreadth: "ORGANIZATION_WIDE" as const };

    const organizationGrant = { ...grant, scope: "ORGANIZATION" as const, departmentId: null };

    it("lets a department reviewer decide a Department or Selected Members snapshot", () => {
      expect(canRespondToSubmission(input)).toBe(true);
    });

    it("uses disjoint scopes for new submissions", () => {
      expect(canRespondToSubmission({ ...input, submission: organizationWide })).toBe(false);
      expect(canRespondToSubmission({ ...input, submission: organizationWide, grant: organizationGrant })).toBe(true);
      expect(canRespondToSubmission({ ...input, grant: organizationGrant })).toBe(false);
    });

    it("fails closed when the breadth is not an explicit LIMITED value", () => {
      const unknownBreadth = { ...submission, readerBreadth: undefined as unknown as "LIMITED" };
      expect(canRespondToSubmission({ ...input, submission: unknownBreadth })).toBe(false);
      expect(canRespondToSubmission({ ...input, submission: unknownBreadth, grant: organizationGrant })).toBe(true);
    });

    it("keeps the transition path for legacy organization-wide submissions", () => {
      const legacy = { ...organizationWide, reviewRule: "LEGACY" as const };
      expect(canRespondToSubmission({ ...input, submission: legacy })).toBe(false);
      expect(canRespondToSubmission({ ...input, submission: legacy,
        grant: { ...grant, level: "SPECIALIST" } })).toBe(true);
      expect(canRespondToSubmission({ ...input, submission: legacy,
        grant: { ...grant, level: "SENIOR" } })).toBe(true);
      expect(canRespondToSubmission({ ...input, submission: legacy, grant: organizationGrant })).toBe(true);
    });

    it("keeps the legacy Restricted level rule for both scopes", () => {
      const legacyRestricted = { ...organizationWide, reviewRule: "LEGACY" as const,
        classification: "RESTRICTED" as const };
      expect(canRespondToSubmission({ ...input, submission: legacyRestricted,
        grant: { ...organizationGrant, level: "STANDARD" } })).toBe(false);
      expect(canRespondToSubmission({ ...input, submission: legacyRestricted,
        grant: { ...grant, level: "SPECIALIST" } })).toBe(true);
    });

    it("rechecks expiry for an organization grant", () => {
      expect(canRespondToSubmission({ ...input, submission: organizationWide,
        grant: { ...organizationGrant, validUntil: now } })).toBe(false);
    });

    it("never lets a reviewer decide their own submission, even with a matching grant (decision 0043)", () => {
      const self = { ...actor, membershipId: "author" };
      expect(canRespondToSubmission({ ...input, actor: self, submission: organizationWide,
        grant: { ...organizationGrant, membershipId: "author" } })).toBe(false);
      expect(canRespondToSubmission({ ...input, actor: self, submission,
        grant: { ...grant, membershipId: "author" } })).toBe(false);
    });

    it("lets an IAM admin decide other people's submissions only with a matching grant (decision 0041)", () => {
      const admin = { ...actor, membershipId: "reviewer", isOrganizationAdmin: true };
      expect(canRespondToSubmission({ ...input, actor: admin, submission: organizationWide, grant: null })).toBe(false);
      expect(canRespondToSubmission({ ...input, actor: admin, submission: organizationWide,
        grant: organizationGrant })).toBe(true);
    });

    it("refuses an IAM admin's own submission without Self-approval, even with a matching grant (decision 0043)", () => {
      const admin = { ...actor, membershipId: "author", isOrganizationAdmin: true };
      expect(canRespondToSubmission({ ...input, actor: admin, submission: organizationWide, grant: null })).toBe(false);
      expect(canRespondToSubmission({ ...input, actor: admin, submission: organizationWide,
        grant: { ...organizationGrant, membershipId: "author" } })).toBe(false);
      expect(canRespondToSubmission({ ...input, actor: admin, submission,
        grant: { ...grant, membershipId: "author" } })).toBe(false);
      expect(canReviewSnapshot({ ...input, actor: admin, submission, readersEnforceable: true,
        grant: { ...grant, membershipId: "author" } })).toBe(false);
    });

  });
});

describe("Root responsible department (decision 0041)", () => {
  const active = new Set(["sales", "ops"]);
  it("keeps the current choice when omitted and accepts only an active department of the organization", () => {
    expect(resolveRootResponsibleDepartment(undefined, "sales", active)).toEqual({ ok: true, departmentId: "sales" });
    expect(resolveRootResponsibleDepartment("ops", "sales", active)).toEqual({ ok: true, departmentId: "ops" });
    expect(resolveRootResponsibleDepartment(null, "sales", active)).toEqual({ ok: true, departmentId: null });
    expect(resolveRootResponsibleDepartment("archived", null, active)).toEqual({ ok: false });
  });
});
