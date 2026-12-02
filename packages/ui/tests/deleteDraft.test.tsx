// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { installTestDialogs } from "./dialogTestSupport";
import * as api from "../src/shared/api-client";
import { DeleteDraftDialog } from "../src/knowledge/DeleteDraftDialog";
import { ServerKnowledgeFeaturePage } from "../src/knowledge/ServerKnowledgeFeaturePage";

let restore: () => void;
beforeEach(() => { restore = installTestDialogs(); });
afterEach(() => { cleanup(); restore(); vi.restoreAllMocks(); });
const draft: api.KnowledgeDraftSummary = {
  id: "draft", organizationId: "org", title: "Unfinished guide", classification: "INTERNAL",
  canDelete: true, responsibleDepartmentId: null, targetScopeType: null,
  versionId: "version", mimeType: "text/plain", contentHash: "hash",
  currentVersion: 3, hasPendingSubmission: false,
  createdAt: "2026-11-30T00:00:00Z", updatedAt: "2026-11-30T00:00:00Z",
};

function dialog(platform: "web" | "desktop" = "web") {
  const callbacks = { onClose: vi.fn(), onDeleted: vi.fn(), onRefresh: vi.fn() };
  const view = render(createElement(DeleteDraftDialog, { draft, platform, organizationId: "org", ...callbacks }));
  return { ...callbacks, ...view };
}

it.each(["web", "desktop"] as const)("confirms the named draft and exact revision on %s", async platform => {
  let complete!: (value: { deleted: true }) => void;
  const remove = vi.spyOn(api, "deleteKnowledgeDraft").mockReturnValue(new Promise(resolve => { complete = resolve; }));
  const view = dialog(platform);
  const modal = screen.getByRole("alertdialog", { name: "Delete this draft?" });
  expect(within(modal).getByText("Unfinished guide")).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep draft" }));
  fireEvent.click(screen.getByRole("button", { name: "Keep draft" }));
  expect(view.onClose).toHaveBeenCalledOnce();
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Delete draft" }));
  expect(remove).toHaveBeenCalledWith(platform, "org", "draft", 3);
  expect(screen.getByRole("button", { name: "Deleting…" }).hasAttribute("disabled")).toBe(true);
  complete({ deleted: true });
  await waitFor(() => expect(view.onDeleted).toHaveBeenCalledOnce());
});

it("keeps a failed confirmation available for retry", async () => {
  const remove = vi.spyOn(api, "deleteKnowledgeDraft").mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ deleted: true });
  const view = dialog();
  fireEvent.click(screen.getByRole("button", { name: "Delete draft" }));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Couldn’t delete this draft. Try again.");
  expect(view.onDeleted).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Delete draft" }));
  await waitFor(() => expect(view.onDeleted).toHaveBeenCalledOnce());
  expect(remove).toHaveBeenCalledTimes(2);
});

it.each([404, 409, 412])("requires a refreshed selection after a %s conflict", async status => {
  vi.spyOn(api, "deleteKnowledgeDraft").mockRejectedValue(new api.ApiError(status, "Refresh the document."));
  const view = dialog();
  fireEvent.click(screen.getByRole("button", { name: "Delete draft" }));
  await screen.findByRole("alert");
  expect(screen.queryByRole("button", { name: "Delete draft" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Refresh drafts" }));
  expect(view.onRefresh).toHaveBeenCalledOnce();
});

it("ignores a late successful mutation after leaving the dialog", async () => {
  let complete!: (value: { deleted: true }) => void;
  vi.spyOn(api, "deleteKnowledgeDraft").mockReturnValue(new Promise(resolve => { complete = resolve; }));
  const view = dialog();
  fireEvent.click(screen.getByRole("button", { name: "Delete draft" }));
  view.unmount(); complete({ deleted: true });
  await Promise.resolve();
  expect(view.onDeleted).not.toHaveBeenCalled();
});

it.each([true, false, undefined])("offers deletion in Publishing Drafts only when Core reports eligibility (%s)", async canDelete => {
  const list = vi.spyOn(api, "listKnowledgeDrafts").mockResolvedValue([{ ...draft, canDelete }]);
  vi.spyOn(api, "listKnowledgeSubmissions").mockResolvedValue([]);
  vi.spyOn(api, "loadKnowledgeOptions").mockResolvedValue({ departments: [], audiences: [] });
  const remove = vi.spyOn(api, "deleteKnowledgeDraft").mockResolvedValue({ deleted: true });
  render(createElement(ServerKnowledgeFeaturePage, {
    platform: "web", organizationId: "org", organizationName: "Example", view: "knowledge", active: true,
    contextOpen: false, onToggleContext: vi.fn(),
    routeRequest: { location: { kind: "drafts" }, navigationId: "drafts" },
  }));
  const table = await screen.findByRole("table", { name: "Drafts" });
  const action = within(table).queryByRole("button", { name: `Delete draft ${draft.title}` });
  if (!canDelete) {
    expect(action).toBeNull();
    expect(remove).not.toHaveBeenCalled();
    return;
  }
  expect(action).not.toBeNull();
  fireEvent.click(action!);
  list.mockResolvedValue([]);
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete draft" }));
  await waitFor(() => expect(remove).toHaveBeenCalledWith("web", "org", draft.id, draft.currentVersion));
  await waitFor(() => expect(screen.queryByRole("button", { name: `Delete draft ${draft.title}` })).toBeNull());
});

it("keeps unsubmitted copies from Private reachable under Publishing Drafts", async () => {
  const origin = { ...draft, id: "copy", title: "Contributed PDF", mimeType: "application/pdf" as const };
  vi.spyOn(api, "listKnowledgeDrafts").mockResolvedValue([origin]);
  vi.spyOn(api, "listKnowledgeSubmissions").mockResolvedValue([]);
  vi.spyOn(api, "loadKnowledgeOptions").mockResolvedValue({ departments: [], audiences: [] });
  const load = vi.spyOn(api, "loadKnowledgeDraft").mockResolvedValue({ ...origin,
    currentVersion: { id: origin.versionId, version: origin.currentVersion, mimeType: origin.mimeType, contentHash: "hash" },
    status: "ACTIVE", body: "",
  });
  render(createElement(ServerKnowledgeFeaturePage, {
    platform: "web", organizationId: "org", organizationName: "Example", view: "knowledge", active: true,
    contextOpen: false, onToggleContext: vi.fn(),
    routeRequest: { location: { kind: "drafts" }, navigationId: "contributions" },
  }));
  const table = await screen.findByRole("table", { name: "Drafts" });
  fireEvent.click(within(table).getByRole("button", { name: origin.title }));
  await screen.findByRole("button", { name: "← Drafts" });
  expect(load).toHaveBeenCalledWith("web", "org", origin.id);
});
