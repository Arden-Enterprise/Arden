// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReportIssueDialog } from "../src/maintenance/ReportIssueDialog";

import { ApiError } from "../src/shared/api-client";
import { installTestDialogs } from "./dialogTestSupport";

let restoreDialogs: () => void;
beforeEach(() => { restoreDialogs = installTestDialogs(); });
afterEach(() => { cleanup(); restoreDialogs(); });

describe("report an issue dialog", () => {
  it("keeps one request key across a failed submit and explains an empty report", async () => {
    const keys: string[] = [];
    const onSubmit = vi.fn(async (_description: string, requestKey: string) => {
      keys.push(requestKey);
      if (keys.length === 1) throw new Error("Couldn’t confirm this action.");
      return "case-1";
    });
    render(<ReportIssueDialog title="IT Support Guide" versionLabel="v3" busy={false} onClose={() => undefined}
      onSubmit={onSubmit} onViewReports={() => undefined} />);
    const hidden = { hidden: true };
    fireEvent.click(screen.getByRole("button", { name: "Submit report", ...hidden }));
    expect((await screen.findByRole("alert", hidden)).textContent).toContain("Describe the issue.");
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("What needs attention?", hidden), { target: { value: "Step 3 is wrong." } });
    fireEvent.click(screen.getByRole("button", { name: "Submit report", ...hidden }));
    expect((await screen.findByRole("alert", hidden)).textContent).toBe("Couldn’t send the report.");
    expect((screen.getByLabelText("What needs attention?") as HTMLTextAreaElement).value).toBe("Step 3 is wrong.");
    fireEvent.click(screen.getByRole("button", { name: "Retry", ...hidden }));
    expect((await screen.findByRole("status", hidden)).textContent).toContain("case-1");
    expect(keys).toEqual([keys[0], keys[0]]);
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

  it("sends an optional page and passage with a reviewer objective", async () => {
    const onSubmit = vi.fn(async () => "case-2");
    const openCase = vi.fn();
    render(<ReportIssueDialog title="IT Support Guide" versionLabel="v3" purpose="review" busy={false}
      onClose={() => undefined} onSubmit={onSubmit} onViewReports={openCase} />);
    const hidden = { hidden: true };
    fireEvent.change(screen.getByLabelText("Review objective", hidden), { target: { value: "Confirm the restart step." } });
    fireEvent.change(screen.getByLabelText("Page", hidden), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText("Passage", hidden), { target: { value: "Restart the service." } });
    fireEvent.click(screen.getByRole("button", { name: "Start review", ...hidden }));
    expect(await screen.findByRole("status", hidden)).toBeTruthy();
    expect(onSubmit).toHaveBeenCalledWith("Confirm the restart step.", expect.any(String), {
      page: 4, passage: "Restart the service.",
    });
    fireEvent.click(screen.getByRole("button", { name: "Open in Maintenance", hidden: true }));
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

  it.each([
    ["Page", "REPORT_PAGE_OUT_OF_RANGE", "That page is outside this PDF."],
    ["Passage", "REPORT_PASSAGE_MISMATCH", "Use a passage from the reported version and page."],
  ])("shows a server validation error at %s and lets the reporter clear it", async (field, code, message) => {
    const submitReport = vi.fn().mockRejectedValueOnce(new ApiError(400, message, code)).mockResolvedValue("case");

    render(<ReportIssueDialog title="IT Support Guide" versionLabel="v3" busy={false} onClose={() => undefined}
      onSubmit={submitReport} onViewReports={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("What needs attention?"), { target: { value: "Please check this." } });
    const input = screen.getByLabelText(field);
    fireEvent.change(input, { target: { value: field === "Page" ? "6" : "Unrelated passage" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit report", hidden: true }));
    expect((await screen.findByRole("alert")).textContent).toBe(message);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(input);
    expect(submitReport).toHaveBeenCalledTimes(1);
    fireEvent.change(input, { target: { value: "" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Submit report", hidden: true }));
    expect((await screen.findByRole("status")).textContent).toContain("Report sent");
    expect(submitReport).toHaveBeenLastCalledWith("Please check this.", expect.any(String), { page: undefined, passage: undefined });
  });

});
