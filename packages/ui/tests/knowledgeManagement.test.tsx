// @vitest-environment jsdom
import { createElement, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { KnowledgeLibraryBrowse, emptyLibraryFilters, filterLibrary } from "../src/knowledge/KnowledgeLibraryBrowse";
import { KnowledgeHomeBrowse } from "../src/knowledge/KnowledgeHomeBrowse";
import { KnowledgeMasterList } from "../src/knowledge/KnowledgeMasterList";
import { KnowledgeCatalogEditor } from "../src/knowledge/KnowledgeCatalogEditor";
import { KnowledgeMetadataFields, editableKnowledgeMetadata } from "../src/knowledge/KnowledgeMetadataFields";
import { emptyKnowledgeMetadata } from "@arden/domain";
import * as api from "../src/shared/api-client";
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const collection = { id: "collection", name: "Employee handbook", description: "Start here", status: "ACTIVE" as const, version: 1,
  cover: "handbook" as const, documentIds: ["readable"] };
const catalog: api.KnowledgeCatalog = { canManage: false, collections: [collection] };
const publication: api.PublishedKnowledge = { id: "readable", draftId: "draft", title: "Working together", classification: "INTERNAL",
  targetReaders: { mode: "ORGANIZATION", departmentId: null },
  responsibleDepartmentId: "hr", responsibleDepartmentName: "HR", contentHash: "hash",
  publishedAt: "2026-11-12T10:00:00Z", validFrom: "2026-11-12T10:00:00Z", validUntil: null,
  management: { type: "Guide", version: "1.0",
    expirationDate: null, changeNote: "", releaseKind: "NEW" } };
function homeOverview(items: api.PublishedKnowledge[], options: Partial<Parameters<typeof KnowledgeHomeBrowse>[0]> = {}) {
  return createElement(KnowledgeHomeBrowse, {
    source: "organization", state: { status: "ready", items }, catalog, catalogError: "", catalogLoading: false,
    filters: emptyLibraryFilters(), query: "", onFilters: vi.fn(), onBrowseMasterList: vi.fn(),
    onOpen: vi.fn(), onManage: vi.fn(), onRetry: vi.fn(), ...options,
  });
}

describe("knowledge management components", () => {
  it("keeps a selected active Collection visible when its last document disappears", () => {
    const current = { ...catalog, collections: [{ ...collection, documentIds: [] }] };
    render(createElement(KnowledgeLibraryBrowse, { items: [], catalog: current, catalogError: "", query: "",
      filters: { ...emptyLibraryFilters(), collectionId: collection.id }, onFilters: vi.fn(), showHandbookFilter: true, onOpen: vi.fn() }));
    const select = screen.getByRole("combobox", { name: "Handbook" }) as HTMLSelectElement;
    expect(select.value).toBe(collection.id);
    expect(select.selectedOptions[0]?.textContent).toBe(collection.name);
    expect(screen.getByText("No documents available")).toBeTruthy();
  });
  it("reports a catalog outage on Home without disabling type shortcuts", () => {
    const onBrowseMasterList = vi.fn();
    render(homeOverview([], { catalog: null, catalogError: "Catalog is unavailable.", onBrowseMasterList }));
    expect(screen.getByText("Catalog is unavailable.")).toBeTruthy();
    expect(screen.queryByText("No handbooks available.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Guide" }));
    expect(onBrowseMasterList).toHaveBeenCalledWith({ ...emptyLibraryFilters(), type: "Guide" });
  });
  it("uses exact canonical fields, not title prefixes, and keeps sort/filter behavior deterministic", () => {
    // Decision 0021: there is no Document Code to search.
    expect(filterLibrary([publication], catalog, "ARD-123", emptyLibraryFilters())).toHaveLength(0);
    expect(filterLibrary([publication], catalog, "HR", emptyLibraryFilters())).toHaveLength(1);
    expect(filterLibrary([publication], catalog, "", { ...emptyLibraryFilters(), type: "Procedure" })).toEqual([]);
    expect(filterLibrary([publication], catalog, "", { ...emptyLibraryFilters(), collectionId: "forged" })).toEqual([]);
    const legacy = { ...publication, id: "legacy", title: "Policy guide", management: null };
    expect(filterLibrary([legacy], catalog, "", { ...emptyLibraryFilters(), type: "Guide" })).toEqual([]);
  });
  it("browses a handbook in Knowledge Base and keeps management off member Home", () => {
    const onOpen = vi.fn();
    function Browse() {
      const [filters, setFilters] = useState<ReturnType<typeof emptyLibraryFilters> | null>(null);
      return filters ? createElement(KnowledgeMasterList, {
        state: { status: "ready", items: [publication] }, catalog, catalogError: "", query: "", onSearch: vi.fn(),
        filters, onFilters: setFilters, onOpen, onRefresh: vi.fn(), busy: false,
      }) : homeOverview([publication], { onBrowseMasterList: setFilters });
    }
    render(createElement(Browse));
    expect(screen.queryByRole("button", { name: /Manage handbooks/ })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Topics" })).toBeNull();
    const handbook = screen.getByRole("button", { name: /Employee handbook/ });
    expect(handbook.querySelector(".km-handbook-icon svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(handbook.querySelector("img")).toBeNull();
    fireEvent.click(handbook);
    expect(screen.getByRole("table", { name: "Knowledge Base" })).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Topic" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Read Working together" })); expect(onOpen).toHaveBeenCalledWith("readable");
    fireEvent.change(screen.getByRole("combobox", { name: "Type" }), { target: { value: "Procedure" } });
    expect(screen.getByText("No results")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" })); expect(screen.getByRole("button", { name: "Read Working together" })).toBeTruthy();
  });
  it("hides handbooks without readable publications", () => {
    render(homeOverview([]));
    expect(screen.queryByRole("button", { name: /Employee handbook/ })).toBeNull();
    expect(screen.getByText("No handbooks available.")).toBeTruthy();
  });
  it("paginates the active handbooks containing readable documents", () => {
    const items = Array.from({ length: 12 }, (_, index) => ({
      ...publication, id: `publication-${index}`, draftId: `draft-${index}`,
    }));
    const collections = items.map((item, index) => ({
      ...collection, id: `handbook-${index}`, name: `Handbook ${index + 1}`, description: "", documentIds: [item.id],
    }));
    const overview = render(homeOverview(items, { catalog: { canManage: false, collections } }));
    const handbooks = within(screen.getByRole("region", { name: "Handbooks" }));
    expect(handbooks.getAllByRole("button", { name: /^Handbook \d+\b/ })).toHaveLength(6);
    expect(handbooks.queryByRole("button", { name: /Handbook 11/ })).toBeNull();
    fireEvent.click(handbooks.getByRole("button", { name: "Next page" }));
    expect(handbooks.getAllByRole("button", { name: /^Handbook \d+\b/ })).toHaveLength(6);
    expect(handbooks.getByRole("button", { name: /^Handbook 11\b/ })).toBeTruthy();
    overview.unmount();
    render(createElement(KnowledgeLibraryBrowse, { items, catalog: { canManage: false, collections },
      query: "", filters: emptyLibraryFilters(), showHandbookFilter: true, onFilters: vi.fn(), onOpen: vi.fn() }));
    expect(within(screen.getByRole("combobox", { name: "Handbook" })).getByRole("option", { name: "Handbook 11" })).toBeTruthy();
  });
  it("offers only unassigned Organization publications, even if restricted sources are readable", () => {
    const department = { ...publication, id: "department", title: "Department-only guide",
      targetReaders: { mode: "DEPARTMENT" as const, departmentId: "hr", memberIds: [] } };
    const selected = { ...publication, id: "selected", title: "Selected-member guide",
      targetReaders: { mode: "SELECTED_MEMBERS" as const, departmentId: null, memberIds: ["admin", "reader"] } };
    const legacy = { ...publication, id: "legacy", title: "Unmapped legacy guide", targetReaders: null };
    render(createElement(KnowledgeCatalogEditor, { platform: "web", organizationId: "org", catalog: { ...catalog, canManage: true, collections: [] },
      publications: [publication, department, selected, legacy], onSaved: vi.fn().mockResolvedValue(undefined), onClose: vi.fn() }));
    expect(screen.getByRole("button", { name: `Move ${publication.title}` })).toBeTruthy();
    expect(screen.queryByText(department.title)).toBeNull();
    expect(screen.queryByText(selected.title)).toBeNull();
    expect(screen.queryByText(legacy.title)).toBeNull();
    fireEvent.change(screen.getByRole("searchbox", { name: "Find organization documents" }), { target: { value: department.title } });
    expect(screen.getByText("No matching documents.")).toBeTruthy();
  });
  it("shows a truthful empty Collection picker when only restricted publications are supplied", () => {
    render(createElement(KnowledgeCatalogEditor, { platform: "web", organizationId: "org", catalog: { ...catalog, canManage: true },
      publications: [{ ...publication, targetReaders: { mode: "DEPARTMENT", departmentId: "hr" } }],
      onSaved: vi.fn(), onClose: vi.fn() }));
    expect(screen.getByText("No documents here.")).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
  it("does not default readership, shows optional expiration, and looks up explicit members", async () => {
    vi.spyOn(api, "findKnowledgeReaders").mockResolvedValue([{ id: "reader", name: "Selected colleague",
      email: "colleague@example.test", department: "HR" }]);
    const onReaders = vi.fn();
    const view = render(createElement(KnowledgeMetadataFields, { value: emptyKnowledgeMetadata(), readers: null, departments: [],
      busy: false, isUpdate: false, platform: "web", organizationId: "org", onChange: vi.fn(), onReaders }));
    expect((screen.getByRole("combobox", { name: "Read access" }) as HTMLSelectElement).value).toBe("");
    expect(screen.getByLabelText(/^Expiration Date/)).toBeTruthy(); expect(screen.queryByLabelText(/Effective Date/)).toBeNull(); expect(screen.queryByLabelText("Change Note *")).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "Read access" }), { target: { value: "SELECTED_MEMBERS" } });
    expect(onReaders).toHaveBeenCalledWith({ mode: "SELECTED_MEMBERS", departmentId: null, memberIds: [] });
    view.rerender(createElement(KnowledgeMetadataFields, { value: emptyKnowledgeMetadata(), readers: { mode: "SELECTED_MEMBERS", departmentId: null, memberIds: [] },
      departments: [], busy: false, isUpdate: true, platform: "web", organizationId: "org", onChange: vi.fn(), onReaders }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Add people by name or email" }), { target: { value: "colleague@example" } });
    // Decision 0021: suggestions show the name, full email and department, like sharing in Google Drive.
    const suggestion = await screen.findByRole("button", { name: "Add Selected colleague, colleague@example.test" });
    expect(suggestion.textContent).toContain("colleague@example.test · HR");
    expect(api.findKnowledgeReaders).toHaveBeenLastCalledWith("web", "org", "colleague@example", []);
    fireEvent.click(suggestion); expect(onReaders).toHaveBeenLastCalledWith({ mode: "SELECTED_MEMBERS", departmentId: null, memberIds: ["reader"] });
  });
  it("has no Topic or Collection picker in contribution", () => {
    const props = { value: emptyKnowledgeMetadata(), readers: null, departments: [],
      busy: false, isUpdate: false, platform: "web" as const, organizationId: "org",
      onChange: vi.fn(), onReaders: vi.fn() };
    render(createElement(KnowledgeMetadataFields, props));
    expect(screen.queryByLabelText(/Topic|Collection|Handbook/)).toBeNull();
    expect(screen.queryByText(/Ask an Org Admin to add a Topic/)).toBeNull();
  });
  it("clears retired Topic input on new saves without modifying historical response metadata", () => {
    const legacy = { ...publication.management!, topicId: "legacy-topic", topicName: "Legacy topic", effectiveDate: "2027-01-01" };
    expect(editableKnowledgeMetadata(legacy)).toEqual({ type: "Guide", version: "1.0", expirationDate: null, changeNote: "", summary: "" });
    expect(legacy.topicId).toBe("legacy-topic");
    expect(legacy.topicName).toBe("Legacy topic");
    expect(editableKnowledgeMetadata(legacy)).not.toHaveProperty("effectiveDate");
  });
  it("says when a pasted email is not a member of the organization (decision 0021)", async () => {
    vi.spyOn(api, "findKnowledgeReaders").mockResolvedValue([]);
    render(createElement(KnowledgeMetadataFields, { value: emptyKnowledgeMetadata(), readers: { mode: "SELECTED_MEMBERS", departmentId: null, memberIds: [] },
      departments: [], busy: false, isUpdate: false, platform: "web", organizationId: "org", onChange: vi.fn(), onReaders: vi.fn() }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Add people by name or email" }), { target: { value: "outsider@other.test" } });
    expect(await screen.findByText("No member with this email in this organization.")).toBeTruthy();
  });
});
