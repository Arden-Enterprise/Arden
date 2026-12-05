// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArdenShell } from "../src/app/ArdenShell";
import * as apiClient from "../src/shared/api-client";
import * as privateApi from "../src/shared/private-workspace-api";

vi.mock("../src/shared/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/shared/api-client")>();
  return {
    ...actual,
    restoreSession: vi.fn(),
    apiRequest: vi.fn(),
  };
});

describe("ArdenShell Private sidebar", () => {
  it("uses the open note in Private and removes the composer from the Private root", async () => {
    const note = { id: "note-a", organizationId: "org-1", title: "Personal handover",
      currentVersion: { id: "version-a", version: 3 }, createdAt: "2026-11-24T00:00:00Z",
      updatedAt: "2026-11-24T00:00:00Z", body: "Return the badge Friday.", collectionId: null, favoritedAt: null };
    vi.spyOn(privateApi, "listPrivateNotes").mockResolvedValue({ items: [note], nextCursor: null });
    vi.spyOn(privateApi, "loadPrivateNote").mockResolvedValue(note);
    vi.spyOn(privateApi, "listPrivateCollections").mockResolvedValue([]);
    vi.spyOn(privateApi, "listPrivateTrash").mockResolvedValue([]);
    const ask = vi.spyOn(privateApi, "askPrivateNote").mockResolvedValue({
      status: "ANSWERED", answer: "Friday.", citations: [],
    });
    render(createElement(ArdenShell, { platform: "web" }));
    // A restored session with one organization opens it directly.
    await screen.findByRole("button", { name: /Workspace: Test Org/i });
    fireEvent.click(screen.getAllByRole("button", { name: "Workspace" })[0]);
    const privatePage = within(screen.getByRole("main", { name: "Private" }));
    fireEvent.click(await privatePage.findByRole("button", { name: /^Personal handover/ }));
    const privateRoot = await privatePage.findByRole("button", { name: "Workspace", exact: true });
    const noteEditor = within(privatePage.getByRole("region", { name: "Private note editor" }));
    fireEvent.click(await noteEditor.findByRole("button", { name: "Ask Arden", exact: true }, { timeout: 4000 }));
    const ready = screen.getByRole("complementary", { name: "Ask Arden" });
    expect(within(ready).getByText("Personal handover")).toBeTruthy();
    fireEvent.change(within(ready).getByRole("textbox", { name: "Ask Arden" }), { target: { value: "When?" } });
    fireEvent.click(within(ready).getByRole("button", { name: "Send message" }));
    expect(await screen.findByText("Friday.")).toBeTruthy();
    expect(ask).toHaveBeenCalledWith("web", "org-1", "note-a", 3, "When?", expect.any(String));
    fireEvent.click(privateRoot);
    const root = screen.getByRole("complementary", { name: "Ask Arden" });
    expect(within(root).queryByRole("textbox")).toBeNull();
    expect(within(root).queryByText("Friday.")).toBeNull();
  });
});

