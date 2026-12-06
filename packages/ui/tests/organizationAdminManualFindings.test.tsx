// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OrganizationAdminPage } from "../src/organization/OrganizationAdminPage";
import { ApiError, type OrganizationAdministration } from "../src/shared/api-client";
import * as apiClient from "../src/shared/api-client";
import { installTestDialogs } from "./dialogTestSupport";

vi.mock("../src/shared/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/shared/api-client")>();
  return { ...actual,
    loadOrganizationAdministration: vi.fn(), listReviewerGrants: vi.fn(),
    createDepartment: vi.fn(), deleteDepartment: vi.fn(), createReviewerGrant: vi.fn(),
  };
});

const administration: OrganizationAdministration = {
  departments: [], roles: [], invitations: [],
  members: [
    { id: "waiting", name: "Waiting", email: "waiting@example.test", status: "ACTIVE",
      departmentId: null, isOrganizationAdmin: false, roleIds: [], roleNames: [] },
    { id: "ready", name: "Ready", email: "ready@example.test", status: "ACTIVE",
      departmentId: "department", isOrganizationAdmin: false, roleIds: [], roleNames: [] },
  ],
};

let restoreDialogs: () => void;
beforeEach(() => {
  restoreDialogs = installTestDialogs();
  vi.clearAllMocks();
  vi.mocked(apiClient.loadOrganizationAdministration).mockResolvedValue(administration);
  vi.mocked(apiClient.listReviewerGrants).mockResolvedValue([]);
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
});
afterEach(() => { cleanup(); restoreDialogs(); Reflect.deleteProperty(HTMLElement.prototype, "scrollTo"); });

function openAdmin() {
  render(createElement(OrganizationAdminPage, {
    platform: "web", organizationId: "org", organizationName: "Test Org",
    contextOpen: false, onToggleContext: vi.fn(),
  }));
}

