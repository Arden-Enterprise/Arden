import type { OrganizationMembership } from "./api-client";

/** Department assignment controls onboarding state; private-note permission is independent. */
export function needsDepartmentAssignment(membership: OrganizationMembership): boolean {
  return membership.status === "active"
    && !membership.departmentId
    && !membership.roleCodes.includes("ORG_ADMIN");
}

export function membershipAccessDescription(membership: OrganizationMembership): string {
  const department = membership.departmentName ? `${membership.departmentName} · ` : "";
  const role = membershipRoleLabel(membership);
  return `${department}${role}`;
}

/** Labels are display-only; authorization continues to use role codes and server capabilities. */
export function membershipRoleLabel(membership: OrganizationMembership | undefined): string {
  const names = membership?.roleNames?.map((name) => name.trim()).filter(Boolean);
  if (names?.length) return [...new Set(names)].join(" · ");
  const codes = membership?.roleCodes.filter((code) => !code.startsWith("IAM_")) ?? [];
  return [...new Set(codes.map((code) => code === "ORG_ADMIN" ? "Organization Admin"
    : code === "ROOT" ? "Root" : code === "MEMBER" ? "Member" : code))].join(" · ") || "Member";
}

export function membershipDepartmentLabel(membership: OrganizationMembership | undefined): string {
  return membership?.departmentName?.trim() || (membership?.departmentId ? "Department unavailable" : "Not assigned");
}
