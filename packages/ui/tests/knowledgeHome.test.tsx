// @vitest-environment jsdom
import { createElement, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "../src/shared/api-client";
import * as shares from "../src/shared/direct-share-api";
import * as maintenance from "../src/maintenance/maintenance-client";
import { homeSourceItems, useHomePublications } from "../src/knowledge/useHomePublications";
import { ServerKnowledgeFeaturePage } from "../src/knowledge/ServerKnowledgeFeaturePage";
import { emptyLibraryFilters, filterLibrary } from "../src/knowledge/KnowledgeLibraryBrowse";
import type { KnowledgeHomeLocation } from "../src/knowledge/knowledgeRoute";

vi.mock("../src/knowledge/ArdenRichTextEditor", () => ({ ArdenDocumentView: () => createElement("p", null, "Exact document content"), ArdenRichTextEditor: () => null }));
vi.mock("../src/shared/WorkspaceTopbar", () => ({ WorkspaceTopbar: ({ search }: { search?: ReactNode }) => search ?? null }));
afterEach(() => {
  cleanup(); vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
});

const common: api.PublishedKnowledge = { id: "common-version", draftId: "common-doc", title: "Common working guide", classification: "INTERNAL",
  targetReaders: { mode: "ORGANIZATION", departmentId: null }, responsibleDepartmentId: "finance", responsibleDepartmentName: "Finance",
  contentHash: "hash", body: "Exact document content", mimeType: "text/plain", publishedAt: "2026-11-19T00:00:00Z",
  validFrom: "2026-11-19T00:00:00Z", validUntil: null, management: { type: "Guide", version: "1.0", expirationDate: null, changeNote: "" } };
const assigned = { ...common, id: "assigned-version", draftId: "assigned-doc", title: "Common reference", management: { ...common.management!, type: "Reference" as const } };
const department = { ...common, id: "department-version", draftId: "department-doc", title: "Department access procedure",
  targetReaders: { mode: "DEPARTMENT" as const, departmentId: "engineering", memberIds: [] } };
const selected = { ...common, id: "selected-version", draftId: "selected-doc", title: "Selected working guide",
  targetReaders: { mode: "SELECTED_MEMBERS" as const, departmentId: null, memberIds: ["synthetic-member"] } };
const legacy = { ...common, id: "old-version", draftId: "old-doc", title: "Legacy readable guidance", targetReaders: null };
const catalog: api.KnowledgeCatalog = { canManage: true, collections: [{ id: "folder", name: "Company handbook", description: "", status: "ACTIVE", version: 1,
  cover: "handbook", allowedTypes: ["Guide", "Reference"], documentIds: [assigned.id] }] };
const props = { platform: "web" as const, organizationId: "org", organizationName: "Synthetic organization", view: "knowledge" as const,
  active: true, contextOpen: false, onToggleContext: vi.fn() };
function setup() {
  vi.spyOn(shares, "listSharedWithMe").mockResolvedValue([]);
  vi.spyOn(api, "listKnowledgeDrafts").mockResolvedValue([]);
  vi.spyOn(api, "listKnowledgeSubmissions").mockResolvedValue([]);
  vi.spyOn(api, "listKnowledgeReviewBoard").mockResolvedValue({ items: [], decided: [] });
  vi.spyOn(api, "loadKnowledgeOptions").mockResolvedValue({ departments: [{ id: "engineering", name: "Engineering" }], audiences: [], primaryDepartmentId: "engineering" });
  vi.spyOn(api, "loadKnowledgeCatalog").mockResolvedValue(catalog);
  const lists = vi.spyOn(api, "listPublishedKnowledge").mockImplementation(async (_platform, _org, scope) => scope === "ORGANIZATION" ? [common, assigned]
    : scope === "SHARED" ? [department, selected] : [common, assigned, department, selected, legacy]);
  vi.spyOn(api, "loadPublishedKnowledge").mockImplementation(async (_platform, _org, id) => [common, assigned, department, selected, legacy].find(item => item.id === id)!);
  return lists;
}
const read = (title: string) => screen.queryByRole("button", { name: `Read ${title}` });
const handbookFilter = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Handbook" });
function navigate(page: ReturnType<typeof render>, location: KnowledgeHomeLocation, navigationId: string) {
  page.rerender(createElement(ServerKnowledgeFeaturePage, { ...props, routeRequest: { location, navigationId } }));
}

describe("Home source contract", () => {
  it.each(["web", "desktop"] as const)("keeps submission navigation for an author's notification and opens their restricted citation in Shared with me on %s", async platform => {
    setup();
    const own = { ...department, isAuthor: true };
    vi.mocked(api.loadPublishedKnowledge).mockResolvedValue(own);
    const page = render(createElement(ServerKnowledgeFeaturePage, { ...props, platform, citationTarget: {
      kind: "publication" as const, versionId: own.id, navigationId: "own-notification" } }));
    await screen.findByRole("heading", { name: "Document information" });
    fireEvent.click(screen.getByRole("button", { name: "Submissions" }));
    expect(screen.getByRole("heading", { name: "Publishing" })).toBeTruthy();
    page.rerender(createElement(ServerKnowledgeFeaturePage, { ...props, platform, citationTarget: {
      documentId: own.draftId, versionId: own.id, excerpt: "Exact document content", navigationId: "own-citation" } }));
    await screen.findByRole("heading", { name: "Document information" });
    fireEvent.click(screen.getByRole("button", { name: "Shared" }));
    expect(await screen.findByRole("heading", { name: "Shared" })).toBeTruthy();
  });
  it("counts the API's Shared list while the author's publications remain readable elsewhere", async () => {
    const lists = setup();
    const own = { ...department, id: "own-version", draftId: "own-doc", title: "My authored guide", authorName: "Same name" };
    lists.mockImplementation(async (_platform, _org, scope) => scope === "ORGANIZATION" ? [common]
      : scope === "SHARED" ? [{ ...department, authorName: "Same name" }] : [common, department, own]);
    const page = render(createElement(ServerKnowledgeFeaturePage, props));
    await screen.findByRole("heading", { name: "Handbooks" });
    navigate(page, { kind: "shared-list" }, "show-shared");
    await screen.findByRole("button", { name: "Read " + department.title });
    expect(read(department.title)).toBeTruthy();
    expect(read(own.title)).toBeNull();
  });
  it.each([
    { entry: "a share notification", target: { kind: "publication" as const, versionId: selected.id } },
    { entry: "an Ask Arden source", target: { documentId: common.draftId, versionId: common.id, excerpt: "" } },
  ])("keeps an unsaved contribution when opening $entry is cancelled", async ({ target }) => {
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true,
      value: function (this: HTMLDialogElement) { this.open = true; } });
    Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true,
      value: function (this: HTMLDialogElement) { this.open = false; } });
    setup();
    const flow = { ...props, embedded: true };
    const page = render(createElement(ServerKnowledgeFeaturePage, { ...flow,
      routeRequest: { location: { kind: "create" }, navigationId: "new-1" } }));
    fireEvent.change(screen.getByLabelText("Choose PDF file"), {
      target: { files: [new File(["%PDF-1.7"], "Draft.pdf", { type: "application/pdf" })] },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Unsaved contribution" } });
    page.rerender(createElement(ServerKnowledgeFeaturePage, { ...flow,
      citationTarget: { ...target, navigationId: "guarded-open" } }));
    expect(await screen.findByRole("heading", { name: "Discard changes?" })).toBeTruthy();
    expect(api.loadPublishedKnowledge).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Keep working" }));
    expect((screen.getByRole("textbox", { name: "Title" }) as HTMLInputElement).value).toBe("Unsaved contribution");
    page.rerender(createElement(ServerKnowledgeFeaturePage, { ...flow,
      citationTarget: { ...target, navigationId: "confirmed-open" } }));
    fireEvent.click(await screen.findByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(api.loadPublishedKnowledge).toHaveBeenCalledWith("web", "org", target.versionId));
  });
  it.each([department, selected])("opens a share notification at its exact document and returns to Shared: $title", async (publication) => {
    setup();
    render(createElement(ServerKnowledgeFeaturePage, { ...props, citationTarget: {
      kind: "publication", versionId: publication.id, navigationId: "share-notification",
    } }));
    await screen.findByText("Exact document content");
    expect(api.loadPublishedKnowledge).toHaveBeenCalledWith("web", "org", publication.id);
    fireEvent.click(screen.getByRole("button", { name: "Shared" }));
    expect(await screen.findByRole("heading", { name: "Shared" })).toBeTruthy();
  });
  it("does not display a notification document after access is revoked", async () => {
    setup();
    vi.mocked(api.loadPublishedKnowledge).mockRejectedValue(new api.ApiError(404, "NOT_FOUND", "Unavailable"));
    render(createElement(ServerKnowledgeFeaturePage, { ...props, citationTarget: {
      kind: "publication", versionId: selected.id, navigationId: "revoked-share",
    } }));
    await screen.findByText("Source unavailable.");
    expect(screen.queryByText("Exact document content")).toBeNull();
  });
  it("uses approved readers rather than owner department, selected count or title", () => {
    expect(homeSourceItems([common], "organization")).toEqual([common]);
    expect(homeSourceItems([department, selected], "shared")).toEqual([department, selected]);
    expect(homeSourceItems([common, department, selected, legacy], "other")).toEqual([legacy]);
    expect(() => homeSourceItems([department], "organization")).toThrow();
    expect(() => homeSourceItems([common], "shared")).toThrow();
    expect(() => homeSourceItems([legacy], "organization")).toThrow();
  });
  it("rejects malformed and ignored-scope responses instead of mixing results", () => {
    expect(() => homeSourceItems(null as unknown as api.PublishedKnowledge[], "organization")).toThrow();
    expect(() => homeSourceItems([null] as unknown as api.PublishedKnowledge[], "organization")).toThrow();
    expect(() => homeSourceItems([{ ...common, targetReaders: { ...common.targetReaders!, mode: "ADMIN" } }] as unknown as api.PublishedKnowledge[], "other")).toThrow();
    expect(() => homeSourceItems([common, department, legacy], "organization")).toThrow();
  });
  it("keeps assigned documents in the common master register and has a separate Unassigned filter", () => {
    expect(filterLibrary([common, assigned], catalog, "", emptyLibraryFilters())).toHaveLength(2);
    expect(filterLibrary([common, assigned], catalog, "", { ...emptyLibraryFilters(), collectionId: "unassigned" })).toEqual([common]);
    expect(filterLibrary([common, assigned], null, "", { ...emptyLibraryFilters(), collectionId: "unassigned" })).toEqual([]);
  });
  it.each(["web", "desktop"] as const)("requests the three bounded source views through %s", async platform => {
    const lists = setup(); const { result } = renderHook(() => useHomePublications(platform, "org"));
    await act(async () => { await result.current.refresh(); });
    expect(lists.mock.calls.map(call => call[2])).toEqual(["ORGANIZATION", "SHARED", "ALL_READABLE"]);
    expect(lists.mock.calls.every(call => call[0] === platform && call[1] === "org")).toBe(true);
    expect(result.current.views.other.items).toEqual([legacy]);
  });
  it("does not let a late refresh replace newer scope results", async () => {
    const pending: ((items: api.PublishedKnowledge[]) => void)[] = [];
    const lists = setup().mockImplementation(() => new Promise(resolve => { pending.push(resolve); }));
    const { result } = renderHook(() => useHomePublications("web", "org"));
    let first!: Promise<void>; act(() => { first = result.current.refresh(); });
    lists.mockImplementation(async (_platform, _org, scope) => scope === "ORGANIZATION" ? [assigned] : []);
    await act(async () => { await result.current.refresh(); });
    await act(async () => { pending[0]!([common]); pending[1]!([department]); pending[2]!([legacy]); await first; });
    expect(result.current.views.organization.items).toEqual([assigned]);
    expect(result.current.views.shared.items).toEqual([]); expect(result.current.views.other.items).toEqual([]);
  });
  it("keeps a ready list visible during a background refresh instead of showing loading again", async () => {
    let finish!: (items: api.PublishedKnowledge[]) => void;
    const lists = setup(); const { result } = renderHook(() => useHomePublications("web", "org"));
    await act(async () => { await result.current.refresh(); });
    expect(result.current.views.organization.status).toBe("ready");
    lists.mockImplementation((_platform, _org, scope) => scope === "ORGANIZATION"
      ? new Promise(resolve => { finish = resolve; }) : Promise.resolve([]));
    let refreshing!: Promise<void>; act(() => { refreshing = result.current.refresh(); });
    expect(result.current.views.organization.status).toBe("ready");
    expect(result.current.views.organization.items.length).toBeGreaterThan(0);
    await act(async () => { finish([assigned]); await refreshing; });
    expect(result.current.views.organization.items).toEqual([assigned]);
  });
  it("clears old titles/counts on a failed refresh while other source views remain usable", async () => {
    const lists = setup(); const { result } = renderHook(() => useHomePublications("web", "org"));
    await act(async () => { await result.current.refresh(); });
    lists.mockImplementation(async (_platform, _org, scope) => { if (scope === "ORGANIZATION") throw new api.ApiError(403, "private diagnostic"); return scope === "SHARED" ? [selected] : []; });
    await act(async () => { await result.current.refresh(); });
    expect(result.current.views.organization).toEqual({ status: "error", items: [] });
    expect(result.current.views.shared).toEqual({ status: "ready", items: [selected] });
  });
});

