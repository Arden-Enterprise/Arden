// @vitest-environment jsdom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyKnowledgeMetadata } from "@arden/domain";
import * as api from "../src/shared/api-client";
import { ServerKnowledgeFeaturePage } from "../src/knowledge/ServerKnowledgeFeaturePage";
import { installTestDialogs } from "./dialogTestSupport";

vi.mock("../src/knowledge/ArdenRichTextEditor", () => ({ ArdenDocumentView: () => null, ArdenRichTextEditor: () => null }));
vi.mock("../src/shared/WorkspaceTopbar", () => ({ WorkspaceTopbar: () => null }));

let restoreDialogs: () => void;
beforeEach(() => { restoreDialogs = installTestDialogs(); });
afterEach(() => { cleanup(); restoreDialogs(); vi.restoreAllMocks(); });

function draft(overrides: Partial<api.KnowledgeDraftRecord> = {}): api.KnowledgeDraftRecord {
  return { id: "draft", organizationId: "org", title: "Synthetic working guide", classification: "INTERNAL",
    status: "ACTIVE", hasPendingSubmission: false, body: "Useful synthetic guidance.", responsibleDepartmentId: "hr",
    targetScopeType: "ORGANIZATION",
    management: { ...emptyKnowledgeMetadata(), type: "Guide", version: "1.0" },
    targetReaders: { mode: "ORGANIZATION", departmentId: null, memberIds: [] },
    currentVersion: { id: "revision", version: 1, mimeType: "text/plain", contentHash: "a".repeat(64) },
    createdAt: "2026-11-19T00:00:00Z", updatedAt: "2026-11-19T00:00:00Z", ...overrides };
}

async function open(value: api.KnowledgeDraftRecord, catalogUnavailable = false) {
  vi.spyOn(api, "listPublishedKnowledge").mockResolvedValue([]);
  vi.spyOn(api, "loadKnowledgeOptions").mockResolvedValue({ departments: [{ id: "hr", name: "HR" }], audiences: [], primaryDepartmentId: "hr" });
  const catalog = vi.spyOn(api, "loadKnowledgeCatalog");
  if (catalogUnavailable) catalog.mockRejectedValue(new Error("Synthetic catalog outage"));
  else catalog.mockResolvedValue({ canManage: false, topics: [], collections: [] });
  vi.spyOn(api, "listKnowledgeDrafts").mockResolvedValue([value]);
  vi.spyOn(api, "listKnowledgeSubmissions").mockResolvedValue([]);
  vi.spyOn(api, "listKnowledgeReviewBoard").mockResolvedValue({ items: [], decided: [] });
  vi.spyOn(api, "listKnowledgeDraftVersions").mockResolvedValue([]);
  vi.spyOn(api, "loadKnowledgeDraft").mockResolvedValue(value);
  render(createElement(ServerKnowledgeFeaturePage, { platform: "web", organizationId: "org", organizationName: "Synthetic organization",
    active: true, view: "knowledge", routeRequest: { location: { kind: "draft", id: "draft" }, navigationId: "draft" }, contextOpen: false, onToggleContext: vi.fn() }));
  const button = await screen.findByRole("button", { name: "Submit for review", exact: true });
  await waitFor(() => expect(api.listKnowledgeSubmissions).toHaveBeenCalled());
  await act(async () => { await vi.mocked(api.listKnowledgeSubmissions).mock.results[0]?.value; });
  return button;
}