describe("organization admin manual findings", () => {
  it("shows only the sections Root turned on and loads when the grants list is forbidden", async () => {
    vi.mocked(apiClient.loadOrganizationAdministration).mockResolvedValue({ ...administration, permissions: ["MEMBERS"] });
    vi.mocked(apiClient.listReviewerGrants).mockRejectedValue(new ApiError(404, "This resource is not available.", "RESOURCE_NOT_AVAILABLE"));
    openAdmin();
    expect(await screen.findByRole("tab", { name: /Members/i })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Invitations/i })).toBeTruthy();
    for (const hidden of [/Departments/i, /Review permissions/i, /Documents/i, /Sharing/i]) {
      expect(screen.queryByRole("tab", { name: hidden })).toBeNull();
    }
    expect(screen.queryByText(/Couldn’t load administration/)).toBeNull();
  });

  it("shows the server's self-grant refusal and adds no grant (DS-01b, decision 0041 B2)", async () => {
    vi.mocked(apiClient.loadOrganizationAdministration).mockResolvedValue({ ...administration,
      permissions: ["MEMBERS", "REVIEWER_GRANTS"],
      members: [...administration.members, { id: "self", name: "Ada Admin", email: "ada@example.test", status: "ACTIVE",
        departmentId: null, isOrganizationAdmin: true, roleIds: [], roleNames: [] }] });
    vi.mocked(apiClient.createReviewerGrant).mockRejectedValue(
      new ApiError(403, "Ask another administrator to grant you review permission.", "REVIEWER_GRANT_SELF"));
    openAdmin();
    // DS-01a: sections Root did not turn on never appear, not even while the permissions are loading.
    expect(screen.queryAllByRole("tab")).toEqual([]);
    await waitFor(() => expect(screen.getAllByRole("tab").map((tab) => tab.textContent?.replace(/\d+$/, "")))
      .toEqual(["Members", "Invitations", "Review permissions"]));
    fireEvent.click(screen.getByRole("tab", { name: /Review permissions/i }));
    fireEvent.change(screen.getByRole("combobox", { name: "Reviewer" }), { target: { value: "self" } });
    fireEvent.click(screen.getByRole("button", { name: "Whole organization" }));
    fireEvent.click(screen.getByRole("button", { name: "Assign reviewer" }));
    await waitFor(() => expect(apiClient.createReviewerGrant).toHaveBeenCalledWith("web", "org",
      { reviewerMembershipId: "self", scope: "ORGANIZATION", departmentId: null, validUntil: null }));
    expect((await screen.findByRole("alert")).textContent).toBe("Ask another administrator to grant you review permission.");
    expect(screen.getByText("No active review permissions")).toBeTruthy();
  });

  it("shows department creation failures beside the name field", async () => {
    vi.mocked(apiClient.createDepartment).mockRejectedValue(new ApiError(500, "Could not create department.", "INTERNAL_ERROR"));
    openAdmin();
    fireEvent.click(await screen.findByRole("tab", { name: /Departments/i }));
    const input = screen.getByRole("textbox", { name: "New department" });
    fireEvent.change(input, { target: { value: "A".repeat(80) } });
    fireEvent.click(screen.getByRole("button", { name: "Create department" }));
    await waitFor(() => expect(apiClient.createDepartment).toHaveBeenCalledWith("web", "org", "A".repeat(80)));
    expect(await screen.findByText("Could not create department.")).toBeTruthy();
    expect(document.activeElement).toBe(input);
  });

  it("does not refocus an old department error on tab return", async () => {
    vi.mocked(apiClient.createDepartment).mockRejectedValue(new ApiError(500, "Create failed."));
    openAdmin();
    fireEvent.click(await screen.findByRole("tab", { name: /Departments/i }));
    fireEvent.change(screen.getByRole("textbox", { name: "New department" }), { target: { value: "New" } });
    fireEvent.click(screen.getByRole("button", { name: "Create department" }));
    await screen.findByText("Create failed.");
    fireEvent.click(screen.getByRole("tab", { name: /Members/i }));
    const tab = screen.getByRole("tab", { name: /Departments/i }); tab.focus(); fireEvent.click(tab);
    expect(document.activeElement).toBe(tab);
  });

  it("keeps focus out of the name field when an unrelated deletion fails", async () => {
    vi.mocked(apiClient.loadOrganizationAdministration).mockResolvedValue({ ...administration,
      departments: [{ id: "empty", name: "Empty", defaultRoleId: "role", defaultRoleName: "Empty members" }] });
    vi.mocked(apiClient.createDepartment).mockRejectedValue(new ApiError(500, "Create failed."));
    vi.mocked(apiClient.deleteDepartment).mockRejectedValue(new ApiError(500, "Delete failed."));
    openAdmin();
    fireEvent.click(await screen.findByRole("tab", { name: /Departments/i }));
    const input = screen.getByRole("textbox", { name: "New department" });
    fireEvent.change(input, { target: { value: "New" } });
    fireEvent.click(screen.getByRole("button", { name: "Create department" }));
    await screen.findByText("Create failed.");
    fireEvent.click(screen.getByRole("button", { name: "Open Empty" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete department", exact: true }));
    const dialog = await screen.findByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", { name: "Delete department", exact: true });
    confirm.focus(); fireEvent.click(confirm);
    await within(dialog).findByText("Delete failed.");
    expect(document.activeElement).not.toBe(input);
    expect(screen.getByRole("alertdialog")).toBe(dialog);
  });

  it("offers no reader group management (decision 0039)", async () => {
    openAdmin();
    const tabs = await screen.findAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent?.replace(/\d+$/, ""))).toEqual(
      ["Members", "Departments", "Invitations", "Review permissions", "Documents", "Sharing"]);
    fireEvent.click(await screen.findByRole("button", { name: "Open details for Ready" }));
    const member = await screen.findByRole("complementary", { name: "Ready" });
    expect(within(member).getAllByText("Member")).toHaveLength(1);
    expect(within(member).queryByRole("button", { name: /make org admin|remove from organization/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /reader group/i })).toBeNull();
  });

  it("no longer points admins to Topic management (decision 0025)", async () => {
    openAdmin();
    expect(await screen.findByRole("tab", { name: /Members/ })).toBeTruthy();
    expect(screen.queryByText(/Topic/)).toBeNull();
  });
});
