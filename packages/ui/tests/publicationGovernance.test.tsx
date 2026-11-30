// @vitest-environment jsdom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installTestDialogs } from "./dialogTestSupport";
import * as api from "../src/shared/api-client";
import { GovernanceDocumentsPanel, ClosedPublicationReportsPanel } from "../src/knowledge/PublicationGovernance";

vi.mock("../src/knowledge/ArdenRichTextEditor", () => ({ ArdenDocumentView: ({ body }: { body: string }) => createElement("p", null, body) }));

let restoreDialogs: () => void;
beforeEach(() => { restoreDialogs = installTestDialogs(); });
afterEach(() => { cleanup(); restoreDialogs(); vi.restoreAllMocks(); });

const departmentName = (id: string | null) => ({ hr: "HR", ops: "Operations" } as Record<string, string>)[id ?? ""] ?? "Unassigned";
const item = (overrides: Partial<api.GovernancePublication> = {}): api.GovernancePublication => ({
  documentId: "doc", publishedVersionId: "version", title: "Salary bands", responsibleDepartmentId: "hr",
  readerMode: "SELECTED_MEMBERS", readerDepartmentId: null, versionLabel: "1.2", snapshotVersionNo: 3,
  publishedAt: "2026-11-01T00:00:00Z", openReports: 0, readable: false, ...overrides });
const document: api.GovernanceDocument = { documentId: "doc", publishedVersionId: "version", title: "Salary bands",
  mimeType: "text/plain", contentHash: "hash", body: "Confidential body", responsibleDepartmentId: "hr",
  readers: { mode: "SELECTED_MEMBERS", departmentId: null } };

