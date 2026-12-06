// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RootOrganization } from "../src/shared/api-client";

const api = vi.hoisted(() => ({
  listRootOrganizations: vi.fn(),
  createRootOrganization: vi.fn(),
  listIamAdmins: vi.fn(),
  setIamAdminPermissions: vi.fn(),
  loadOrganizationAdministration: vi.fn(),
  setOrganizationApiScope: vi.fn(),
  listNotifications: vi.fn(),
  markAllNotificationsRead: vi.fn(),
  getSystemConsoleReport: vi.fn(),
  getSystemConsoleOrganization: vi.fn(),
}));
vi.mock("../src/shared/api-client", async () => ({ ...(await vi.importActual("../src/shared/api-client")), ...api }));
vi.mock("../src/organization/OrganizationAdminPage", () => ({
  OrganizationAdminPage: ({ organizationName }: { organizationName: string }) =>
    createElement("p", null, `Administration of ${organizationName}`),
}));

const { RootWorkspace } = await import("../src/root-workspace/RootWorkspace");
const { RootUnsavedProvider, useRootUnsavedChanges } = await import("../src/root-workspace/rootUnsaved");

const counts = { memberCount: 3, departmentCount: 2, pendingReviewCount: 1, unreadNoticeCount: 0, iamAdminCount: 1 };
const acme: RootOrganization = { id: "11111111-1111-4111-8111-111111111111", name: "Acme", status: "ACTIVE",
  createdAt: "2026-11-30T00:00:00.000Z", ...counts };
const harbor: RootOrganization = { id: "22222222-2222-4222-8222-222222222222", name: "Harbor Logistics", status: "ACTIVE",
  createdAt: "2026-11-30T00:00:00.000Z", ...counts };
const paused: RootOrganization = { id: "33333333-3333-4333-8333-333333333333", name: "Old Atlas", status: "SUSPENDED",
  createdAt: "2026-11-30T00:00:00.000Z", ...counts };
const inOneDay = () => new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

function renderWorkspace(path = "/root", sessionExpiresAt = inOneDay()) {
  window.history.replaceState(null, "", path);
  const onSignOut = vi.fn();
  const view = render(createElement(RootWorkspace, { platform: "web", sessionExpiresAt, onSignOut }));
  return { ...view, onSignOut };
}

