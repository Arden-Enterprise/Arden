// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { liveReconciliationMs, useLiveRefresh } from "../src/shared/useLiveRefresh";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

it("reconciles visible screens without overlapping reads and removes old subscriptions", async () => {
  vi.useFakeTimers();
  let hint: (() => void) | undefined;
  const unsubscribe = vi.fn();
  const subscribe = (listener: () => void) => { hint = listener; return unsubscribe; };
  let finish: (() => void) | undefined;
  const refresh = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const view = renderHook(({ scope }) => useLiveRefresh(scope, refresh, subscribe), { initialProps: { scope: "org-a" as string | null } });
  await act(async () => { hint?.(); hint?.(); vi.advanceTimersByTime(liveReconciliationMs); });
  expect(refresh).toHaveBeenCalledTimes(1);
  await act(async () => { finish?.(); });
  expect(refresh).toHaveBeenCalledTimes(2);
  view.rerender({ scope: null });
  expect(unsubscribe).toHaveBeenCalledOnce();
  await act(async () => { finish?.(); hint?.(); vi.advanceTimersByTime(liveReconciliationMs); });
  expect(refresh).toHaveBeenCalledTimes(2);
});

it("pauses hidden tabs and immediately reconciles when visible again", async () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  const refresh = vi.fn(async () => undefined);
  renderHook(() => useLiveRefresh("org-a", refresh));
  await act(async () => { vi.advanceTimersByTime(liveReconciliationMs); });
  expect(refresh).not.toHaveBeenCalled();
  hidden.mockReturnValue(false);
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(refresh).toHaveBeenCalledOnce();
});
