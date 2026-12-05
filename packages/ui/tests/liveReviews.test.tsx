// @vitest-environment jsdom
import { createElement } from "react";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import * as api from "../src/shared/api-client";
import { ServerKnowledgeFeaturePage } from "../src/knowledge/ServerKnowledgeFeaturePage";
import { liveReconciliationMs } from "../src/shared/useLiveRefresh";

const live = vi.hoisted(() => ({ hint: undefined as (() => void) | undefined,
  subscribe: (listener: () => void) => { live.hint = listener; return () => { live.hint = undefined; }; } }));
vi.mock("../src/notifications/NotificationProvider", () => ({ useNotifications: () => ({ subscribeChanges: live.subscribe }) }));
vi.mock("../src/shared/WorkspaceTopbar", () => ({ WorkspaceTopbar: () => null }));
vi.mock("../src/knowledge/ArdenRichTextEditor", () => ({ ArdenDocumentView: () => null }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });
const props = { platform: "web" as const, organizationId: "org", active: false, view: "knowledge" as const,
  contextOpen: false, onToggleContext: vi.fn() };

it("updates the pending badge from push hints and reconciliation while Reviews is not open", async () => {
  vi.useFakeTimers();
  const load = vi.spyOn(api, "listKnowledgeReviewBoard").mockResolvedValue({ items: [], decided: [] });
  vi.spyOn(api, "loadKnowledgeOptions").mockResolvedValue({ departments: [], audiences: [] });
  const count = vi.fn();
  const view = render(createElement(ServerKnowledgeFeaturePage, { ...props, onAssignedReviewCount: count }));
  await act(async () => undefined);
  expect(count).toHaveBeenLastCalledWith(0);
  const item: Awaited<ReturnType<typeof api.listKnowledgeReviewBoard>>["items"][number] = { submissionId: "s", snapshotId: "v", title: "New policy",
    departmentId: "eng", classification: "INTERNAL", submittedAt: "2026-12-05T00:00:00Z", approvalBlocked: false };
  load.mockResolvedValue({ items: [item], decided: [] });
  await act(async () => { live.hint?.(); });
  expect(count).toHaveBeenLastCalledWith(1);
  load.mockResolvedValue({ items: [], decided: [] });
  await act(async () => { vi.advanceTimersByTime(liveReconciliationMs); });
  expect(count).toHaveBeenLastCalledWith(0);
  view.unmount(); expect(live.hint).toBeUndefined();
});

it("stops tracking when the session loses review permission", async () => {
  const load = vi.spyOn(api, "listKnowledgeReviewBoard").mockResolvedValue({ items: [], decided: [] });
  vi.spyOn(api, "loadKnowledgeOptions").mockResolvedValue({ departments: [], audiences: [] });
  const count = vi.fn();
  const view = render(createElement(ServerKnowledgeFeaturePage, { ...props, onAssignedReviewCount: count }));
  await waitFor(() => expect(load).toHaveBeenCalledOnce());
  view.rerender(createElement(ServerKnowledgeFeaturePage, { ...props, onAssignedReviewCount: count, canReview: false }));
  expect(live.hint).toBeUndefined(); expect(count).toHaveBeenLastCalledWith(0);
});
