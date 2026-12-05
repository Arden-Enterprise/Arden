// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IamAdmin, RootOrganization } from "../src/shared/api-client";

const api = vi.hoisted(() => ({ listIamAdmins: vi.fn(), loadOrganizationAdministration: vi.fn(), setIamAdminPermissions: vi.fn() }));
vi.mock("../src/shared/api-client", async () => ({ ...(await vi.importActual("../src/shared/api-client")), ...api }));

const { IamMatrix } = await import("../src/root-workspace/IamMatrix");
const { RootUnsavedProvider } = await import("../src/root-workspace/rootUnsaved");

const organization: RootOrganization = { id: "11111111-1111-4111-8111-111111111111", name: "NorthStar Corp", status: "ACTIVE",
  createdAt: "2026-11-30T00:00:00.000Z", memberCount: 3, departmentCount: 2, pendingReviewCount: 0, unreadNoticeCount: 0,
  iamAdminCount: 2 };
const ivy: IamAdmin = { membershipId: "22222222-2222-4222-8222-222222222222", fullName: "Ivy Tran", email: "ivy@example.test",
  permissions: ["MEMBERS", "DOCUMENT_GOVERNANCE"] };
const max: IamAdmin = { membershipId: "33333333-3333-4333-8333-333333333333", fullName: "Max Le", email: "max@example.test",
  permissions: ["MEMBERS"] };
const member = (id: string, name: string) => ({ id, email: `${name}@example.test`, name, status: "ACTIVE", departmentId: null,
  isOrganizationAdmin: false, roleIds: [], roleNames: [] });

beforeEach(() => {
  api.listIamAdmins.mockResolvedValue([ivy, max]);
  api.loadOrganizationAdministration.mockResolvedValue({ members: [member(ivy.membershipId, "Ivy Tran"),
    member(max.membershipId, "Max Le"), member("44444444-4444-4444-8444-444444444444", "Linh Nguyen")], invitations: [], departments: [] });
  api.setIamAdminPermissions.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

async function renderMatrix() {
  render(createElement(RootUnsavedProvider, { organizationName: organization.name },
    createElement(IamMatrix, { platform: "web", organization })));
  await screen.findByRole("switch", { name: "Document governance for Ivy Tran" });
}
const cell = (permission: string, name: string) => screen.getByRole("switch", { name: `${permission} for ${name}` });

describe("Organization admins matrix (RW-AC8, G12)", () => {
  it("shows every admin against the seven permissions as labelled switches", async () => {
    await renderMatrix();
    expect(cell("Members", "Ivy Tran").getAttribute("aria-checked")).toBe("true");
    expect(cell("Document governance", "Ivy Tran").getAttribute("aria-checked")).toBe("true");
    expect(cell("Sharing configuration", "Max Le").getAttribute("aria-checked")).toBe("false");
    expect(cell("Self-approval", "Ivy Tran").getAttribute("aria-checked")).toBe("false");
    // Decision 0048: Review all submissions is the seventh switch and starts off.
    expect(cell("Review all submissions", "Ivy Tran").getAttribute("aria-checked")).toBe("false");
    expect(screen.getAllByRole("switch")).toHaveLength(14);
  });

  it("stages changes, saves each changed admin once, and discards on request", async () => {
    await renderMatrix();
    fireEvent.click(cell("Document governance", "Ivy Tran"));
    fireEvent.click(cell("Document governance", "Max Le"));
    expect(screen.getByText("2 unsaved changes")).toBeTruthy();
    expect(cell("Document governance", "Max Le").className).toContain("is-changed");
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.queryByText(/unsaved change/)).toBeNull();
    fireEvent.click(cell("Document governance", "Ivy Tran"));
    fireEvent.click(cell("Document governance", "Max Le"));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.setIamAdminPermissions).toHaveBeenCalledTimes(2));
    expect(api.setIamAdminPermissions).toHaveBeenCalledWith("web", organization.id, ivy.membershipId, ["MEMBERS"]);
    expect(api.setIamAdminPermissions).toHaveBeenCalledWith("web", organization.id, max.membershipId,
      ["MEMBERS", "DOCUMENT_GOVERNANCE"]);
  });

  it("keeps staged changes when saving fails", async () => {
    api.setIamAdminPermissions.mockRejectedValueOnce(new Error("offline"));
    await renderMatrix();
    fireEvent.click(cell("Sharing configuration", "Max Le"));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("1 unsaved change")).toBeTruthy();
    expect(cell("Sharing configuration", "Max Le").getAttribute("aria-checked")).toBe("true");
  });

  it("asks before removing the last Organization admin", async () => {
    api.listIamAdmins.mockResolvedValue([ivy]);
    await renderMatrix();
    fireEvent.click(screen.getByRole("button", { name: "Remove Ivy Tran as Organization admin" }));
    const dialog = screen.getByRole("alertdialog", { name: "Remove the last Organization admin?" });
    expect(within(dialog).getByText("Nobody else will be able to manage NorthStar Corp. It will appear under Needs Root."))
      .toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(api.setIamAdminPermissions).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove Ivy Tran as Organization admin" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(api.setIamAdminPermissions).toHaveBeenCalledWith("web", organization.id, ivy.membershipId, []));
  });

  it("keeps staged switches of other admins when Root adds an Organization admin", async () => {
    await renderMatrix();
    fireEvent.click(cell("Sharing configuration", "Max Le"));
    fireEvent.change(screen.getByLabelText("Member"), { target: { value: "44444444-4444-4444-8444-444444444444" } });
    fireEvent.click(screen.getByRole("button", { name: "Make Organization admin" }));
    await waitFor(() => expect(api.setIamAdminPermissions).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(cell("Sharing configuration", "Max Le").getAttribute("aria-checked")).toBe("true"));
    expect(screen.getByText("1 unsaved change")).toBeTruthy();
  });

  it("makes an active member an Organization admin", async () => {
    await renderMatrix();
    fireEvent.change(screen.getByLabelText("Member"), { target: { value: "44444444-4444-4444-8444-444444444444" } });
    fireEvent.click(screen.getByRole("button", { name: "Make Organization admin" }));
    await waitFor(() => expect(api.setIamAdminPermissions).toHaveBeenCalledWith("web", organization.id,
      "44444444-4444-4444-8444-444444444444", ["MEMBERS"]));
  });
});
