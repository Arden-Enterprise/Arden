// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SubmissionRegister } from "../src/knowledge/SubmissionRegister";
import * as api from "../src/shared/api-client";
import { installTestDialogs } from "./dialogTestSupport";

let restoreDialogs: () => void;
beforeEach(() => { restoreDialogs = installTestDialogs(); });
afterEach(() => { cleanup(); restoreDialogs(); vi.restoreAllMocks(); });

const submission: api.KnowledgeSubmission = {
  id: "submission", draftId: "draft", snapshotVersionId: "snapshot", title: "Onboarding guide",
  classification: "INTERNAL", responsibleDepartmentId: "engineer", targetScopeType: "ORGANIZATION",
  targetDepartmentId: null, contentHash: "a".repeat(64), status: "APPROVED", publicationState: "PREPARING",
  submittedAt: "2026-12-02T09:00:00Z", publishedVersionId: null, decisionComment: null,
  proposedTargetReaders: { mode: "ORGANIZATION", departmentId: null, memberIds: [] },
  approvedTargetReaders: { mode: "DEPARTMENT", departmentId: "engineer", memberIds: [] },
};

function show(item = submission, platform: "web" | "desktop" = "web") {
  render(<SubmissionRegister items={[item]} selected={item} query="" busy={false} platform={platform}
    organizationId="org" departmentName={() => "Engineer"} onSelect={vi.fn()} onOpenVersion={vi.fn()}
    onWithdraw={vi.fn()} onRetryPublication={vi.fn()} />);
  return within(screen.getByRole("complementary", { name: item.title }));
}

it.each(["web", "desktop"] as const)("shows submitted and approved readers during preparation on %s", platform => {
  const details = show(submission, platform);
  expect(details.getByText("Submitted readers").nextElementSibling?.textContent).toBe("Everyone in organization");
  expect(details.getByText("Approved readers").nextElementSibling?.textContent).toBe("Engineer");
});

it.each(["PENDING_REVIEW", "REJECTED"] as const)("does not claim readers were approved for a %s request", status => {
  const details = show({ ...submission, status, approvedTargetReaders: null });
  expect(details.getByText("Submitted readers")).toBeTruthy();
  expect(details.queryByText("Approved readers")).toBeNull();
});

it("does not invent an approved scope for a legacy approval without a saved policy", () => {
  expect(show({ ...submission, approvedTargetReaders: null }).queryByText("Approved readers")).toBeNull();
});

it("lets the author inspect both selected-member lists without editing either snapshot", async () => {
  const directory = vi.spyOn(api, "findKnowledgeReaders").mockResolvedValue([
    { id: "an", name: "An" }, { id: "binh", name: "Binh" }, { id: "chi", name: "Chi" },
  ]);
  const details = show({ ...submission,
    proposedTargetReaders: { mode: "SELECTED_MEMBERS", departmentId: null, memberIds: ["an", "binh", "chi"] },
    approvedTargetReaders: { mode: "SELECTED_MEMBERS", departmentId: null, memberIds: ["an", "binh"] },
  });
  for (const [count, label, ids] of [[3, "Submitted readers", ["an", "binh", "chi"]],
    [2, "Approved readers", ["an", "binh"]]] as const) {
    fireEvent.click(details.getByRole("button", { name: `${count} selected members` }));
    const dialog = within(screen.getByRole("dialog", { name: label }));
    expect(within(await dialog.findByRole("list", { name: label })).getAllByRole("listitem")).toHaveLength(count);
    expect(dialog.queryByRole("button", { name: /Remove|Apply/ })).toBeNull();
    expect(directory).toHaveBeenLastCalledWith("web", "org", "", [...ids]);
    fireEvent.click(dialog.getByRole("button", { name: "Close dialog" }));
  }
});
