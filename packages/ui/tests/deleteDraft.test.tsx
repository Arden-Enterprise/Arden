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
  fireEvent.click(screen.getByRole("button", { name: "Refresh My Documents" }));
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

it.each([true, false, undefined])("offers deletion only when Core reports eligibility (%s)", async canDelete => {
  const list = vi.spyOn(api, "listKnowledgeDrafts").mockResolvedValue([{ ...draft, canDelete }]);
  vi.spyOn(api, "listKnowledgeSubmissions").mockResolvedValue([]);
  vi.spyOn(api, "listPublicationRenewals").mockResolvedValue([]);
  vi.spyOn(api, "loadKnowledgeOptions").mockResolvedValue({ departments: [], audiences: [] });
  vi.spyOn(api, "deleteKnowledgeDraft").mockResolvedValue({ deleted: true });
  render(createElement(ServerKnowledgeFeaturePage, {
    platform: "web", organizationId: "org", organizationName: "Example", view: "knowledge", active: true,
    createdDraftId: null, contextOpen: false, onToggleContext: vi.fn(),
    routeRequest: { location: { kind: "my-documents" }, navigationId: "docs" },
  }));
  await screen.findByRole("button", { name: "Open details for Unfinished guide" });
  if (canDelete) {
    fireEvent.click(screen.getByRole("button", { name: "Delete draft Unfinished guide" }));
    list.mockResolvedValue([]);
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete draft" }));
    await screen.findByText("Draft deleted");
    await screen.findByText("No documents yet");
    expect(screen.queryByRole("heading", { name: draft.title })).toBeNull();
  } else expect(screen.queryByRole("button", { name: "Delete draft Unfinished guide" })).toBeNull();
});

it("manages named PDF shares from the document table without review actions", async () => {
  const pdf = { ...draft, title: "Travel PDF", mimeType: "application/pdf" as const };
  vi.spyOn(api, "listKnowledgeDrafts").mockResolvedValue([pdf]);
  vi.spyOn(api, "listKnowledgeSubmissions").mockResolvedValue([]);
  vi.spyOn(api, "listPublicationRenewals").mockResolvedValue([]);
  vi.spyOn(api, "loadKnowledgeOptions").mockResolvedValue({ departments: [], audiences: [] });
  vi.spyOn(api, "findKnowledgeReaders").mockResolvedValue([
    { id: "owner", name: "Travel Author", email: "author@example.test" },
    { id: "reader", name: "Travel Reader", email: "reader@example.test" },
  ]);
  const recipient = { shareId: "grant", membershipId: "reader", name: "Travel Reader", email: "reader@example.test",
    active: true, sharedAt: "2026-11-30T00:00:00Z" };
  const requests = vi.spyOn(api, "apiRequest")
    .mockResolvedValueOnce({ enabled: true, recipientLimit: 3, recipients: [] })
    .mockResolvedValueOnce({ enabled: true, recipientLimit: 3, recipients: [recipient] })
    .mockResolvedValueOnce({ enabled: true, recipientLimit: 3, recipients: [] });
  render(createElement(ServerKnowledgeFeaturePage, {
    platform: "web", organizationId: "org", organizationName: "Example", view: "knowledge", active: true,
    authorEmail: "author@example.test", createdDraftId: null, contextOpen: false, onToggleContext: vi.fn(),
    routeRequest: { location: { kind: "my-documents" }, navigationId: "docs" },
  }));
  fireEvent.click(await screen.findByRole("button", { name: "Share Travel PDF" }));
  const modal = within(screen.getByRole("dialog", { name: "Share PDF" }));
  const query = await modal.findByRole("searchbox", { name: "Add people by name or email" });
  fireEvent.change(query, { target: { value: "travel" } });
  fireEvent.click(await modal.findByRole("button", { name: /Add Travel Reader/ }));
  expect(modal.queryByRole("button", { name: /Add Travel Author/ })).toBeNull();
  fireEvent.click(modal.getByRole("button", { name: "Share" }));
  fireEvent.click(await modal.findByRole("button", { name: "Revoke access for Travel Reader" }));
  await modal.findByText("Revoked access for Travel Reader");
  const path = "/api/v1/organizations/org/knowledge/drafts/draft/shares";
  expect(requests).toHaveBeenNthCalledWith(1, "web", path);
  expect(requests).toHaveBeenNthCalledWith(2, "web", path, { method: "POST", body: '{"recipientMembershipIds":["reader"]}' });
  expect(requests).toHaveBeenNthCalledWith(3, "web", `${path}/grant/revoke`, { method: "POST" });
  expect(screen.queryByRole("columnheader", { name: "STATUS" })).toBeNull();
});
