/**
 * Decision 0041: an IAM admin holds the ORG_ADMIN marker role plus one system role per permission that
 * Root toggles. Migration 0096 seeds the roles; each role carries exactly one permission. Decision 0043 adds
 * Self-approval (migration 0109) and decision 0048 adds Review all submissions (migration 0116); neither is granted
 * by default.
 */
export const iamPermissions = ["MEMBERS", "DEPARTMENTS", "REVIEWER_GRANTS", "DOCUMENT_GOVERNANCE", "SHARING",
  "SELF_APPROVAL", "REVIEW_ALL"] as const;
export type IamPermission = (typeof iamPermissions)[number];

export const iamPermissionRoleCodes: Readonly<Record<IamPermission, string>> = {
  MEMBERS: "IAM_MEMBERS",
  DEPARTMENTS: "IAM_DEPARTMENTS",
  REVIEWER_GRANTS: "IAM_REVIEWER_GRANTS",
  DOCUMENT_GOVERNANCE: "IAM_DOCUMENT_GOVERNANCE",
  SHARING: "IAM_SHARING",
  SELF_APPROVAL: "IAM_SELF_APPROVAL",
  REVIEW_ALL: "IAM_REVIEW_ALL",
};

/**
 * Decisions 0043 and 0048: the permissions a new IAM admin receives by default. Self-approval and Review all
 * submissions stay off until Root enables them.
 */
const optInIamPermissions: ReadonlySet<IamPermission> = new Set(["SELF_APPROVAL", "REVIEW_ALL"]);
export const defaultIamPermissionRoleCodes: readonly string[] = iamPermissions
  .filter((permission) => !optInIamPermissions.has(permission)).map((permission) => iamPermissionRoleCodes[permission]);

/** SQL predicate: the membership holds the active IAM permission role `roleCodeSql` on its organization scope. */
export function iamPermissionHeldSql(membershipSql: string, organizationSql: string, roleCodeSql: string): string {
  return `EXISTS (SELECT 1 FROM role_assignment pa
      JOIN role pr ON pr.id = pa.role_id AND pr.code = ${roleCodeSql} AND pr.is_system AND pr.organization_id IS NULL
        AND pr.status = 'ACTIVE'
      JOIN access_scope ps ON ps.id = pa.access_scope_id AND ps.organization_id = ${organizationSql}
        AND ps.scope = 'ORGANIZATION' AND ps.status = 'ACTIVE'
     WHERE pa.membership_id = ${membershipSql} AND pa.status = 'ACTIVE' AND pa.valid_from <= now()
       AND (pa.valid_until IS NULL OR pa.valid_until > now()))`;
}
