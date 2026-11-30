/**
 * Decision 0041: an IAM admin holds the ORG_ADMIN marker role plus one system role per permission that
 * Root toggles. Migration 0096 seeds the roles; each role carries exactly one permission.
 */
export const iamPermissions = ["MEMBERS", "DEPARTMENTS", "REVIEWER_GRANTS", "DOCUMENT_GOVERNANCE", "SHARING"] as const;
export type IamPermission = (typeof iamPermissions)[number];

export const iamPermissionRoleCodes: Readonly<Record<IamPermission, string>> = {
  MEMBERS: "IAM_MEMBERS",
  DEPARTMENTS: "IAM_DEPARTMENTS",
  REVIEWER_GRANTS: "IAM_REVIEWER_GRANTS",
  DOCUMENT_GOVERNANCE: "IAM_DOCUMENT_GOVERNANCE",
  SHARING: "IAM_SHARING",
};
