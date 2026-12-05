import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { RealtimeChannel, RealtimeClient } from "@supabase/realtime-js";
import { ApiError, getNotificationRealtimeCredential, listNotifications, markAllNotificationsRead, markNotificationRead,
  type NotificationItem, type NotificationPage } from "../shared/api-client";
import type { Platform } from "../shared/types";

type NotificationFilter = "all" | "unread";
type NotificationContextValue = {
  subscribeChanges: (listener: () => void) => () => void;
  /** A null id requests reconciliation after connection or session changes. */
  subscribeSharedItems: (listener: (itemId: string | null) => void) => () => void;
  enabled: boolean;
  organizationId: string | null;
  items: NotificationItem[];
  unreadCount: number;
  nextCursor: string | null;
  loading: boolean;
  error: string;
  realtimeAvailable: boolean | null;
  filter: NotificationFilter;
  setFilter: (filter: NotificationFilter) => void;
  refresh: () => Promise<void>;
  loadMore: () => Promise<void>;
  markRead: (id: string) => Promise<void>;
  markAllRead: () => Promise<void>;
  openTarget: (target: NonNullable<NotificationItem["target"]>, notice?: NotificationItem) => void;
};

const NotificationContext = createContext<NotificationContextValue | null>(null);
const notificationIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Delays before replacing a live-update connection that failed or stayed down. */
const reconnectDelaysMs = [2_000, 5_000, 15_000, 30_000, 60_000];
/** How long an established connection may be interrupted before the offline notice is shown. */
const offlineNoticeDelayMs = 4_000;

class DesktopChannelUnavailable extends Error {
  constructor() { super("Desktop notification channel is unavailable"); }
}

function realtimeWebSocketEndpoint(endpoint: string): string {
  const url = new URL(endpoint);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString().replace(/\/$/, "");
}

export function NotificationProvider(props: {
  platform: Platform;
  organizationId: string | null;
  onOpenTarget: (target: NonNullable<NotificationItem["target"]>, notice?: NotificationItem) => void;
  onDataChanged?: () => void;
  children: ReactNode;
}) {
  return <ScopedNotificationProvider key={`${props.platform}:${props.organizationId ?? "signed-out"}`} {...props} />;
}

