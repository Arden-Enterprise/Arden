// @vitest-environment jsdom
import { createElement, useEffect, useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "../src/shared/api-client";
import { NotificationBell } from "../src/notifications/NotificationBell";
import { NotificationProvider, useNotifications } from "../src/notifications/NotificationProvider";

const realtimeHarness = vi.hoisted(() => ({
  endpoint: null as string | null,
  setAuthCount: 0,
  setAuthBeforeSubscribe: false,
  broadcast: null as null | ((message: unknown) => void),
  sharedItem: null as null | ((message: unknown) => void),
  session: null as null | ((message: unknown) => void),
  status: null as null | ((status: string) => void),
  topic: null as string | null,
  accessToken: null as null | (() => Promise<string | null>),
  removeCount: 0,
  disconnectCount: 0,
}));

vi.mock("@supabase/realtime-js", () => ({
  RealtimeClient: class {
    constructor(endpoint: string, options: unknown) {
      realtimeHarness.endpoint = endpoint;
      realtimeHarness.accessToken = (options as { accessToken?: () => Promise<string | null> }).accessToken ?? null;
    }
    async setAuth() {
      realtimeHarness.setAuthCount++;
      await realtimeHarness.accessToken?.();
    }
    channel(topic: string, _options: unknown) {
      realtimeHarness.topic = topic;
      const channel = {
        on: (_kind: string, filter: { event: string }, listener: (message: unknown) => void) => {
          if (filter.event === "shared-item-changed") realtimeHarness.sharedItem = listener;
          else if (filter.event === "session-changed") realtimeHarness.session = listener;
          else realtimeHarness.broadcast = listener;
          return channel;
        },
        subscribe: (listener: (status: string) => void) => {
          realtimeHarness.setAuthBeforeSubscribe = realtimeHarness.setAuthCount > 0;
          realtimeHarness.status = listener;
          return channel;
        },
      };
      return channel;
    }
    removeChannel(_channel: unknown) {
      realtimeHarness.removeCount++;
      return Promise.resolve("ok");
    }
    disconnect() { realtimeHarness.disconnectCount++; }
  },
}));

const organizationOne = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const organizationTwo = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const notificationId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const fixture: api.NotificationItem = {
  id: notificationId, type: "REVIEW_REQUESTED", message: "A submission needs your review.",
  createdAt: "2026-11-19T10:00:00.000Z", readAt: null,
  target: { view: "review-queue", id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" },
};

afterEach(() => {
  cleanup(); vi.restoreAllMocks();
  realtimeHarness.endpoint = null; realtimeHarness.setAuthCount = 0; realtimeHarness.setAuthBeforeSubscribe = false;
  realtimeHarness.broadcast = null; realtimeHarness.status = null; realtimeHarness.topic = null; realtimeHarness.accessToken = null;
  realtimeHarness.removeCount = 0; realtimeHarness.disconnectCount = 0;
  realtimeHarness.sharedItem = null;
  realtimeHarness.session = null;
});

function renderInbox(onOpenTarget = vi.fn()) {
  return render(createElement(NotificationProvider, { platform: "web", organizationId: organizationOne, onOpenTarget,
    children: createElement(NotificationBell) }));
}

it("invalidates session and mounted data consumers on a notification and reconnect", async () => {
  vi.spyOn(api, "listNotifications").mockResolvedValue({ items: [], unreadCount: 0, nextCursor: null });
  vi.spyOn(api, "getNotificationRealtimeCredential").mockResolvedValue({
    endpoint: "https://realtime.example.test/realtime/v1", apiKey: "publishable-key-value", accessToken: "reader-token",
    topic: `arden-notifications:staging:${organizationOne}:${notificationId}`, expiresAt: new Date(Date.now() + 120_000).toISOString(),
  });
  const changed = vi.fn(); const sessionChanged = vi.fn();
  function Listener() {
    const subscribe = useNotifications()?.subscribeChanges;
    useEffect(() => subscribe?.(changed), [subscribe]);
    return null;
  }
  const view = render(createElement(NotificationProvider, { platform: "web", organizationId: organizationOne,
    onOpenTarget: vi.fn(), onDataChanged: sessionChanged, children: createElement(Listener) }));
  await waitFor(() => expect(realtimeHarness.broadcast).toBeTypeOf("function"));
  act(() => { realtimeHarness.broadcast?.({ payload: { notificationId } }); });
  expect(changed).toHaveBeenCalledOnce(); expect(sessionChanged).toHaveBeenCalledOnce();
  act(() => { realtimeHarness.status?.("SUBSCRIBED"); });
  expect(changed).toHaveBeenCalledTimes(2);
  act(() => { realtimeHarness.session?.({ payload: { kind: "forged" } }); });
  expect(changed).toHaveBeenCalledTimes(2);
  act(() => { realtimeHarness.session?.({ payload: { kind: "session" } }); });
  expect(changed).toHaveBeenCalledTimes(3);
  const old = realtimeHarness.broadcast;
  view.unmount();
  act(() => { old?.({ payload: { notificationId } }); });
  expect(changed).toHaveBeenCalledTimes(3);
});

describe("F21 in-app notification inbox", () => {
  it("routes validated shared-item hints separately from the inbox and reconciles on subscribe", async () => {
    const list = vi.spyOn(api, "listNotifications").mockResolvedValue({ items: [], unreadCount: 0, nextCursor: null });
    vi.spyOn(api, "getNotificationRealtimeCredential").mockResolvedValue({
      endpoint: "https://realtime.example.test/realtime/v1", apiKey: "publishable-key-value", accessToken: "reader-token",
      topic: `arden-notifications:staging:${organizationOne}:${notificationId}`, expiresAt: new Date(Date.now() + 120_000).toISOString(),
    });
    const changed = vi.fn();
    function Listener() {
      const subscribe = useNotifications()?.subscribeSharedItems;
      useEffect(() => subscribe?.(changed), [subscribe]);
      return null;
    }
    const view = render(createElement(NotificationProvider, { platform: "web", organizationId: organizationOne,
      onOpenTarget: vi.fn(), children: createElement(Listener) }));
    await waitFor(() => expect(realtimeHarness.sharedItem).toEqual(expect.any(Function)));
    const count = list.mock.calls.length;
    await act(async () => {
      realtimeHarness.sharedItem?.({ payload: { itemId: "invalid" } });
      realtimeHarness.sharedItem?.({ payload: { itemId: notificationId, body: "never consumed" } });
      realtimeHarness.status?.("SUBSCRIBED");
    });
    expect(changed.mock.calls).toEqual([[notificationId], [null]]);
    expect(list).toHaveBeenCalledTimes(count);
    view.unmount();
    await act(async () => { realtimeHarness.sharedItem?.({ payload: { itemId: notificationId } }); });
    expect(changed).toHaveBeenCalledTimes(2);
  });
  it("shows the canonical inbox while Realtime is offline and opens an authorized target", async () => {
    const list = vi.spyOn(api, "listNotifications").mockResolvedValue({ items: [fixture], unreadCount: 1, nextCursor: null });
    vi.spyOn(api, "getNotificationRealtimeCredential").mockRejectedValue(new Error("offline"));
    const markRead = vi.spyOn(api, "markNotificationRead").mockResolvedValue(undefined);
    const onOpenTarget = vi.fn();
    renderInbox(onOpenTarget);

    const bell = await screen.findByRole("button", { name: "Notifications, 1 unread" });
    fireEvent.click(bell);
    expect(await screen.findByRole("dialog", { name: "Notifications" })).toBeTruthy();
    expect((await screen.findByRole("status")).textContent).toContain("Live updates paused");
    const row = await screen.findByRole("button", { name: /submission needs your review\., unread/ });
    fireEvent.click(row);
    await waitFor(() => expect(markRead).toHaveBeenCalledWith("web", organizationOne, notificationId));
    expect(onOpenTarget).toHaveBeenCalledWith(fixture.target);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(list).toHaveBeenCalled();
  });

  it("supports filter and keyboard dismissal with focus returned to the bell", async () => {
    vi.spyOn(api, "listNotifications").mockResolvedValue({ items: [], unreadCount: 0, nextCursor: null });
    vi.spyOn(api, "getNotificationRealtimeCredential").mockRejectedValue(new Error("offline"));
    renderInbox();

    const bell = await screen.findByRole("button", { name: "Notifications" });
    fireEvent.click(bell);
    const dialog = await screen.findByRole("dialog", { name: "Notifications" });
    fireEvent.click(screen.getByRole("button", { name: "Unread" }));
    expect(await screen.findByText("No unread notifications.")).toBeTruthy();
    await act(async () => { fireEvent.keyDown(dialog, { key: "Escape" }); });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(bell));
  });

  it("refreshes the canonical inbox after duplicate broadcasts and reconnect, then closes the channel", async () => {
    const list = vi.spyOn(api, "listNotifications").mockResolvedValue({ items: [fixture], unreadCount: 1, nextCursor: null });
    vi.spyOn(api, "getNotificationRealtimeCredential").mockResolvedValue({
      endpoint: "https://realtime.example.test/realtime/v1", apiKey: "publishable-key-value",
      accessToken: "notification-reader-token", topic: `arden-notifications:staging:${organizationOne}:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb`,
      expiresAt: new Date(Date.now() + 120_000).toISOString(),
    });
    const view = renderInbox();
    await waitFor(() => expect(realtimeHarness.broadcast).toEqual(expect.any(Function)));
    expect(realtimeHarness.endpoint).toBe("wss://realtime.example.test/realtime/v1");
    expect(realtimeHarness.setAuthBeforeSubscribe).toBe(true);
    expect(realtimeHarness.topic).toBe(`arden-notifications:staging:${organizationOne}:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb`);
    await act(async () => { realtimeHarness.status?.("SUBSCRIBED"); });
    await act(async () => { realtimeHarness.status?.("CHANNEL_ERROR"); });
    await act(async () => { realtimeHarness.status?.("SUBSCRIBED"); });
    await waitFor(() => expect(list.mock.calls.length).toBeGreaterThanOrEqual(2));
    const beforeBroadcast = list.mock.calls.length;
    await act(async () => {
      realtimeHarness.broadcast?.({ payload: { notificationId } });
      realtimeHarness.broadcast?.({ payload: { notificationId } });
    });
    await waitFor(() => expect(list.mock.calls.length).toBeGreaterThanOrEqual(beforeBroadcast + 2));
    view.unmount();
    expect(realtimeHarness.removeCount).toBe(1);
    expect(realtimeHarness.disconnectCount).toBe(1);
  });

  it("clears the inbox and closes Realtime when membership expires", async () => {
    vi.spyOn(api, "listNotifications").mockResolvedValue({ items: [fixture], unreadCount: 1, nextCursor: null });
    const getCredential = vi.spyOn(api, "getNotificationRealtimeCredential")
      .mockResolvedValueOnce({ endpoint: "https://realtime.example.test/realtime/v1", apiKey: "publishable-key-value",
        accessToken: "notification-reader-token", topic: `arden-notifications:staging:${organizationOne}:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb`,
        expiresAt: new Date(Date.now() + 120_000).toISOString() })
      .mockRejectedValueOnce(new api.ApiError(401, "expired"));
    renderInbox();
    await waitFor(() => expect(realtimeHarness.status).toEqual(expect.any(Function)));
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    expect(await screen.findByRole("dialog", { name: "Notifications" })).toBeTruthy();
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 90_000);
    await act(async () => {
      await expect(realtimeHarness.accessToken?.()).rejects.toMatchObject({ status: 401 });
    });
    expect(getCredential).toHaveBeenCalledTimes(2);
    expect(realtimeHarness.removeCount).toBe(1);
    expect(realtimeHarness.disconnectCount).toBe(1);
    expect((await screen.findByRole("alert")).textContent).toContain("Notifications are no longer available.");
    expect(screen.queryByText(fixture.message)).toBeNull();
  });

  it("ignores a pending inbox response after the provider unmounts", async () => {
    let resolvePage!: (page: api.NotificationPage) => void;
    const pendingPage = new Promise<api.NotificationPage>(resolve => { resolvePage = resolve; });
    const list = vi.spyOn(api, "listNotifications").mockReturnValue(pendingPage);
    vi.spyOn(api, "getNotificationRealtimeCredential").mockRejectedValue(new Error("offline"));
    const view = renderInbox();
    await waitFor(() => expect(list).toHaveBeenCalledTimes(1));

    view.unmount();
    await act(async () => {});
    vi.stubGlobal("window", undefined);
    try {
      resolvePage({ items: [], unreadCount: 0, nextCursor: null });
      await pendingPage;
      await new Promise(resolve => setTimeout(resolve, 0));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("clears old organization items when the active organization changes", async () => {
    const list = vi.spyOn(api, "listNotifications").mockImplementation(async (_platform, organizationId) =>
      organizationId === organizationOne
        ? { items: [fixture], unreadCount: 1, nextCursor: null }
        : { items: [], unreadCount: 0, nextCursor: null });
    vi.spyOn(api, "getNotificationRealtimeCredential").mockRejectedValue(new Error("offline"));
    function OrganizationHarness() {
      const [organizationId, setOrganizationId] = useState(organizationOne);
      return createElement("div", null,
        createElement("button", { type: "button", onClick: () => setOrganizationId(organizationTwo) }, "Switch organization"),
        createElement(NotificationProvider, { platform: "web", organizationId, onOpenTarget: vi.fn(),
          children: createElement(NotificationBell) }));
    }
    render(createElement(OrganizationHarness));
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    expect(await screen.findByRole("button", { name: /submission needs your review/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Unread" }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith("web", organizationOne,
      expect.objectContaining({ unreadOnly: true })));
    fireEvent.click(screen.getByRole("button", { name: "Switch organization" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Notifications" })).toBeTruthy());
    await waitFor(() => expect(list).toHaveBeenLastCalledWith("web", organizationTwo,
      expect.objectContaining({ unreadOnly: false })));
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    expect(screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
    expect(await screen.findByText("No notifications yet.")).toBeTruthy();
    expect(screen.queryByText(fixture.message)).toBeNull();
  });

  it("decrements the unread count only once when the same notification is marked twice", async () => {
    const secondFixture = { ...fixture, id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", message: "Another notification." };
    vi.spyOn(api, "listNotifications").mockResolvedValue({
      items: [fixture, secondFixture], unreadCount: 2, nextCursor: null,
    });
    vi.spyOn(api, "getNotificationRealtimeCredential").mockRejectedValue(new Error("offline"));
    const markRead = vi.spyOn(api, "markNotificationRead").mockResolvedValue(undefined);
    function MarkReadHarness() {
      const notifications = useNotifications();
      return createElement("div", null,
        createElement("button", { type: "button", onClick: () => {
          void notifications?.markRead(notificationId);
          void notifications?.markRead(notificationId);
        } }, "Mark same notification twice"),
        createElement("output", { "data-testid": "unread-count" }, String(notifications?.unreadCount ?? 0)));
    }
    render(createElement(NotificationProvider, { platform: "web", organizationId: organizationOne,
      onOpenTarget: vi.fn(), children: createElement(MarkReadHarness) }));

    await waitFor(() => expect(screen.getByTestId("unread-count").textContent).toBe("2"));
    fireEvent.click(screen.getByRole("button", { name: "Mark same notification twice" }));
    await waitFor(() => expect(screen.getByTestId("unread-count").textContent).toBe("1"));
    expect(markRead).toHaveBeenCalledTimes(2);
  });

  describe("live-update recovery", () => {
    const credential = () => ({
      endpoint: "https://realtime.example.test/realtime/v1", apiKey: "publishable-key-value",
      accessToken: "notification-reader-token", topic: `arden-notifications:staging:${organizationOne}:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb`,
      expiresAt: new Date(Date.now() + 120_000).toISOString(),
    });
    function RealtimeProbe() {
      const notifications = useNotifications();
      return createElement("output", { "data-testid": "realtime" }, String(notifications?.realtimeAvailable));
    }
    const realtimeState = () => screen.getByTestId("realtime").textContent;
    const flush = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
    function renderProbe(platform: "web" | "desktop" = "web") {
      return render(createElement(NotificationProvider, { platform, organizationId: organizationOne, onOpenTarget: vi.fn(),
        children: createElement(RealtimeProbe) }));
    }
    afterEach(() => { vi.useRealTimers(); delete window.ardenDesktop; });

    it("retries after the initial Realtime connection fails instead of staying offline", async () => {
      vi.useFakeTimers();
      const list = vi.spyOn(api, "listNotifications").mockResolvedValue({ items: [], unreadCount: 0, nextCursor: null });
      const getCredential = vi.spyOn(api, "getNotificationRealtimeCredential")
        .mockRejectedValueOnce(new Error("temporarily unavailable"))
        .mockResolvedValue(credential());
      renderProbe();
      await flush();
      expect(realtimeState()).toBe("false");
      expect(realtimeHarness.status).toBeNull();
      await flush(2_000);
      expect(getCredential).toHaveBeenCalledTimes(2);
      expect(realtimeHarness.status).toEqual(expect.any(Function));
      const listCalls = list.mock.calls.length;
      await act(async () => { realtimeHarness.status?.("SUBSCRIBED"); });
      await flush();
      expect(realtimeState()).toBe("true");
      expect(list.mock.calls.length).toBeGreaterThan(listCalls);
    });

    it("replaces a channel the server closed and hides brief interruptions", async () => {
      vi.useFakeTimers();
      vi.spyOn(api, "listNotifications").mockResolvedValue({ items: [], unreadCount: 0, nextCursor: null });
      const getCredential = vi.spyOn(api, "getNotificationRealtimeCredential").mockResolvedValue(credential());
      const view = renderProbe();
      await flush();
      const firstStatus = realtimeHarness.status;
      await act(async () => { firstStatus?.("SUBSCRIBED"); });
      expect(realtimeState()).toBe("true");
      await act(async () => { firstStatus?.("CLOSED"); });
      expect(realtimeState()).toBe("true");
      await flush(2_000);
      expect(getCredential).toHaveBeenCalledTimes(2);
      expect(realtimeHarness.removeCount).toBe(1);
      expect(realtimeHarness.status).not.toBe(firstStatus);
      await act(async () => { firstStatus?.("CHANNEL_ERROR"); });
      await act(async () => { realtimeHarness.status?.("SUBSCRIBED"); });
      await flush(10_000);
      expect(realtimeState()).toBe("true");
      expect(getCredential).toHaveBeenCalledTimes(2);
      view.unmount();
      expect(realtimeHarness.removeCount).toBe(2);
      expect(realtimeHarness.disconnectCount).toBe(2);
    });

    it("shows the offline notice when an interrupted channel does not recover", async () => {
      vi.useFakeTimers();
      vi.spyOn(api, "listNotifications").mockResolvedValue({ items: [], unreadCount: 0, nextCursor: null });
      vi.spyOn(api, "getNotificationRealtimeCredential")
        .mockResolvedValueOnce(credential())
        .mockRejectedValue(new Error("offline"));
      renderProbe();
      await flush();
      await act(async () => { realtimeHarness.status?.("SUBSCRIBED"); });
      await act(async () => { realtimeHarness.status?.("CLOSED"); });
      await flush(2_000);
      expect(realtimeState()).toBe("false");
    });

    it("restarts the desktop stream after the main process reports a disconnect", async () => {
      vi.useFakeTimers();
      const list = vi.spyOn(api, "listNotifications").mockResolvedValue({ items: [], unreadCount: 0, nextCursor: null });
      type StatusListener = (status: "connected" | "reconnected" | "disconnected" | "session-ended") => void;
      let statusListener: StatusListener | null = null;
      const calls: string[] = [];
      const startNotificationStream = vi.fn(async () => { calls.push("start"); });
      const stopNotificationStream = vi.fn(async () => { calls.push("stop"); });
      window.ardenDesktop = {
        requestApi: vi.fn(), clearSession: vi.fn(), startGoogleSignIn: vi.fn(),
        startNotificationStream, stopNotificationStream,
        subscribeNotificationEvents: () => () => undefined,
        subscribeNotificationStatus: (listener: StatusListener) => { statusListener = listener; return () => { statusListener = null; }; },
      } as unknown as NonNullable<typeof window.ardenDesktop>;
      renderProbe("desktop");
      await flush();
      expect(startNotificationStream).toHaveBeenCalledTimes(1);
      await act(async () => { statusListener?.("connected"); });
      expect(realtimeState()).toBe("true");
      await act(async () => { statusListener?.("disconnected"); });
      await flush(2_000);
      expect(calls).toEqual(["start", "stop", "start"]);
      const listCalls = list.mock.calls.length;
      await act(async () => { statusListener?.("connected"); });
      await flush(10_000);
      expect(realtimeState()).toBe("true");
      expect(list.mock.calls.length).toBeGreaterThan(listCalls);
    });
  });
});
