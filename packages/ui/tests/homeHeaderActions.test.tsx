// @vitest-environment jsdom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installTestDialogs } from "./dialogTestSupport";
import * as api from "../src/shared/api-client";
import { ServerKnowledgeFeaturePage } from "../src/knowledge/ServerKnowledgeFeaturePage";

vi.mock("../src/knowledge/ArdenRichTextEditor", () => ({ ArdenDocumentView: () => null, ArdenRichTextEditor: () => null }));

let restoreDialogs: () => void;
beforeEach(() => { restoreDialogs = installTestDialogs(); });
afterEach(() => { cleanup(); restoreDialogs(); vi.restoreAllMocks(); });

function renderHome() {
  render(createElement(ServerKnowledgeFeaturePage, { platform: "web", organizationId: "org", organizationName: "Test",
    active: true, view: "knowledge", contextOpen: false, onToggleContext: vi.fn() }));
}

describe("Home header actions", () => {
  it("keeps one Handbook management action on Home and removes the duplicate Organization register", async () => {
    const listPublished = vi.spyOn(api, "listPublishedKnowledge").mockResolvedValue([]);
    vi.spyOn(api, "listKnowledgeDrafts").mockResolvedValue([]);
    vi.spyOn(api, "listKnowledgeSubmissions").mockResolvedValue([]);
    vi.spyOn(api, "listKnowledgeReviewBoard").mockResolvedValue({ items: [], decided: [] });
    vi.spyOn(api, "loadKnowledgeOptions").mockResolvedValue({ departments: [], audiences: [], primaryDepartmentId: null });
    vi.spyOn(api, "loadKnowledgeCatalog").mockResolvedValue({ canManage: true, collections: [] });
    vi.spyOn(api, "listPublicationRenewals").mockResolvedValue([]);
    renderHome();

    for (const name of ["Browse by type", "Handbooks"]) {
      expect((await screen.findByRole("heading", { name })).tagName).toBe("H2");
    }
    const typesRegion = within(screen.getByRole("region", { name: "Browse by type" }));
    const types = typesRegion.getAllByRole("button", { name: /^(Policy|Procedure|Guide|Reference|Case Study)$/ });
    expect(types.map(button => button.querySelector("strong")?.textContent))
      .toEqual(["Policy", "Procedure", "Guide", "Reference", "Case Study"]);
    expect(typesRegion.getAllByRole("button")).toHaveLength(5);
    expect(screen.queryByRole("button", { name: "Master List" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Knowledge Base" })).toBeNull();
    expect(types.every(button => !/\d/.test(button.textContent ?? ""))).toBe(true);
    expect(screen.queryByRole("heading", { name: "Collections" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Newly published" })).toBeTruthy();
    await waitFor(() => expect(screen.getAllByRole("button", { name: /Manage handbooks/ })).toHaveLength(1));

    expect(screen.queryByRole("group", { name: "Organization views" })).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("tablist", { name: "Home knowledge" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "My reports" })).toBeNull();

    const refresh = screen.getByRole("button", { name: "Refresh" });
    expect(refresh.className).toContain("island-icon-button");
    const calls = listPublished.mock.calls.length;
    await act(async () => { fireEvent.click(refresh); });
    await waitFor(() => expect(listPublished.mock.calls.length).toBeGreaterThan(calls));
  });

  it("shows the Organization release feed below Handbooks and opens a selected publication", async () => {
    const item: api.PublishedKnowledge = { id: "org-version", draftId: "org-document", title: "Recently published guide", classification: "INTERNAL",
      targetReaders: { mode: "ORGANIZATION", departmentId: null }, responsibleDepartmentId: "hr", contentHash: "hash",
      body: "Guide body", mimeType: "text/plain", publishedAt: "2026-11-29T00:00:00Z", validFrom: "2026-11-29T00:00:00Z", validUntil: null };
    const old = { ...item, id: "older-version", draftId: "other-document", title: "Earlier publication date", publishedAt: "2026-11-28T00:00:00Z" };
    const restricted = { ...item, id: "restricted", title: "Department-only guide",
      targetReaders: { mode: "DEPARTMENT" as const, departmentId: "hr" } };
    const listPublished = vi.spyOn(api, "listPublishedKnowledge").mockImplementation(async (_platform, _org, scope) =>
      scope === "ORGANIZATION" ? [old, item] : [restricted]);
    const load = vi.spyOn(api, "loadPublishedKnowledge").mockResolvedValue(item);
    vi.spyOn(api, "loadKnowledgeCatalog").mockResolvedValue({
      canManage: false, collections: Array.from({ length: 8 }, (_, index) => ({
        id: `handbook-${index + 1}`, name: `Handbook ${index + 1}`, description: "", cover: "handbook" as const,
        status: "ACTIVE" as const, allowedTypes: ["Guide"], documentIds: [item.id], version: 1,
      })),
    });
    vi.spyOn(api, "loadKnowledgeOptions").mockResolvedValue({ departments: [], audiences: [] });
    vi.spyOn(api, "listKnowledgeDrafts").mockResolvedValue([]);
    vi.spyOn(api, "listPublishedVersions").mockResolvedValue({ items: [] });
    renderHome();
    const releases = await screen.findByRole("region", { name: "Newly published" });
    const handbooks = screen.getByRole("region", { name: "Handbooks" });
    expect(await within(handbooks).findByRole("button", { name: "Handbook 6" })).toBeTruthy();
    expect(within(handbooks).getAllByRole("button", { name: /^Handbook \d+$/ })).toHaveLength(6);
    expect(within(handbooks).queryByRole("button", { name: "Handbook 7" })).toBeNull();
    fireEvent.click(within(handbooks).getByRole("button", { name: "Next page" }));
    expect(within(handbooks).getAllByRole("button", { name: /^Handbook \d+$/ })).toHaveLength(2);
    expect(within(handbooks).getByRole("button", { name: "Handbook 7" })).toBeTruthy();
    expect(handbooks.compareDocumentPosition(releases) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Newly published" })).toBeNull();
    const table = within(releases).getByRole("table", { name: "Newly published documents" });
    const columns = within(table).getAllByRole("columnheader");
    expect(columns.map(column => (column.textContent ?? "").replace(/[^A-Z ]/g, "")))
      .toEqual(["DOCUMENT", "TYPE", "OWNER", "AUTHOR", "UPDATED"]);
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map(row => row.textContent)).toEqual([expect.stringContaining(item.title), expect.stringContaining(old.title)]);
    expect(within(releases).queryByText(restricted.title)).toBeNull();
    expect(listPublished).toHaveBeenLastCalledWith("web", "org", "ORGANIZATION");
    fireEvent.click(within(releases).getByRole("button", { name: /Recently published guide/ }));
    await screen.findByRole("heading", { name: item.title });
    expect(load).toHaveBeenCalledWith("web", "org", item.id);
    expect(screen.queryByRole("dialog", { name: "Newly published" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Home" }));
    expect(await screen.findByRole("region", { name: "Newly published" })).toBeTruthy();
  });

  it("refuses to open a Newly published row if its readership narrowed out of Organization scope or its version mismatches", async () => {
    const item: api.PublishedKnowledge = { id: "org-version", draftId: "org-document", title: "Narrowed guide", classification: "INTERNAL",
      targetReaders: { mode: "ORGANIZATION", departmentId: null }, responsibleDepartmentId: "hr", contentHash: "hash",
      body: "Guide body", mimeType: "text/plain", publishedAt: "2026-11-29T00:00:00Z", validFrom: "2026-11-29T00:00:00Z", validUntil: null };
    vi.spyOn(api, "listPublishedKnowledge").mockImplementation(async (_platform, _org, scope) =>
      scope === "ORGANIZATION" ? [item] : []);
    vi.spyOn(api, "loadKnowledgeCatalog").mockResolvedValue({ canManage: false, collections: [] });
    vi.spyOn(api, "loadKnowledgeOptions").mockResolvedValue({ departments: [], audiences: [] });
    vi.spyOn(api, "listKnowledgeDrafts").mockResolvedValue([]);
    vi.spyOn(api, "listPublishedVersions").mockResolvedValue({ items: [] });
    vi.spyOn(api, "loadPublishedKnowledge").mockResolvedValue({
      ...item,
      targetReaders: { mode: "DEPARTMENT", departmentId: "hr" },
    });
    renderHome();
    const releases = await screen.findByRole("region", { name: "Newly published" });
    fireEvent.click(within(releases).getByRole("button", { name: /Narrowed guide/ }));
    expect(await screen.findByText("This document is unavailable in Home.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Document information" })).toBeNull();
    expect(screen.getByRole("region", { name: "Newly published" })).toBeTruthy();
  });
});
