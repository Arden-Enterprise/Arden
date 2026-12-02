// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ listNotifications: vi.fn(), markAllNotificationsRead: vi.fn() }));
vi.mock("../src/shared/api-client", async () => ({ ...(await vi.importActual("../src/shared/api-client")), ...api }));

const { RootNoticesPanel } = await import("../src/system-console/RootOrganizations");

const notice = (id: string, type: string, message: string) => ({ id, type, message, createdAt: "2026-12-01T00:00:00.000Z",
  readAt: null, target: null });

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Root notices timeline (RW-AC9)", () => {
  it("labels every notice type, with a fallback for types it does not know", async () => {
    api.listNotifications.mockResolvedValue({ items: [
      notice("1", "ADMIN_DEPARTMENT_CHANGED", "Max Le changed their own primary department."),
      notice("2", "REVIEW_REQUESTED", "A new submission is waiting for review."),
      notice("3", "DOCUMENT_INSPECTED", "Ivy Tran opened one of your documents."),
      notice("4", "SOMETHING_NEW", "A future notice."),
    ], unreadCount: 4, nextCursor: null });
    render(createElement(RootNoticesPanel, { platform: "web", organizationId: "11111111-1111-4111-8111-111111111111" }));
    const rows = await screen.findAllByRole("listitem");
    expect(rows.map((row) => within(row).getByText(/./, { selector: ".root-status-tag" }).textContent))
      .toEqual(["Department change", "Review request", "Inspection of your document", "Notice"]);
  });

  it("opens supported notice targets inside the workspace (RW-AC9, RW-AC12)", async () => {
    const onOpenTarget = vi.fn(() => true);
    api.listNotifications.mockResolvedValue({ items: [
      { ...notice("1", "REVIEW_REQUESTED", "A submission is waiting."), target: { view: "review-queue", id: "s1" } },
      { ...notice("2", "MAINTENANCE_CASE_UPDATED", "A case changed."), target: { view: "maintenance-case", caseId: "c1" } },
      { ...notice("3", "DOCUMENT_SHARED_DIRECT", "A private item was shared."), target: { view: "shared-item", itemId: "x1" } },
    ], unreadCount: 3, nextCursor: null });
    render(createElement(RootNoticesPanel, { platform: "web", organizationId: "11111111-1111-4111-8111-111111111111", onOpenTarget }));
    const rows = await screen.findAllByRole("listitem");
    within(rows[0]!).getByRole("button", { name: "Open" }).click();
    expect(onOpenTarget).toHaveBeenCalledWith({ view: "review-queue", id: "s1" });
    within(rows[1]!).getByRole("button", { name: "Open" }).click();
    expect(onOpenTarget).toHaveBeenCalledWith({ view: "maintenance-case", caseId: "c1" });
    expect(within(rows[2]!).queryByRole("button", { name: "Open" })).toBeNull();
  });
});
