// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../src/shared/api-client";
import * as maintenance from "../src/maintenance/maintenance-client";
import { ServerKnowledgeFeaturePage } from "../src/knowledge/ServerKnowledgeFeaturePage";
import { installTestDialogs } from "./dialogTestSupport";

vi.mock("../src/knowledge/ArdenRichTextEditor", () => ({ ArdenDocumentView: () => null }));
vi.mock("../src/knowledge/PdfReader", () => ({
  PdfReader: ({ title, base64, focus }: { title: string; base64: string; focus?: { excerpt?: string } | null }) =>
    <div data-testid="mock-pdf-reader" data-title={title} data-base64={base64} data-focus-excerpt={focus?.excerpt ?? ""}>PDF viewer</div>,
}));
vi.mock("../src/shared/WorkspaceTopbar", () => ({ WorkspaceTopbar: () => null }));
const liveChanges = vi.hoisted(() => ({ listeners: new Set<() => void>(),
  subscribe: (listener: () => void) => { liveChanges.listeners.add(listener); return () => { liveChanges.listeners.delete(listener); }; } }));
vi.mock("../src/notifications/NotificationProvider", () => ({ useNotifications: () => ({ subscribeChanges: liveChanges.subscribe }) }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
beforeEach(() => { vi.spyOn(document, "hidden", "get").mockReturnValue(false); });

const caseId = "11111111-1111-4111-8111-111111111111";
const assigned: maintenance.MaintenanceCase = { kind: "assigned", caseId, reporterStatus: "In Progress", title: "Synthetic policy",
  description: "Step 3 is wrong.", revision: 2, canDecide: true, canReassign: false, assigneeMembershipId: "reviewer",
  documentId: "doc", publishedVersionId: "v1" };
const props = { platform: "web" as const, organizationId: "org", organizationName: "Test", active: true,
  contextOpen: false, onToggleContext: vi.fn() };
const published: api.PublishedKnowledge = { id: "v1", draftId: "doc", title: "Synthetic policy", classification: "INTERNAL",
  targetReaders: { mode: "ORGANIZATION", departmentId: null }, responsibleDepartmentId: "hr", responsibleDepartmentName: "HR",
  contentHash: "hash", body: "Exact document content", mimeType: "text/plain", publishedAt: "2026-11-19T00:00:00Z",
  validFrom: "2026-11-19T00:00:00Z", validUntil: null, management: null };

function mockWorkspace(drafts: api.KnowledgeDraftSummary[] = []) {
  vi.spyOn(api, "listKnowledgeDrafts").mockResolvedValue(drafts);
  vi.spyOn(api, "listKnowledgeSubmissions").mockResolvedValue([]);
  vi.spyOn(api, "listPublishedKnowledge").mockImplementation(async (_platform, _org, scope) => scope === "SHARED" ? [] : [published]);
  vi.spyOn(api, "loadPublishedKnowledge").mockResolvedValue(published);
  vi.spyOn(api, "listClosedPublicationReports").mockResolvedValue({ items: [], nextCursor: null });
  vi.spyOn(api, "listKnowledgeReviewBoard").mockResolvedValue({ items: [], decided: [] });
  vi.spyOn(api, "loadKnowledgeOptions").mockResolvedValue({ departments: [], audiences: [] });
  vi.spyOn(api, "loadKnowledgeCatalog").mockResolvedValue({ canManage: false, collections: [] });
}

function openReviews() {
  mockWorkspace();
  vi.spyOn(maintenance, "listMaintenanceCasesPage").mockImplementation(async (_platform, _org, scope) => scope === "mine"
    ? { items: [], nextCursor: null }
    : { items: [{ kind: "queue", caseId, reporterStatus: "Submitted", title: "Synthetic policy", revision: 1 }], nextCursor: null });
  const getCase = vi.spyOn(maintenance, "getMaintenanceCase").mockResolvedValue(assigned);
  vi.spyOn(maintenance, "listMaintenanceHistory").mockResolvedValue({ items: [], nextCursor: null });
  vi.spyOn(maintenance, "listMaintenanceLinks").mockResolvedValue({ items: [] });
  const analysis = vi.spyOn(maintenance, "readMaintenanceAnalysis").mockResolvedValue(null as unknown as maintenance.AnalysisRun);
  const versions = vi.spyOn(maintenance, "listMaintenanceVersions").mockResolvedValue({ items: [], currentPublishedVersionId: null });
  const view = render(createElement(ServerKnowledgeFeaturePage, { ...props, view: "review-queue" }));
  const openCase = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Maintenance" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open Synthetic policy, Submitted" }));
  };
  return { getCase, analysis, versions, view, openCase };
}

async function writeNotes() {
  fireEvent.click(await screen.findByRole("button", { name: "More actions" }));
  fireEvent.click(screen.getByRole("button", { name: "Close without changes" }));
  fireEvent.change(await screen.findByLabelText("Reporter explanation"), { target: { value: "Step 3 now names the right menu." } });
  fireEvent.change(screen.getByLabelText("Reviewer rationale"), { target: { value: "Checked against the current screens." } });
}

