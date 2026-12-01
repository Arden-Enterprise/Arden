import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { ArdenRepository } from "./repository.js";

/**
 * Decision 0041 B1: an organization's creator is its admin and cannot approve their own submissions.
 * Integration fixtures that publish as the creator add this separate reviewer, granted Department review
 * for the given department and Organization review by the creator, and approve with it.
 * Disposable test databases only; the caller's cleanup removes the returned account.
 */
export async function addFixtureApprover(pool: Pool, repository: ArdenRepository, creatorUserId: string,
  organizationId: string, departmentId: string): Promise<{ userId: string; membershipId: string }> {
  const userId = randomUUID(), membershipId = randomUUID();
  await pool.query("INSERT INTO arden.account (id, email, full_name) VALUES ($1, $2, 'Fixture reviewer')",
    [userId, `${userId}@example.test`]);
  await pool.query("INSERT INTO arden.membership (id, organization_id, account_id) VALUES ($1, $2, $3)",
    [membershipId, organizationId, userId]);
  for (const scope of ["DEPARTMENT", "ORGANIZATION"] as const) {
    const grant = await repository.createReviewerGrant(creatorUserId, organizationId, { reviewerMembershipId: membershipId,
      scope, departmentId: scope === "DEPARTMENT" ? departmentId : null,
      classifications: ["INTERNAL", "CONFIDENTIAL", "RESTRICTED"], level: "SENIOR", validUntil: null },
    `fixture-approver-${scope}`);
    if (!grant) throw new Error("Fixture reviewer grant failed");
  }
  return { userId, membershipId };
}
