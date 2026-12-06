// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReportIssueDialog } from "../src/maintenance/ReportIssueDialog";
import { ApiError } from "../src/shared/api-client";

import { installTestDialogs } from "./dialogTestSupport";

let restoreDialogs: () => void;
beforeEach(() => { restoreDialogs = installTestDialogs(); });
afterEach(() => { cleanup(); restoreDialogs(); });

describe("report an issue dialog", () => {
  it.each([false, true])("keeps one request key across an uncertain submit with reviewer routing %s", async (reviewerRouting) => {
    const keys: string[] = [];
    const onSubmit = vi.fn(async (_description: string, requestKey: string) => {
      keys.push(requestKey);
      if (keys.length === 1) throw new Error("Couldn’t confirm this action.");
      return "case-1";
    });
    const readerFallback = vi.fn(async () => "unexpected-case");
    render(<ReportIssueDialog title="IT Support Guide" versionLabel="v3" busy={false} onClose={() => undefined}
      onSubmit={reviewerRouting ? readerFallback : onSubmit} onSubmitReview={reviewerRouting ? onSubmit : undefined}
      onOpenMaintenance={() => undefined} onViewReports={() => undefined} />);
    const hidden = { hidden: true };
    const description = screen.getByLabelText("What needs attention?", hidden) as HTMLTextAreaElement;
    fireEvent.click(screen.getByRole("button", { name: "Submit report", ...hidden }));
    const missingAlert = await screen.findByRole("alert", hidden);
    expect(missingAlert.textContent).toContain("Describe the issue.");
    expect(missingAlert.closest(".maintenance-dialog-footer")).not.toBeNull();
    expect(description.getAttribute("aria-describedby")).toBe(missingAlert.id);
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.change(description, { target: { value: "Step 3 is wrong." } });
    fireEvent.click(screen.getByRole("button", { name: "Submit report", ...hidden }));
    const failureAlert = await screen.findByRole("alert", hidden);
    expect(failureAlert.textContent).toBe("Couldn’t send the report.");
    expect(failureAlert.closest(".maintenance-dialog-footer")).not.toBeNull();
    expect(description.value).toBe("Step 3 is wrong.");
    const retryButton = screen.getByRole("button", { name: "Retry", ...hidden });
    expect(retryButton.getAttribute("aria-describedby")).toBe(failureAlert.id);
    fireEvent.click(retryButton);
    expect((await screen.findByRole("status", hidden)).textContent).toContain("case-1");
    expect(keys).toEqual([keys[0], keys[0]]);
    expect(readerFallback).not.toHaveBeenCalled();
  });

  it("points to the page field without marking or clearing the report text", async () => {
    const onSubmit = vi.fn(async () => "case");
    render(<ReportIssueDialog title="IT Support Guide" versionLabel="v3" busy={false}
      onClose={() => undefined} onSubmit={onSubmit} onViewReports={() => undefined} />);
    const description = screen.getByLabelText("What needs attention?") as HTMLTextAreaElement;
    const page = screen.getByLabelText("Page") as HTMLInputElement;
    fireEvent.change(description, { target: { value: "Step 3 is wrong." } });
    fireEvent.change(page, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit report", hidden: true }));
    expect(page.getAttribute("aria-invalid")).toBe("true");
    expect(description.getAttribute("aria-invalid")).toBeNull();
    expect(document.activeElement).toBe(page);
    expect(description.value).toBe("Step 3 is wrong.");
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.change(page, { target: { value: "3" } });
    expect(screen.queryByRole("alert", { hidden: true })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Submit report", hidden: true }));
    await screen.findByRole("status", { hidden: true });
    expect(onSubmit).toHaveBeenCalledWith("Step 3 is wrong.", expect.any(String), { page: 3, passage: undefined });
  });

  it.each([
    ["Page", "REPORT_PAGE_OUT_OF_RANGE", "That page is outside this PDF."],
    ["Passage", "REPORT_PASSAGE_MISMATCH", "Use a passage from the reported version and page."],
  ])("shows a server validation error at %s and lets the reporter clear it", async (field, code, message) => {
    const onSubmitReview = vi.fn().mockRejectedValueOnce(new ApiError(400, message, code)).mockResolvedValue("case");
    const onSubmit = vi.fn();
    render(<ReportIssueDialog title="IT Support Guide" versionLabel="v3" busy={false} onClose={() => undefined}
      onSubmit={onSubmit} onSubmitReview={onSubmitReview} onViewReports={vi.fn()} onOpenMaintenance={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("What needs attention?"), { target: { value: "Please check this." } });
    const input = screen.getByLabelText(field);
    fireEvent.change(input, { target: { value: field === "Page" ? "6" : "Unrelated passage" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit report", hidden: true }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(message);
    expect(alert.closest(".maintenance-dialog-footer")).not.toBeNull();
    expect(alert.closest(".maintenance-location")).toBeNull();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe(alert.id);
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Submit report", hidden: true }));
    expect((await screen.findByRole("status")).textContent).toContain("Maintenance case created");
    expect(onSubmitReview).toHaveBeenLastCalledWith("Please check this.", expect.any(String), { page: undefined, passage: undefined });
  });

  it("files a reader report after a scoped review denial and retries it with the same key and location", async () => {
    const onSubmitReview = vi.fn().mockRejectedValue(new ApiError(404, "That case is unavailable.", "MAINTENANCE_UNAVAILABLE"));
    const onSubmit = vi.fn().mockRejectedValueOnce(new Error("Couldn’t confirm this action.")).mockResolvedValue("case-2");
    const openCase = vi.fn();
    render(<ReportIssueDialog title="IT Support Guide" versionLabel="v3" busy={false}
      onClose={() => undefined} onSubmit={onSubmit} onSubmitReview={onSubmitReview} onOpenMaintenance={vi.fn()} onViewReports={openCase} />);
    const hidden = { hidden: true };
    fireEvent.change(screen.getByLabelText("What needs attention?", hidden), { target: { value: "Confirm the restart step." } });
    fireEvent.change(screen.getByLabelText("Page", hidden), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText("Passage", hidden), { target: { value: "Restart the service." } });
    fireEvent.click(screen.getByRole("button", { name: "Submit report", ...hidden }));
    fireEvent.click(await screen.findByRole("button", { name: "Retry", ...hidden }));
    expect(await screen.findByRole("status", hidden)).toBeTruthy();
    expect(onSubmitReview).toHaveBeenCalledExactlyOnceWith("Confirm the restart step.", expect.any(String), {
      page: 4, passage: "Restart the service.",
    });
    expect(onSubmit.mock.calls).toEqual([onSubmitReview.mock.calls[0], onSubmitReview.mock.calls[0]]);
    fireEvent.click(screen.getByRole("button", { name: "View in My reports", hidden: true }));
    expect(openCase).toHaveBeenCalledWith("case-2");
  });

  it("uses a new request key when the report text changes after a failure", async () => {
    const keys: string[] = [];
    const onSubmit = vi.fn(async (_description: string, requestKey: string) => {
      keys.push(requestKey);
      if (keys.length === 1) throw new Error("Couldn’t confirm this action.");
      return "case-3";
    });
    render(<ReportIssueDialog title="IT Support Guide" versionLabel="v3" busy={false} onClose={() => undefined}
      onSubmit={onSubmit} onViewReports={() => undefined} />);
    const hidden = { hidden: true };
    fireEvent.change(screen.getByLabelText("What needs attention?", hidden), { target: { value: "Step 3 is wrong." } });
    fireEvent.click(screen.getByRole("button", { name: "Submit report", ...hidden }));
    await screen.findByRole("alert", hidden);
    fireEvent.change(screen.getByLabelText("What needs attention?", hidden), { target: { value: "Step 4 is wrong." } });
    fireEvent.click(screen.getByRole("button", { name: "Submit report", ...hidden }));
    await screen.findByRole("status", hidden);
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });
});