describe("decision 0023 Administration → Documents", () => {
  function renderPanel(items: api.GovernancePublication[]) {
    const list = vi.spyOn(api, "listGovernancePublications").mockResolvedValue(items);
    render(createElement(GovernanceDocumentsPanel, { platform: "web", organizationId: "org", departmentName }));
    return list;
  }

  it("shows metadata only and opens an inspection only after a reason", async () => {
    renderPanel([item()]);
    const row = (await screen.findByText("Salary bands")).closest("[role=row]") as HTMLElement;
    expect(within(row).getByText("HR")).toBeTruthy();
    expect(within(row).getByText("Selected members")).toBeTruthy();
    expect(within(row).getByText("1.2")).toBeTruthy();
    const open = vi.spyOn(api, "openGovernanceInspection").mockResolvedValue("inspection");
    const load = vi.spyOn(api, "loadGovernanceInspection").mockResolvedValue({ ...document, inspectionId: "inspection",
      reason: "Reported leak", expiresAt: "2026-11-16T10:15:00Z",
      readers: { mode: "SELECTED_MEMBERS", departmentId: null, names: ["Avery", "Blake"] } });
    fireEvent.click(within(row).getByRole("button", { name: "Inspect" }));
    const dialog = screen.getByRole("dialog", { name: "Inspect document" });
    expect(within(dialog).getByText(/Inspection opens this document here only/)).toBeTruthy();
    // Compact reason dialog: the document title describes the dialog and focus starts in the reason field.
    expect(within(dialog).getByText("Salary bands").id).toBe(dialog.getAttribute("aria-describedby"));
    const field = within(dialog).getByRole("textbox", { name: /Reason/ });
    expect(globalThis.document.activeElement).toBe(field);
    expect(within(dialog).getByText("0 / 1000")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Open" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Enter a reason.");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(open).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: " Reported leak " } });
    expect(within(dialog).getByText("15 / 1000")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Open" }));
    await waitFor(() => expect(open).toHaveBeenCalledWith("web", "org", "doc", "Reported leak"));
    expect(load).toHaveBeenCalledWith("web", "org", "inspection");
    const viewer = await screen.findByRole("dialog", { name: "Salary bands" });
    expect(await within(viewer).findByText("Confidential body")).toBeTruthy();
    expect(within(viewer).getByText("Avery, Blake")).toBeTruthy();
    expect(within(viewer).getByText("Reported leak")).toBeTruthy();
  });

  it("opens the document-specific audited-inspection reason dialog requested by Graph Monitor routing", async () => {
    vi.spyOn(api, "listGovernancePublications").mockResolvedValue([item()]);
    const handled = vi.fn();
    render(createElement(GovernanceDocumentsPanel, {
      platform: "web",
      organizationId: "org",
      departmentName,
      requestedInspection: { documentId: "doc", title: "Salary bands" },
      onInspectionRequestHandled: handled,
    }));
    const dialog = await screen.findByRole("dialog", { name: "Inspect document" });
    expect(within(dialog).getByText("Salary bands")).toBeTruthy();
    expect(within(dialog).getByRole("textbox", { name: /Reason/ })).toBeTruthy();
    expect(handled).toHaveBeenCalledTimes(1);
  });

  it("offers no inspection for a document the Admin already reads, and withdraws with a reason", async () => {
    const list = renderPanel([item({ readable: true, openReports: 2 })]);
    const row = (await screen.findByText("Salary bands")).closest("[role=row]") as HTMLElement;
    expect(within(row).queryByRole("button", { name: "Inspect" })).toBeNull();
    expect(within(row).getByText("Readable from Home")).toBeTruthy();
    expect(within(row).getByText("2 reported")).toBeTruthy();
    const withdraw = vi.spyOn(api, "withdrawPublication").mockResolvedValue();
    fireEvent.click(within(row).getByRole("button", { name: "Withdraw" }));
    const dialog = screen.getByRole("dialog", { name: "Withdraw publication" });
    expect(within(dialog).getByText(/author can see your reason/)).toBeTruthy();
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Reason/ }), { target: { value: "Legal hold" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(withdraw).toHaveBeenCalledWith("web", "org", "doc", "Legal hold"));
    await screen.findByText("Publication withdrawn");
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("shows the server's refusal inside the dialog", async () => {
    renderPanel([item()]);
    fireEvent.click(await screen.findByRole("button", { name: "Withdraw" }));
    vi.spyOn(api, "withdrawPublication").mockRejectedValue(new api.ApiError(409, "A newer version is being prepared."));
    const dialog = screen.getByRole("dialog", { name: "Withdraw publication" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Reason/ }), { target: { value: "Wrong" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Withdraw" }));
    expect(await within(dialog).findByText("A newer version is being prepared.")).toBeTruthy();
  });
});

describe("ADR 0028 closed report history", () => {
  const report: api.PublicationReport = { id: "report", documentId: "doc", publishedVersionId: "version", title: "Salary bands",
    message: "Wrong column", reporterName: "Avery", createdAt: "2026-11-16T00:00:00Z", stillCurrent: true, canView: false,
    resolution: "DISMISSED" };
  const props = { platform: "web" as const, organizationId: "org" };
  const openHistory = () => fireEvent.click(screen.getByRole("button", { name: "Closed", exact: true }));

  it("loads no reports before the reviewer opens history and shows a readable empty state", async () => {
    const list = vi.spyOn(api, "listClosedPublicationReports").mockResolvedValue({ items: [], nextCursor: null });
    render(createElement(ClosedPublicationReportsPanel, props));
    expect(list).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Open", exact: true })).toBeNull();
    openHistory();
    expect(await screen.findByText("No closed reports.")).toBeTruthy();
    expect(list).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Import open reports" })).toBeNull();
  });

  it("preserves read-only dispositions and pages from the original cursor", async () => {
    const list = vi.spyOn(api, "listClosedPublicationReports").mockImplementation(async (_platform, _organization, cursor) =>
      cursor ? { items: [{ ...report, id: "later", message: "Older report", resolution: "WITHDRAWN" }], nextCursor: null }
        : { items: [report], nextCursor: report.id });
    render(createElement(ClosedPublicationReportsPanel, props));
    openHistory();
    fireEvent.click(await screen.findByRole("button", { name: "Load more closed reports" }));
    expect(await screen.findByText("Older report")).toBeTruthy();
    expect(screen.getByText(report.message)).toBeTruthy();
    expect(screen.getByText("Dismissed")).toBeTruthy();
    expect(screen.getByText("Withdrawn")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /dismiss|withdraw|inspect|view document/i })).toBeNull();
    expect(list).toHaveBeenLastCalledWith("web", "org", report.id);
  });

  it("clears history when access is lost while opening a later page", async () => {
    vi.spyOn(api, "listClosedPublicationReports").mockImplementation(async (_platform, _organization, cursor) => {
      if (cursor) throw new api.ApiError(404, "History is unavailable");
      return { items: [report], nextCursor: report.id };
    });
    render(createElement(ClosedPublicationReportsPanel, props));
    openHistory();
    expect(await screen.findByText(report.message)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Load more closed reports" }));
    expect((await screen.findByRole("alert")).textContent).toBe("History is unavailable");
    expect(screen.queryByText(report.message)).toBeNull();
    expect(screen.queryByRole("button", { name: "Load more closed reports" })).toBeNull();
  });

  it("clears history and loads a fresh page if the continuation becomes invisible", async () => {
    const list = vi.spyOn(api, "listClosedPublicationReports")
      .mockResolvedValueOnce({ items: [report], nextCursor: report.id })
      .mockResolvedValue({ items: [], nextCursor: null });
    render(createElement(ClosedPublicationReportsPanel, props));
    openHistory();
    expect(await screen.findByText(report.message)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Load more closed reports" }));
    expect(await screen.findByText("No closed reports.")).toBeTruthy();
    expect(screen.queryByText(report.message)).toBeNull();
    expect(list.mock.calls).toEqual([["web", "org"], ["web", "org", report.id], ["web", "org"]]);
  });

  it("ignores an earlier request if the reviewer closes and reopens history", async () => {
    let resolveFirst = () => {};
    vi.spyOn(api, "listClosedPublicationReports")
      .mockReturnValueOnce(new Promise((resolve) => { resolveFirst = () => resolve({ items: [report], nextCursor: null }); }))
      .mockResolvedValue({ items: [], nextCursor: null });
    render(createElement(ClosedPublicationReportsPanel, props));
    openHistory();
    expect(screen.getByText("Loading closed reports…")).toBeTruthy();
    openHistory();
    openHistory();
    expect(await screen.findByText("No closed reports.")).toBeTruthy();
    await act(async () => resolveFirst());
    expect(screen.queryByText(report.message)).toBeNull();
  });
});
