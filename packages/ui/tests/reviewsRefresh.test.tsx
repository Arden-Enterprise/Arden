// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import * as api from "../src/shared/api-client";
import { ServerKnowledgeFeaturePage, focusReloadIntervalMs } from "../src/knowledge/ServerKnowledgeFeaturePage";

vi.mock("../src/shared/WorkspaceTopbar", () => ({ WorkspaceTopbar: () => null }));
vi.mock("../src/knowledge/ArdenRichTextEditor", () => ({ ArdenDocumentView: () => null }));
vi.mock("../src/knowledge/PublicationGovernance", () => ({ ClosedPublicationReportsPanel: () => null }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it.each(["web", "desktop"] as const)("keeps the Reviews board and filters mounted during focus and manual refresh on %s", async platform => {
  const board = {
    items: [{ submissionId: "submission", snapshotId: "snapshot", title: "Incident runbook", departmentId: "eng",
      classification: "INTERNAL" as const, submittedAt: "2026-12-01T09:00:00Z", approvalBlocked: false }],
    decided: [{ submissionId: "approved", title: "Approved policy", departmentId: "eng", classification: "INTERNAL" as const,
      versionNo: 1, decision: "APPROVED" as const, decidedAt: "2026-12-01T09:00:00Z", submittedAt: "2026-12-01T08:00:00Z",
      publicationState: "ACTIVE" as const, authorName: "Synthetic author" }],
  };
  const load = vi.spyOn(api, "listKnowledgeReviewBoard").mockResolvedValue(board);
  vi.spyOn(api, "loadKnowledgeOptions").mockResolvedValue({ departments: [{ id: "eng", name: "Engineering" }], audiences: [] });
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  render(createElement(ServerKnowledgeFeaturePage, { platform, organizationId: "org", organizationName: "QA",
    active: true, view: "review-queue", createdDraftId: null, contextOpen: false, onToggleContext: vi.fn() }));
  const row = await screen.findByRole("button", { name: /Incident runbook/ });
  const boardElement = row.closest(".review-board");
  fireEvent.click(screen.getByRole("button", { name: "Filter" }));
  const filter = screen.getByRole("searchbox", { name: "Filter reviews" });
  fireEvent.change(filter, { target: { value: "runbook" } });
  fireEvent.click(screen.getByRole("button", { name: /^Needs review/ }));

  for (const trigger of ["focus", "manual"] as const) {
    let finish!: (value: typeof board) => void;
    load.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    if (trigger === "focus") {
      clock.mockReturnValue(now + focusReloadIntervalMs + 1);
      fireEvent.focus(window);
    } else fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Refresh" }).getAttribute("aria-busy")).toBe("true"));
    expect(screen.getByRole("button", { name: "Refresh" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("heading", { name: "Reviews" }).closest(".review-board")).toBe(boardElement);
    expect(screen.getByRole("searchbox", { name: "Filter reviews" })).toBe(filter);
    expect(filter).toHaveProperty("value", "runbook");
    expect(screen.getByRole("button", { name: /^Needs review/ }).getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector(".knowledge-loading-notice")).toBeNull();
    expect(screen.getByText("Refreshing reviews…").className).toBe("sr-only");
    finish(board);
    await waitFor(() => expect(screen.getByRole("button", { name: "Refresh" }).getAttribute("aria-busy")).toBe("false"));
  }
  fireEvent.click(screen.getByRole("button", { name: /^Needs review/ }));
  expect(screen.getByRole("button", { name: /Incident runbook/ })).toBeTruthy();
});