describe("maintenance case actions", () => {
  it("loads the live correction comparison and hides the no-change path", async () => {
    const { getCase, openCase, versions } = openReviews();
    const v1 = { publishedVersionId: "v1", versionNo: 1, publishedAt: "2026-12-01T00:00:00Z", current: true };
    versions.mockResolvedValue({ items: [v1], currentPublishedVersionId: "v1" });
    getCase.mockResolvedValue({ ...assigned, canCloseWithoutChanges: false,
      correction: { status: "IN_REVIEW", ownerName: "Synthetic maintainer", canRequestAgain: false, canWithdraw: false } });
    vi.spyOn(maintenance, "listMaintenanceLinkSuggestions").mockResolvedValue({ suggestions: [], linkableCases: [] });
    vi.spyOn(maintenance, "listMaintenancePublicationRequests").mockResolvedValue({ items: [] });
    const compare = vi.spyOn(maintenance, "compareMaintenanceCase").mockResolvedValue({
      unavailable: false, fromVersionId: "v1", toVersionId: "v2", rows: [],
    });
    await openCase();
    expect(await screen.findByText(/one published version/)).toBeTruthy();
    getCase.mockResolvedValue({ ...assigned, canCloseWithoutChanges: false, publicationReady: true,
      publicationProof: { state: "applicable", outcome: "UPDATED", publishedVersionId: "v2" },
      correction: { status: "PUBLISHED", ownerName: "Synthetic maintainer", canRequestAgain: true, canWithdraw: false } });
    versions.mockResolvedValue({ items: [{ ...v1, current: false }, { ...v1, versionNo: 2, publishedVersionId: "v2" }],
      currentPublishedVersionId: "v2" });
    await act(async () => { for (const listener of liveChanges.listeners) listener(); });
    expect(await screen.findByRole("button", { name: "Confirm fix" })).toBeTruthy();
    await waitFor(() => expect(compare).toHaveBeenCalledWith("web", "org", caseId, "v1", "v2"));
    expect(screen.queryByText(/one published version/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("button", { name: "Needs more work" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close without changes" })).toBeNull();
  });

  it("reconciles history beyond the first page and keeps earlier messages", async () => {
    const { openCase } = openReviews();
    await openCase(); await writeNotes();
    const event = (sequence: number) => ({ sequence, eventType: "MESSAGE", message: `History event ${sequence}`, occurredAt: "2026-12-05T01:00:00Z" });
    vi.mocked(maintenance.listMaintenanceHistory).mockImplementation(async (_platform, _org, _case, cursor) => cursor
      ? { items: [event(21)], nextCursor: null }
      : { items: Array.from({ length: 20 }, (_, i) => event(i + 1)), nextCursor: "after-20" });
    await act(async () => { for (const listener of liveChanges.listeners) listener(); });
    expect(await screen.findByText("History event 21")).toBeTruthy();
    expect(screen.getByText("History event 1")).toBeTruthy();
    expect(screen.getByLabelText("Reporter explanation")).toHaveProperty("value", "Step 3 now names the right menu.");
  });

  it("keeps the no-analysis state quiet during live refresh and warns when case data fails", async () => {
    const { analysis, openCase } = openReviews();
    const warning = "Some case updates could not be loaded. Updates will retry automatically.";
    analysis.mockRejectedValue(new api.ApiError(404, "That case is unavailable.", "MAINTENANCE_UNAVAILABLE"));
    vi.spyOn(maintenance, "listMaintenanceLinkSuggestions").mockResolvedValue({ suggestions: [], linkableCases: [] });
    const publications = vi.spyOn(maintenance, "listMaintenancePublicationRequests").mockResolvedValue({ items: [] });
    await openCase();
    expect(await screen.findByText("No analysis has been started.")).toBeTruthy();

    const initialReads = analysis.mock.calls.length;
    await act(async () => { for (const listener of liveChanges.listeners) listener(); });
    expect(analysis.mock.calls.length).toBeGreaterThan(initialReads);
    expect(screen.queryByText(warning)).toBeNull();

    publications.mockRejectedValue(new api.ApiError(503, "Service unavailable."));
    await act(async () => { for (const listener of liveChanges.listeners) listener(); });
    expect(screen.getByText(warning)).toBeTruthy();
  });

  it("stops fast analysis reads while hidden and reconciles when visible again", async () => {
    const { analysis, openCase } = openReviews();
    analysis.mockResolvedValue({ runId: "run", state: "running", findings: [], attempt: 1 });
    await openCase(); await writeNotes();
    const calls = analysis.mock.calls.length;
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 1650)); });
    expect(analysis).toHaveBeenCalledTimes(calls);
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    analysis.mockResolvedValue({ runId: "run", state: "completed", findings: [], attempt: 1 });
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(analysis.mock.calls.length).toBeGreaterThan(calls);
  });

  it("does not overwrite a page loaded while background reconciliation was pending", async () => {
    const { view } = openReviews();
    const first: maintenance.MaintenanceCase = { kind: "queue", caseId, reporterStatus: "Submitted", title: "Synthetic policy", revision: 1 };
    const second = { ...first, caseId: "second", title: "Another policy" };
    const load = vi.mocked(maintenance.listMaintenanceCasesPage);
    load.mockResolvedValue({ items: [first], nextCursor: "page-2" });
    fireEvent.click(await screen.findByRole("button", { name: "Maintenance" }));
    await screen.findByRole("button", { name: "Open Synthetic policy, Submitted" });
    let finish!: (page: maintenance.MaintenanceCasePage) => void;
    load.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await act(async () => { for (const listener of liveChanges.listeners) listener(); });
    load.mockResolvedValueOnce({ items: [second], nextCursor: null });
    fireEvent.click(screen.getByRole("button", { name: /Load more/ }));
    await screen.findByRole("button", { name: "Open Another policy, Submitted" });
    await act(async () => { finish({ items: [first], nextCursor: "page-2" }); });
    expect(screen.getByRole("button", { name: "Open Another policy, Submitted" })).toBeTruthy();
    view.rerender(createElement(ServerKnowledgeFeaturePage, { ...props, view: "review-queue", canReview: false }));
    expect(screen.queryByText("Another policy")).toBeNull();
    expect(screen.queryByText("Synthetic policy")).toBeNull();
  });

  it("receives external case/history updates without losing typed notes", async () => {
    const { getCase, openCase, view } = openReviews();
    await openCase(); await writeNotes();
    const explanation = screen.getByLabelText("Reporter explanation");
    getCase.mockResolvedValue({ ...assigned, revision: 3 });
    vi.mocked(maintenance.listMaintenanceHistory).mockResolvedValue({ items: [
      { sequence: 1, message: "Reporter replied from another session", occurredAt: "2026-12-05T01:00:00Z" },
    ], nextCursor: null });
    await act(async () => { for (const listener of liveChanges.listeners) listener(); });
    expect(await screen.findByText("Reporter replied from another session")).toBeTruthy();
    expect(screen.getByLabelText("Reporter explanation")).toBe(explanation);
    expect(explanation).toHaveProperty("value", "Step 3 now names the right menu.");
    view.unmount(); expect(liveChanges.listeners.size).toBe(0);
  });

  it("drops loaded case content when realtime reconciliation reports revoked access", async () => {
    const { getCase, openCase } = openReviews();
    await openCase(); await writeNotes();
    getCase.mockRejectedValue(new api.ApiError(404, "Case unavailable"));
    await act(async () => { for (const listener of liveChanges.listeners) listener(); });
    expect(await screen.findByText("That case is unavailable")).toBeTruthy();
    expect(screen.queryByLabelText("Reporter explanation")).toBeNull();
    expect(screen.queryByText("Step 3 is wrong.")).toBeNull();
  });
  it("keeps the case and the reviewer's notes when a decision fails, then shows the latest case", async () => {
    const { getCase, openCase } = openReviews();
    const resolve = vi.spyOn(maintenance, "resolveMaintenanceCase")
      .mockRejectedValueOnce(new api.ApiError(409, "This case changed. Reload it and try again.", "MAINTENANCE_STALE"))
      .mockResolvedValueOnce({ ...assigned, reporterStatus: "Resolved", revision: 4, canDecide: false,
        reporterExplanation: "Step 3 now names the right menu." });
    await openCase();
    await writeNotes();
    getCase.mockResolvedValue({ ...assigned, revision: 3 });
    fireEvent.click(screen.getByRole("button", { name: "No change needed" }));

    expect((await screen.findByRole("alert")).textContent).toContain("This case changed while you were working");
    expect(screen.queryByText("That case is unavailable")).toBeNull();
    expect(screen.getByRole("heading", { name: "Synthetic policy" })).toBeTruthy();
    expect(screen.getByLabelText("Reporter explanation")).toHaveProperty("value", "Step 3 now names the right menu.");
    expect(screen.getByLabelText("Reviewer rationale")).toHaveProperty("value", "Checked against the current screens.");
    await waitFor(() => expect(getCase).toHaveBeenCalledTimes(2));

    // The retry uses the refreshed revision under a new key and clears the inline error once it succeeds.
    await waitFor(() => expect(screen.getByRole("button", { name: "No change needed" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "No change needed" }));
    await waitFor(() => expect(resolve).toHaveBeenCalledTimes(2));
    expect(resolve.mock.calls[1]![3]).toMatchObject({ expectedRevision: 3 });
    expect(resolve.mock.calls[1]![4]).not.toBe(resolve.mock.calls[0]![4]);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(await screen.findByText("Step 3 now names the right menu.")).toBeTruthy();
  });

  it("reopens the case without its sources when a failed action shows the reviewer lost access", async () => {
    const { getCase, versions, openCase } = openReviews();
    versions.mockResolvedValueOnce({ currentPublishedVersionId: "v2", items: [
      { publishedVersionId: "v1", versionNo: 1, publishedAt: "2026-11-19T00:00:00Z", current: false },
      { publishedVersionId: "v2", versionNo: 2, publishedAt: "2026-11-20T00:00:00Z", current: true }] })
      .mockRejectedValue(new api.ApiError(404, "That case is unavailable.", "MAINTENANCE_UNAVAILABLE"));
    vi.spyOn(maintenance, "compareMaintenanceCase").mockResolvedValue({ unavailable: false, rows: [{ kind: "added", text: "Restricted line" }] });
    vi.spyOn(maintenance, "resolveMaintenanceCase").mockRejectedValue(new api.ApiError(404, "That case is unavailable.", "MAINTENANCE_UNAVAILABLE"));
    await openCase();
    expect(await screen.findByText("Restricted line")).toBeTruthy();
    await writeNotes();
    getCase.mockResolvedValue({ kind: "queue", caseId, reporterStatus: "In Progress", title: "Synthetic policy", revision: 3, needsReassignment: true });
    fireEvent.click(screen.getByRole("button", { name: "No change needed" }));

    expect(await screen.findByText("Needs reassignment. You can no longer decide this case.")).toBeTruthy();
    expect(screen.queryByText("Restricted line")).toBeNull();
    expect((await screen.findByRole("alert")).textContent).toContain("That case is unavailable.");
  });

  it("removes the open case and its evidence when the refresh denies access entirely", async () => {
    const { getCase, openCase } = openReviews();
    const denied = new api.ApiError(404, "That case is unavailable.", "MAINTENANCE_UNAVAILABLE");
    vi.spyOn(maintenance, "readMaintenanceOriginal").mockResolvedValue({
      unavailable: false, publishedVersionId: "v1", text: "Restricted original",
    });
    vi.spyOn(maintenance, "resolveMaintenanceCase").mockRejectedValue(denied);
    await openCase();
    fireEvent.click(await screen.findByRole("button", { name: "Open reported version" }));
    expect(await screen.findByText("Restricted original")).toBeTruthy();
    await writeNotes();

    getCase.mockRejectedValue(denied);
    fireEvent.click(screen.getByRole("button", { name: "No change needed" }));

    expect(await screen.findByRole("heading", { name: "That case is unavailable" })).toBeTruthy();
    expect(screen.queryByText("Restricted original")).toBeNull();
    expect(screen.queryByText(assigned.description!)).toBeNull();
  });

  it.each([
    { failure: new Error("Connection lost"), replay: true },
    { failure: new api.ApiError(409, "This case changed.", "MAINTENANCE_STALE"), replay: false },
  ])("retries a question using the right command after $failure.message", async ({ failure, replay }) => {
    const { getCase, openCase } = openReviews();
    const refreshed = { ...assigned, revision: 3, description: "Refreshed case details." };
    const send = vi.spyOn(maintenance, "postMaintenanceMessage").mockRejectedValueOnce(failure)
      .mockResolvedValueOnce(refreshed);
    await openCase();
    fireEvent.click(await screen.findByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Ask reporter" }));
    const question = await screen.findByLabelText("Question for the reporter");
    fireEvent.change(question, { target: { value: "Does this still happen?" } });
    getCase.mockResolvedValue(refreshed);
    fireEvent.click(screen.getByRole("button", { name: "Ask", exact: true }));
    expect(await screen.findByText("Refreshed case details.")).toBeTruthy();
    expect(question).toHaveProperty("value", "Does this still happen?");

    fireEvent.click(screen.getByRole("button", { name: "Ask", exact: true }));
    await waitFor(() => expect(question).toHaveProperty("value", ""));
    const [, , , body, key] = send.mock.calls[1]!;
    expect(body).toEqual({ expectedRevision: replay ? 2 : 3, message: "Does this still happen?" });
    if (replay) expect(key).toBe(send.mock.calls[0]![4]);
    else expect(key).not.toBe(send.mock.calls[0]![4]);
  });

  it("follows an analysis that is still running when the case opens", async () => {
    const { analysis, openCase } = openReviews();
    analysis.mockResolvedValueOnce({ runId: "run", state: "running", findings: [], attempt: 1 })
      .mockResolvedValue({ runId: "run", state: "succeeded", attempt: 1,
        findings: [{ versionId: "v1", summary: "Step 3 still names the old menu." }] });
    await openCase();
    expect(await screen.findByText("Step 3 still names the old menu.", {}, { timeout: 4000 })).toBeTruthy();
    expect(analysis).toHaveBeenCalledTimes(2);
  }, 10_000);

  it("keeps a case opened in Reviews out of the existing My reports route", async () => {
    const { view, openCase } = openReviews();
    await openCase();
    await writeNotes();
    expect(screen.getByRole("textbox", { name: "Reporter explanation" })).toHaveProperty("value", "Step 3 now names the right menu.");
    view.rerender(createElement(ServerKnowledgeFeaturePage, { ...props, view: "knowledge",
      routeRequest: { location: { kind: "reports" }, navigationId: "show-reports" } }));
    expect(await screen.findByText("No reports yet")).toBeTruthy();
    expect(screen.queryByLabelText("Reporter explanation")).toBeNull();
  });

  it("opens a reported PDF version in the PDF viewer with a Download PDF link", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:reported-pdf");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const { openCase } = openReviews();
    const pdfBase64 = btoa("%PDF-1.4\n%%EOF\n");
    vi.spyOn(maintenance, "readMaintenanceOriginal").mockResolvedValue({
      unavailable: false, publishedVersionId: "v1", mimeType: "application/pdf", pdfBase64,
    });
    await openCase();
    fireEvent.click(await screen.findByRole("button", { name: "Open reported version" }));
    const reader = await screen.findByTestId("mock-pdf-reader");
    expect(reader.getAttribute("data-base64")).toBe(pdfBase64);
    expect(screen.queryByText("This original is unavailable.")).toBeNull();
    expect((await screen.findByRole("link", { name: "Download PDF" })).getAttribute("href")).toBe("blob:reported-pdf");
  });

  it("shows the expired banner, disables No change needed, displays anchor location, and supports Claim & Load more (T-19)", async () => {
    mockWorkspace();
    const case2Id = "22222222-2222-4222-8222-222222222222";
    const listPage = vi.spyOn(maintenance, "listMaintenanceCasesPage")
      .mockResolvedValueOnce({
        items: [{ kind: "queue", caseId, reporterStatus: "Submitted", title: "Synthetic policy", revision: 1 }],
        nextCursor: "2026-12-01T00:00:00.000Z|11111111-1111-4111-8111-111111111111",
      })
      .mockResolvedValueOnce({
        items: [{ kind: "queue", caseId: case2Id, reporterStatus: "Submitted", title: "Second policy", revision: 1 }],
        nextCursor: null,
      });
    const claimable: maintenance.MaintenanceCase = {
      ...assigned,
      reporterStatus: "Submitted",
      assigneeMembershipId: null,
      canDecide: false,
      canClaim: true,
      canReassign: true,
      anchorPage: 4,
      anchorPassage: "Section 4.2",
      pinnedVersionExpired: true,
    };
    const getCase = vi.spyOn(maintenance, "getMaintenanceCase").mockResolvedValue(claimable);
    const claim = vi.spyOn(maintenance, "claimMaintenanceCase").mockResolvedValue({
      ...claimable, reporterStatus: "In Progress", assigneeMembershipId: "root", canDecide: true, canClaim: undefined, revision: 3,
    });
    vi.spyOn(maintenance, "listMaintenanceHistory").mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(maintenance, "listMaintenanceLinks").mockResolvedValue({ items: [] });
    vi.spyOn(maintenance, "readMaintenanceAnalysis").mockResolvedValue(null as unknown as maintenance.AnalysisRun);
    vi.spyOn(maintenance, "listMaintenanceVersions").mockResolvedValue({ items: [], currentPublishedVersionId: null });
    vi.spyOn(maintenance, "listEligibleReviewers").mockResolvedValue([]);

    render(createElement(ServerKnowledgeFeaturePage, { ...props, view: "review-queue" }));
    fireEvent.click(await screen.findByRole("button", { name: "Maintenance" }));
    expect(await screen.findByRole("button", { name: "Open Synthetic policy, Submitted" })).toBeTruthy();

    // Load more appends page 2.
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findByRole("button", { name: "Open Second policy, Submitted" })).toBeTruthy();
    expect(listPage).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();

    // Open case: anchor, expired banner, and Claim button on unassigned assigned-shape (Root/admin) case.
    fireEvent.click(screen.getByRole("button", { name: "Open Synthetic policy, Submitted" }));
    expect(await screen.findByText(/Original version expired/)).toBeTruthy();
    expect(screen.getByText(/Page 4/)).toBeTruthy();
    expect(screen.getByText(/Section 4\.2/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Claim" }));
    await waitFor(() => expect(claim).toHaveBeenCalledTimes(1));

    // After claiming, fill both required notes so only pinnedVersionExpired can disable No change needed.
    expect(getCase).toHaveBeenCalled();
    await writeNotes();
    expect((await screen.findByRole("button", { name: "No change needed" })).hasAttribute("disabled")).toBe(true);
  });

  it("opens one original at a time when a scanned PDF cannot be compared (T-20)", async () => {
    const { analysis, versions, openCase } = openReviews();
    versions.mockResolvedValue({
      currentPublishedVersionId: "v2",
      items: [
        { publishedVersionId: "v1", versionNo: 1, versionLabel: "v1.0", publishedAt: "2026-10-02T00:00:00Z", current: false },
        { publishedVersionId: "v2", versionNo: 2, versionLabel: "v1.1", publishedAt: "2026-11-18T00:00:00Z", current: true },
      ],
    });
    vi.spyOn(maintenance, "compareMaintenanceCase").mockResolvedValue({ unavailable: true, reason: "NO_TEXT" });
    vi.spyOn(maintenance, "readMaintenanceOriginal")
      .mockResolvedValueOnce({ unavailable: false, publishedVersionId: "v1", text: "Earlier text body" })
      .mockResolvedValueOnce({ unavailable: false, publishedVersionId: "v2", text: "Later text body" });
    analysis.mockResolvedValue({
      runId: "run",
      state: "succeeded",
      attempt: 1,
      findings: [{ versionId: "v1", summary: "Step 3 names the legacy menu.", quote: "Open the legacy menu." }],
    });

    await openCase();
    expect(await screen.findByText(/No extractable text was found/)).toBeTruthy();
    expect(screen.getAllByText(/v1\.0 · Oct 2, 2026/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/v1\.1 · Nov 18, 2026/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Version 1/)).toBeNull();
    expect(await screen.findByText(/Open the legacy menu\./)).toBeTruthy();

    expect(screen.queryByRole("button", { name: "Side-by-side originals" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open earlier original" }));
    expect(await screen.findByText("Earlier text body")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open later original" }));
    expect(await screen.findByText("Later text body")).toBeTruthy();
    expect(screen.queryByText("Earlier text body")).toBeNull();
  });

  it("shows genuine PDF changes and opens each changed line at its wording in the matching version", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:version-pdf");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const { versions, openCase } = openReviews();
    versions.mockResolvedValue({ currentPublishedVersionId: "v2", items: [
      { publishedVersionId: "v1", versionNo: 1, publishedAt: "2026-10-02T00:00:00Z", current: false },
      { publishedVersionId: "v2", versionNo: 2, publishedAt: "2026-11-18T00:00:00Z", current: true },
    ] });
    vi.spyOn(maintenance, "compareMaintenanceCase").mockResolvedValue({
      unavailable: false, fromVersionId: "v1", toVersionId: "v2", rows: [
        { kind: "context", text: "Page 1" },
        { kind: "removed", text: "Travel policy " },
        { kind: "added", text: "Travel policy" },
        { kind: "removed", text: "Keep receipts for 10 days. " },
        { kind: "added", text: "Keep receipts for 30 days." },
      ],
    });
    const readOriginal = vi.spyOn(maintenance, "readMaintenanceOriginal").mockImplementation(async (_platform, _org, _case, version) => ({
      unavailable: false, publishedVersionId: version, mimeType: "application/pdf", pdfBase64: btoa(`%PDF-1.4\n${version}\n%%EOF\n`),
    }));

    await openCase();
    const earlier = await screen.findByRole("button", { name: "Open earlier version: Keep receipts for 10 days." });
    expect(screen.queryByRole("button", { name: /Open .* version: Travel policy/ })).toBeNull();
    fireEvent.click(earlier);
    const reader = await screen.findByTestId("mock-pdf-reader");
    expect(reader.getAttribute("data-focus-excerpt")).toBe("Keep receipts for 10 days.");
    fireEvent.click(screen.getByRole("button", { name: "Open later version: Keep receipts for 30 days." }));
    await waitFor(() => expect(screen.getByTestId("mock-pdf-reader").getAttribute("data-focus-excerpt")).toBe("Keep receipts for 30 days."));
    expect(readOriginal.mock.calls.map(call => call[3])).toEqual(["v1", "v2"]);
  });

  it("shows System-suggested links with Confirm/Dismiss, on-demand similar suggestions, and searchable case picker (T-21)", async () => {
    const { openCase } = openReviews();
    const autoId = "33333333-3333-4333-8333-333333333333";
    const manualId = "34444444-4444-4444-8444-444444444444";
    const sugId = "44444444-4444-4444-8444-444444444444";
    const pickId = "55555555-5555-4555-8555-555555555555";
    vi.spyOn(maintenance, "listMaintenanceLinks").mockResolvedValue({
      items: [
        { caseId: autoId, reporterStatus: "Submitted", title: "Duplicate VPN issue", linkOrigin: "SYSTEM_SUGGESTED", similarityScore: 0.82 },
        { caseId: manualId, reporterStatus: "In Progress", title: "Manual linked policy", linkOrigin: "MANUAL", similarityScore: null },
      ],
    });
    vi.spyOn(maintenance, "listMaintenanceLinkSuggestions").mockResolvedValue({
      suggestions: [{
        caseId: sugId, reporterStatus: "In Progress", title: "Remote Access VPN Guide",
        documentId: "doc-2", sameDocument: false, score: 0.76, reason: "Same retired token portal reference.", source: "AI",
      }],
      linkableCases: [
        { caseId: pickId, reporterStatus: "Submitted", title: "Onboarding Checklist", sameDocument: false },
      ],
    });
    const confirmSpy = vi.spyOn(maintenance, "confirmMaintenanceLink").mockResolvedValue(assigned);
    const dismissSpy = vi.spyOn(maintenance, "dismissMaintenanceLink").mockResolvedValue(assigned);
    const linkSpy = vi.spyOn(maintenance, "linkMaintenanceCase").mockResolvedValue(assigned);

    await openCase();
    fireEvent.click(await screen.findByRole("button", { name: "Related cases" }));
    expect(await screen.findByText("System-suggested")).toBeTruthy();
    expect(await screen.findByText("Same retired token portal reference.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(confirmSpy).toHaveBeenCalledWith("web", "org", caseId, autoId, expect.any(String)));

    fireEvent.click(screen.getAllByRole("button", { name: "Dismiss" })[0]!);
    await waitFor(() => expect(dismissSpy).toHaveBeenCalledWith("web", "org", caseId, autoId, expect.any(String)));

    fireEvent.click(screen.getByRole("button", { name: "Unlink Manual linked policy" }));
    await waitFor(() => expect(dismissSpy).toHaveBeenCalledWith("web", "org", caseId, manualId, expect.any(String)));

    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    await waitFor(() => expect(linkSpy).toHaveBeenCalledWith("web", "org", caseId, sugId, expect.any(String)));

    // Searchable case picker in "Link a case".
    fireEvent.click(screen.getByRole("button", { name: "Link a case" }));
    fireEvent.change(screen.getByLabelText("Find a case"), { target: { value: "Onboarding" } });
    fireEvent.click(await screen.findByRole("button", { name: /Onboarding Checklist/ }));
    await waitFor(() => expect(linkSpy).toHaveBeenCalledWith("web", "org", caseId, pickId, expect.any(String)));
  });

  it("keeps the maintenance case screen scrollable in the real stylesheet without changing review detail or queue layout", async () => {
    const style = document.createElement("style");
    style.textContent = [
      readFileSync(resolve(__dirname, "../src/styles/knowledge.css"), "utf8"),
      readFileSync(resolve(__dirname, "../src/styles/island-knowledge.css"), "utf8"),
      readFileSync(resolve(__dirname, "../src/styles/maintenance.css"), "utf8"),
    ].join("\n");
    document.head.append(style);
    try {
      mockWorkspace();
      vi.spyOn(api, "listKnowledgeReviewBoard").mockResolvedValue({
        items: [{
          submissionId: "sub-1", draftId: "doc", title: "Synthetic policy", responsibleDepartmentId: "hr",
          responsibleDepartmentName: "HR", authorName: "Author", submittedAt: "2026-11-19T00:00:00Z", status: "PENDING",
        }],
        decided: [],
      });
      vi.spyOn(api, "loadKnowledgeReview").mockResolvedValue({
        id: "sub-1", draftId: "doc", snapshotVersionId: "sv-1", title: "Synthetic policy", body: "Body", mimeType: "text/plain",
        classification: "INTERNAL", targetReaders: { mode: "ORGANIZATION", departmentId: null },
        responsibleDepartmentId: "hr", responsibleDepartmentName: "HR", submittedAt: "2026-11-19T00:00:00Z",
        status: "PENDING", canDecide: true, management: null,
      } as unknown as api.KnowledgeReviewDetail);
      vi.spyOn(maintenance, "listMaintenanceCasesPage").mockResolvedValue({
        items: [{ kind: "queue", caseId, reporterStatus: "Submitted", title: "Synthetic policy", revision: 1 }],
        nextCursor: null,
      });
      vi.spyOn(maintenance, "getMaintenanceCase").mockResolvedValue(assigned);
      vi.spyOn(maintenance, "listMaintenanceHistory").mockResolvedValue({ items: [], nextCursor: null });
      vi.spyOn(maintenance, "listMaintenanceLinks").mockResolvedValue({ items: [] });
      vi.spyOn(maintenance, "readMaintenanceAnalysis").mockResolvedValue(null as unknown as maintenance.AnalysisRun);
      vi.spyOn(maintenance, "listMaintenanceVersions").mockResolvedValue({ items: [], currentPublishedVersionId: null });

      const { container } = render(createElement(
        "div",
        { className: "arden-app-shell" },
        createElement(ServerKnowledgeFeaturePage, { ...props, view: "review-queue" }),
      ));
      const featurePage = () => container.querySelector(".knowledge-feature-page") as HTMLElement;
      const isClipped = () => {
        const computed = getComputedStyle(featurePage());
        return computed.overflow === "hidden" || computed.overflowY === "hidden";
      };

      // Maintenance queue keeps the fixed review-board container so its internal list scrolls.
      fireEvent.click(await screen.findByRole("button", { name: "Maintenance" }));
      await screen.findByRole("button", { name: "Open Synthetic policy, Submitted" });
      expect(isClipped()).toBe(true);
      expect(featurePage().classList.contains("is-maintenance-case")).toBe(false);

      // Opening a maintenance case restores vertical scrolling on the feature page.
      fireEvent.click(screen.getByRole("button", { name: "Open Synthetic policy, Submitted" }));
      await screen.findByRole("heading", { name: "Synthetic policy" });
      expect(isClipped()).toBe(false);
      expect(getComputedStyle(featurePage()).overflowY).toBe("auto");
      expect(getComputedStyle(featurePage()).maxWidth).toBe("none");
      expect(getComputedStyle(featurePage()).getPropertyValue("scrollbar-width")).toBe("thin");

      // Returning to the maintenance queue restores the fixed review-board layout.
      fireEvent.click(screen.getByRole("button", { name: /Back/ }));
      await screen.findByRole("button", { name: "Open Synthetic policy, Submitted" });
      expect(isClipped()).toBe(true);
      expect(featurePage().classList.contains("is-maintenance-case")).toBe(false);

      // Publication review detail still locks outer overflow so Approve/Reject stay pinned.
      fireEvent.click(screen.getByRole("button", { name: "Publications" }));
      fireEvent.click(await screen.findByRole("button", { name: /Synthetic policy/ }));
      await screen.findByRole("heading", { name: "Synthetic policy" });
      expect(isClipped()).toBe(true);
    } finally {
      style.remove();
    }
  });

  it("scrolls to the original viewer and focuses the cited PDF or text passage when Open citation is clicked", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:cited-pdf");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const scrollIntoView = vi.fn();
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      const { analysis, openCase } = openReviews();
      const pdfBase64 = btoa("%PDF-1.4\n%%EOF\n");
      const readOriginal = vi.spyOn(maintenance, "readMaintenanceOriginal").mockResolvedValue({
        unavailable: false, publishedVersionId: "v1", mimeType: "application/pdf", pdfBase64,
      });
      analysis.mockResolvedValue({
        runId: "run-cite",
        state: "succeeded",
        attempt: 1,
        findings: [
          { versionId: "v1", summary: "First rule.", quote: "Urgent trips need email confirmation." },
          { versionId: "v1", summary: "Second rule.", quote: "Within 5 working days after return." },
        ],
      });

      await openCase();
      const buttons = await screen.findAllByRole("button", { name: "Open citation" });
      expect(buttons).toHaveLength(2);

      // Clicking Open citation opens the PDF viewer with the finding's quote focused and scrolls it into view.
      fireEvent.click(buttons[0]!);
      await waitFor(() => {
        const reader = screen.getByTestId("mock-pdf-reader");
        expect(reader.getAttribute("data-focus-excerpt")).toBe("Urgent trips need email confirmation.");
        expect(scrollIntoView).toHaveBeenCalledTimes(1);
      });

      // Clicking a second finding on the same already-open PDF updates focus and scrolls into view again.
      fireEvent.click(buttons[1]!);
      await waitFor(() => {
        expect(screen.getByTestId("mock-pdf-reader").getAttribute("data-focus-excerpt")).toBe("Within 5 working days after return.");
        expect(scrollIntoView).toHaveBeenCalledTimes(2);
      });
      expect(readOriginal).toHaveBeenCalledTimes(2);

      // Text originals highlight the cited quote inside a <mark> and scroll into view.
      readOriginal.mockResolvedValueOnce({
        unavailable: false,
        publishedVersionId: "v1",
        text: "Intro line.\nUrgent trips need email confirmation.\nClosing line.",
      });
      fireEvent.click(buttons[0]!);
      await waitFor(() => {
        const mark = document.querySelector("mark.maintenance-citation-mark");
        expect(mark?.textContent).toBe("Urgent trips need email confirmation.");
        expect(scrollIntoView).toHaveBeenCalledTimes(3);
      });
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView;
    }
  });
});

describe("report an issue from a document", () => {
  let restoreDialogs: () => void;
  beforeEach(() => { restoreDialogs = installTestDialogs(); });
  afterEach(() => { cleanup(); restoreDialogs(); });
  const openDocument = async () => {
    render(createElement(ServerKnowledgeFeaturePage, { ...props, view: "knowledge",
      routeRequest: { location: { kind: "master-list" }, navigationId: "start-from-master-list" } }));
    fireEvent.click(await screen.findByRole("button", { name: "Read Synthetic policy" }));
  };

  it("explains when both intake paths deny access to the version", async () => {
    mockWorkspace();
    const createCase = vi.spyOn(maintenance, "createMaintenanceCase")
      .mockRejectedValue(new api.ApiError(404, "That case is unavailable.", "MAINTENANCE_UNAVAILABLE"));
    await openDocument();
    fireEvent.click(await screen.findByRole("button", { name: /Report an issue/ }));
    fireEvent.change(screen.getByLabelText("What needs attention?"), { target: { value: "Check the escalation steps." } });
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    expect((await screen.findByRole("alert")).textContent).toBe("This version is unavailable.");
    expect(createCase).toHaveBeenCalledTimes(2);
    expect(createCase.mock.calls[0]?.[3]).toBe(createCase.mock.calls[1]?.[3]);
    expect(screen.queryByRole("button", { name: "Retry", exact: true })).toBeNull();
  });

  it("files an issue on the reader's own document when Core denies review", async () => {
    mockWorkspace([{ id: "doc", organizationId: "org", title: "Synthetic policy", classification: "INTERNAL",
      responsibleDepartmentId: "hr" } as unknown as api.KnowledgeDraftSummary]);
    const createCase = vi.spyOn(maintenance, "createMaintenanceCase")
      .mockRejectedValueOnce(new api.ApiError(404, "That case is unavailable.", "MAINTENANCE_UNAVAILABLE"))
      .mockResolvedValueOnce({ caseId: "case-1", kind: "reporter", reporterStatus: "Submitted" });
    await openDocument();
    fireEvent.click(await screen.findByRole("button", { name: /Report an issue/ }));
    fireEvent.change(screen.getByLabelText("What needs attention?"), { target: { value: "Check the escalation steps." } });
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    expect(await screen.findByRole("button", { name: "View in My reports" })).toBeTruthy();
    expect(createCase.mock.calls.map(call => call[2].origin ?? "READER_REPORT")).toEqual(["REVIEWER_INTAKE", "READER_REPORT"]);
  });
});
