// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IamAdmin, OrganizationAdministration, RootOrganization } from "../src/shared/api-client";

const api = vi.hoisted(() => ({
  listRootOrganizations: vi.fn(),
  createRootOrganization: vi.fn(),
  listIamAdmins: vi.fn(),
  setIamAdminPermissions: vi.fn(),
  loadOrganizationAdministration: vi.fn(),
  setOrganizationApiScope: vi.fn(),
  listNotifications: vi.fn(),
  markAllNotificationsRead: vi.fn(),
}));
vi.mock("../src/shared/api-client", async () => ({ ...(await vi.importActual("../src/shared/api-client")), ...api }));
vi.mock("../src/organization/OrganizationAdminPage", () => ({
  OrganizationAdminPage: ({ organizationName, onSendingInvitationsChange }: { organizationName: string;
    onSendingInvitationsChange?: (sending: boolean) => void }) => createElement("div", null,
    createElement("p", null, `Administration of ${organizationName}`),
    createElement("button", { type: "button", onClick: () => onSendingInvitationsChange?.(true) }, "Start sending"),
    createElement("button", { type: "button", onClick: () => onSendingInvitationsChange?.(false) }, "Finish sending")),
}));

const { RootOrganizations } = await import("../src/system-console/RootOrganizations");

const organization: RootOrganization = { id: "11111111-1111-4111-8111-111111111111", name: "Acme", status: "ACTIVE",
  createdAt: "2026-11-30T00:00:00.000Z" };
const ivy: IamAdmin = { membershipId: "22222222-2222-4222-8222-222222222222", fullName: "Ivy", email: "ivy@example.test",
  permissions: ["MEMBERS"] };
const administration = { departments: [], roles: [], invitations: [], members: [
  { id: ivy.membershipId, email: ivy.email, name: "Ivy", status: "ACTIVE", departmentId: null, isOrganizationAdmin: true, roleIds: [], roleNames: [] },
  { id: "33333333-3333-4333-8333-333333333333", email: "max@example.test", name: "Max", status: "ACTIVE", departmentId: null,
    isOrganizationAdmin: false, roleIds: [], roleNames: [] },
] } satisfies OrganizationAdministration;

