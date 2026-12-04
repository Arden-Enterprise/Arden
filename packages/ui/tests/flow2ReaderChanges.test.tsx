// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installTestDialogs } from "./dialogTestSupport";
import * as api from "../src/shared/api-client";
import { ServerKnowledgeFeaturePage } from "../src/knowledge/ServerKnowledgeFeaturePage";

vi.mock("../src/knowledge/ArdenRichTextEditor", () => ({
  ArdenDocumentView: () => createElement("div", { className: "arden-blocknote-document" }, "Managers approve claims."),
  ArdenRichTextEditor: () => null,
}));
vi.mock("../src/shared/WorkspaceTopbar", () => ({ WorkspaceTopbar: () => null }));

let restoreDialogs: () => void;
beforeEach(() => { restoreDialogs = installTestDialogs(); });
afterEach(() => { cleanup(); restoreDialogs(); vi.restoreAllMocks(); });

const departments = [{ id: "hr", name: "HR" }, { id: "ops", name: "Operations" }];

function commonApi() {
  vi.spyOn(api, "listPublishedKnowledge").mockResolvedValue([]);
  vi.spyOn(api, "loadKnowledgeOptions").mockResolvedValue({ departments, audiences: [], primaryDepartmentId: "hr" });
  vi.spyOn(api, "loadKnowledgeCatalog").mockResolvedValue({ canManage: false, collections: [] });
}

function render_(view: "knowledge" | "review-queue", openMyContributions = false) {
  render(createElement(ServerKnowledgeFeaturePage, { platform: "web", organizationId: "org", organizationName: "Test",
    active: true, view, contextOpen: false, onToggleContext: vi.fn(),
    routeRequest: openMyContributions ? { location: { kind: "submissions" }, navigationId: "contributions" } : null }));
}

