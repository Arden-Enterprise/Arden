// @vitest-environment jsdom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../src/shared/api-client";
import * as api from "../src/shared/direct-share-api";
import { SharedItemReader } from "../src/knowledge/DirectShares";

const events = vi.hoisted(() => ({ listener: null as null | ((id: string | null) => void) }));
vi.mock("../src/notifications/NotificationProvider", () => {
  const subscribeSharedItems = (listener: (id: string | null) => void) => {
    events.listener = listener;
    return () => { events.listener = null; };
  };
  return { useNotifications: () => ({ subscribeSharedItems }) };
});
vi.mock("../src/personal-workspace/PrivatePdfView", () => ({
  PrivatePdfView: ({ revision, notice }: { revision: number; notice: React.ReactNode }) => createElement("div", null,
    createElement("p", null, `PDF revision ${revision}`), notice),
}));

const original: api.SharedItem = { id: "item", kind: "note", title: "Plan", body: "First saved content",
  ownerName: "Author", sharedAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", version: 1, reviewed: false };
const renderText = (item: api.SharedItem) => createElement("p", { "data-testid": "body" }, item.body);
const props = { platform: "web" as const, organizationId: "org", itemId: "item", renderText, onBack: vi.fn(), onLost: vi.fn() };
const realLoadSharedItem = api.loadSharedItem;
async function emit(id: string | null = "item") { await act(async () => { events.listener?.(id); }); }
async function open() {
  const view = render(createElement(SharedItemReader, props));
  await act(async () => undefined);
  return view;
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(api, "loadSharedItem").mockResolvedValue(original);
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
});
afterEach(() => {
  cleanup(); window.getSelection()?.removeAllRanges();
  vi.restoreAllMocks(); vi.useRealTimers();
});

describe("live directly shared reader", () => {
  it("loads saved changes after a hint, preserves scroll, ignores unrelated items and cleans up", async () => {
    const view = await open();
    view.container.scrollTop = 240;
    const changed = { ...original, body: "Latest saved content" };
    vi.mocked(api.loadSharedItem).mockResolvedValue(changed);
    await emit("another-item");
    expect(api.loadSharedItem).toHaveBeenCalledTimes(1);
    await emit();
    expect(screen.getByTestId("body").textContent).toBe(changed.body);
    expect(view.container.scrollTop).toBe(240);
    expect(screen.queryByRole("button", { name: "Update" })).toBeNull();
    view.unmount();
    expect(events.listener).toBeNull();
    await act(async () => { vi.advanceTimersByTime(30_000); });
    expect(api.loadSharedItem).toHaveBeenCalledTimes(2);
  });

  it("keeps selected text until Update and fetches the newest authorized content on that action", async () => {
    await open();
    const range = document.createRange();
    range.selectNodeContents(screen.getByTestId("body"));
    window.getSelection()?.addRange(range);
    vi.mocked(api.loadSharedItem).mockResolvedValue({ ...original, body: "Second save" });
    await emit();
    expect(screen.getByTestId("body").textContent).toBe(original.body);
    expect(window.getSelection()?.toString()).toBe(original.body);
    vi.mocked(api.loadSharedItem).mockResolvedValue({ ...original, body: "Third save" });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Update" })); });
    expect(screen.getByTestId("body").textContent).toBe("Third save");
    expect(screen.queryByRole("button", { name: "Update" })).toBeNull();
  });

  it("clears displayed and pending text on revocation even with an active selection", async () => {
    await open();
    const range = document.createRange(); range.selectNodeContents(screen.getByTestId("body"));
    window.getSelection()?.addRange(range);
    vi.mocked(api.loadSharedItem).mockResolvedValue({ ...original, body: "Pending private words" });
    await emit();
    vi.mocked(api.loadSharedItem).mockRejectedValue(new ApiError(404, "unavailable"));
    await emit();
    expect(screen.queryByTestId("body")).toBeNull();
    expect(screen.queryByRole("button", { name: "Update" })).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("You no longer have access");
    expect(props.onLost).toHaveBeenCalled();
    vi.mocked(api.loadSharedItem).mockResolvedValue(original);
    await emit();
    expect(screen.queryByTestId("body")).toBeNull();
  });

  it("reconciles missed broadcasts, shows an outage and recovers on focus/online", async () => {
    await open();
    vi.mocked(api.loadSharedItem).mockRejectedValue(new Error("offline"));
    await act(async () => { vi.advanceTimersByTime(15_000); });
    expect(screen.getByRole("alert").textContent).toContain("Updates are paused");
    expect(screen.getByTestId("body").textContent).toBe(original.body);
    vi.mocked(api.loadSharedItem).mockResolvedValue({ ...original, body: "Missed save" });
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(screen.getByTestId("body").textContent).toBe("Missed save");
    expect(screen.queryByRole("alert")).toBeNull();
    vi.mocked(api.loadSharedItem).mockResolvedValue({ ...original, body: "Saved while away" });
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(screen.getByTestId("body").textContent).toBe("Saved while away");
  });

  it("coalesces concurrent hints and reads again after an in-flight response", async () => {
    await open();
    let finish!: (item: api.SharedItem) => void;
    vi.mocked(api.loadSharedItem).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
      .mockResolvedValue({ ...original, body: "Most recent save" });
    await emit(); await emit(); await emit(null);
    expect(api.loadSharedItem).toHaveBeenCalledTimes(2);
    await act(async () => { finish({ ...original, body: "Earlier response" }); });
    expect(api.loadSharedItem).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId("body").textContent).toBe("Most recent save");
  });

  it("times out a stalled read, recovers on retry and aborts a read on unmount", async () => {
    const view = await open();
    vi.mocked(api.loadSharedItem).mockImplementation(realLoadSharedItem);
    let signal: AbortSignal | null = null;
    const stalled = vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      signal = init?.signal ?? null;
      signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    }));
    await emit();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(screen.getByRole("alert").textContent).toContain("Updates are paused");
    expect(screen.getByTestId("body").textContent).toBe(original.body);
    stalled.mockResolvedValueOnce(new Response(JSON.stringify({ ...original, body: "Recovered save" }), { status: 200 }));
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(screen.getByTestId("body").textContent).toBe("Recovered save");
    await emit();
    view.unmount();
    expect((signal as AbortSignal | null)?.aborted).toBe(true);
  });

  it("ignores a late old-scope response after organization/item navigation", async () => {
    let finish!: (item: api.SharedItem) => void;
    vi.mocked(api.loadSharedItem).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const view = await open();
    vi.mocked(api.loadSharedItem).mockResolvedValue({ ...original, id: "next", body: "Other organization content" });
    await act(async () => { view.rerender(createElement(SharedItemReader, { ...props, organizationId: "other", itemId: "next" })); });
    await act(async () => { finish(original); });
    expect(screen.getByTestId("body").textContent).toBe("Other organization content");
  });

  it("offers a deliberate PDF reload when the saved file is replaced", async () => {
    vi.mocked(api.loadSharedItem).mockResolvedValue({ ...original, kind: "pdf" });
    await open();
    vi.mocked(api.loadSharedItem).mockResolvedValue({ ...original, kind: "pdf", version: 2 });
    await emit();
    expect(screen.getByText("PDF revision 1")).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Update" })); });
    expect(screen.getByText("PDF revision 2")).toBeTruthy();
  });
});