describe("connected Home composition", () => {
  it("allows another tab to load while one source is still waiting", async () => {
    let finish!: (items: api.PublishedKnowledge[]) => void;
    setup().mockImplementation(async (_platform, _org, scope) => scope === "ORGANIZATION"
      ? new Promise(resolve => { finish = resolve; }) : scope === "SHARED" ? [department] : []);
    const view = render(createElement(ServerKnowledgeFeaturePage, props));
    navigate(view, { kind: "shared-list" }, "show-shared");
    await screen.findByRole("button", { name: `Read ${department.title}` }); expect(read(common.title)).toBeNull();
    view.unmount(); await act(async () => { finish([common]); });
  });
  it("never reuses the old organization's results after a context change", async () => {
    const pending: ((items: api.PublishedKnowledge[]) => void)[] = [];
    setup().mockImplementation(async (_platform, org, scope) => org === "org" ? new Promise(resolve => { pending.push(resolve); })
      : scope === "ORGANIZATION" ? [{ ...common, title: "Other organization guide" }] : []);
    const view = render(createElement(ServerKnowledgeFeaturePage, props));
    await screen.findByRole("status", { name: "" });
    view.rerender(createElement(ServerKnowledgeFeaturePage, { ...props, organizationId: "other-org" }));
    await screen.findByRole("heading", { name: "Handbooks" });
    expect(screen.getByRole("heading", { name: "Handbooks" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Guide" }));
    await screen.findByRole("button", { name: "Read Other organization guide" });
    await act(async () => { pending.forEach((finish, index) => finish(index === 0 ? [common] : index === 1 ? [department] : [legacy])); });
    expect(read(common.title)).toBeNull(); expect(read(department.title)).toBeNull();
    expect(screen.getByRole("table", { name: "Knowledge Base" })).toBeTruthy();
  });
  it("opens a shared citation independently of the Organization tab and returns to Shared with me", async () => {
    setup(); render(createElement(ServerKnowledgeFeaturePage, { ...props, citationTarget: {
      navigationId: "citation-1", documentId: department.draftId, versionId: department.id, excerpt: "Exact document content" } }));
    await screen.findByRole("heading", { name: "Document information" });
    expect(api.loadPublishedKnowledge).toHaveBeenCalledWith("web", "org", department.id);
    fireEvent.click(screen.getByRole("button", { name: "Shared" }));
    expect(await screen.findByRole("heading", { name: "Shared" })).toBeTruthy(); expect(await screen.findByRole("button", { name: "Read " + department.title })).toBeTruthy(); expect(read(common.title)).toBeNull();
  });
  it("removes a publication from discovery when opening it confirms access is lost", async () => {
    const lists = setup(); vi.mocked(api.loadPublishedKnowledge).mockRejectedValue(new api.ApiError(404, "This document is unavailable."));
    render(createElement(ServerKnowledgeFeaturePage, props));
    fireEvent.click(await screen.findByRole("button", { name: "Guide" }));
    await screen.findByRole("button", { name: `Read ${common.title}` });
    lists.mockResolvedValue([]); fireEvent.click(read(common.title)!);
    await screen.findByText("This document is unavailable.");
    await waitFor(() => expect(read(common.title)).toBeNull());
    expect(screen.queryByRole("heading", { name: "Document information" })).toBeNull();
  });
  it("separates Organization, shared and legacy discovery", async () => {
    setup(); const page = render(createElement(ServerKnowledgeFeaturePage, props));
    await screen.findByRole("heading", { name: "Handbooks" });
    expect(screen.queryByRole("tablist", { name: "Home knowledge" })).toBeNull();
    expect(read(department.title)).toBeNull(); expect(read(selected.title)).toBeNull(); expect(read(legacy.title)).toBeNull();
    navigate(page, { kind: "shared-list" }, "show-shared");
    expect(await screen.findByRole("button", { name: "Read " + department.title })).toBeTruthy(); expect(read(selected.title)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    const shareType = screen.getByRole("combobox", { name: "Share type" });
    fireEvent.change(shareType, { target: { value: "department" } });
    expect(read(department.title)).toBeTruthy(); expect(read(selected.title)).toBeNull();
    fireEvent.change(shareType, { target: { value: "selected" } });
    expect(read(department.title)).toBeNull(); expect(read(selected.title)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.queryByText("synthetic-member")).toBeNull();
    expect(read(common.title)).toBeNull(); expect(screen.queryByRole("combobox", { name: "Handbook" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Company handbook|Manage handbooks/ })).toBeNull();
    expect(await screen.findByRole("button", { name: "Read " + legacy.title })).toBeTruthy();
  });
  it("opens a handbook in Knowledge Base, where All and Unassigned still work", async () => {
    setup(); render(createElement(ServerKnowledgeFeaturePage, props));
    fireEvent.click(await screen.findByRole("button", { name: /Company handbook/ }));
    expect(await screen.findByRole("table", { name: "Knowledge Base" })).toBeTruthy();
    expect(handbookFilter().value).toBe("folder"); expect(read(assigned.title)).toBeTruthy(); expect(read(common.title)).toBeNull();
    fireEvent.change(handbookFilter(), { target: { value: "" } }); expect(read(common.title)).toBeTruthy(); expect(read(assigned.title)).toBeTruthy();
    fireEvent.change(handbookFilter(), { target: { value: "unassigned" } }); expect(read(common.title)).toBeTruthy(); expect(read(assigned.title)).toBeNull();
  });
  it("retains each scope's search/filter state and reader Back restores the origin and focus", async () => {
    setup(); const page = render(createElement(ServerKnowledgeFeaturePage, props));
    await screen.findByRole("heading", { name: "Handbooks" });
    navigate(page, { kind: "shared-list" }, crypto.randomUUID());
    await screen.findByRole("heading", { name: "Shared" });
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("button", { name: "Filters" }).getAttribute("aria-expanded")).toBe("false");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Selected" } }); expect(read(department.title)).toBeNull();
    navigate(page, { kind: "master-list" }, "show-master");
    await screen.findByRole("button", { name: `Read ${common.title}` });
    await waitFor(() => expect(handbookFilter().disabled).toBe(false));
    fireEvent.change(handbookFilter(), { target: { value: "unassigned" } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "working" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Type" }), { target: { value: "Guide" } });
    fireEvent.click(read(common.title)!); await screen.findByRole("heading", { name: "Document information" });
    fireEvent.click(screen.getByRole("button", { name: "Knowledge Base" }));
    expect(read(common.title)).toBe(document.activeElement); expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("working");
    expect(handbookFilter().value).toBe("unassigned");
    navigate(page, { kind: "home" }, "show-home");
    navigate(page, { kind: "shared-list" }, crypto.randomUUID());
    await screen.findByRole("heading", { name: "Shared" });
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("Selected");
  });
  it("preserves legacy readability and owner labels when typed shares are empty", async () => {
    setup().mockImplementation(async (_platform, _org, scope) => scope === "ALL_READABLE" ? [legacy] : []);
    const page = render(createElement(ServerKnowledgeFeaturePage, props));
    await screen.findByText("No handbooks available."); expect(read(legacy.title)).toBeNull();
    navigate(page, { kind: "shared-list" }, "show-legacy");
    expect(await screen.findByRole("button", { name: "Read " + legacy.title })).toBeTruthy();
    expect(screen.getByText("Finance", { exact: true })).toBeTruthy();
  });
  it("shows outage, not empty or cached content; a deliberate retry can recover", async () => {
    const lists = setup().mockImplementation(async (_platform, _org, scope) => { if (scope === "ORGANIZATION") throw new Error("internal detail"); return scope === "SHARED" ? [department] : []; });
    const page = render(createElement(ServerKnowledgeFeaturePage, props));
    await screen.findByRole("heading", { name: "Documents unavailable" }); expect(screen.queryByText("No documents available")).toBeNull();
    expect(screen.queryByText("internal detail")).toBeNull();
    navigate(page, { kind: "shared-list" }, "show-shared");
    await screen.findByRole("button", { name: "Read " + department.title });
    lists.mockImplementation(async (_platform, _org, scope) => scope === "ORGANIZATION" ? [common] : []);
    navigate(page, { kind: "home" }, "show-home");
    await screen.findByRole("heading", { name: "Handbooks" });
    expect(screen.getByRole("heading", { name: "Handbooks" })).toBeTruthy();
  });
  it("keeps the Private shortcut and availability note out of Home", async () => {
    const lists = setup();
    render(createElement(ServerKnowledgeFeaturePage, props));
    await screen.findByRole("heading", { name: "Handbooks" });
    expect(screen.queryByRole("button", { name: "Private" })).toBeNull();
    expect(screen.queryByText("Unavailable in this workspace")).toBeNull();
    expect(lists.mock.calls.map(call => call[2])).toEqual(["ORGANIZATION"]);
  });
  it.each(["web", "desktop"] as const)("opens the member's reports from Home on %s", async platform => {
    setup();
    const listReports = vi.spyOn(maintenance, "listMaintenanceCasesPage").mockResolvedValue({ items: [], nextCursor: null });
    const onRouteChange = vi.fn();
    render(createElement(ServerKnowledgeFeaturePage, { ...props, platform, onRouteChange }));
    const reportsButton = await screen.findByRole("button", { name: "My reports" });
    expect(listReports).not.toHaveBeenCalled();
    fireEvent.click(reportsButton);
    expect(await screen.findByRole("heading", { name: "No reports yet" })).toBeTruthy();
    expect(listReports).toHaveBeenCalledWith(platform, "org", "mine", { limit: 50 });
    expect(onRouteChange).toHaveBeenLastCalledWith({ home: { kind: "reports" }, reviews: { kind: "reviews" } }, { replace: false });
    expect(api.listKnowledgeDrafts).not.toHaveBeenCalled();
  });
  it("keeps All usable when catalog fails and never reports Unassigned as empty", async () => {
    setup(); const page = render(createElement(ServerKnowledgeFeaturePage, props));
    navigate(page, { kind: "master-list" }, "show-master");
    await screen.findByRole("button", { name: `Read ${common.title}` });
    await waitFor(() => expect(handbookFilter().disabled).toBe(false));
    fireEvent.change(handbookFilter(), { target: { value: "unassigned" } });
    vi.mocked(api.loadKnowledgeCatalog).mockRejectedValue(new Error("catalog outage"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh Knowledge Base" }));
    expect(await screen.findByText("Handbook unavailable. Clear filters to browse documents.")).toBeTruthy(); expect(screen.queryByText("No results")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" })); expect(read(common.title)).toBeTruthy();
  });
  it("does not refetch or hide Home when the window regains focus soon after loading", async () => {
    const lists = setup(); render(createElement(ServerKnowledgeFeaturePage, props));
    const handbook = await screen.findByRole("button", { name: /Company handbook/ });
    const calls = lists.mock.calls.length;
    fireEvent.blur(window); fireEvent.focus(window);
    expect(lists.mock.calls.length).toBe(calls);
    expect(screen.queryByText("Loading documents…")).toBeNull();
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31_000);
    fireEvent.focus(window);
    await waitFor(() => expect(lists.mock.calls.length).toBeGreaterThan(calls));
    expect(screen.queryByText("Loading documents…")).toBeNull();
    expect(screen.getByRole("button", { name: /Company handbook/ })).toBe(handbook);
  });
  it("restores Home navigation if catalog refresh fails while management is open", async () => {
    setup(); const page = render(createElement(ServerKnowledgeFeaturePage, props));
    await screen.findByRole("button", { name: /Manage handbooks/ });
    fireEvent.click(screen.getByRole("button", { name: /Manage handbooks/ }));
    expect(await screen.findByRole("heading", { name: "Manage handbooks" })).toBeTruthy();
    vi.mocked(api.loadKnowledgeCatalog).mockRejectedValue(new Error("catalog outage"));
    // Window focus refreshes at most every 30 seconds; pretend that much time has passed.
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31_000);
    fireEvent.focus(window);
    await screen.findByRole("heading", { name: "Handbooks" });
    expect(await screen.findByRole("button", { name: "Refresh" })).toBeTruthy();
    navigate(page, { kind: "shared-list" }, "show-shared");
    expect(await screen.findByRole("button", { name: `Read ${department.title}` })).toBeTruthy();
  });
  it("replaces a stale Knowledge Base search when entering with a Home type shortcut", async () => {
    setup(); const page = render(createElement(ServerKnowledgeFeaturePage, props));
    navigate(page, { kind: "master-list" }, "show-master");
    fireEvent.change(await screen.findByRole("searchbox"), { target: { value: "missing" } });
    expect(screen.getByText("No results")).toBeTruthy();
    navigate(page, { kind: "home" }, "show-home");
    expect(screen.queryByRole("searchbox")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Guide" }));
    expect(screen.getByRole<HTMLInputElement>("searchbox").value).toBe("");
    expect((screen.getByRole("combobox", { name: "Type" }) as HTMLSelectElement).value).toBe("Guide");
    expect(read(common.title)).toBeTruthy(); expect(read(assigned.title)).toBeNull();
    expect(screen.queryByRole("heading", { name: "Handbooks" })).toBeNull();
  });
  it("cannot treat an older server ignoring scope as the Organization register", async () => {
    setup().mockResolvedValue([common, department, legacy]); const page = render(createElement(ServerKnowledgeFeaturePage, props));
    await screen.findByRole("heading", { name: "Documents unavailable" }); expect(read(common.title)).toBeNull();
    navigate(page, { kind: "shared-list" }, "show-legacy");
    expect(await screen.findByRole("button", { name: "Read " + legacy.title })).toBeTruthy(); expect(read(department.title)).toBeNull();
  });
});
