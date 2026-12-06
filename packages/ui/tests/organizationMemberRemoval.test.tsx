// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OrganizationAdminPage } from "../src/organization/OrganizationAdminPage";
import { ApiError, type OrganizationAdministration } from "../src/shared/api-client";
import * as apiClient from "../src/shared/api-client";
import { installTestDialogs } from "./dialogTestSupport";

vi.mock("../src/shared/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/shared/api-client")>();
  return { ...actual, loadOrganizationAdministration: vi.fn(), listReviewerGrants: vi.fn(), removeOrganizationMember: vi.fn() };
});

const removable = { id: "member", name: "Mona Member", email: "mona@example.test", status: "ACTIVE",
  departmentId: null, isOrganizationAdmin: false, canRemove: true, roleIds: [], roleNames: [] };
const protectedAdmin = { id: "admin", name: "Ivy Admin", email: "ivy@example.test", status: "ACTIVE",
  departmentId: null, isOrganizationAdmin: true, canRemove: false, roleIds: [], roleNames: [] };
const administration: OrganizationAdministration = { departments: [], roles: [], invitations: [],
  members: [removable, protectedAdmin] };

let restoreDialogs: () => void;
beforeEach(() => {
  restoreDialogs = installTestDialogs();
  vi.clearAllMocks();
  vi.mocked(apiClient.loadOrganizationAdministration).mockResolvedValue(administration);
  vi.mocked(apiClient.listReviewerGrants).mockResolvedValue([]);
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
});
afterEach(() => { cleanup(); restoreDialogs(); Reflect.deleteProperty(HTMLElement.prototype, "scrollTo"); });

async function openMember(name: string) {
  render(createElement(OrganizationAdminPage, { platform: "web", organizationId: "org", organizationName: "Test Org",
    contextOpen: false, onToggleContext: vi.fn() }));
  fireEvent.click(await screen.findByRole("button", { name: `Manage ${name}` }));
}

describe("member removal (decision 0050)", () => {
  it("offers removal only for members the server marks removable", async () => {
    await openMember("Ivy Admin");
    expect(screen.queryByRole("button", { name: "Remove from organization" })).toBeNull();
  });

  it("requires a reason, removes the member and refreshes the list", async () => {
    vi.mocked(apiClient.removeOrganizationMember).mockResolvedValue();
    await openMember("Mona Member");
    fireEvent.click(screen.getByRole("button", { name: "Remove from organization" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove member" }));
    expect(await screen.findByText("Enter a reason.")).toBeTruthy();
    expect(apiClient.removeOrganizationMember).not.toHaveBeenCalled();

    vi.mocked(apiClient.loadOrganizationAdministration).mockResolvedValue({ ...administration, members: [protectedAdmin] });
    fireEvent.change(screen.getByRole("textbox", { name: "Reason" }), { target: { value: "  Left the company " } });
    fireEvent.click(screen.getByRole("button", { name: "Remove member" }));
    await waitFor(() => expect(apiClient.removeOrganizationMember).toHaveBeenCalledWith("web", "org", "member", "Left the company"));
    expect(await screen.findByText("Mona Member was removed from the organization.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Manage Mona Member" })).toBeNull());
    expect(screen.queryByRole("button", { name: "Remove member" })).toBeNull();
  });

  it("keeps the dialog open with the server's message when removal is refused", async () => {
    vi.mocked(apiClient.removeOrganizationMember).mockRejectedValue(new ApiError(409,
      "You can't remove yourself, and only Root can remove an organization admin.", "MEMBER_REMOVAL_NOT_ALLOWED"));
    await openMember("Mona Member");
    fireEvent.click(screen.getByRole("button", { name: "Remove from organization" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Reason" }), { target: { value: "Left" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove member" }));
    expect(await screen.findByText("You can't remove yourself, and only Root can remove an organization admin.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove member" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Remove member" })).toBeNull());
  });
});
