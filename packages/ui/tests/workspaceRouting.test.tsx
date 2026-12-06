// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement, StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArdenShell } from "../src/app/ArdenShell";
import { allowedRoute, parseWorkspacePath, rememberReturnPath, routeForView, takeReturnPath, workspacePath } from "../src/app/workspaceRoute";
import * as apiClient from "../src/shared/api-client";
import * as privateApi from "../src/shared/private-workspace-api";
import * as directShareApi from "../src/shared/direct-share-api";
import { installTestDialogs } from "./dialogTestSupport";

vi.mock("../src/shared/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/shared/api-client")>();
  return { ...actual, restoreSession: vi.fn(), apiRequest: vi.fn() };
});

vi.mock("../src/knowledge/ArdenRichTextEditor", () => import("./richEditorStub"));

describe("workspace routes", () => {
  it("round-trips every workspace screen through its path", () => {
    const paths = ["/", "/knowledge-base", "/knowledge-base/version-1", "/publishing", "/publishing/submissions", "/publishing/new", "/documents/version-1", "/publishing/drafts/draft-1", "/reports/case-1",
      "/reviews", "/reviews/submission-1", "/reviews/maintenance", "/reviews/maintenance/case-1",
      "/ask", "/ask/chat-1", "/workspace", "/workspace/pdfs", "/workspace/pdfs/file-1", "/workspace/notes/note-1",
      "/workspace/shared?group=department", "/workspace/shared?group=people",
      "/workspace/folders/c-1", "/workspace/trash", "/workspace/archive", "/workspace/shared", "/workspace/shared/version-1", "/reports",
      "/admin"];
    for (const path of paths) expect(workspacePath(parseWorkspacePath(path)!)).toBe(path);
    expect(workspacePath(parseWorkspacePath("/master-list")!)).toBe("/knowledge-base");
    expect(workspacePath(parseWorkspacePath("/master-list/version-1")!)).toBe("/knowledge-base/version-1");
    expect(parseWorkspacePath("/ask/")).toEqual({ view: "ask-arden", conversationId: null });
  });

  it("rejects addresses that are not workspace screens", () => {
    for (const path of ["/invite/abc", "/reset-password", "/documents", "/documents/a/b", "/knowledge-base/a/b", "/master-list/a/b", "/new/x", "/admin/x",
      "/private/notes", "/private/other", "/reviews/maintenance/a/b", "/documents/a%2Fb", "/unknown"]) {
      expect(parseWorkspacePath(path)).toBeNull();
    }
  });

  it("describes the shown screen from what each feature reports", () => {
    const features = {
      knowledge: { home: { kind: "draft" as const, id: "draft-1" }, reviews: { kind: "maintenance-case" as const, caseId: "case-1" } },
      conversationId: "chat-1", private: { kind: "trash" as const },
    };
    expect(workspacePath(routeForView("knowledge", features))).toBe("/publishing/drafts/draft-1");
    expect(workspacePath(routeForView("review-queue", features))).toBe("/reviews/maintenance/case-1");
    expect(workspacePath(routeForView("ask-arden", features))).toBe("/ask/chat-1");
    expect(workspacePath(routeForView("personal-workspace", features))).toBe("/workspace/trash");
  });

  it("falls back to Home for a screen the member cannot open", () => {
    const member = { admin: false, privateNotes: false, reviews: false };
    expect(allowedRoute({ view: "organization-access" }, member)).toEqual({ view: "knowledge", at: { kind: "home" } });
    expect(allowedRoute({ view: "personal-workspace", at: { kind: "root" } }, member)).toEqual({ view: "knowledge", at: { kind: "home" } });
    expect(allowedRoute({ view: "ask-arden", conversationId: null }, member)).toEqual({ view: "ask-arden", conversationId: null });
    // Reviews only for Organization Admins and members with an active reviewer grant.
    expect(allowedRoute({ view: "review-queue", at: { kind: "reviews" } }, member)).toEqual({ view: "knowledge", at: { kind: "home" } });
    expect(allowedRoute({ view: "review-queue", at: { kind: "maintenance" } }, { ...member, reviews: true }))
      .toEqual({ view: "review-queue", at: { kind: "maintenance" } });
  });

  it("keeps only a workspace address across a sign-in redirect, once", () => {
    rememberReturnPath("/reset-password");
    expect(takeReturnPath()).toBeNull();
    rememberReturnPath("/drafts/draft-1");
    expect(takeReturnPath()).toBe("/publishing/drafts/draft-1");
    expect(takeReturnPath()).toBeNull();
    rememberReturnPath("/master-list");
    expect(takeReturnPath()).toBe("/knowledge-base");
    rememberReturnPath("/master-list/version-1");
    expect(takeReturnPath()).toBe("/knowledge-base/version-1");
  });
});

function membership(roleCodes: string[]) {
  return { organization: { id: "org-1", name: "Test Org" }, status: "active", departmentId: "dept-1", roleCodes, canUsePrivateWorkspace: true };
}

function visibleSlot() {
  if (!document.querySelector<HTMLElement>(".workspace-feature-slot")?.hidden) return "ask";
  if (!document.querySelector<HTMLElement>(".knowledge-feature-slot")?.hidden) return "knowledge";
  return "other";
}

async function enterWorkspace(platform: "web" | "desktop" = "web") {
  render(createElement(ArdenShell, { platform }));
  // A restored session with one organization opens it directly.
  await screen.findByRole("button", { name: /Workspace: Test Org/i });
}

function privateNote(id: string, title: string) {
  return { id, organizationId: "org-1", title, currentVersion: { id: `${id}-v`, version: 1 }, createdAt: "2026-11-24T00:00:00Z",
    updatedAt: "2026-11-24T00:00:00Z", body: `${title} body`, collectionId: null, favoritedAt: null };
}