describe("T2.2 reviewer approves fewer readers", () => {
  function reviewDetail(readers: api.TargetReaders | null, requestType?: api.KnowledgeSubmission["requestType"]): api.KnowledgeReviewDetail {
    return { id: "submission", draftId: "draft", snapshotVersionId: "snapshot", title: "Synthetic guide",
      classification: "INTERNAL", responsibleDepartmentId: "hr", targetScopeType: "ORGANIZATION", targetDepartmentId: null,
      contentHash: "a".repeat(64), status: "PENDING_REVIEW", publicationState: "NONE",
      submittedAt: "2026-11-14T09:00:00Z", publishedVersionId: null, decisionComment: null, requestType,
      proposedTargetReaders: readers, body: "Synthetic body", mimeType: "text/plain", submittedByMembershipId: "author",
      proposedReaders: readers ? { mode: readers.mode, department: readers.departmentId ? { id: readers.departmentId, name: "HR" } : null,
        members: readers.memberIds.map((membershipId, index) => ({ membershipId, displayName: ["An", "Binh", "Chi"][index] ?? null })) } : null };
  }

  async function openReview(detail: api.KnowledgeReviewDetail) {
    commonApi();
    vi.spyOn(api, "listKnowledgeDrafts").mockResolvedValue([]);
    vi.spyOn(api, "listKnowledgeSubmissions").mockResolvedValue([]);
    vi.spyOn(api, "listKnowledgeReviewBoard").mockResolvedValue({ items: [{ submissionId: detail.id,
      snapshotId: detail.snapshotVersionId, title: detail.title, departmentId: "hr", classification: "INTERNAL",
      submittedAt: detail.submittedAt, approvalBlocked: false, requestType: detail.requestType }], decided: [] });
    vi.spyOn(api, "loadKnowledgeReview").mockResolvedValue(detail);
    const decide = vi.spyOn(api, "decideKnowledgeReview").mockResolvedValue({ ...detail, status: "APPROVED" });
    render_("review-queue");
    fireEvent.click(await screen.findByRole("button", { name: /Synthetic guide/ }));
    const approve = await screen.findByRole("button", { name: "Approve", exact: true });
    await waitFor(() => expect(approve.hasAttribute("disabled")).toBe(false));
    return decide;
  }

  async function confirmApproval() {
    fireEvent.click(screen.getByRole("button", { name: "Approve", exact: true }));
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve", exact: true }));
    return dialog;
  }

  it.each([
    { teamTag: "Legacy team", projectTag: "Legacy project" },
    { teamTag: null, projectTag: null },
  ])("omits team and project metadata from older submissions ($teamTag / $projectTag)", async (legacyTags) => {
    const readers: api.TargetReaders = { mode: "ORGANIZATION", departmentId: null, memberIds: [] };
    await openReview({ ...reviewDetail(readers), ...legacyTags });

    const details = within(screen.getByRole("region", { name: "SUBMITTED DETAILS" }));
    expect(details.queryByText("Readers")).toBeNull();
    expect(details.queryByText("Everyone in organization")).toBeNull();
    expect(within(screen.getByRole("region", { name: "Read access" })).getByText("Everyone in organization")).toBeTruthy();
    expect(details.getByText("Across departments")).toBeTruthy();
    expect(details.queryByText("Team / project")).toBeNull();
    expect(details.queryByText(/Legacy team|Legacy project|All teams|All projects/)).toBeNull();
  });

  it("shows AI evidence on demand and keeps the decision manual", async () => {
    const detail = { ...reviewDetail(null, "CONTENT"), reviewAiAvailable: true };
    const ai = vi.spyOn(api, "runSubmissionReview").mockResolvedValue({
      contractVersion: 1, requestId: "request", snapshotVersionId: detail.snapshotVersionId,
      snapshotContentHash: detail.contentHash,
      summary: [{ text: "Describes the reimbursement process.", citation: { excerpt: "Managers approve claims.", page: null } }],
      checks: [{ category: "CLARITY", text: "Verify which manager approves.", citation: { excerpt: "Managers approve claims.", page: null } }],
    });
    const decide = await openReview(detail);
    expect(ai).not.toHaveBeenCalled();
    const runAi = screen.getByRole("button", { name: "Review with AI" });
    // The card names itself once; its action is a short Run beside the title.
    expect(runAi.textContent).toBe("Review with AI");
    fireEvent.click(runAi);
    expect(screen.queryByRole("button", { name: /Review with AI|Run/ })).toBeNull();
    const result = await screen.findByRole("region", { name: "AI review results" });
    expect(within(result).getByText("Describes the reimbursement process.")).toBeTruthy();
    const open = within(result).getByRole("button", { name: "Open check 1 source" });
    fireEvent.click(open);
    await waitFor(() => expect(screen.getByText("Managers approve claims.").classList.contains("is-review-source")).toBe(true));
    expect(open.getAttribute("aria-current")).toBe("location");
    expect(within(result).queryByText("Managers approve claims.")).toBeNull();
    expect(decide).not.toHaveBeenCalled();
    await confirmApproval();
    await waitFor(() => expect(decide).toHaveBeenCalledOnce());
  });

  it("offers one PDF source button per cited page for the same summary point", async () => {
    const detail = { ...reviewDetail(null, "CONTENT"), mimeType: "application/pdf", reviewAiAvailable: true };
    vi.spyOn(api, "runSubmissionReview").mockResolvedValue({
      contractVersion: 2, requestId: "request", snapshotVersionId: detail.snapshotVersionId,
      snapshotContentHash: detail.contentHash,
      summary: [{ text: "Combines steps and examples.", citation: { excerpt: "The first step.", page: 5 },
        additionalCitations: [{ excerpt: "Practice the pattern.", page: 5 }, { excerpt: "An example.", page: 7 }] }],
      checks: [],
    });
    await openReview(detail);
    fireEvent.click(screen.getByRole("button", { name: "Review with AI" }));
    const result = await screen.findByRole("region", { name: "AI review results" });
    const pageFive = within(result).getByRole("button", { name: "Open summary 1 source on page 5" });
    const pageSeven = within(result).getByRole("button", { name: "Open summary 1 source on page 7" });
    fireEvent.click(pageFive);
    expect(pageFive.getAttribute("aria-current")).toBe("location");
    fireEvent.click(pageSeven);
    expect(pageFive.getAttribute("aria-current")).toBeNull();
    expect(pageSeven.getAttribute("aria-current")).toBe("location");
  });

  it("approves the proposed readers without sending approved readers", async () => {
    const decide = await openReview(reviewDetail({ mode: "SELECTED_MEMBERS", departmentId: null, memberIds: ["m1", "m2", "m3"] }));
    expect(screen.getByRole("button", { name: "Edit" }).getAttribute("aria-expanded")).toBe("false");
    const dialog = await confirmApproval();
    expect(within(dialog).getByText("An, Binh, Chi")).toBeTruthy();
    expect(within(dialog).getByText("Who can read after publication")).toBeTruthy();
    expect(within(dialog).queryByText(/Originally requested/)).toBeNull();
    await waitFor(() => expect(decide).toHaveBeenCalledOnce());
    expect(decide.mock.calls[0]![6]).toBeUndefined();
  });

  it("keeps a subset of selected members, names them in the confirmation and sends only them", async () => {
    const directory = vi.spyOn(api, "findKnowledgeReaders").mockResolvedValue([
      { id: "m3", name: "Chi", email: "chi@example.test" },
      { id: "m2", name: "Binh", email: "binh@example.test" },
      { id: "m1", name: "An", email: "an@example.test" },
    ]);
    const decide = await openReview(reviewDetail({ mode: "SELECTED_MEMBERS", departmentId: null, memberIds: ["m1", "m2", "m3"] }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const members = screen.getByRole("list", { name: "Approved readers" });
    fireEvent.click(within(members).getByRole("checkbox", { name: "Chi" }));
    expect(screen.getByText("2 of 3 kept")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve", exact: true }));
    const confirmation = within(screen.getByRole("alertdialog"));
    expect(confirmation.getByText("Originally requested for")).toBeTruthy();
    expect(confirmation.getByText("The author will be notified that the reader scope was narrowed.")).toBeTruthy();
    const access = within(screen.getByRole("region", { name: "Read access" }));
    expect(access.getByText("Proposed by author")).toBeTruthy();
    expect(access.getByText("An, Binh, Chi")).toBeTruthy();
    expect(access.getByText("After approval")).toBeTruthy();
    expect(access.getByText("An, Binh")).toBeTruthy();
    expect(directory).not.toHaveBeenCalled();
    const approvedMembers = confirmation.getByRole("button", { name: "An, Binh" });
    fireEvent.click(approvedMembers);
    const approvedTags = await confirmation.findByRole("list", { name: "Approved readers" });
    expect(within(approvedTags).getAllByRole("listitem")).toHaveLength(2);
    expect(within(approvedTags).getByText("Binh")).toBeTruthy();
    expect(within(approvedTags).getByText("An").getAttribute("data-tooltip")).toBe("an@example.test");
    expect(directory).toHaveBeenLastCalledWith("web", "org", "", ["m1", "m2"]);
    const approvedDialog = screen.getByRole("dialog", { name: "Approved readers" });
    // Decision 0049: two kept readers can still be narrowed to one.
    expect(within(approvedDialog).getByRole("button", { name: "Remove An" })).toHaveProperty("disabled", false);
    fireEvent.click(within(approvedDialog).getByRole("button", { name: "Close dialog" }));
    const proposedMembers = confirmation.getByRole("button", { name: "An, Binh, Chi" });
    proposedMembers.focus();
    fireEvent.click(proposedMembers);
    const proposedTags = await confirmation.findByRole("list", { name: "Originally requested readers" });
    expect(confirmation.queryByRole("list", { name: "Approved readers" })).toBeNull();
    expect(within(proposedTags).getByText("Chi").getAttribute("data-tooltip")).toBe("chi@example.test");
    expect(directory).toHaveBeenLastCalledWith("web", "org", "", ["m1", "m2", "m3"]);
    const proposedDialog = screen.getByRole("dialog", { name: "Originally requested readers" });
    expect(within(proposedDialog).queryByRole("button", { name: /Remove / })).toBeNull();
    fireEvent(proposedDialog, new Event("cancel", { cancelable: true }));
    expect(confirmation.queryByRole("list", { name: "Originally requested readers" })).toBeNull();
    expect(document.activeElement).toBe(proposedMembers);
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Approve", exact: true }));
    await waitFor(() => expect(decide).toHaveBeenCalledOnce());
    expect(decide.mock.calls[0]![6]).toEqual({ mode: "SELECTED_MEMBERS", departmentId: null, memberIds: ["m1", "m2"] });
  });

  it("applies removals from a ten-member confirmation modal without changing the submitted readers", async () => {
    const memberIds = Array.from({ length: 10 }, (_, index) => `member-${index + 1}`);
    vi.spyOn(api, "findKnowledgeReaders").mockResolvedValue(memberIds.map((id, index) => ({
      id, name: `Reader ${index + 1}`, email: `reader${index + 1}@example.test`,
    })));
    const decide = await openReview(reviewDetail({ mode: "SELECTED_MEMBERS", departmentId: null, memberIds }));
    fireEvent.click(screen.getByRole("button", { name: "Approve", exact: true }));
    const confirmation = within(screen.getByRole("alertdialog"));
    fireEvent.click(confirmation.getByRole("button", { name: "10 selected members" }));
    const firstModal = within(screen.getByRole("dialog", { name: "Approved readers" }));
    fireEvent.click(await firstModal.findByRole("button", { name: "Remove Reader 10" }));
    fireEvent.click(firstModal.getByRole("button", { name: "Cancel" }));
    fireEvent.click(confirmation.getByRole("button", { name: "10 selected members" }));
    const reopened = within(screen.getByRole("dialog", { name: "Approved readers" }));
    expect(await reopened.findAllByRole("listitem")).toHaveLength(10);
    fireEvent.click(reopened.getByRole("button", { name: "Remove Reader 10" }));
    fireEvent.click(reopened.getByRole("button", { name: "Apply" }));
    expect(confirmation.getByRole("button", { name: "9 selected members" })).toBeTruthy();
    expect(confirmation.getByRole("button", { name: "10 selected members" })).toBeTruthy();
    fireEvent.click(confirmation.getByRole("button", { name: "Approve", exact: true }));
    await waitFor(() => expect(decide).toHaveBeenCalledOnce());
    expect(decide.mock.calls[0]![6]?.memberIds).toEqual(memberIds.slice(0, 9));
  });

  it("blocks approval while no member remains", async () => {
    const decide = await openReview(reviewDetail({ mode: "SELECTED_MEMBERS", departmentId: null, memberIds: ["m1", "m2", "m3"] }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const members = screen.getByRole("list", { name: "Approved readers" });
    fireEvent.click(within(members).getByRole("checkbox", { name: "Binh" }));
    fireEvent.click(within(members).getByRole("checkbox", { name: "Chi" }));
    expect(screen.queryByText("Keep at least 1 reader.")).toBeNull();
    expect(screen.getByRole("button", { name: "Apply" })).toHaveProperty("disabled", false);
    fireEvent.click(within(members).getByRole("checkbox", { name: "An" }));
    expect(screen.getByText("Keep at least 1 reader.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Apply" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Approve", exact: true }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Approve", exact: true }).hasAttribute("disabled")).toBe(false);
    expect(decide).not.toHaveBeenCalled();
  });

  it("narrows an organization-wide proposal to one department", async () => {
    const decide = await openReview(reviewDetail({ mode: "ORGANIZATION", departmentId: null, memberIds: [] }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("button", { name: "Approve", exact: true }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByRole("combobox", { name: "Reader department" }), { target: { value: "ops" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await confirmApproval();
    await waitFor(() => expect(decide).toHaveBeenCalledOnce());
    expect(decide.mock.calls[0]![6]).toEqual({ mode: "DEPARTMENT", departmentId: "ops", memberIds: [] });
  });

  it("keeps applied readers when cancelling a later edit and resets only on Apply", async () => {
    const decide = await openReview(reviewDetail({ mode: "ORGANIZATION", departmentId: null, memberIds: [] }));
    const access = within(screen.getByRole("region", { name: "Read access" }));
    fireEvent.click(access.getByRole("button", { name: "Edit" }));
    fireEvent.change(access.getByRole("combobox", { name: "Reader department" }), { target: { value: "ops" } });
    expect(access.getByText("Everyone in organization")).toBeTruthy();
    fireEvent.click(access.getByRole("button", { name: "Apply" }));

    fireEvent.click(access.getByRole("button", { name: "Edit" }));
    expect(access.getByRole("combobox", { name: "Reader department" })).toHaveProperty("value", "ops");
    fireEvent.change(access.getByRole("combobox", { name: "Reader department" }), { target: { value: "hr" } });
    fireEvent.keyDown(access.getByRole("combobox", { name: "Reader department" }), { key: "Escape" });
    expect(access.getByText("Operations")).toBeTruthy();

    fireEvent.click(access.getByRole("button", { name: "Edit" }));
    fireEvent.click(access.getByRole("button", { name: "Reset to proposed readers" }));
    expect(access.getByText("Operations")).toBeTruthy();
    fireEvent.click(access.getByRole("button", { name: "Apply" }));
    expect(access.getByText("Everyone in organization")).toBeTruthy();
    await confirmApproval();
    await waitFor(() => expect(decide).toHaveBeenCalledOnce());
    expect(decide.mock.calls[0]![6]).toBeUndefined();
  });

  it("searches within the submitted department even when a member has another primary department", async () => {
    const directory = vi.spyOn(api, "findKnowledgeReaders").mockResolvedValue([
      { id: "secondary", name: "Secondary Member", department: "Operations" },
    ]);
    await openReview(reviewDetail({ mode: "DEPARTMENT", departmentId: "hr", memberIds: [] }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.queryByRole("combobox", { name: "Members of HR" })).toBeNull();
    fireEvent.change(screen.getByRole("searchbox", { name: "Add people by name or email" }), { target: { value: "Secondary" } });
    expect(await screen.findByRole("button", { name: "Add Secondary Member" })).toBeTruthy();
    expect(directory).toHaveBeenCalledWith("web", "org", "Secondary", [], "submission");
  });

  it("shows the server refusal when the readers would widen", async () => {
    const decide = await openReview(reviewDetail({ mode: "ORGANIZATION", departmentId: null, memberIds: [] }));
    decide.mockRejectedValueOnce(new api.ApiError(409, "Approved readers can keep or narrow the proposed readers, never widen them.", "READERS_WIDENED"));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Reader department" }), { target: { value: "hr" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await confirmApproval();
    expect(await screen.findAllByText("Approved readers can keep or narrow the proposed readers, never widen them.")).not.toHaveLength(0);
  });

  it("offers no reader choice for a withdrawal or a legacy audience submission", async () => {
    await openReview(reviewDetail({ mode: "ORGANIZATION", departmentId: null, memberIds: [] }, "WITHDRAWAL"));
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    cleanup(); vi.restoreAllMocks();
    await openReview(reviewDetail(null));
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });
});

describe("T6.4 author requests a reader change or withdrawal", () => {
  const draft: api.KnowledgeDraftSummary = { id: "draft", organizationId: "org", title: "Leave policy", classification: "INTERNAL",
    responsibleDepartmentId: "hr", targetScopeType: "ORGANIZATION",
    versionId: "version", mimeType: "text/plain", contentHash: "hash", currentVersion: 1, hasPendingSubmission: false,
    targetReaders: { mode: "ORGANIZATION", departmentId: null, memberIds: [] },
    createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-01T00:00:00Z" };
  const published: api.KnowledgeSubmission = { id: "published", draftId: "draft", snapshotVersionId: "version", title: draft.title,
    classification: "INTERNAL", responsibleDepartmentId: "hr", targetScopeType: "ORGANIZATION", targetDepartmentId: null,
    contentHash: "hash", status: "APPROVED", publicationState: "ACTIVE", submittedAt: "2026-11-01T00:00:00Z",
    publishedVersionId: "publication", decisionComment: null, requestType: "CONTENT" };

  async function openContribution(submissions: api.KnowledgeSubmission[], summary = draft) {
    commonApi();
    vi.spyOn(api, "listKnowledgeDrafts").mockResolvedValue([summary]);
    const list = vi.spyOn(api, "listKnowledgeSubmissions").mockResolvedValue(submissions);
    vi.spyOn(api, "listKnowledgeReviewBoard").mockResolvedValue({ items: [], decided: [] });
    vi.spyOn(api, "listKnowledgeDraftVersions").mockResolvedValue([]);
    render_("knowledge", true);
    fireEvent.click((await screen.findAllByRole("button", { name: "Open details for Leave policy" }))[0]!);
    await screen.findByRole("button", { name: "Open draft" });
    return list;
  }

  async function openSubmission() {
    return within(await screen.findByRole("complementary", { name: "Leave policy" }));
  }

  it("requires a reason, then sends a withdrawal request and refreshes", async () => {
    const list = await openContribution([published]);
    const send = vi.spyOn(api, "requestPublicationChange").mockResolvedValue({ ...published, id: "request",
      status: "PENDING_REVIEW", publicationState: "NONE", requestType: "WITHDRAWAL", requestReason: "Outdated" });
    fireEvent.click(screen.getByRole("button", { name: "Withdraw document" }));
    const dialog = screen.getByRole("dialog", { name: "Request withdrawal" });
    expect(within(dialog).getByText(/leaves Home, search and Ask Arden/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Send for review" }));
    expect(within(dialog).getByText("Enter a reason.")).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Reason/ }), { target: { value: "  Outdated  " } });
    list.mockResolvedValue([published, { ...published, id: "request", status: "PENDING_REVIEW", publicationState: "NONE",
      requestType: "WITHDRAWAL", requestReason: "Outdated", submittedAt: "2026-11-15T00:00:00Z" }]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Send for review" }));
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send.mock.calls[0]!.slice(0, 4)).toEqual(["web", "org", "draft", { type: "WITHDRAWAL", reason: "Outdated" }]);
    await screen.findByText("Withdrawal sent for review");
    expect(screen.queryByRole("dialog", { name: "Request withdrawal" })).toBeNull();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Withdraw document" })).toBeNull());
    const submission = await openSubmission();
    expect(submission.getByText("Awaiting review")).toBeTruthy();
    expect(submission.getByText("Withdrawal")).toBeTruthy();
    expect(submission.getByText("Outdated")).toBeTruthy();
  });

  it("requires new readers and reuses the idempotency key when retrying the same request", async () => {
    await openContribution([published]);
    const send = vi.spyOn(api, "requestPublicationChange")
      .mockRejectedValueOnce(new api.ApiError(0, "Couldn’t confirm this action."))
      .mockResolvedValueOnce({ ...published, id: "request", status: "PENDING_REVIEW", publicationState: "NONE", requestType: "READER_CHANGE" });
    fireEvent.click(screen.getByRole("button", { name: "Change readers" }));
    const dialog = screen.getByRole("dialog", { name: "Request a reader change" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Reason/ }), { target: { value: "HR only" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send for review" }));
    expect(within(dialog).getByText("Choose the new readers.")).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByRole("combobox", { name: "New readers" }), { target: { value: "DEPARTMENT" } });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Reader department" }), { target: { value: "hr" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send for review" }));
    expect(await within(dialog).findByText("Couldn’t confirm this action.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Send for review" }));
    await screen.findByText("Reader change sent for review");
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0]![3]).toEqual({ type: "READER_CHANGE", reason: "HR only",
      targetReaders: { mode: "DEPARTMENT", departmentId: "hr", memberIds: [] } });
    expect(send.mock.calls[1]![4]).toBe(send.mock.calls[0]![4]);
  });

  it("cancels without sending anything", async () => {
    await openContribution([published]);
    const send = vi.spyOn(api, "requestPublicationChange");
    fireEvent.click(screen.getByRole("button", { name: "Change readers" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    { name: "an unpublished draft", submissions: [{ ...published, status: "REJECTED" as const, publicationState: "NONE" as const }] },
    { name: "a withdrawn publication", submissions: [{ ...published, publicationState: "WITHDRAWN" as const }] },
    { name: "a document with a pending request", submissions: [published, { ...published, id: "pending", status: "PENDING_REVIEW" as const,
      publicationState: "NONE" as const, submittedAt: "2026-11-15T00:00:00Z" }] },
  ])("offers no change request for $name", async ({ submissions }) => {
    await openContribution(submissions);
    expect(screen.queryByRole("button", { name: "Change readers" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Withdraw document" })).toBeNull();
  });

  describe("T6.3 the author retries a failed preparation", () => {
    const failed = (publicationFailure: api.KnowledgeSubmission["publicationFailure"]): api.KnowledgeSubmission =>
      ({ ...published, publicationState: "FAILED", publishedVersionId: null, publicationFailure });

    it("restarts a temporary failure without a new review and refreshes", async () => {
      const list = await openContribution([failed("TEMPORARY")]);
      const retry = vi.spyOn(api, "retryKnowledgePublication").mockResolvedValue({ ...failed(null), publicationState: "PREPARING" });
      const submission = await openSubmission();
      expect(submission.getByText(/Publication was interrupted/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Change readers" })).toBeNull();
      list.mockResolvedValue([{ ...failed(null), publicationState: "PREPARING" }]);
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(retry).toHaveBeenCalledWith("web", "org", "published"));
      await screen.findByText("Publication restarted");
      await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).toBeNull());
      expect(screen.getAllByText("Preparing publication").length).toBeGreaterThan(0);
    });

    it.each([
      { failure: "CONTENT" as const, copy: /Replace it in the draft and submit again/ },
      { failure: "SYSTEM" as const, copy: /Contact your administrator/ },
    ])("explains a $failure failure without offering a retry", async ({ failure, copy }) => {
      await openContribution([failed(failure)]);
      expect((await openSubmission()).getByText(copy)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    });
  });

  it.each([
    { by: "REVIEWER" as const, heading: "Withdrawn by a reviewer" },
    { by: "ORGANIZATION_ADMIN" as const, heading: "Withdrawn by an administrator" },
  ])("shows the author who withdrew the document and why (decision 0023, $by)", async ({ by, heading }) => {
    await openContribution([{ ...published, publicationState: "WITHDRAWN",
      withdrawal: { by, reason: "Figures are out of date", at: "2026-11-16T00:00:00Z" } }]);
    const submission = await openSubmission();
    expect(submission.getByText(heading)).toBeTruthy();
    expect(submission.getByText("Figures are out of date")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Withdraw document" })).toBeNull();
  });
});