describe("Topic-free contribution readiness", () => {
  it.each([false, true])("submits without Topics even when catalog is unavailable: %s", async unavailable => {
    const submit = vi.spyOn(api, "submitKnowledgeDraft").mockResolvedValue({ status: "PENDING_REVIEW" } as api.KnowledgeSubmission);
    const button = await open(draft(), unavailable);
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(screen.queryByLabelText(/Topic|Collection/)).toBeNull();
    expect(screen.getByRole("button", { name: "← Drafts", exact: true })).toBeTruthy();
    fireEvent.click(button);
    await waitFor(() => expect(submit).toHaveBeenCalledWith("web", "org", "draft", 1, expect.any(String)));
  });

  // A missing version (the stepper supplies one) or a stale department is saved before submitting, so neither blocks Submit.
  it.each([
    [{ title: "" }, "Enter a title."],
    [{ management: { ...emptyKnowledgeMetadata(), version: "1.0" } }, "Choose a type."],
    [{ targetReaders: null }, "Choose who can read this document."],
    [{ targetReaders: { mode: "SELECTED_MEMBERS", departmentId: null, memberIds: [] } }, "Select at least 2 members."],
    [{ hasPublishedVersion: true }, "Add a change note."],
    [{ body: "" }, "Add text to the document."],
  ] satisfies [Partial<api.KnowledgeDraftRecord>, string][])("explains incomplete drafts before sending: %j", async (changes, message) => {
    const submit = vi.spyOn(api, "submitKnowledgeDraft");
    const button = await open(draft(changes));
    expect(button.hasAttribute("disabled")).toBe(false);
    fireEvent.click(button);
    const error = await screen.findByText(message);
    expect(error.closest("label, fieldset, .arden-document-field")).toBeTruthy();
    expect(submit).not.toHaveBeenCalled();
  });

  it("does not save an unchanged draft, and saves pending changes before submitting them", async () => {
    const value = draft();
    const save = vi.spyOn(api, "saveKnowledgeDraft").mockResolvedValue({ ...value,
      title: "Revised guide", currentVersion: { ...value.currentVersion, version: 2 } });
    const submit = vi.spyOn(api, "submitKnowledgeDraft").mockResolvedValue({ status: "PENDING_REVIEW" } as api.KnowledgeSubmission);
    const button = await open(value);
    await new Promise(resolve => setTimeout(resolve, 1500));
    expect(save).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Revised guide" } });
    fireEvent.click(button);
    await waitFor(() => expect(submit).toHaveBeenCalledWith("web", "org", "draft", 2, expect.any(String)));
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]![3]).toBe(1);
    expect(save.mock.calls[0]![4]).toMatchObject({ title: "Revised guide" });
  });

  it.each([false, true])("saves a replacement PDF on its own, also after an earlier failed save: %s", async afterFailure => {
    const value = draft({ currentVersion: { id: "revision", version: 1, mimeType: "application/pdf", contentHash: "a".repeat(64) } });
    const replaced = { ...value, currentVersion: { ...value.currentVersion, version: 2 } };
    const replace = vi.spyOn(api, "replaceKnowledgePdf").mockResolvedValue(replaced);
    const save = vi.spyOn(api, "saveKnowledgeDraft").mockRejectedValue(new api.ApiError(503, "UNAVAILABLE", "Try again later."));
    await open(value);
    if (afterFailure) {
      fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Retitled guide" } });
      await waitFor(() => expect(save).toHaveBeenCalled(), { timeout: 3000 });
      expect(await screen.findByText("Couldn’t save changes.")).toBeTruthy();
    }
    const file = new File(["%PDF-1.4 synthetic"], "replacement.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText("Replace PDF"), { target: { files: [file] } });
    // Decision 0040: there is no Save button, so the chosen file must be saved without any other change.
    await waitFor(() => expect(replace).toHaveBeenCalledOnce(), { timeout: 3000 });
    expect(replace.mock.calls[0]![4]).toBe(file);
    expect(await screen.findByText("All changes saved")).toBeTruthy();
  });

  it("retries a failed PDF replacement with the file still selected", async () => {
    const value = draft({ currentVersion: { id: "revision", version: 1, mimeType: "application/pdf", contentHash: "a".repeat(64) } });
    const replace = vi.spyOn(api, "replaceKnowledgePdf").mockRejectedValueOnce(new Error("Synthetic outage"))
      .mockResolvedValueOnce({ ...value, currentVersion: { ...value.currentVersion, version: 2 } });
    await open(value);
    const file = new File(["%PDF-1.4 synthetic"], "replacement.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText("Replace PDF"), { target: { files: [file] } });
    await screen.findByText("Couldn’t save changes.");
    expect(screen.getByText("replacement.pdf")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry", exact: true }));
    await screen.findByText("All changes saved");
    expect(replace.mock.calls.map(call => call[4])).toEqual([file, file]);
  });

  it("saves a legacy draft with Topic cleared, no Collection and unchanged readers", async () => {
    const value = draft({ management: { ...emptyKnowledgeMetadata(), type: "Guide", version: "1.0", topicId: "legacy-topic" } });
    const save = vi.spyOn(api, "saveKnowledgeDraft").mockResolvedValue({ ...value,
      title: "Updated title", currentVersion: { ...value.currentVersion, version: 2 } });
    await open(value);
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Updated title" } });
    // Decision 0040: there is no Save button; the draft saves itself shortly after the change.
    expect(screen.queryByRole("button", { name: "Save changes", exact: true })).toBeNull();
    expect(screen.getByText("Saving…")).toBeTruthy();
    await waitFor(() => expect(save).toHaveBeenCalledOnce(), { timeout: 3000 });
    expect(await screen.findByText("All changes saved")).toBeTruthy();
    expect(save.mock.calls[0]![4]).toMatchObject({ management: { type: "Guide", version: "1.0" },
      targetReaders: value.targetReaders });
    expect(save.mock.calls[0]![4]).not.toHaveProperty("collectionId");
    expect(save.mock.calls[0]![4]?.management).not.toHaveProperty("topicId");
    expect(value.management?.topicId).toBe("legacy-topic");
  });
});
