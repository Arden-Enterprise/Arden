// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RootOrganization } from "../src/shared/api-client";

const seen = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }));
vi.mock("../src/knowledge/ServerKnowledgeFeaturePage", () => ({
  ServerKnowledgeFeaturePage: (props: Record<string, unknown>) => {
    seen.props = props;
    return createElement("button", { type: "button", onClick: () => (props.onDirtyChange as (dirty: boolean) => void)(true) },
      "Edit comment");
  },
}));

const { RootReviewsPage } = await import("../src/root-workspace/RootReviewsPage");
const { RootUnsavedProvider, useRootUnsavedChanges } = await import("../src/root-workspace/rootUnsaved");

const organization: RootOrganization = { id: "11111111-1111-4111-8111-111111111111", name: "NorthStar Corp", status: "ACTIVE",
  createdAt: "2026-11-30T00:00:00.000Z", memberCount: 3, departmentCount: 2, pendingReviewCount: 1, unreadNoticeCount: 0,
  iamAdminCount: 1 };

function LeaveButton({ onLeave }: { onLeave: () => void }) {
  const unsaved = useRootUnsavedChanges();
  return createElement("button", { type: "button", onClick: () => unsaved.requestLeave(onLeave) }, "Leave");
}

afterEach(() => { cleanup(); seen.props = null; });

describe("Root Reviews (RW-AC5)", () => {
  it("shows the review queue for every department, grouped by department", () => {
    render(createElement(RootReviewsPage, { platform: "web", organization }));
    expect(seen.props).toMatchObject({ view: "review-queue", organizationId: organization.id,
      organizationName: "NorthStar Corp", groupReviewsByDepartment: true, active: true });
    expect(screen.getByText(/your own included: you decide them like any/)).toBeTruthy();
  });

  it("guards an unsaved review comment when Root leaves (G6)", () => {
    const onLeave = vi.fn();
    render(createElement(RootUnsavedProvider, { organizationName: "NorthStar Corp" },
      createElement(RootReviewsPage, { platform: "web", organization }), createElement(LeaveButton, { onLeave })));
    fireEvent.click(screen.getByRole("button", { name: "Edit comment" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    expect(onLeave).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog", { name: "You have unsaved changes in NorthStar Corp" })).toBeTruthy();
  });
});
