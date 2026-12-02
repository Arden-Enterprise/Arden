// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installTestDialogs } from "./dialogTestSupport";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import * as api from "../src/shared/api-client";
import { ServerKnowledgeFeaturePage } from "../src/knowledge/ServerKnowledgeFeaturePage";
import { AskArdenPage } from "../src/ask-arden/AskArdenPage";
import { ErrorBoundary } from "../src/shared/ErrorBoundary";

vi.mock("../src/knowledge/ArdenRichTextEditor", () => ({
  ArdenRichTextEditor: () => createElement("div", { "aria-label": "Document text" }),
  ArdenDocumentView: () => createElement("div", null, "Document content"),
}));

let restoreDialogs: () => void;
beforeEach(() => { restoreDialogs = installTestDialogs(); });
afterEach(() => {
  cleanup();
  restoreDialogs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mockKnowledge(publicationState: api.KnowledgeSubmission["publicationState"] = "PREPARING") {
  const draft: api.KnowledgeDraftRecord = {
    id: "draft", organizationId: "org", title: "Team guide", body: "Document content",
    classification: "INTERNAL", responsibleDepartmentId: "dept", targetScopeType: "DEPARTMENT",
    targetReaders: { mode: "DEPARTMENT", departmentId: "dept", memberIds: [] },
    hasPendingSubmission: false,
    createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z",
    currentVersion: { id: "version", version: 1, mimeType: "text/plain", contentHash: "private-hash" },
  };
  vi.spyOn(api, "listKnowledgeDrafts").mockResolvedValue([]);
  vi.spyOn(api, "listPublishedKnowledge").mockResolvedValue([]);
  vi.spyOn(api, "listKnowledgeReviewBoard").mockResolvedValue({ items: [], decided: [] });
  vi.spyOn(api, "loadKnowledgeOptions").mockResolvedValue({
    departments: [{ id: "dept", name: "Engineering" }], audiences: [{ id: "readers", name: "Engineering", kind: "DEPARTMENT_ALL", departmentId: "dept" }],
    primaryDepartmentId: "dept", organizationReviewerAvailable: true,
  });
  vi.spyOn(api, "loadKnowledgeDraft").mockResolvedValue(draft);
  vi.spyOn(api, "loadKnowledgeCatalog").mockResolvedValue({ canManage: false, collections: [] });
  vi.spyOn(api, "listKnowledgeSubmissions").mockResolvedValue([{
    id: "submission", draftId: "draft", snapshotVersionId: "version", title: draft.title,
    classification: "INTERNAL", responsibleDepartmentId: "dept", targetScopeType: "DEPARTMENT",
    targetDepartmentId: "dept", contentHash: "private-hash",
    status: "APPROVED", publicationState, submittedAt: "2026-10-01T00:00:00Z",
    publishedVersionId: publicationState === "ACTIVE" ? "publication" : null, decisionComment: null,
  }]);
}

describe("concise user-facing copy", () => {
  it.each([
    ["PREPARING", "Preparing publication"], ["ACTIVE", "Published"], ["FAILED", "Publication failed"],
  ] as const)("keeps %s publication state accurate without repeating it", async (state, label) => {
    mockKnowledge(state);
    render(createElement(ServerKnowledgeFeaturePage, {
      platform: "web", organizationId: "org", organizationName: "Example", view: "knowledge",
      active: true, routeRequest: { location: { kind: "draft", id: "draft" }, navigationId: "draft" }, contextOpen: false, onToggleContext: vi.fn(),
    }));
    await screen.findByRole("heading", { name: "Document details" });
    expect(screen.getByText("Reviewer", { selector: "dt" }).nextElementSibling?.textContent).toBe("Engineering reviewer");
    // The author's own department owns the draft; there is no department to choose.
    expect(screen.getByText("Department", { selector: "dt" }).nextElementSibling?.textContent).toBe("Engineering");
    expect(screen.queryByRole("combobox", { name: /department/i })).toBeNull();
    await waitFor(() => expect(screen.getAllByText(label)).toHaveLength(1));
    expect(screen.queryByText("private-hash")).toBeNull();
    expect(screen.queryByText(/atomic activation|governance metadata|active reviewer grant/i)).toBeNull();
    if (state !== "ACTIVE") expect(screen.queryByText("Published", { exact: true })).toBeNull();
  });

  it("does not claim an index is ready in the empty chat", () => {
    render(createElement(AskArdenPage, { platform: "web", organizationId: "org" }));
    expect(screen.queryByRole("combobox", { name: "Knowledge version scope" })).toBeNull();
    expect(screen.queryByText(/indexed|permission-aware/i)).toBeNull();
    expect((screen.getByRole("button", { name: "Send message" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Attachments aren’t available yet" })).toBeNull();
  });

  it.each(["DEPARTMENT", "ORGANIZATION"] as const)("shows the %s boundary before approving Target Readers", async (scope) => {
    mockKnowledge();
    vi.mocked(api.loadKnowledgeOptions).mockResolvedValue({
      departments: [{ id: "dept", name: "Engineering" }], primaryDepartmentId: "dept",
      audiences: [],
    });
    vi.mocked(api.listKnowledgeReviewBoard).mockResolvedValue({ items: [{
      submissionId: "submission", snapshotId: "version", title: "Group guide", departmentId: "dept",
      classification: "INTERNAL", submittedAt: "2026-10-01T00:00:00Z", approvalBlocked: false,
    }], decided: [] });
    vi.spyOn(api, "loadKnowledgeReview").mockResolvedValue({
      id: "submission", draftId: "draft", snapshotVersionId: "version", title: "Group guide",
      classification: "INTERNAL", responsibleDepartmentId: "dept", targetScopeType: scope,
      targetDepartmentId: scope === "DEPARTMENT" ? "dept" : null,
      proposedTargetReaders: { mode: scope, departmentId: scope === "DEPARTMENT" ? "dept" : null, memberIds: [] },
      contentHash: "private-hash", status: "PENDING_REVIEW", publicationState: "NONE",
      submittedAt: "2026-10-01T00:00:00Z", publishedVersionId: null, decisionComment: null,
      body: "Document content", mimeType: "text/plain", submittedByMembershipId: "author",
    });
    render(createElement(ServerKnowledgeFeaturePage, {
      platform: "web", organizationId: "org", organizationName: "Example", view: "review-queue",
      active: true, contextOpen: false, onToggleContext: vi.fn(),
    }));
    fireEvent.click(await screen.findByRole("button", { name: /Group guide/ }));
    await screen.findByRole("button", { name: "Approve", exact: true });
    const boundary = screen.getByText("Within").parentElement;
    expect(boundary?.textContent).toBe(`Within${scope === "DEPARTMENT" ? "Engineering" : "Across departments"}`);
    expect(within(screen.getByRole("region", { name: "Read access" }))
      .getByText(scope === "DEPARTMENT" ? "Engineering" : "Everyone in organization", { exact: true })).toBeTruthy();
    expect(screen.queryByText("private-hash")).toBeNull();
    const decide = vi.spyOn(api, "decideKnowledgeReview");
    fireEvent.change(screen.getByRole("textbox", { name: /Note to the author/ }), { target: { value: "Unsent review note" } });
    fireEvent.click(screen.getByRole("button", { name: "Reviews", exact: true }));
    fireEvent.click(screen.getByRole("button", { name: "Keep working" }));
    expect((screen.getByRole("textbox", { name: /Note to the author/ }) as HTMLTextAreaElement).value).toBe("Unsent review note");
    fireEvent.click(screen.getByRole("button", { name: "Reviews", exact: true }));
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(screen.queryByRole("button", { name: "Approve", exact: true })).toBeNull();
    expect(decide).not.toHaveBeenCalled();
  });

  it("keeps the source and reuses the create key on retry, then opens the saved draft", async () => {
    mockKnowledge();
    vi.spyOn(api, "listUploadedPdfs").mockResolvedValue([]);
    const created = vi.spyOn(api, "createKnowledgeDraft")
      .mockRejectedValueOnce(new api.ApiError(0, "Couldn’t confirm draft creation."))
      .mockResolvedValueOnce({ id: "draft", organizationId: "org", title: "Note", body: "Private text", classification: "INTERNAL", version: 1 });
    render(createElement(ServerKnowledgeFeaturePage, {
      platform: "web", organizationId: "org", organizationName: "Example", view: "knowledge", active: true,
      contextOpen: false, onToggleContext: vi.fn(),
      workspaceNotes: [{ id: "note", title: "Note", body: "Private text", updatedLabel: "", sourceVersionId: "saved-version" }],
      routeRequest: { location: { kind: "create" }, draftSource: "workspace:saved-version", navigationId: "create-1" },
    }));
    const source = await screen.findByRole("combobox", { name: "Source" }) as HTMLSelectElement;
    expect(source.value).toBe("workspace:saved-version");
    expect(screen.getByText("The draft is a copy. The original keeps its current access.")).toBeTruthy();
    expect(created).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
    expect(await screen.findByText("Couldn’t confirm draft creation.")).toBeTruthy();
    expect(source.value).toBe("workspace:saved-version");
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
    await screen.findByDisplayValue("Team guide");
    expect(created.mock.calls[1][4]).toBe(created.mock.calls[0][4]);
    expect(created.mock.calls[0][4]).toBeTruthy();
    expect(screen.queryByText(/request key|idempotency/i)).toBeNull();
  });

  it("does not expose an internal exception in the page fallback", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    function BrokenPage(): never { throw new Error("internal database diagnostic"); }
    render(createElement(ErrorBoundary, null, createElement(BrokenPage)));
    expect(screen.getByText("Couldn’t open this page")).toBeTruthy();
    expect(screen.queryByText("internal database diagnostic")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("saves on Back and offers to keep editing or discard only when the save fails", async () => {
    mockKnowledge();
    // Decision 0040: there is no Save button. Back saves first; a failed save asks before discarding.
    const save = vi.spyOn(api, "saveKnowledgeDraft").mockRejectedValue(new api.ApiError(503, "UNAVAILABLE", "Try again later."));
    render(createElement(ServerKnowledgeFeaturePage, {
      platform: "web", organizationId: "org", organizationName: "Example", view: "knowledge",
      active: true, routeRequest: { location: { kind: "draft", id: "draft" }, navigationId: "draft" }, contextOpen: false, onToggleContext: vi.fn(),
    }));
    await screen.findByRole("heading", { name: "Document details" });
    expect(screen.queryByRole("button", { name: "Save changes", exact: true })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Unsaved title" } });
    fireEvent.click(screen.getByRole("button", { name: "← Drafts", exact: true }));
    fireEvent.click(await screen.findByRole("button", { name: "Keep working" }));
    expect((screen.getByRole("textbox", { name: "Title" }) as HTMLInputElement).value).toBe("Unsaved title");
    expect(screen.getByText("Couldn’t save changes.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "← Drafts", exact: true }));
    fireEvent.click(await screen.findByRole("button", { name: "Discard changes" }));
    expect(screen.queryByRole("heading", { name: "Document details" })).toBeNull();
    expect(save).toHaveBeenCalled();
  });

  it("discards a new document form and starts the next form empty", async () => {
    mockKnowledge();
    const create = vi.spyOn(api, "createNewKnowledgeDraft");
    const openForm = (navigationId: string) => createElement(ServerKnowledgeFeaturePage, {
      platform: "web", organizationId: "org", organizationName: "Example", view: "knowledge",
      active: true, contextOpen: false, onToggleContext: vi.fn(),
      routeRequest: { location: { kind: "create" }, navigationId }, embedded: true,
    });
    const page = render(openForm("first"));
    const pdf = new File(["%PDF-1.7"], "Draft.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText("Choose PDF file"), { target: { files: [pdf] } });
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Never saved" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel", exact: true }));
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    page.rerender(openForm("second"));
    expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel", exact: true }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });
});
