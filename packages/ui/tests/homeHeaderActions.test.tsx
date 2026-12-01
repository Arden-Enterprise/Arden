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
    active: true, view: "knowledge", createdDraftId: null, contextOpen: false, onToggleContext: vi.fn() }));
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
    const types = within(screen.getByRole("region", { name: "Browse by type" })).getAllByRole("button");
    expect(types.map(button => button.querySelector("strong")?.textContent))
      .toEqual(["Policy & Standard", "Procedure", "Guide", "Reference", "Lessons Learned"]);
    expect(types.every(button => !/\d/.test(button.textContent ?? ""))).toBe(true);
    expect(screen.queryByRole("heading", { name: "Collections" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Newly published" })).toBeNull();
    await waitFor(() => expect(screen.getAllByRole("button", { name: /Manage handbooks/ })).toHaveLength(1));

    expect(screen.queryByRole("group", { name: "Organization views" })).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /Shared with me/ }));
    expect(screen.queryByRole("button", { name: /Manage handbooks/ })).toBeNull();

    const refresh = screen.getByRole("button", { name: "Refresh" });
    expect(refresh.className).toContain("island-icon-button");
    const calls = listPublished.mock.calls.length;
    await act(async () => { fireEvent.click(refresh); });
    await waitFor(() => expect(listPublished.mock.calls.length).toBeGreaterThan(calls));
  });

  it("opens the Organization feed in a modal, restores focus on close, and opens a selected publication", async () => {
    const item: api.PublishedKnowledge = { id: "org-version", draftId: "org-document", title: "Recently published guide", classification: "INTERNAL",
      targetReaders: { mode: "ORGANIZATION", departmentId: null }, responsibleDepartmentId: "hr", contentHash: "hash",
      body: "Guide body", mimeType: "text/plain", publishedAt: "2026-11-29T00:00:00Z", validFrom: "2026-11-29T00:00:00Z", validUntil: null };
    const old = { ...item, id: "older-version", draftId: "other-document", title: "Earlier publication date", publishedAt: "2026-11-28T00:00:00Z" };
    const restricted = { ...item, id: "restricted", title: "Department-only guide",
      targetReaders: { mode: "DEPARTMENT" as const, departmentId: "hr" } };
    const listPublished = vi.spyOn(api, "listPublishedKnowledge").mockImplementation(async (_platform, _org, scope) =>
      scope === "ORGANIZATION" ? [old, item] : [restricted]);
    const load = vi.spyOn(api, "loadPublishedKnowledge").mockResolvedValue(item);
    vi.spyOn(api, "loadKnowledgeCatalog").mockResolvedValue({ canManage: false, collections: [] });
    vi.spyOn(api, "loadKnowledgeOptions").mockResolvedValue({ departments: [], audiences: [] });
    vi.spyOn(api, "listKnowledgeDrafts").mockResolvedValue([]);
    vi.spyOn(api, "listPublishedVersions").mockResolvedValue({ items: [] });
    renderHome();
    const opener = await screen.findByRole("button", { name: "Newly published" });
    expect(opener.getAttribute("aria-haspopup")).toBe("dialog");
    expect(screen.queryByRole("dialog", { name: "Newly published" })).toBeNull();
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole("dialog", { name: "Newly published" });
    const table = await within(dialog).findByRole("table", { name: "Newly published documents" });
    const columns = within(table).getAllByRole("columnheader");
    expect(columns.map(column => (column.textContent ?? "").replace(/[^A-Z ]/g, "")))
      .toEqual(["DOCUMENT", "TYPE", "OWNER", "AUTHOR", "UPDATED"]);
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map(row => row.textContent)).toEqual([expect.stringContaining(item.title), expect.stringContaining(old.title)]);
    expect(within(dialog).queryByText(restricted.title)).toBeNull();
    expect(listPublished).toHaveBeenLastCalledWith("web", "org", "ORGANIZATION");
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(screen.queryByRole("dialog", { name: "Newly published" })).toBeNull();
    expect(document.activeElement).toBe(opener);
    fireEvent.click(opener);
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Newly published" })).getByRole("button", { name: /Recently published guide/ }));
    await screen.findByRole("heading", { name: item.title });
    expect(load).toHaveBeenCalledWith("web", "org", item.id);
    expect(screen.queryByRole("dialog", { name: "Newly published" })).toBeNull();
  });
});
