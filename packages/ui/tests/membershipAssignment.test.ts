import { describe, expect, it } from "vitest";
import { membershipAccessDescription, membershipDepartmentLabel, membershipRoleLabel, needsDepartmentAssignment } from "../src/shared/membershipAssignment";
import type { OrganizationMembership } from "../src/shared/api-client";

const membership: OrganizationMembership = {
  organization: { id: "org-1", name: "Test Organization" },
  status: "active", departmentId: null, roleCodes: ["MEMBER"], canUsePrivateWorkspace: false,
};

describe("membership profile labels", () => {
  it("uses assigned role names without inferring admin authority from their names", () => {
    const member = { ...membership, roleCodes: ["DEPARTMENT_ADMINISTRATOR"], roleNames: ["Department Administrator"] };
    expect(membershipRoleLabel(member)).toBe("Department Administrator");
    expect(needsDepartmentAssignment(member)).toBe(true);
  });

  it("keeps legacy servers usable and hides internal permission role codes", () => {
    expect(membershipRoleLabel({ ...membership, roleCodes: ["ORG_ADMIN", "IAM_MEMBERS"] })).toBe("Organization Admin");
    expect(membershipRoleLabel({ ...membership, roleCodes: ["ENGINEER", "IAM_SHARING"] })).toBe("ENGINEER");
    expect(membershipRoleLabel(membership)).toBe("Member");
    expect(membershipRoleLabel({ ...membership, roleNames: ["  "] })).toBe("Member");
  });

  it("shows multiple assigned roles once and trims display names", () => {
    expect(membershipRoleLabel({ ...membership, roleNames: ["Organization Admin", " Engineer ", "Engineer"] }))
      .toBe("Organization Admin · Engineer");
  });

  it("distinguishes missing department assignment from unavailable department details", () => {
    expect(membershipDepartmentLabel(membership)).toBe("Not assigned");
    expect(membershipDepartmentLabel({ ...membership, roleCodes: ["ORG_ADMIN"] })).toBe("Not assigned");
    expect(membershipDepartmentLabel({ ...membership, departmentId: "dept-1", departmentName: " " })).toBe("Department unavailable");
    expect(membershipDepartmentLabel({ ...membership, departmentId: "dept-1", departmentName: " Engineering " })).toBe("Engineering");
  });
});

describe("hosted membership assignment status", () => {
  it("keeps an active department-free member in the waiting room even with private workspace permission", () => {
    expect(needsDepartmentAssignment({
      organization: { id: "org-1", name: "Test Organization" },
      status: "active", departmentId: null, roleCodes: ["MEMBER"], canUsePrivateWorkspace: true,
    })).toBe(true);
  });

  it("keeps the organization administrator exception", () => {
    expect(needsDepartmentAssignment({
      organization: { id: "org-1", name: "Test Organization" },
      status: "active", departmentId: null, roleCodes: ["ORG_ADMIN"], canUsePrivateWorkspace: true,
    })).toBe(false);
  });

  it("does not send inactive memberships to the waiting room", () => {
    expect(needsDepartmentAssignment({
      organization: { id: "org-1", name: "Test Organization" },
      status: "suspended", departmentId: null, roleCodes: ["MEMBER"], canUsePrivateWorkspace: false,
    })).toBe(false);
  });

  it("does not claim private workspace access when the server denies it", () => {
    expect(membershipAccessDescription({
      organization: { id: "org-1", name: "Test Organization" },
      status: "active", departmentId: null, departmentName: null,
      roleCodes: ["MEMBER"], canUsePrivateWorkspace: false,
    })).toBe("Member");
  });

  it("uses a readable administrator label without exposing role codes", () => {
    expect(membershipAccessDescription({
      organization: { id: "org-1", name: "Test Organization" },
      status: "active", departmentId: null, roleCodes: ["ORG_ADMIN"], canUsePrivateWorkspace: true,
    })).toBe("Organization Admin");
  });
});