const organizationPublication: apiClient.PublishedKnowledge = {
  id: "organization-policy", draftId: "policy", title: "Annual leave policy", classification: "INTERNAL",
  responsibleDepartmentId: "hr", responsibleDepartmentName: "People Operations",
  targetReaders: { mode: "ORGANIZATION", departmentId: null }, body: "Annual leave policy body.",
  mimeType: "text/plain", contentHash: "hash", publishedAt: "2026-11-24T00:00:00Z", validFrom: "2026-11-24T00:00:00Z",
  validUntil: null,
};
const departmentPublication: apiClient.PublishedKnowledge = {
  ...organizationPublication, id: "restricted-policy", draftId: "restricted", title: "Department-only leave appendix",
  targetReaders: { mode: "DEPARTMENT", departmentId: "dept-1" },
};

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
  window.sessionStorage.clear();
  window.localStorage.clear();
  vi.mocked(apiClient.restoreSession).mockResolvedValue({
    actor: { id: "user-1", email: "admin@example.com", fullName: "Admin" },
    account: { passwordSetupRequired: false },
    memberships: [membership(["ORG_ADMIN"])],
  } as unknown as apiClient.CurrentSession);
  vi.mocked(apiClient.apiRequest).mockResolvedValue({ items: [], nextCursor: null });
  vi.spyOn(apiClient, "listKnowledgeDrafts").mockResolvedValue([]);
  vi.spyOn(apiClient, "listUploadedPdfs").mockResolvedValue([]);
  vi.spyOn(apiClient, "listKnowledgeSubmissions").mockResolvedValue([]);
  vi.spyOn(apiClient, "listPublishedKnowledge").mockResolvedValue([]);
  vi.spyOn(apiClient, "listKnowledgeReviewBoard").mockResolvedValue({ items: [], decided: [] });
  vi.spyOn(apiClient, "loadKnowledgeOptions").mockResolvedValue({ departments: [], audiences: [] });
  vi.spyOn(apiClient, "loadKnowledgeCatalog").mockResolvedValue({ canManage: false, collections: [] });
  const notes = [privateNote("note-a", "Note A"), privateNote("note-b", "Note B")];
  vi.spyOn(privateApi, "listPrivateNotes").mockResolvedValue({ items: notes, nextCursor: null });
  vi.spyOn(privateApi, "loadPrivateNote").mockImplementation(async (_platform, _org, id) => notes.find((note) => note.id === id)!);
  vi.spyOn(privateApi, "listPrivateCollections").mockResolvedValue([]);
  vi.spyOn(privateApi, "listPrivateTrash").mockResolvedValue([]);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("scrollTo", vi.fn());
  Object.defineProperty(document, "fonts", { configurable: true, value: { ready: Promise.resolve() } });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("ArdenShell browser history", () => {
  it("leaves Home immediately while a Shared publication opens from the tree", async () => {
    vi.mocked(apiClient.listPublishedKnowledge).mockImplementation(async (_platform, _org, scope) =>
      scope === "SHARED" ? [departmentPublication] : []);
    let finish!: (publication: apiClient.PublishedKnowledge) => void;
    const detail = new Promise<apiClient.PublishedKnowledge>(resolve => { finish = resolve; });
    const load = vi.spyOn(apiClient, "loadPublishedKnowledge").mockReturnValue(detail);
    window.history.replaceState(null, "", "/workspace/notes/note-a");
    await enterWorkspace();
    await screen.findByDisplayValue("Note A");
    const nav = within(screen.getByRole("navigation", { name: "Workspace" }));
    fireEvent.click(nav.getByRole("button", { name: "Home" }));
    await screen.findByRole("heading", { name: "Home" });

    fireEvent.click(await within(screen.getByRole("region", { name: "Shared items" }))
      .findByRole("button", { name: departmentPublication.title }));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("heading", { name: "Home" })).toBeNull();
    expect(screen.getByText("Opening shared document…")).toBeTruthy();
    await waitFor(() => expect(window.location.pathname).toBe("/workspace/shared/restricted-policy"));

    finish(departmentPublication);
    await screen.findByRole("heading", { name: departmentPublication.title });
    window.history.back();
    await screen.findByRole("heading", { name: "Home" });
    window.history.back();
    await screen.findByDisplayValue("Note A");
  });

  it("cancels a pending Shared publication when Back returns to the Private note", async () => {
    vi.mocked(apiClient.listPublishedKnowledge).mockImplementation(async (_platform, _org, scope) =>
      scope === "SHARED" ? [departmentPublication] : []);
    let finish!: (publication: apiClient.PublishedKnowledge) => void;
    const detail = new Promise<apiClient.PublishedKnowledge>(resolve => { finish = resolve; });
    const load = vi.spyOn(apiClient, "loadPublishedKnowledge").mockReturnValue(detail);
    window.history.replaceState(null, "", "/workspace/notes/note-a");
    await enterWorkspace();
    await screen.findByDisplayValue("Note A");

    fireEvent.click(await within(screen.getByRole("region", { name: "Shared items" }))
      .findByRole("button", { name: departmentPublication.title }));
    await screen.findByText("Opening shared document…");
    await waitFor(() => expect(window.location.pathname).toBe("/workspace/shared/restricted-policy"));
    const signal = load.mock.calls[0]?.[3];
    window.history.back();
    await screen.findByDisplayValue("Note A");
    expect(screen.queryByRole("heading", { name: "Home" })).toBeNull();
    expect(signal?.aborted).toBe(true);
    finish(departmentPublication);
    await detail;
    expect(window.location.pathname).toBe("/workspace/notes/note-a");
    expect(screen.queryByRole("heading", { name: departmentPublication.title })).toBeNull();
  });

  it("reloads a Shared publication and returns to the workspace branch in Strict Mode", async () => {
    vi.spyOn(apiClient, "loadPublishedKnowledge").mockResolvedValue(departmentPublication);
    window.history.replaceState(null, "", "/workspace/shared/restricted-policy");
    render(createElement(StrictMode, null, createElement(ArdenShell, { platform: "web" })));
    await screen.findByRole("heading", { name: departmentPublication.title });
    expect(window.location.pathname).toBe("/workspace/shared/restricted-policy");
    fireEvent.click(within(screen.getByRole("main")).getByRole("button", { name: "Shared" }));
    await waitFor(() => expect(window.location.pathname).toBe("/workspace/shared"));
  });

  it("opens both kinds of shares directly from the Workspace tree", async () => {
    const published = { ...departmentPublication, responsibleDepartmentId: "dept-1", responsibleDepartmentName: "Engineering" };
    const selected = { ...departmentPublication, id: "selected-policy", title: "Selected member guide",
      targetReaders: { mode: "SELECTED_MEMBERS" as const, departmentId: null } };
    const otherDepartment = { ...published, id: "finance-policy", title: "Finance guide",
      targetReaders: { mode: "DEPARTMENT" as const, departmentId: "finance" } };
    const direct = { id: "direct-note", kind: "note" as const, title: "Workshop notes", ownerName: "Maya Chen",
      sharedAt: "2026-11-26T00:00:00Z", updatedAt: "2026-11-26T00:00:00Z", reviewed: false as const };
    vi.mocked(apiClient.listPublishedKnowledge).mockImplementation(async (_platform, _org, scope) =>
      scope === "SHARED" ? [published, selected, otherDepartment] : [organizationPublication]);
    const getPublished = vi.spyOn(apiClient, "loadPublishedKnowledge").mockResolvedValue(published);
    const listDirect = vi.spyOn(directShareApi, "listSharedWithMe").mockResolvedValue([direct]);
    const getDirect = vi.spyOn(directShareApi, "loadSharedItem").mockResolvedValue({ ...direct, body: "Workshop handover.", version: 1 });
    try {
      await enterWorkspace();
      const branch = within(screen.getByRole("region", { name: "Shared items" }));
      const department = await branch.findByRole("button", { name: published.title });
      expect(department.dataset.tooltip).toBe("Shared in your department");
      expect(branch.getByRole("button", { name: selected.title }).dataset.tooltip).toBeUndefined();
      expect(branch.getByRole("button", { name: otherDepartment.title }).dataset.tooltip).toBeUndefined();
      expect(branch.queryByText(organizationPublication.title)).toBeNull();
      expect(branch.queryByRole("button", { name: "Shared with me" })).toBeNull();
      fireEvent.click(department);
      await screen.findByRole("heading", { name: published.title });
      await waitFor(() => expect(window.location.pathname).toBe("/workspace/shared/restricted-policy"));
      expect(getPublished).toHaveBeenCalledWith("web", "org-1", published.id, expect.any(AbortSignal));
      const directShare = branch.getByRole("button", { name: direct.title });
      expect(directShare.dataset.tooltip).toBe("Shared by Maya Chen");
      expect(branch.queryByText("Shared by Maya Chen")).toBeNull();
      fireEvent.click(directShare);
      await screen.findByText("Workshop handover.");
      await waitFor(() => expect(window.location.pathname).toBe("/shared/direct-note"));
      expect(getDirect).toHaveBeenCalledWith("web", "org-1", direct.id, expect.any(AbortSignal));
      fireEvent.click(screen.getByRole("button", { name: "Back to Shared" }));
      await waitFor(() => expect(window.location.pathname).toBe("/workspace/shared"));
    } finally {
      listDirect.mockRestore();
      getDirect.mockRestore();
    }
  });

  it("rejects an Organization publication linked under Shared with me", async () => {
    const load = vi.spyOn(apiClient, "loadPublishedKnowledge").mockResolvedValue(organizationPublication);
    window.history.replaceState(null, "", "/workspace/shared/organization-policy");
    await enterWorkspace();
    await screen.findByText("This document is unavailable in Shared with me.");
    expect(screen.queryByRole("heading", { name: organizationPublication.title })).toBeNull();
    expect(load).toHaveBeenCalledWith("web", "org-1", organizationPublication.id, expect.any(AbortSignal));
    await waitFor(() => expect(window.location.pathname).toBe("/workspace/shared"));
  });

  it("switches Workspace inventories and combines Share type and Format with search", async () => {
    const selected = { ...departmentPublication, id: "selected-policy", title: "Release guide",
      targetReaders: { mode: "SELECTED_MEMBERS" as const, departmentId: null } };
    vi.mocked(apiClient.listPublishedKnowledge).mockImplementation(async (_platform, _org, scope) =>
      scope === "SHARED" ? [departmentPublication, selected] : [organizationPublication]);
    const share = { id: "direct-pdf", kind: "pdf" as const, title: "Release checklist", ownerName: "Maya Chen",
      sharedAt: "2026-11-27T00:00:00Z", updatedAt: "2026-11-27T00:00:00Z", reviewed: false as const };
    const direct = vi.spyOn(directShareApi, "listSharedWithMe").mockResolvedValue([share, {
      ...share, id: "other-pdf", title: "Travel checklist", ownerName: "Other person",
    }]);
    try {
      await enterWorkspace();
      fireEvent.click(within(screen.getByRole("navigation", { name: "Workspace" })).getByRole("button", { name: "Workspace" }));
      const privateView = within(await screen.findByRole("main"));
      const privateTable = within(await privateView.findByRole("table", { name: "Private items" }));
      expect(privateTable.getByRole("columnheader", { name: "Date added" })).toBeTruthy();
      expect(privateTable.getByRole("button", { name: "Note A Note" })).toBeTruthy();
      expect(privateView.queryByText(share.title)).toBeNull();
      fireEvent.click(privateView.getByRole("button", { name: "Shared" }));
      const sharedView = within(await screen.findByRole("main"));
      const list = () => within(sharedView.getByRole("table", { name: "Shared items" }));
      expect(await sharedView.findByRole("button", { name: "Read Release guide" })).toBeTruthy();
      expect(list().getByRole("columnheader", { name: "Shared / published" })).toBeTruthy();
      expect(list().getByRole("button", { name: `Read ${departmentPublication.title}` })).toBeTruthy();
      expect(list().queryByText(organizationPublication.title)).toBeNull();
      expect(list().queryByText("Note A")).toBeNull();
      fireEvent.change(sharedView.getByRole("searchbox", { name: "Search Shared" }), { target: { value: "release" } });
      fireEvent.click(sharedView.getByRole("button", { name: /^Filters/ }));
      fireEvent.change(sharedView.getByRole("combobox", { name: "Format" }), { target: { value: "PDF" } });
      fireEvent.change(sharedView.getByRole("combobox", { name: "Share type" }), { target: { value: "direct" } });
      expect(list().getAllByRole("row")).toHaveLength(2);
      expect(list().getByRole("button", { name: "Open Release checklist" })).toBeTruthy();
      fireEvent.click(sharedView.getByRole("button", { name: "Clear filters" }));
      expect(list().getByRole("button", { name: "Read Release guide" })).toBeTruthy();
      expect(list().queryByRole("button", { name: "Open Travel checklist" })).toBeNull();
      fireEvent.click(sharedView.getByRole("button", { name: "Private" }));
      expect(await screen.findByRole("searchbox", { name: "Search Private" })).toBeTruthy();
    } finally {
      direct.mockRestore();
    }
  });

  it("caps the Shared tree across both groups and opens the paged list", async () => {
    vi.mocked(apiClient.listPublishedKnowledge).mockImplementation(async (_platform, _org, scope) =>
      scope === "SHARED" ? [departmentPublication] : [organizationPublication]);
    vi.spyOn(apiClient, "loadPublishedKnowledge").mockResolvedValue(departmentPublication);
    const list = vi.spyOn(directShareApi, "listSharedWithMe").mockResolvedValue(
      Array.from({ length: 11 }, (_, index) => ({
        id: `shared-${index}`, kind: "note", title: `Shared note ${index}`, ownerName: "Maya Chen",
        sharedAt: "2026-11-26T00:00:00Z", updatedAt: "2026-11-26T00:00:00Z", reviewed: false,
      })));
    try {
      await enterWorkspace();
      const branch = within(screen.getByRole("region", { name: "Shared items" }));
      const viewAll = await branch.findByRole("button", { name: "View all" });
      expect(branch.getByRole("button", { name: "Department" })).toBeTruthy();
      expect(branch.getAllByRole("button", { name: /^Shared note/ })).toHaveLength(9);
      fireEvent.click(viewAll);
      const visible = () => within(screen.getByRole("table", { name: "Shared items" })).getAllByRole("row").slice(1);
      await screen.findByRole("heading", { name: "Shared" });
      expect(visible()).toHaveLength(10);
      fireEvent.click(within(screen.getByRole("navigation", { name: "Shared items pages" })).getByRole("button", { name: "Next page" }));
      expect(visible()).toHaveLength(2);
      const publishedRow = { name: `Read ${departmentPublication.title}` };
      fireEvent.click(within(screen.getByRole("main")).getByRole("button", publishedRow));
      await screen.findByRole("heading", { name: departmentPublication.title });
      fireEvent.click(within(screen.getByRole("main")).getByRole("button", { name: "Shared" }));
      const opener = await within(screen.getByRole("main")).findByRole("button", publishedRow);
      expect(visible()).toHaveLength(2);
      expect(opener).toBe(document.activeElement);
      fireEvent.click(branch.getByRole("button", { name: "Department" }));
      await waitFor(() => expect(window.location.search).toBe("?group=department"));
      expect(visible()).toHaveLength(1);
    } finally {
      list.mockRestore();
    }
  });

  it("opens migrated PDFs through the same workspace tree and keeps older bookmarks working", async () => {
    const restoreDialogs = installTestDialogs();
    const createdAt = "2026-11-24T00:00:00Z";
    const nested = { ...privateNote("nested", "Nested note"), collectionId: "folder" };
    const workspacePdf = { ...privateNote("workspace-pdf", "Workspace file"), kind: "pdf" as const, collectionId: "folder", favoritedAt: createdAt };
    const originals = Array.from({ length: 12 }, (_, i) => ({
      ...privateNote(`file-${i + 1}`, `Original ${i + 1}`), kind: "pdf" as const,
    }));
    const items = [nested, workspacePdf, ...originals];
    vi.mocked(privateApi.listPrivateNotes).mockResolvedValue({ items, nextCursor: null });
    vi.mocked(privateApi.loadPrivateNote).mockImplementation(async (_platform, _org, id) => items.find(item => item.id === id)!);
    vi.mocked(privateApi.listPrivateCollections).mockResolvedValue([
      { id: "folder", title: "Onboarding", parentId: null, favoritedAt: null, createdAt, updatedAt: createdAt },
    ]);
    try {
      await enterWorkspace();
      const nav = within(screen.getByRole("navigation", { name: "Workspace" }));
      fireEvent.click(nav.getByRole("button", { name: "Workspace" }));
      const workspace = within(await screen.findByRole("main"));
      expect(await workspace.findByRole("button", { name: /^Original 1 PDF$/ })).toBeTruthy();
      expect(workspace.queryByRole("button", { name: /^Workspace file/ })).toBeNull();
      expect(nav.getByRole("button", { name: "Publishing" }).querySelector("svg text")?.textContent).toBe("\uf9f7");
      expect(nav.queryByRole("group", { name: "Uploaded PDFs" })).toBeNull();

      fireEvent.click(nav.getByRole("button", { name: "View all" }));
      const overflow = within(await screen.findByRole("dialog", { name: "Workspace items" }));
      fireEvent.change(overflow.getByRole("searchbox"), { target: { value: "original 12" } });
      expect(overflow.queryByRole("button", { name: "Original 1" })).toBeNull();
      fireEvent.click(overflow.getByRole("button", { name: "Original 12" }));
      await workspace.findByRole("heading", { name: "Original 12" });
      await waitFor(() => expect(window.location.pathname).toBe("/workspace/notes/file-12"));
      window.history.back();
      await waitFor(() => expect(window.location.pathname).toBe("/workspace"));

      const search = await workspace.findByRole("searchbox", { name: "Search Private" });
      fireEvent.change(search, { target: { value: "onboarding" } });
      expect(workspace.getByRole("button", { name: /^Nested note/ }).textContent).toContain("Note");
      expect(workspace.getByRole("button", { name: /^Workspace file/ }).textContent).toContain("PDF");
      fireEvent.change(search, { target: { value: "" } });
      fireEvent.click(workspace.getByRole("button", { name: /^Filters/ }));
      fireEvent.change(workspace.getByRole("combobox", { name: "Format" }), { target: { value: "PDF" } });
      const itemsList = () => within(workspace.getByRole("table", { name: "Private items" }));
      const rows = () => itemsList().getAllByRole("row").slice(1);
      expect(rows()).toHaveLength(10);
      fireEvent.click(within(workspace.getByRole("navigation", { name: "Private items pages" })).getByRole("button", { name: "Next page" }));
      expect(rows()).toHaveLength(3);
      expect(itemsList().getByRole("button", { name: "Original 12 PDF" })).toBeTruthy();
      fireEvent.change(search, { target: { value: "original 2" } });
      expect(rows()).toHaveLength(1);
      expect(itemsList().getByRole("button", { name: "Original 2 PDF" })).toBeTruthy();
      fireEvent.change(search, { target: { value: "" } });
      fireEvent.change(workspace.getByRole("combobox", { name: "Folder" }), { target: { value: "folder" } });
      fireEvent.change(workspace.getByRole("combobox", { name: "Favorites" }), { target: { value: "yes" } });
      expect(rows()).toHaveLength(1);
      expect(itemsList().getByRole("button", { name: "Workspace file PDF" })).toBeTruthy();

      window.history.pushState(null, "", "/workspace/pdfs/file-12");
      window.dispatchEvent(new PopStateEvent("popstate"));
      await workspace.findByRole("heading", { name: "Original 12" });
      await waitFor(() => expect(window.location.pathname).toBe("/workspace/notes/file-12"));
      expect(apiClient.listUploadedPdfs).not.toHaveBeenCalled();
    } finally {
      cleanup();
      restoreDialogs();
    }
  });

  it("searches and pages Publishing registers as the user types or chooses a status", async () => {
    const date = "2026-11-24T00:00:00Z";
    const drafts: apiClient.KnowledgeDraftSummary[] = Array.from({ length: 12 }, (_, index) => ({
      id: `draft-${index}`, title: `Draft ${index + 1}`, organizationId: "org-1", classification: "INTERNAL",
      responsibleDepartmentId: "dept-1", targetScopeType: null, versionId: `version-${index}`, mimeType: "text/plain",
      contentHash: "hash", currentVersion: 1, hasPendingSubmission: false, createdAt: date, updatedAt: date,
    }));
    const submissions: apiClient.KnowledgeSubmission[] = Array.from({ length: 12 }, (_, index) => ({
      id: `submission-${index}`, title: `Submission ${index + 1}`, draftId: `submitted-${index}`,
      snapshotVersionId: `snapshot-${index}`, classification: "INTERNAL", responsibleDepartmentId: "dept-1",
      targetScopeType: "ORGANIZATION", targetDepartmentId: null, contentHash: "hash",
      status: index === 11 ? "REJECTED" : "PENDING_REVIEW", publicationState: "NONE", submittedAt: date,
      publishedVersionId: null, decisionComment: null,
    }));
    vi.mocked(apiClient.listKnowledgeDrafts).mockResolvedValue(drafts);
    vi.mocked(apiClient.listKnowledgeSubmissions).mockResolvedValue(submissions);
    await enterWorkspace();
    fireEvent.click(within(screen.getByRole("navigation", { name: "Workspace" })).getByRole("button", { name: "Publishing" }));
    const publishingNav = within(await screen.findByRole("navigation", { name: "Publishing" }));
    expect(publishingNav.getAllByRole("button").map(button => button.textContent)).toEqual(["Drafts", "Submissions"]);
    expect(publishingNav.queryByRole("button", { name: "Department" })).toBeNull();
    expect(vi.mocked(apiClient.listKnowledgeDrafts).mock.calls.every(call => call[2] !== "DEPARTMENT")).toBe(true);
    const draftTable = within(await screen.findByRole("table", { name: "Drafts" }));
    expect(draftTable.getAllByRole("row")).toHaveLength(11);
    fireEvent.click(within(screen.getByRole("navigation", { name: "Drafts pages" })).getByRole("button", { name: "Next page" }));
    expect(draftTable.getAllByRole("row")).toHaveLength(3);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search drafts" }), { target: { value: "draft 4" } });
    expect(draftTable.getByRole("button", { name: "Draft 4" })).toBeTruthy();
    expect(draftTable.getAllByRole("row")).toHaveLength(2);
    fireEvent.click(within(screen.getByRole("navigation", { name: "Publishing" })).getByRole("button", { name: "Submissions" }));
    const submissionsTable = within(await screen.findByRole("table", { name: "Submissions" }));
    expect(submissionsTable.getAllByRole("row")).toHaveLength(11);
    fireEvent.change(screen.getByRole("combobox", { name: "Submission status" }), { target: { value: "Rejected" } });
    expect(submissionsTable.getAllByRole("row")).toHaveLength(2);
    expect(submissionsTable.getByRole("button", { name: "Open details for Submission 12" })).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search submissions" }), { target: { value: "no match" } });
    expect(screen.getByText("No matching submissions")).toBeTruthy();
  });

  it("opens a Home type shortcut in Knowledge Base as its own top-level page with the Type filter applied", async () => {
    const guide: apiClient.PublishedKnowledge = { ...organizationPublication,
      management: { type: "Guide", version: "1.0", expirationDate: null, changeNote: "" } };
    vi.mocked(apiClient.listPublishedKnowledge).mockImplementation(async (_platform, _org, scope) =>
      scope === "ORGANIZATION" ? [guide] : []);
    await enterWorkspace();
    const nav = within(screen.getByRole("navigation", { name: "Workspace" }));
    expect(nav.getByRole("button", { name: "Home" }).getAttribute("aria-current")).toBe("page");
    expect(nav.getByRole("button", { name: "Knowledge Base" }).getAttribute("aria-current")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /^Guide$/ }));
    expect(window.location.pathname).toBe("/knowledge-base");
    expect(screen.getByRole("heading", { name: "Knowledge Base" })).toBeTruthy();
    expect(nav.getByRole("button", { name: "Knowledge Base" }).getAttribute("aria-current")).toBe("page");
    expect(nav.getByRole("button", { name: "Home" }).getAttribute("aria-current")).toBeNull();
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Type" }).value).toBe("Guide");
    fireEvent.click(nav.getByRole("button", { name: "Home" }));
    await screen.findByRole("heading", { name: "Handbooks" });
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(nav.getByRole("button", { name: "Home" }).getAttribute("aria-current")).toBe("page");
    expect(nav.getByRole("button", { name: "Knowledge Base" }).getAttribute("aria-current")).toBeNull();
  });

  it("searches only Organization publications in Knowledge Base and returns to the filtered results", async () => {
    const travel = { ...organizationPublication, id: "travel-policy", draftId: "travel", title: "Business travel procedure" };
    const list = vi.mocked(apiClient.listPublishedKnowledge).mockImplementation(async (_platform, _org, scope) =>
      scope === "ORGANIZATION" ? [organizationPublication, travel] : [departmentPublication]);
    const load = vi.spyOn(apiClient, "loadPublishedKnowledge").mockResolvedValue(organizationPublication);
    await enterWorkspace();
    await waitFor(() => expect(list).toHaveBeenCalledWith("web", "org-1", "ORGANIZATION"));
    expect(list.mock.calls.filter(call => call[2] === "ORGANIZATION")).toHaveLength(1);
    list.mockClear();
    const nav = within(screen.getByRole("navigation", { name: "Workspace" }));
    fireEvent.click(nav.getByRole("button", { name: "Knowledge Base" }));
    const table = within(await screen.findByRole("table", { name: "Knowledge Base" }));
    await waitFor(() => expect(window.location.pathname).toBe("/knowledge-base"));
    expect(within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByText("Knowledge Base")).toBeTruthy();
    expect(nav.getByRole("button", { name: "Knowledge Base" }).getAttribute("aria-current")).toBe("page");
    expect(table.queryByText(departmentPublication.title)).toBeNull();
    const search = screen.getByRole("searchbox", { name: "Search organization documents" });
    fireEvent.change(search, { target: { value: "annual leave" } });
    expect(table.queryByText(travel.title)).toBeNull();
    fireEvent.click(table.getByRole("button", { name: /Read Annual leave policy/ }));
    await screen.findByRole("heading", { name: organizationPublication.title });
    await waitFor(() => expect(window.location.pathname).toBe("/knowledge-base/organization-policy"));
    await waitFor(() => expect(nav.getByRole("button", { name: "Knowledge Base" }).getAttribute("aria-current")).toBe("page"));
    expect(nav.getByRole("button", { name: "Home" }).getAttribute("aria-current")).toBeNull();
    expect(load).toHaveBeenCalledWith("web", "org-1", organizationPublication.id);
    fireEvent.click(within(screen.getByRole("main")).getByRole("button", { name: "Knowledge Base" }));
    expect(await screen.findByDisplayValue("annual leave")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Read Business travel/ })).toBeNull();
  });

  it("canonicalizes legacy /master-list reloads, steps Back across Home -> Knowledge Base -> Document, and returns Newly published reads to Home", async () => {
    const guide: apiClient.PublishedKnowledge = { ...organizationPublication,
      management: { type: "Guide", version: "1.0", expirationDate: null, changeNote: "" } };
    vi.mocked(apiClient.listPublishedKnowledge).mockImplementation(async (_platform, _org, scope) =>
      scope === "ORGANIZATION" ? [guide] : []);
    vi.spyOn(apiClient, "loadPublishedKnowledge").mockResolvedValue(guide);

    // 1. Legacy /master-list reload canonicalizes to /knowledge-base with Knowledge Base active.
    window.history.replaceState(null, "", "/master-list");
    await enterWorkspace();
    await screen.findByRole("heading", { name: "Knowledge Base" });
    await waitFor(() => expect(window.location.pathname).toBe("/knowledge-base"));
    let nav = within(screen.getByRole("navigation", { name: "Workspace" }));
    await waitFor(() => expect(nav.getByRole("button", { name: "Knowledge Base" }).getAttribute("aria-current")).toBe("page"));
    expect(nav.getByRole("button", { name: "Home" }).getAttribute("aria-current")).toBeNull();
    cleanup();

    // 2. Legacy /master-list/:id reload in Strict Mode opens Knowledge Base reader and returns to /knowledge-base.
    window.history.replaceState(null, "", "/master-list/organization-policy");
    render(createElement(StrictMode, null, createElement(ArdenShell, { platform: "web" })));
    await screen.findByRole("heading", { name: guide.title });
    await waitFor(() => expect(window.location.pathname).toBe("/knowledge-base/organization-policy"));
    nav = within(screen.getByRole("navigation", { name: "Workspace" }));
    await waitFor(() => expect(nav.getByRole("button", { name: "Knowledge Base" }).getAttribute("aria-current")).toBe("page"));
    expect(nav.getByRole("button", { name: "Home" }).getAttribute("aria-current")).toBeNull();
    fireEvent.click(within(screen.getByRole("main")).getByRole("button", { name: "Knowledge Base" }));
    await waitFor(() => expect(window.location.pathname).toBe("/knowledge-base"));

    // 3. Home -> Newly published -> Document keeps Home active and returns to Home, then Home -> Type -> Knowledge Base -> Document steps back via browser Back.
    fireEvent.click(nav.getByRole("button", { name: "Home" }));
    const releases = await screen.findByRole("region", { name: "Newly published" });
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    fireEvent.click(within(releases).getByRole("button", { name: /Read Annual leave policy/ }));
    await screen.findByRole("heading", { name: guide.title });
    await waitFor(() => expect(window.location.pathname).toBe("/documents/organization-policy"));
    await waitFor(() => expect(nav.getByRole("button", { name: "Home" }).getAttribute("aria-current")).toBe("page"));
    expect(nav.getByRole("button", { name: "Knowledge Base" }).getAttribute("aria-current")).toBeNull();
    fireEvent.click(within(screen.getByRole("main")).getByRole("button", { name: "Home" }));
    await screen.findByRole("region", { name: "Newly published" });
    await waitFor(() => expect(window.location.pathname).toBe("/"));

    fireEvent.click(screen.getByRole("button", { name: /^Guide$/ }));
    const kbTable = within(await screen.findByRole("table", { name: "Knowledge Base" }));
    await waitFor(() => expect(window.location.pathname).toBe("/knowledge-base"));
    fireEvent.click(kbTable.getByRole("button", { name: /Read Annual leave policy/ }));
    await screen.findByRole("heading", { name: guide.title });
    await waitFor(() => expect(window.location.pathname).toBe("/knowledge-base/organization-policy"));
    window.history.back();
    await screen.findByRole("heading", { name: "Knowledge Base" });
    await waitFor(() => expect(window.location.pathname).toBe("/knowledge-base"));
    window.history.back();
    await screen.findByRole("heading", { name: "Handbooks" });
    await waitFor(() => expect(window.location.pathname).toBe("/"));
  });

  it("navigates Home -> Knowledge Base -> Document on desktop without mutating the file address", async () => {
    vi.mocked(apiClient.listPublishedKnowledge).mockImplementation(async (_platform, _org, scope) =>
      scope === "ORGANIZATION" ? [organizationPublication] : []);
    vi.spyOn(apiClient, "loadPublishedKnowledge").mockResolvedValue(organizationPublication);
    window.history.replaceState(null, "", "/renderer/index.html");
    await enterWorkspace("desktop");
    const nav = within(screen.getByRole("navigation", { name: "Workspace" }));
    fireEvent.click(nav.getByRole("button", { name: "Knowledge Base" }));
    const table = within(await screen.findByRole("table", { name: "Knowledge Base" }));
    await waitFor(() => expect(nav.getByRole("button", { name: "Knowledge Base" }).getAttribute("aria-current")).toBe("page"));
    fireEvent.click(table.getByRole("button", { name: /Read Annual leave policy/ }));
    await screen.findByRole("heading", { name: organizationPublication.title });
    await waitFor(() => expect(nav.getByRole("button", { name: "Knowledge Base" }).getAttribute("aria-current")).toBe("page"));
    expect(window.location.pathname).toBe("/renderer/index.html");
    fireEvent.click(within(screen.getByRole("main")).getByRole("button", { name: "Knowledge Base" }));
    await screen.findByRole("table", { name: "Knowledge Base" });
    expect(window.location.pathname).toBe("/renderer/index.html");
  });

  it.each([
    { publication: organizationPublication, isAuthor: true, readerPath: "/knowledge-base/organization-policy", back: "Knowledge Base", backPath: "/knowledge-base" },
    { publication: organizationPublication, isAuthor: false, readerPath: "/knowledge-base/organization-policy", back: "Knowledge Base", backPath: "/knowledge-base" },
    { publication: departmentPublication, isAuthor: true, readerPath: "/workspace/shared/restricted-policy", back: "Shared", backPath: "/workspace/shared" },
    { publication: { ...organizationPublication, id: "earlier-policy", earlier: true }, isAuthor: false,
      readerPath: "/documents/earlier-policy", back: "Home", backPath: "/" },
  ])("opens Ask Arden sources in the right reader (author: $isAuthor, publication: $publication.id)", async ({ publication, isAuthor, readerPath, back, backPath }) => {
    const load = vi.spyOn(apiClient, "loadPublishedKnowledge").mockResolvedValue({ ...publication, isAuthor });
    vi.spyOn(apiClient, "askArden").mockResolvedValue({
      status: "ANSWERED", answer: "Twelve days.", conversationId: "conversation-source", revision: 1, turnId: "turn-source",
      citations: [{ documentId: publication.draftId, versionId: publication.id, blockId: "b1", page: 2,
        excerpt: "Leave policy excerpt.", title: publication.title, version: "1.0", scope: "Company", classification: "INTERNAL" }],
    });
    window.history.replaceState(null, "", "/ask");
    await enterWorkspace();
    const ask = within(await screen.findByRole("main", { name: "Ask Arden" }));
    fireEvent.change(ask.getByRole("textbox", { name: "Ask Arden" }), { target: { value: "How many leave days?" } });
    fireEvent.click(ask.getByRole("button", { name: "Send message" }));
    fireEvent.click(await ask.findByRole("button", { name: "View sources" }));
    fireEvent.click(ask.getByRole("button", { name: "Open " + publication.title + " at this passage" }));
    await screen.findByRole("heading", { name: publication.title });
    await waitFor(() => expect(window.location.pathname).toBe(readerPath));
    expect(load).toHaveBeenCalledWith("web", "org-1", publication.id);
    fireEvent.click(within(screen.getByRole("main")).getByRole("button", { name: back }));
    await waitFor(() => expect(window.location.pathname).toBe(backPath));
  });

  it("opens an explicit document result in Knowledge Base without a passage anchor", async () => {
    const documentId = "00000000-0000-4000-8000-000000000001";
    const versionId = "00000000-0000-4000-8000-000000000002";
    const publication = { ...organizationPublication, id: versionId, draftId: documentId, isAuthor: true };
    const load = vi.spyOn(apiClient, "loadPublishedKnowledge").mockResolvedValue(publication);
    vi.spyOn(apiClient, "askArden").mockResolvedValue({
      status: "ANSWERED", answer: "Documents found", citations: [],
      conversationId: "conversation-primary", revision: 1, turnId: "turn-primary",
      uiSurface: {
        display: "DOCUMENT_RESULTS", schemaVersion: 1, rootId: "root",
        nodes: {
          root: { kind: "stack", gap: "sm", childIds: ["source"] },
          source: { kind: "document_item", documentId, publishedVersionId: versionId },
        },
        bindings: { documents: [{ documentId, publishedVersionId: versionId }], citationIndexes: [] },
      },
      hydratedDocuments: { [versionId]: {
        documentId, publishedVersionId: versionId, title: publication.title, type: "Policy & Standard", version: "1.0",
        ownerDepartmentId: "hr", ownerDepartmentName: "People Operations", authorDisplayName: null,
        publishedAt: publication.publishedAt, validUntil: null, validityStatus: "Current", daysUntilExpiry: null,
        readerScope: "ORGANIZATION", collectionName: null, openMaintenanceCaseCount: null,
        openTarget: "READER", canReportIssue: false, canOpenMaintenance: false, canRenew: false,
      } },
    });
    window.history.replaceState(null, "", "/ask");
    await enterWorkspace();
    const ask = within(await screen.findByRole("main", { name: "Ask Arden" }));
    fireEvent.change(ask.getByRole("textbox", { name: "Ask Arden" }), { target: { value: "Find the annual leave policy" } });
    fireEvent.click(ask.getByRole("button", { name: "Send message" }));
    fireEvent.click(await ask.findByRole("button", { name: `Open document · ${publication.title}` }));
    await screen.findByRole("heading", { name: publication.title });
    await waitFor(() => expect(window.location.pathname).toBe(`/knowledge-base/${versionId}`));
    expect(load).toHaveBeenCalledWith("web", "org-1", versionId);
  });

  it("refuses a legacy Master List link to a publication that is readable only by the department", async () => {
    const load = vi.spyOn(apiClient, "loadPublishedKnowledge").mockResolvedValue(departmentPublication);
    window.history.replaceState(null, "", "/master-list/restricted-policy");
    await enterWorkspace();
    await screen.findByText("This document is unavailable in Knowledge Base.");
    expect(screen.queryByRole("heading", { name: departmentPublication.title })).toBeNull();
    expect(load).toHaveBeenCalledWith("web", "org-1", "restricted-policy");
    await waitFor(() => expect(window.location.pathname).toBe("/knowledge-base"));
    expect(vi.mocked(apiClient.listPublishedKnowledge).mock.calls.filter(call => call[2] !== "SHARED")).toEqual([["web", "org-1", "ORGANIZATION"]]);
  });

  it("opens and reopens an owned draft through Workspace and Publishing", async () => {
    const document = { id: "draft-1", organizationId: "org-1", title: "Equipment handover",
      classification: "INTERNAL" as const, responsibleDepartmentId: "dept-1", targetScopeType: null,
      hasPendingSubmission: false, createdAt: "2026-11-24T00:00:00Z", updatedAt: "2026-11-24T00:00:00Z" };
    const version = { id: "draft-version", version: 1, mimeType: "application/pdf" as const, contentHash: "hash" };
    vi.mocked(apiClient.listKnowledgeDrafts).mockResolvedValue([{ ...document, ...version, id: document.id,
      currentVersion: version.version, versionId: version.id }]);
    const load = vi.spyOn(apiClient, "loadKnowledgeDraft").mockResolvedValue({
      ...document, currentVersion: version, status: "ACTIVE", body: "Return the equipment to the store.",
    });
    const pdf = { ...privateNote("file", document.title), kind: "pdf" as const };
    vi.mocked(privateApi.listPrivateNotes).mockResolvedValue({ items: [pdf], nextCursor: null });
    vi.mocked(privateApi.loadPrivateNote).mockResolvedValue(pdf);
    await enterWorkspace();
    const nav = screen.getByRole("navigation", { name: "Workspace" });
    expect(screen.queryByRole("tab", { name: /My Contributions/ })).toBeNull();
    expect(apiClient.listKnowledgeDrafts).not.toHaveBeenCalled();
    fireEvent.click(within(nav).getByRole("button", { name: "Workspace" }));
    const workspace = within(await screen.findByRole("main", { name: "Private" }));
    const documents = within(await workspace.findByRole("table", { name: "Private items" }));
    expect(documents.getByRole("button", { name: "Equipment handover PDF" })).toBeTruthy();
    const fileActions = documents.getByRole("button", { name: "Actions for Equipment handover" });
    fireEvent.click(fileActions);
    const menu = within(documents.getByRole("menu", { name: "Actions for Equipment handover" }));
    expect(menu.getByRole("menuitem", { name: "Rename" })).toBeTruthy();
    expect(window.document.activeElement).toBe(menu.getAllByRole("menuitem")[0]);
    fireEvent.keyDown(window.document.activeElement!, { key: "End" });
    expect(window.document.activeElement).toBe(menu.getAllByRole("menuitem").at(-1));
    fireEvent.keyDown(window.document.activeElement!, { key: "Escape" });
    expect(documents.queryByRole("menu")).toBeNull();
    expect(window.document.activeElement).toBe(fileActions);
    expect(documents.queryByRole("columnheader", { name: "STATUS" })).toBeNull();
    fireEvent.click(within(nav).getByRole("button", { name: "Publishing" }));
    await screen.findByRole("heading", { name: "Publishing" });
    const publishing = within(screen.getByRole("navigation", { name: "Publishing" }));
    fireEvent.click(publishing.getByRole("button", { name: "Submissions" }));
    await waitFor(() => expect(window.location.pathname).toBe("/publishing/submissions"));
    expect(await screen.findByText("No submissions yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "New draft" }));
    await screen.findByRole("heading", { name: "New draft" });
    await waitFor(() => expect(window.location.pathname).toBe("/publishing/new"));
    window.history.back();
    await screen.findByRole("heading", { name: "Publishing" });
    fireEvent.click(within(screen.getByRole("navigation", { name: "Publishing" })).getByRole("button", { name: "Drafts" }));
    const draftTable = within(await screen.findByRole("table", { name: "Drafts" }));
    fireEvent.click(draftTable.getByRole("button", { name: "Equipment handover" }));
    await screen.findByDisplayValue("Equipment handover");
    await waitFor(() => expect(window.location.pathname).toBe("/publishing/drafts/draft-1"));
    expect(load).toHaveBeenLastCalledWith("web", "org-1", "draft-1");
    window.history.back();
    await screen.findByRole("heading", { name: "Publishing" });
    window.history.forward();
    await screen.findByDisplayValue("Equipment handover");
    await waitFor(() => expect(window.location.pathname).toBe("/publishing/drafts/draft-1"));
  });

  it("routes an old My Documents bookmark to workspace PDFs", async () => {
    window.history.replaceState(null, "", "/release-document");
    await enterWorkspace();
    await screen.findByRole("heading", { name: "Private" });
    expect(window.location.pathname).toBe("/workspace/pdfs");
    const nav = screen.getByRole("navigation", { name: "Workspace" });
    await waitFor(() => expect(within(nav).getByRole("button", { name: "Workspace" }).getAttribute("aria-current")).toBe("page"));
    expect(await screen.findByRole("button", { name: "Filters (1)" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Filters (1)" }));
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Format" }).value).toBe("PDF");
  });

  it("routes an old My Contributions bookmark to submissions", async () => {
    window.history.replaceState(null, "", "/release-document/contributions");
    await enterWorkspace();
    await screen.findByRole("heading", { name: "Publishing" });
    expect(window.location.pathname).toBe("/publishing/submissions");
    const nav = screen.getByRole("navigation", { name: "Workspace" });
    await waitFor(() => expect(within(nav).getByRole("button", { name: "Publishing" }).getAttribute("aria-current")).toBe("page"));
  });

  it("gives each screen an address so Back and Forward move between screens instead of leaving Arden", async () => {
    await enterWorkspace();
    expect(window.location.pathname).toBe("/");
    const startLength = window.history.length;

    const nav = within(screen.getByRole("navigation", { name: "Workspace" }));
    fireEvent.click(nav.getByRole("button", { name: "Publishing" }));
    await waitFor(() => expect(window.location.pathname).toBe("/publishing"));
    expect(window.history.length).toBe(startLength + 1);
    expect(visibleSlot()).toBe("knowledge");

    window.history.back();
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    await waitFor(() => expect(visibleSlot()).toBe("knowledge"));

    window.history.forward();
    await waitFor(() => expect(window.location.pathname).toBe("/publishing"));
    await waitFor(() => expect(visibleSlot()).toBe("knowledge"));
  });

  it("opens the screen named by the address after a reload", async () => {
    window.history.replaceState(null, "", "/ask");
    await enterWorkspace();
    await waitFor(() => expect(visibleSlot()).toBe("ask"));
    expect(window.location.pathname).toBe("/ask");
  });

  it("sends a member without Administration back to Home instead of an empty page", async () => {
    vi.mocked(apiClient.restoreSession).mockResolvedValue({
      actor: { id: "user-2", email: "member@example.com", fullName: "Member" },
      account: { passwordSetupRequired: false },
      memberships: [membership(["MEMBER"])],
    } as unknown as apiClient.CurrentSession);
    window.history.replaceState(null, "", "/admin");
    await enterWorkspace();
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(visibleSlot()).toBe("knowledge");
  });

  it("returns to Home when a linked document or draft cannot be opened", async () => {
    const notFound = new apiClient.ApiError(404, "Not found", "NOT_FOUND");
    const load = vi.spyOn(apiClient, "loadPublishedKnowledge").mockRejectedValue(notFound);
    window.history.replaceState(null, "", "/documents/version-1");
    await enterWorkspace();
    await waitFor(() => expect(load).toHaveBeenCalledWith("web", "org-1", "version-1"));
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(visibleSlot()).toBe("knowledge");
    cleanup();

    const draft = vi.spyOn(apiClient, "loadKnowledgeDraft").mockRejectedValue(notFound);
    window.history.replaceState(null, "", "/drafts/draft-1");
    await enterWorkspace();
    await waitFor(() => expect(draft).toHaveBeenCalledWith("web", "org-1", "draft-1"));
    await waitFor(() => expect(window.location.pathname).toBe("/"));
  });

  it("opens a Private note from its address and steps back through the notes opened", async () => {
    window.history.replaceState(null, "", "/private/notes/note-b");
    await enterWorkspace();
    await waitFor(() => expect(screen.getByDisplayValue("Note B")).toBeTruthy());
    expect(window.location.pathname).toBe("/workspace/notes/note-b");

    fireEvent.click(screen.getAllByRole("button", { name: "Note A" })[0]);
    await waitFor(() => expect(window.location.pathname).toBe("/workspace/notes/note-a"));
    expect(await screen.findByDisplayValue("Note A")).toBeTruthy();

    window.history.back();
    await waitFor(() => expect(window.location.pathname).toBe("/workspace/notes/note-b"));
    await waitFor(() => expect(screen.getByDisplayValue("Note B")).toBeTruthy());
  });

  it("steps back through Private notes to Home without rewriting earlier entries", async () => {
    await enterWorkspace();
    const nav = within(screen.getByRole("navigation", { name: "Workspace" }));
    fireEvent.click(nav.getByRole("button", { name: "Workspace" }));
    await waitFor(() => expect(window.location.pathname).toBe("/workspace"));
    const workspace = within(screen.getByRole("main", { name: "Private" }));
    fireEvent.click(workspace.getByRole("button", { name: /^Note A/ }));
    await waitFor(() => expect(window.location.pathname).toBe("/workspace/notes/note-a"));
    window.history.back();
    await waitFor(() => expect(window.location.pathname).toBe("/workspace"));
    window.history.back();
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    await waitFor(() => expect(visibleSlot()).toBe("knowledge"));
  });

  it("opens the Private root when a linked note no longer exists", async () => {
    window.history.replaceState(null, "", "/private/notes/gone");
    await enterWorkspace();
    await waitFor(() => expect(window.location.pathname).toBe("/workspace"));
  });

  it("opens a saved Ask Arden chat from its address, and a new chat when it cannot be opened", async () => {
    const load = vi.spyOn(apiClient, "loadAiConversation").mockResolvedValue({
      id: "chat-1", title: "Leave policy", revision: 1, createdAt: "2026-11-24T00:00:00Z", updatedAt: "2026-11-24T00:00:00Z",
      turns: [{ id: "turn-1", requestId: "r-1", question: "How many leave days?", sequence: 1, answer: "Twelve.", status: "ANSWERED", citations: [] }],
    } as unknown as apiClient.AiConversation);
    window.history.replaceState(null, "", "/ask/chat-1");
    await enterWorkspace();
    expect(await screen.findByText("Twelve.")).toBeTruthy();
    expect(load).toHaveBeenCalledWith("web", "org-1", "chat-1");
    expect(window.location.pathname).toBe("/ask/chat-1");
    cleanup();

    load.mockRejectedValue(new apiClient.ApiError(404, "Not found", "NOT_FOUND"));
    window.history.replaceState(null, "", "/ask/chat-2");
    await enterWorkspace();
    await waitFor(() => expect(load).toHaveBeenCalledWith("web", "org-1", "chat-2"));
    await waitFor(() => expect(window.location.pathname).toBe("/ask"));
  });

  it("lands on the page kept before a Google sign-in redirect", async () => {
    rememberReturnPath("/ask");
    await enterWorkspace();
    await waitFor(() => expect(visibleSlot()).toBe("ask"));
    expect(window.location.pathname).toBe("/ask");
  });

  it("leaves the desktop file address alone", async () => {
    await enterWorkspace("desktop");
    const nav = within(screen.getByRole("navigation", { name: "Workspace" }));
    fireEvent.click(nav.getByRole("button", { name: "Publishing" }));
    expect(await screen.findByRole("heading", { name: "Publishing" })).toBeTruthy();
    expect(window.location.pathname).toBe("/");
  });
});

describe("ArdenShell entry addresses", () => {
  function twoOrganizations() {
    vi.mocked(apiClient.restoreSession).mockResolvedValue({
      actor: { id: "user-1", email: "admin@example.com", fullName: "Admin" },
      account: { passwordSetupRequired: false },
      memberships: [membership(["ORG_ADMIN"]), { ...membership(["MEMBER"]), organization: { id: "org-2", name: "Other Org" } }],
    } as unknown as apiClient.CurrentSession);
  }

  it("shows no sign-in form while the saved session is checked, then gives sign-in its address", async () => {
    let finish!: (value: apiClient.CurrentSession | null) => void;
    vi.mocked(apiClient.restoreSession).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    window.history.replaceState(null, "", "/private/notes/note-b");
    render(createElement(ArdenShell, { platform: "web" }));
    expect(screen.getByRole("status").textContent).toBe("Loading Arden…");
    expect(screen.queryByRole("button", { name: /sign in/i })).toBeNull();
    finish(null);
    await waitFor(() => expect(window.location.pathname).toBe("/sign-in"));
    expect(takeReturnPath()).toBe("/workspace/notes/note-b");
  });

  it("returns a reload to the organization opened last, and keeps the chooser at its own address", async () => {
    twoOrganizations();
    window.history.replaceState(null, "", "/ask");
    render(createElement(ArdenShell, { platform: "web" }));
    expect(await screen.findByRole("heading", { name: "Choose your workspace" })).toBeTruthy();
    await waitFor(() => expect(window.location.pathname).toBe("/workspaces"));
    fireEvent.click(screen.getAllByRole("button", { name: /Other Org/i })[0]);
    await waitFor(() => expect(window.location.pathname).toBe("/ask"));
    cleanup();

    render(createElement(ArdenShell, { platform: "web" }));
    expect(await screen.findByRole("button", { name: /Workspace: Other Org/i })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Choose your workspace" })).toBeNull();
    cleanup();

    window.history.replaceState(null, "", "/workspaces");
    render(createElement(ArdenShell, { platform: "web" }));
    expect(await screen.findByRole("heading", { name: "Choose your workspace" })).toBeTruthy();
  });

  it("moves to the chooser address when switching workspace", async () => {
    await enterWorkspace();
    fireEvent.click(screen.getByRole("button", { name: /Workspace: Test Org/i }));
    expect(await screen.findByRole("heading", { name: "Choose your workspace" })).toBeTruthy();
    await waitFor(() => expect(window.location.pathname).toBe("/workspaces"));
  });

  it("clears Workspace PDFs while the next organization is loading", async () => {
    twoOrganizations();
    const firstPdf = { ...privateNote("first-pdf", "First private PDF"), kind: "pdf" as const };
    const otherPdf = { ...privateNote("other-pdf", "Other private PDF"), kind: "pdf" as const };
    let finish: (files: { items: (typeof firstPdf)[]; nextCursor: null }) => void = () => {};
    const otherItems = new Promise<{ items: (typeof firstPdf)[]; nextCursor: null }>(resolve => { finish = resolve; });
    vi.mocked(privateApi.listPrivateNotes).mockImplementation(async (_platform, id) => id === "org-1"
      ? { items: [firstPdf], nextCursor: null } : otherItems);
    vi.mocked(privateApi.loadPrivateNote).mockImplementation(async (_platform, _org, id) => id === firstPdf.id ? firstPdf : otherPdf);
    render(createElement(ArdenShell, { platform: "web" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Test Org/ }));
    expect(await screen.findByRole("button", { name: "First private PDF" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Workspace: Test Org/i }));
    fireEvent.click(await screen.findByRole("button", { name: /^Other Org/ }));
    await screen.findByRole("button", { name: /Workspace: Other Org/i });
    expect(screen.queryByRole("button", { name: "First private PDF" })).toBeNull();
    finish({ items: [otherPdf], nextCursor: null });
    expect(await screen.findByRole("button", { name: "Other private PDF" })).toBeTruthy();
  });
});