describe("Root organization management (decision 0041)", () => {
  beforeEach(() => {
    api.listRootOrganizations.mockResolvedValue([organization]);
    api.createRootOrganization.mockResolvedValue({ id: organization.id, name: "New Co" });
    api.listIamAdmins.mockResolvedValue([ivy]);
    api.setIamAdminPermissions.mockResolvedValue(undefined);
    api.loadOrganizationAdministration.mockResolvedValue(administration);
    api.listNotifications.mockResolvedValue({ unreadCount: 1, nextCursor: null, items: [
      { id: "44444444-4444-4444-8444-444444444444", type: "ADMIN_DEPARTMENT_CHANGED",
        message: "Ivy changed their own primary department.", createdAt: "2026-12-01T08:00:00.000Z", readAt: null }] });
    api.markAllNotificationsRead.mockResolvedValue({ updated: 1 });
  });
  afterEach(() => { cleanup(); vi.clearAllMocks(); });

  it("lists organizations and creates one with an optional first department", async () => {
    render(createElement(RootOrganizations, { platform: "web" }));
    expect(await screen.findByText("Acme")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: " New Co " } });
    fireEvent.change(screen.getByLabelText("First department (optional)"), { target: { value: "Ops" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(api.createRootOrganization).toHaveBeenCalledWith("web", { name: "New Co", departmentName: "Ops" }));
    expect(api.listRootOrganizations).toHaveBeenCalledTimes(2);
  });

  it("keeps unsaved permission edits on other Organization admins when one is saved", async () => {
    const max: IamAdmin = { membershipId: "33333333-3333-4333-8333-333333333333", fullName: "Max", email: "max@example.test",
      permissions: ["DEPARTMENTS"] };
    api.listIamAdmins.mockResolvedValue([ivy, max]);
    render(createElement(RootOrganizations, { platform: "web" }));
    fireEvent.click(await screen.findByRole("button", { name: "Manage" }));
    const maxCard = await screen.findByRole("group", { name: /Max/ });
    fireEvent.click(within(maxCard).getByLabelText("Sharing configuration"));
    fireEvent.click(within(screen.getByRole("group", { name: /Ivy/ })).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.listIamAdmins).toHaveBeenCalledTimes(2));
    expect((within(screen.getByRole("group", { name: /Max/ })).getByLabelText("Sharing configuration") as HTMLInputElement)
      .checked).toBe(true);
  });

  it("scopes organization screens to Root while managing Organization admins", async () => {
    const view = render(createElement(RootOrganizations, { platform: "web" }));
    fireEvent.click(await screen.findByRole("button", { name: "Manage" }));
    expect(api.setOrganizationApiScope).toHaveBeenCalledWith("root");
    // The scope is set before the IAM panel's first organization request.
    await waitFor(() => expect(api.loadOrganizationAdministration).toHaveBeenCalled());
    expect(api.setOrganizationApiScope.mock.invocationCallOrder[0]!)
      .toBeLessThan(api.loadOrganizationAdministration.mock.invocationCallOrder[0]!);
    const ivyPermissions = await screen.findByRole("group", { name: /Ivy/ });
    fireEvent.click(within(ivyPermissions).getByLabelText("Sharing configuration"));
    fireEvent.click(within(ivyPermissions).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.setIamAdminPermissions).toHaveBeenCalledWith("web", organization.id, ivy.membershipId,
      ["MEMBERS", "SHARING"]));
    fireEvent.click(within(await screen.findByRole("group", { name: /Ivy/ })).getByRole("button", { name: "Remove Organization admin" }));
    await waitFor(() => expect(api.setIamAdminPermissions).toHaveBeenLastCalledWith("web", organization.id, ivy.membershipId, []));
    // Only members who are not Organization admins yet are offered, and are added with every permission except
    // Self-approval (decision 0043) and Review all submissions (decision 0048).
    const picker = screen.getByLabelText("Make a member an Organization admin") as HTMLSelectElement;
    expect([...picker.options].map((option) => option.text)).toEqual(["Choose an active member", "Max · max@example.test"]);
    fireEvent.change(picker, { target: { value: "33333333-3333-4333-8333-333333333333" } });
    fireEvent.click(screen.getByRole("button", { name: "Add with default permissions" }));
    await waitFor(() => expect(api.setIamAdminPermissions).toHaveBeenLastCalledWith("web", organization.id,
      "33333333-3333-4333-8333-333333333333", ["MEMBERS", "DEPARTMENTS", "REVIEWER_GRANTS", "DOCUMENT_GOVERNANCE", "SHARING"]));
    fireEvent.click(screen.getByRole("tab", { name: "Administration" }));
    expect(screen.getByText("Administration of Acme")).toBeTruthy();
    // Leaving is held while an invitation batch is still sending.
    fireEvent.click(screen.getByRole("button", { name: "Start sending" }));
    expect((screen.getByRole("button", { name: /Back to organizations/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("tab", { name: "Organization admins" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Finish sending" }));
    expect((screen.getByRole("button", { name: /Back to organizations/ }) as HTMLButtonElement).disabled).toBe(false);
    view.unmount();
    expect(api.setOrganizationApiScope).toHaveBeenLastCalledWith("member");
  });

  it("lists Root's notices for the organization and marks them read (B3)", async () => {
    render(createElement(RootOrganizations, { platform: "web" }));
    fireEvent.click(await screen.findByRole("button", { name: "Manage" }));
    fireEvent.click(screen.getByRole("tab", { name: "Notices" }));
    expect(await screen.findByText("Ivy changed their own primary department.")).toBeTruthy();
    expect(api.listNotifications).toHaveBeenCalledWith("web", organization.id, { limit: 50 });
    expect(api.setOrganizationApiScope).toHaveBeenCalledWith("root");
    api.listNotifications.mockResolvedValue({ unreadCount: 0, nextCursor: null, items: [] });
    fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));
    await waitFor(() => expect(api.markAllNotificationsRead).toHaveBeenCalledWith("web", organization.id));
    expect(await screen.findByText("No notices for this organization.")).toBeTruthy();
  });

  it("loads older Root notices across pages using nextCursor", async () => {
    api.listNotifications
      .mockResolvedValueOnce({ unreadCount: 2, nextCursor: "cursor-page-2", items: [
        { id: "44444444-4444-4444-8444-444444444444", type: "ADMIN_DEPARTMENT_CHANGED",
          message: "Ivy changed their own primary department.", createdAt: "2026-12-01T08:00:00.000Z", readAt: null }] })
      .mockResolvedValueOnce({ unreadCount: 2, nextCursor: null, items: [
        { id: "55555555-5555-4555-8555-555555555555", type: "ADMIN_DEPARTMENT_CHANGED",
          message: "Max changed their own primary department.", createdAt: "2026-11-30T08:00:00.000Z",
          readAt: "2026-11-30T09:00:00.000Z" }] });
    render(createElement(RootOrganizations, { platform: "web" }));
    fireEvent.click(await screen.findByRole("button", { name: "Manage" }));
    fireEvent.click(screen.getByRole("tab", { name: "Notices" }));
    expect(await screen.findByText("Ivy changed their own primary department.")).toBeTruthy();
    const loadMoreButton = screen.getByRole("button", { name: "Load older notices" });
    fireEvent.click(loadMoreButton);
    expect(await screen.findByText("Max changed their own primary department.")).toBeTruthy();
    expect(screen.getByText("Ivy changed their own primary department.")).toBeTruthy();
    expect(api.listNotifications).toHaveBeenNthCalledWith(2, "web", organization.id, { limit: 50, cursor: "cursor-page-2" });
    expect(screen.queryByRole("button", { name: "Load older notices" })).toBeNull();
  });
});