function ScopedNotificationProvider({ platform, organizationId, onOpenTarget, onDataChanged, children }: {
  platform: Platform;
  organizationId: string | null;
  onOpenTarget: (target: NonNullable<NotificationItem["target"]>, notice?: NotificationItem) => void;
  onDataChanged?: () => void;
  children: ReactNode;
}) {
  const [inbox, setInbox] = useState<NotificationPage>({ items: [], unreadCount: 0, nextCursor: null });
  const { items, unreadCount, nextCursor } = inbox;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [realtimeAvailable, setRealtimeAvailable] = useState<boolean | null>(null);
  const [filter, setFilterState] = useState<NotificationFilter>("all");
  const orgRef = useRef(organizationId);
  const onDataChangedRef = useRef(onDataChanged);
  onDataChangedRef.current = onDataChanged;
  const changeListeners = useRef(new Set<() => void>());
  const subscribeChanges = useCallback((listener: () => void) => {
    changeListeners.current.add(listener);
    return () => { changeListeners.current.delete(listener); };
  }, []);
  const emitChange = useCallback(() => {
    onDataChangedRef.current?.();
    for (const listener of changeListeners.current) listener();
  }, []);
  const sharedItemListeners = useRef(new Set<(itemId: string | null) => void>());
  const subscribeSharedItems = useCallback((listener: (itemId: string | null) => void) => {
    sharedItemListeners.current.add(listener);
    return () => { sharedItemListeners.current.delete(listener); };
  }, []);
  const emitSharedItem = useCallback((itemId: string | null) => {
    for (const listener of sharedItemListeners.current) listener(itemId);
  }, []);
  const requestRef = useRef(0);
  orgRef.current = organizationId;

  const refreshPage = useCallback(async (append: boolean, selectedFilter = filter) => {
    if (!organizationId) return;
    const requestId = ++requestRef.current;
    const cursor = append ? nextCursor : null;
    setLoading(true);
    setError("");
    try {
      const page: NotificationPage = await listNotifications(platform, organizationId, {
        cursor, unreadOnly: selectedFilter === "unread", limit: 30,
      });
      if (requestId !== requestRef.current || orgRef.current !== organizationId) return;
      setInbox(current => {
        const next = append ? [...current.items, ...page.items] : page.items;
        const byId = new Map(next.map(item => [item.id, item]));
        return { items: [...byId.values()], unreadCount: page.unreadCount, nextCursor: page.nextCursor };
      });
    } catch (cause) {
      if (requestId === requestRef.current && orgRef.current === organizationId) {
        if (cause instanceof ApiError && (cause.status === 401 || cause.status === 404)) {
          requestRef.current++;
          setInbox({ items: [], unreadCount: 0, nextCursor: null }); setLoading(false);
          setRealtimeAvailable(false);
          setError("Notifications are no longer available.");
        } else {
          setError("Notifications could not be loaded. Try again.");
        }
      }
    } finally {
      if (requestId === requestRef.current && orgRef.current === organizationId) setLoading(false);
    }
  }, [filter, nextCursor, organizationId, platform]);

  const refresh = useCallback(async () => refreshPage(false), [refreshPage]);
  const setFilter = useCallback((next: NotificationFilter) => {
    setFilterState(next);
    void refreshPage(false, next);
  }, [refreshPage]);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const loadMore = useCallback(async () => {
    if (nextCursor && !loading) await refreshPage(true);
  }, [loading, nextCursor, refreshPage]);

  const markRead = useCallback(async (id: string) => {
    if (!organizationId || !notificationIdPattern.test(id)) return;
    try {
      await markNotificationRead(platform, organizationId, id);
      const readAt = new Date().toISOString();
      setInbox(current => {
        const item = current.items.find(entry => entry.id === id);
        if (!item || item.readAt !== null) return current;
        return {
          ...current,
          items: current.items.map(entry => entry.id === id ? { ...entry, readAt: entry.readAt ?? readAt } : entry),
          unreadCount: Math.max(0, current.unreadCount - 1),
        };
      });
      if (filter === "unread") await refresh();
    } catch {
      setError("The notification could not be marked as read.");
    }
  }, [filter, organizationId, platform, refresh]);

  const markAllRead = useCallback(async () => {
    if (!organizationId) return;
    try {
      await markAllNotificationsRead(platform, organizationId);
      const readAt = new Date().toISOString();
      setInbox(current => ({
        ...current,
        items: current.items.map(item => ({ ...item, readAt: item.readAt ?? readAt })),
        unreadCount: 0,
      }));
      if (filter === "unread") await refresh();
    } catch {
      setError("Notifications could not be marked as read.");
    }
  }, [filter, organizationId, platform, refresh]);

  useEffect(() => {
    requestRef.current++;
    setInbox({ items: [], unreadCount: 0, nextCursor: null }); setError("");
    setFilterState("all");
    setRealtimeAvailable(organizationId ? null : false);
    if (organizationId) void refreshPage(false, "all");
    return () => { requestRef.current++; };
  }, [organizationId, platform]); // refreshPage intentionally follows the current filter through the refresh control.

  useEffect(() => {
    if (!organizationId) return;
    // Supervises one live connection at a time. A connection that fails to start, or a channel that the server
    // closes (for example after its short-lived token expired while the tab was throttled or the device slept),
    // is never revived by realtime-js itself, so the supervisor replaces it with backoff instead of leaving the
    // inbox permanently "offline".
    let stopped = false;
    let ended = false;
    let generation = 0;
    let phase: "connecting" | "live" | "down" = "connecting";
    let retryAttempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let offlineTimer: ReturnType<typeof setTimeout> | null = null;
    let teardown: (() => void) | null = null;
    const isCurrent = (attempt: number) => !stopped && !ended && attempt === generation;
    const clearTimers = () => {
      if (retryTimer) clearTimeout(retryTimer);
      if (offlineTimer) clearTimeout(offlineTimer);
      retryTimer = null; offlineTimer = null;
    };
    const closeConnection = () => {
      const close = teardown;
      teardown = null;
      close?.();
    };
    const markLive = (attempt: number, reconnected: boolean) => {
      if (!isCurrent(attempt)) return;
      phase = "live"; retryAttempt = 0;
      clearTimers();
      setRealtimeAvailable(true);
      emitChange();
      emitSharedItem(null);
      // Signals sent while this client was not subscribed are lost; reconcile from Core.
      if (reconnected) void refreshRef.current();
    };
    const markDown = (attempt: number) => {
      if (!isCurrent(attempt)) return;
      const wasLive = phase === "live";
      phase = "down";
      // A brief transport blip that realtime-js rejoins on its own should not flash the offline notice.
      if (wasLive) offlineTimer ??= setTimeout(() => { offlineTimer = null; setRealtimeAvailable(false); }, offlineNoticeDelayMs);
      else setRealtimeAvailable(false);
      if (retryTimer) return;
      const delay = reconnectDelaysMs[Math.min(retryAttempt, reconnectDelaysMs.length - 1)];
      retryAttempt++;
      retryTimer = setTimeout(() => { retryTimer = null; connect(); }, delay);
    };
    const endSession = () => {
      if (stopped || ended) return;
      ended = true;
      clearTimers();
      requestRef.current++;
      setInbox({ items: [], unreadCount: 0, nextCursor: null }); setLoading(false);
      setError("Notifications are no longer available.");
      setRealtimeAvailable(false);
      emitSharedItem(null);
      closeConnection();
      emitChange();
    };
    const isSessionEnded = (cause: unknown) => cause instanceof ApiError && (cause.status === 401 || cause.status === 404);

    const startDesktopStream = async (attempt: number): Promise<(() => void) | null> => {
      const bridge = window.ardenDesktop;
      const stopStream = bridge?.stopNotificationStream;
      if (!bridge?.startNotificationStream || !stopStream
        || !bridge.subscribeNotificationEvents || !bridge.subscribeNotificationStatus) {
        throw new DesktopChannelUnavailable();
      }
      const unsubscribeEvent = bridge.subscribeNotificationEvents(id => {
        if (isCurrent(attempt) && notificationIdPattern.test(id)) { void refreshRef.current(); emitChange(); }
      });
      const unsubscribeSharedItem = bridge.subscribeSharedItemEvents?.(id => {
        if (isCurrent(attempt) && notificationIdPattern.test(id)) emitSharedItem(id);
      });
      const unsubscribeSession = bridge.subscribeSessionEvents?.(() => { if (isCurrent(attempt)) emitChange(); });
      const unsubscribeStatus = bridge.subscribeNotificationStatus(status => {
        if (status === "connected" || status === "reconnected") markLive(attempt, status === "reconnected" || attempt > 1);
        else if (status === "session-ended") { if (isCurrent(attempt)) endSession(); }
        else markDown(attempt);
      });
      const stop = () => {
        unsubscribeEvent(); unsubscribeStatus(); unsubscribeSharedItem?.(); unsubscribeSession?.();
        // Issued synchronously so the main process handles it before a replacement start request.
        void Promise.resolve(stopStream(organizationId)).catch(() => undefined);
      };
      try { await bridge.startNotificationStream(organizationId); }
      catch (cause) { stop(); throw cause; }
      return stop;
    };

    const startWebStream = async (attempt: number): Promise<(() => void) | null> => {
      const { RealtimeClient: RealtimeClientClass } = await import("@supabase/realtime-js");
      let credential = await getNotificationRealtimeCredential(platform, organizationId);
      if (!isCurrent(attempt)) return null;
      let credentialPromise: Promise<string> | null = null;
      const readToken = async () => {
        if (credentialPromise) return credentialPromise;
        credentialPromise = (async () => {
          if (Date.parse(credential.expiresAt) <= Date.now() + 45_000) {
            try {
              const next = await getNotificationRealtimeCredential(platform, organizationId);
              if (next.topic !== credential.topic || next.endpoint !== credential.endpoint) {
                throw new Error("Notification channel scope changed");
              }
              credential = next;
            } catch (cause) {
              if (isSessionEnded(cause) && isCurrent(attempt)) endSession();
              throw cause;
            }
          }
          return credential.accessToken;
        })().finally(() => { credentialPromise = null; });
        return credentialPromise;
      };
      const client: RealtimeClient = new RealtimeClientClass(realtimeWebSocketEndpoint(credential.endpoint), {
        params: { apikey: credential.apiKey },
        accessToken: readToken,
      });
      let channel: RealtimeChannel | null = null;
      const stop = () => {
        if (channel) void client.removeChannel(channel);
        client.disconnect();
      };
      await client.setAuth();
      if (!isCurrent(attempt)) { client.disconnect(); return null; }
      channel = client.channel(credential.topic, { config: { private: true } });
      channel.on("broadcast", { event: "session-changed" }, message => {
        const payload: unknown = message.payload;
        if (isCurrent(attempt) && typeof payload === "object" && payload !== null && "kind" in payload && payload.kind === "session") emitChange();
      });
      channel.on("broadcast", { event: "shared-item-changed" }, message => {
        const payload: unknown = message.payload;
        if (isCurrent(attempt) && typeof payload === "object" && payload !== null && "itemId" in payload
          && typeof payload.itemId === "string" && notificationIdPattern.test(payload.itemId)) emitSharedItem(payload.itemId);
      });
      channel.on("broadcast", { event: "notification" }, message => {
        const payload = message.payload as { notificationId?: unknown } | null;
        if (payload && typeof payload.notificationId === "string" && notificationIdPattern.test(payload.notificationId)) {
          if (!isCurrent(attempt)) return;
          void refreshRef.current();
          emitChange();
        }
      });
      let subscribedBefore = false;
      channel.subscribe(status => {
        if (status === "SUBSCRIBED") {
          markLive(attempt, subscribedBefore || attempt > 1);
          subscribedBefore = true;
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          // realtime-js rejoins after CHANNEL_ERROR/TIMED_OUT by itself; the supervisor only replaces the
          // connection if it stays down past the retry delay. A CLOSED channel is never rejoined.
          markDown(attempt);
        }
      });
      return stop;
    };

    function connect() {
      if (stopped || ended) return;
      const attempt = ++generation;
      phase = "connecting";
      closeConnection();
      const start = platform === "desktop" ? startDesktopStream : startWebStream;
      void start(attempt).then(stop => {
        if (!stop) return;
        if (isCurrent(attempt)) teardown = stop;
        else stop();
      }).catch(cause => {
        if (!isCurrent(attempt)) return;
        if (isSessionEnded(cause)) endSession();
        else if (cause instanceof DesktopChannelUnavailable) { phase = "down"; setRealtimeAvailable(false); }
        else markDown(attempt);
      });
    }

    connect();
    const reconnectNow = () => {
      if (stopped || ended || phase !== "down" || !retryTimer) return;
      clearTimeout(retryTimer); retryTimer = null;
      retryAttempt = 0;
      connect();
    };
    const onFocus = () => {
      if (document.hidden) return;
      void refresh();
      reconnectNow();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", reconnectNow);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      stopped = true;
      clearTimers();
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", reconnectNow);
      document.removeEventListener("visibilitychange", onFocus);
      closeConnection();
    };
  }, [organizationId, platform]);

  const value = useMemo<NotificationContextValue>(() => ({
    subscribeSharedItems, subscribeChanges,
    enabled: Boolean(organizationId), organizationId, items, unreadCount, nextCursor, loading, error,
    realtimeAvailable, filter, setFilter, refresh, loadMore, markRead, markAllRead,
    openTarget: onOpenTarget,
  }), [organizationId, items, unreadCount, nextCursor, loading, error, realtimeAvailable, filter,
    refresh, loadMore, markRead, markAllRead, onOpenTarget, subscribeSharedItems, subscribeChanges]);

  return <NotificationContext.Provider value={value}>{children}</NotificationContext.Provider>;
}

export function useNotifications(): NotificationContextValue | null {
  return useContext(NotificationContext);
}