beforeEach(() => {
  api.listRootOrganizations.mockResolvedValue([acme, harbor, paused]);
  api.loadOrganizationAdministration.mockReturnValue(new Promise(() => undefined));
  api.listIamAdmins.mockResolvedValue([]);
  api.listNotifications.mockResolvedValue({ items: [], unreadCount: 0, nextCursor: null });
  api.getSystemConsoleReport.mockResolvedValue({ report: "overview", generatedAt: "2026-12-01T00:00:00.000Z" });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("Root workspace shell", () => {
  it("lands on Organizations with organization screens disabled until one is chosen", async () => {
    renderWorkspace();
    expect(await screen.findByRole("heading", { name: "Organizations" })).toBeTruthy();
    expect(document.querySelectorAll("main#arden-main")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Notices" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("navigation", { name: "Root workspace" })).toBeTruthy();
    expect(screen.getByText("ROOT")).toBeTruthy();
    // The icon rail hides visible labels, so every destination keeps an explicit accessible name.
    const destinations = within(screen.getByRole("navigation", { name: "Root workspace" })).getAllByRole("button")
      .filter((button) => button.classList.contains("sidebar-nav-item"));
    expect(destinations.map((button) => button.getAttribute("aria-label"))).toEqual(["Library", "Reviews", "Contribute",
      "Ask Arden", "Notices", "Organization admins", "Administration", "All organizations", "Overview & reports", "Service health"]);
    expect(screen.queryByText(/System Console/)).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("installation");
  });

  it("explains the disabled organization pages and opens the switcher from the hint", async () => {
    renderWorkspace();
    await screen.findByRole("heading", { name: "Organizations" });
    const hint = document.getElementById("root-nav-hint")!;
    expect(hint.textContent).toContain("to use Library, Reviews, Organization admins");
    for (const name of ["Library", "Organization admins"]) {
      expect(screen.getByRole("button", { name }).getAttribute("aria-describedby")).toBe("root-nav-hint");
    }
    const choose = within(hint).getByRole("button", { name: "Choose an organization" });
    fireEvent.click(choose);
    // Cancelling returns focus to the hint button, not the switcher.
    fireEvent.keyDown(await screen.findByRole("dialog", { name: "Switch organization" }), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Switch organization" })).toBeNull());
    expect(document.activeElement).toBe(choose);
    fireEvent.click(choose);
    const palette = await screen.findByRole("dialog", { name: "Switch organization" });
    fireEvent.change(within(palette).getByRole("combobox"), { target: { value: "harb" } });
    fireEvent.keyDown(within(palette).getByRole("combobox"), { key: "Enter" });
    expect(await screen.findByText("Administration of Harbor Logistics")).toBeTruthy();
    expect(document.getElementById("root-nav-hint")).toBeNull();
    expect(screen.getByRole("button", { name: "Library" }).getAttribute("aria-describedby")).toBeNull();
  });

  it("switches organization from the Ctrl K palette, keeps the address, and returns focus on Escape", async () => {
    renderWorkspace();
    await screen.findByRole("heading", { name: "Organizations" });
    const trigger = screen.getByRole("button", { name: /Switch organization/ });
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const palette = await screen.findByRole("dialog", { name: "Switch organization" });
    fireEvent.change(within(palette).getByRole("combobox"), { target: { value: "harb" } });
    expect(within(palette).queryByText("Acme")).toBeNull();
    fireEvent.keyDown(within(palette).getByRole("combobox"), { key: "Enter" });
    expect(await screen.findByText("Administration of Harbor Logistics")).toBeTruthy();
    expect(window.location.pathname).toBe(`/root/organizations/${harbor.id}/administration`);
    expect(api.setOrganizationApiScope).toHaveBeenLastCalledWith("root");
    expect(screen.getByRole("status").textContent).toContain("Root in Harbor Logistics");
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    fireEvent.keyDown(await screen.findByRole("dialog", { name: "Switch organization" }), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });

  it("restores the screen from the address and from Back/Forward", async () => {
    renderWorkspace(`/root/organizations/${acme.id}/notices`);
    expect(await screen.findByRole("heading", { name: "Notices" })).toBeTruthy();
    window.history.pushState(null, "", "/root/reports");
    act(() => { window.dispatchEvent(new PopStateEvent("popstate")); });
    expect(await screen.findByRole("tablist", { name: "Reports" })).toBeTruthy();
    expect(within(screen.getByRole("tablist", { name: "Reports" })).getAllByRole("tab")).toHaveLength(8);
  });

  it("returns to Organizations with a notice when the saved organization cannot be opened (G13)", async () => {
    renderWorkspace(`/root/organizations/${paused.id}/library`);
    expect(await screen.findByText(/can't be opened right now/)).toBeTruthy();
    expect(window.location.pathname).toBe("/root");
  });

  it("restores the member scope when the workspace closes", async () => {
    const { unmount } = renderWorkspace(`/root/organizations/${acme.id}/administration`);
    await screen.findByText("Administration of Acme");
    unmount();
    expect(api.setOrganizationApiScope).toHaveBeenLastCalledWith("member");
  });

  it("warns five minutes before the session ends, with no way to extend it (G11, G14)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderWorkspace("/root", new Date(Date.now() + 6 * 60 * 1000).toISOString());
    expect(screen.queryByText(/Your session ends in 5 minutes/)).toBeNull();
    await act(async () => { vi.advanceTimersByTime(61 * 1000); });
    expect(screen.getByText("Your session ends in 5 minutes. Save your work.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /stay signed in|extend/i })).toBeNull();
  });

  it("shows only the larger-screen message below 768px (G8)", () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: query.includes("767"), media: query, addEventListener() {},
      removeEventListener() {} })) as unknown as typeof window.matchMedia;
    try {
      renderWorkspace();
      expect(screen.getByText("Use a larger screen for the Root workspace.")).toBeTruthy();
      expect(screen.queryByRole("navigation")).toBeNull();
    } finally { window.matchMedia = original; }
  });

  it("opens a newly created organization on its Administration page", async () => {
    const created: RootOrganization = { ...acme, id: "44444444-4444-4444-8444-444444444444", name: "New Co" };
    api.createRootOrganization.mockResolvedValue({ id: created.id, name: created.name });
    renderWorkspace();
    await screen.findByRole("heading", { name: "Organizations" });
    api.listRootOrganizations.mockResolvedValue([acme, harbor, paused, created]);
    fireEvent.click(screen.getAllByRole("button", { name: "Create organization" })[0]!);
    const dialog = screen.getByRole("dialog", { name: "Create organization" });
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "New Co" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(await screen.findByText("Administration of New Co")).toBeTruthy();
    expect(window.location.pathname).toBe(`/root/organizations/${created.id}/administration`);
  });

  it("guards unsaved IAM switches on sidebar and Back/Forward navigation within an organization", async () => {
    api.loadOrganizationAdministration.mockResolvedValue({ members: [], invitations: [], departments: [] });
    api.listIamAdmins.mockResolvedValue([{ membershipId: "55555555-5555-4555-8555-555555555555", fullName: "Ivy Tran",
      email: "ivy@example.test", permissions: ["MEMBERS"] }]);
    renderWorkspace(`/root/organizations/${acme.id}/iam`);
    fireEvent.click(await screen.findByRole("switch", { name: "Sharing configuration for Ivy Tran" }));
    fireEvent.click(screen.getByRole("button", { name: "Notices" }));
    expect(screen.getByRole("alertdialog", { name: "You have unsaved changes in Acme" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stay" }));
    expect(window.location.pathname).toBe(`/root/organizations/${acme.id}/iam`);
    window.history.pushState(null, "", "/root/reports");
    act(() => { window.dispatchEvent(new PopStateEvent("popstate")); });
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(window.location.pathname).toBe(`/root/organizations/${acme.id}/iam`);
    fireEvent.click(screen.getByRole("button", { name: "Discard and switch" }));
    expect(await screen.findByRole("tablist", { name: "Reports" })).toBeTruthy();
  });

  it("offers a retry instead of an empty list when organizations fail to load", async () => {
    api.listRootOrganizations.mockRejectedValueOnce(new Error("offline"));
    renderWorkspace();
    expect(await screen.findByText(/Couldn’t load organizations/)).toBeTruthy();
    expect(screen.queryByText("No organizations yet.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("listitem", { name: "Acme" })).toBeTruthy();
  });

  it("collapses the sidebar like the member shell and returns palette focus to the toggle", async () => {
    renderWorkspace();
    await screen.findByRole("heading", { name: "Organizations" });
    const toggle = screen.getByRole("button", { name: "Collapse navigation" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-label")).toBe("Expand navigation");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(document.getElementById("arden-primary-navigation")!.className).toContain("is-collapsed");
    // The hidden switcher card leaves the tab order; Ctrl K still opens the palette.
    expect(screen.getByRole("button", { name: /Switch organization/ }).getAttribute("tabindex")).toBe("-1");
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Switch organization" }), { key: "Escape" });
    expect(document.activeElement).toBe(toggle);
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Collapse navigation" })).toBe(toggle);
  });

  it("signs out through the system session from the member-style account menu", async () => {
    const { onSignOut } = renderWorkspace();
    await screen.findByRole("heading", { name: "Organizations" });
    fireEvent.click(screen.getByRole("button", { name: "Account menu" }));
    const menu = screen.getByRole("menu", { name: "Account" });
    expect(within(menu).getByText("Root · All organizations")).toBeTruthy();
    // Root has no member Settings, Archived or Trash.
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(2);
    expect(within(menu).getByRole("menuitem", { name: "Switch to light mode" })).toBeTruthy();
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Log out" }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it("routes maintenance-case notices directly to the Root maintenance case URL (RW-AC12)", async () => {
    const caseId = "66666666-6666-4666-8666-666666666666";
    api.listNotifications.mockResolvedValue({
      items: [{
        id: "77777777-7777-4777-8777-777777777777",
        type: "MAINTENANCE_CASE_UPDATED",
        message: "A maintenance case is waiting for review.",
        createdAt: "2026-12-01T00:00:00.000Z",
        readAt: null,
        target: { view: "maintenance-case", caseId },
      }],
      unreadCount: 1,
      nextCursor: null,
    });
    renderWorkspace(`/root/organizations/${acme.id}/notices`);
    fireEvent.click(await screen.findByRole("button", { name: /Open/i }));
    await waitFor(() => expect(window.location.pathname).toBe(`/root/organizations/${acme.id}/reviews/maintenance/${caseId}`));
  });
});

describe("Root workspace unsaved changes (G6, G10)", () => {
  function Harness({ onLeave }: { onLeave: () => void }) {
    const unsaved = useRootUnsavedChanges();
    return createElement("div", null,
      createElement("button", { type: "button", onClick: () => unsaved.setDirty("draft", true) }, "Edit"),
      createElement("button", { type: "button", onClick: () => unsaved.requestLeave(onLeave) }, "Leave"));
  }

  it("asks before leaving with unsaved changes and leaves only after Discard", () => {
    const onLeave = vi.fn();
    render(createElement(RootUnsavedProvider, { organizationName: "Acme" }, createElement(Harness, { onLeave })));
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    expect(onLeave).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    const dialog = screen.getByRole("alertdialog", { name: "You have unsaved changes in Acme" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Stay" }));
    expect(onLeave).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Discard and switch" }));
    expect(onLeave).toHaveBeenCalledTimes(2);
  });

  it("asks the browser to confirm closing the tab while changes are unsaved", () => {
    render(createElement(RootUnsavedProvider, { organizationName: "Acme" }, createElement(Harness, { onLeave: vi.fn() })));
    const clean = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dirty = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
  });
});