describe("System Admin feedback analytics", () => {
  it("never offers System Admin analytics from a member session, even one without an organization", async () => {
    // Decision 0010 (2026-11-27): Private Notes feedback analytics live in the isolated System Console.
    vi.mocked(apiClient.restoreSession).mockResolvedValue({
      actor: { id: "sys-1", email: "system@example.test" },
      account: { passwordSetupRequired: false }, memberships: [],
    });
    window.history.replaceState(null, "", "/workspaces");
    render(createElement(ArdenShell, { platform: "web" }));
    await screen.findByRole("heading", { name: "Account setup complete" });
    expect(screen.queryByRole("button", { name: "Private AI feedback" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Tổng quan" })).toBeNull();
  });
});

vi.mock("../src/organization/OrganizationAdminPage", async () => {
  const { createElement: element } = await import("react");
  return {
    OrganizationAdminPage: ({ onSendingInvitationsChange, onDirtyChange }: {
      onSendingInvitationsChange: (sending: boolean) => void;
      onDirtyChange: (dirty: boolean) => void;
    }) =>
      element("main", null,
        element("p", null, "Batch in progress"),
        element("button", { onClick: () => onDirtyChange(true) }, "Mark unsaved"),
        element("button", { onClick: () => onSendingInvitationsChange(true) }, "Start batch"),
        element("button", { onClick: () => onSendingInvitationsChange(false) }, "Finish batch")),
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
  window.localStorage.clear();
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) { this.open = true; },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: function (this: HTMLDialogElement) { this.open = false; },
  });
  vi.mocked(apiClient.restoreSession).mockResolvedValue({
    actor: { id: "user-1", email: "admin@example.com", fullName: "Admin" },
    account: { passwordSetupRequired: false },
    memberships: [{ organization: { id: "org-1", name: "Test Org" }, status: "active", departmentId: "dept-1", roleCodes: ["ORG_ADMIN"], canUsePrivateWorkspace: true }],
  });
  vi.mocked(apiClient.apiRequest).mockResolvedValue({ items: [], nextCursor: null });
  vi.spyOn(apiClient, "listKnowledgeDrafts").mockResolvedValue([]);
  vi.spyOn(apiClient, "listKnowledgeSubmissions").mockResolvedValue([]);
  vi.spyOn(apiClient, "listPublishedKnowledge").mockResolvedValue([]);
  vi.spyOn(apiClient, "listKnowledgeReviewBoard").mockResolvedValue({ items: [], decided: [] });
  vi.spyOn(apiClient, "loadKnowledgeOptions").mockResolvedValue({ departments: [], audiences: [] });
  vi.spyOn(apiClient, "loadKnowledgeCatalog").mockResolvedValue({ canManage: false, collections: [] });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("scrollTo", vi.fn());
  Object.defineProperty(document, "fonts", { configurable: true, value: { ready: Promise.resolve() } });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  Reflect.deleteProperty(document, "fonts");
  vi.unstubAllGlobals();
});

describe("ArdenShell invitation batch navigation", () => {
  it.each([
    { departmentId: "dept-1", departmentName: "Engineering", expected: "Engineering" },
    { departmentId: "dept-1", departmentName: null, expected: "Department unavailable" },
    { departmentId: "dept-1", departmentName: "  ", expected: "Department unavailable" },
    { departmentId: null, departmentName: null, expected: "Not assigned" },
  ])("shows the actual role and department state in Settings: $expected", async ({ departmentId, departmentName, expected }) => {
    vi.mocked(apiClient.restoreSession).mockResolvedValue({
      actor: { id: "user-1", email: "member@example.test", fullName: "Synthetic Member" },
      account: { passwordSetupRequired: false },
      memberships: [{ organization: { id: "org-1", name: "Test Org" }, status: "active",
        departmentId, departmentName, roleCodes: ["ENGINEER"], roleNames: ["Software Engineer"],
        canUsePrivateWorkspace: false, canReview: false }],
    });
    render(createElement(ArdenShell, { platform: "web" }));
    fireEvent.click(await screen.findByRole("button", { name: "Account menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Settings" }));
    const settings = within(screen.getByRole("dialog", { name: "Settings" }));
    expect(settings.getByText("Software Engineer")).toBeTruthy();
    expect(settings.getByText(expected)).toBeTruthy();
    expect(settings.queryByText("Member", { exact: true })).toBeNull();
  });

  it("preserves an unsaved shared draft until workspace switching is confirmed", async () => {
    vi.spyOn(apiClient, "loadKnowledgeDraft").mockResolvedValue({
      id: "draft", organizationId: "org-1", title: "Draft", body: "Saved content", classification: "INTERNAL", status: "ACTIVE",
      responsibleDepartmentId: "dept", hasPendingSubmission: false, targetScopeType: null,
      currentVersion: { id: "version", version: 1, mimeType: "text/plain", contentHash: "hash" },
      createdAt: "2026-11-24T00:00:00Z", updatedAt: "2026-11-24T00:00:00Z",
    });
    window.history.replaceState(null, "", "/publishing/drafts/draft");
    render(createElement(ArdenShell, { platform: "web" }));
    // A restored session with one organization opens it directly.
    await screen.findByRole("button", { name: /Workspace: Test Org/i });
    const title = await screen.findByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "Unsaved shared draft" } });
    const workspaceButton = screen.getByRole("button", { name: /Workspace: Test Org.*Switch or create workspace/i });
    fireEvent.click(workspaceButton);
    expect(screen.getByRole("heading", { name: "Discard changes?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep working" }));
    expect((screen.getByRole("textbox", { name: "Title" }) as HTMLInputElement).value).toBe("Unsaved shared draft");
    fireEvent.click(workspaceButton);
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(screen.getByRole("heading", { name: "Choose your workspace" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Test Org/i }));
    fireEvent.click(screen.getByRole("button", { name: /Workspace: Test Org.*Switch or create workspace/i }));
    expect(screen.queryByRole("heading", { name: "Discard changes?" })).toBeNull();
  });

  it("lets a member with one workspace reopen the selector, which offers no organization creation (decision 0041)", async () => {
    window.history.replaceState(null, "", "/workspaces");
    render(createElement(ArdenShell, { platform: "web" }));
    expect(await screen.findByRole("heading", { name: "Choose your workspace" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Create another organization/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Test Org/i }));
    const workspaceButton = await screen.findByRole("button", { name: /Workspace: Test Org.*Switch or create workspace/i });
    expect((workspaceButton as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(workspaceButton);
    expect(screen.getByRole("heading", { name: "Choose your workspace" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Create another organization/i })).toBeNull();
  });

  it("keeps the administrator on the result page until sending finishes", async () => {
    render(createElement(ArdenShell, { platform: "web" }));
    // A restored session with one organization opens it directly.
    await screen.findByRole("button", { name: /Workspace: Test Org/i });
    fireEvent.click(await screen.findByRole("button", { name: "Administration" }));
    expect(screen.getByText("Batch in progress")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start batch" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Workspace" })[0]);
    expect(screen.getByText("Batch in progress")).toBeTruthy();
    const unloadWhileSending = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unloadWhileSending);
    expect(unloadWhileSending.defaultPrevented).toBe(true);
    fireEvent.click(document.querySelector(".sidebar-member") as HTMLButtonElement);
    fireEvent.click(screen.getByRole("menuitem", { name: "Log out" }));
    expect(screen.getByText("Batch in progress")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Finish batch" }));
    const unloadAfterSending = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unloadAfterSending);
    expect(unloadAfterSending.defaultPrevented).toBe(false);
    fireEvent.click(screen.getAllByRole("button", { name: "Workspace" })[0]);
    await waitFor(() => expect(screen.queryByText("Batch in progress")).toBeNull());
  });

  it("asks before leaving unsaved organization edits for the workspace chooser", async () => {
    render(createElement(ArdenShell, { platform: "web" }));
    // A restored session with one organization opens it directly.
    await screen.findByRole("button", { name: /Workspace: Test Org/i });
    fireEvent.click(screen.getByRole("button", { name: "Administration" }));
    fireEvent.click(screen.getByRole("button", { name: "Mark unsaved" }));
    const workspaceButton = screen.getByRole("button", { name: /Workspace: Test Org.*Switch or create workspace/i });
    fireEvent.click(workspaceButton);
    expect(screen.getByRole("heading", { name: "Discard changes?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep working" }));
    expect(screen.getByText("Batch in progress")).toBeTruthy();
    fireEvent.click(workspaceButton);
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(screen.getByRole("heading", { name: "Choose your workspace" })).toBeTruthy();
  });
});
