import { jsx as _jsx } from "react/jsx-runtime";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, getNotificationRealtimeCredential, listNotifications, markAllNotificationsRead, markNotificationRead } from "../shared/api-client";
const NotificationContext = createContext(null);
const notificationIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Delays before replacing a live-update connection that failed or stayed down. */
const reconnectDelaysMs = [2_000, 5_000, 15_000, 30_000, 60_000];
/** How long an established connection may be interrupted before the offline notice is shown. */
const offlineNoticeDelayMs = 4_000;
class DesktopChannelUnavailable extends Error {
    constructor() { super("Desktop notification channel is unavailable"); }
}
function realtimeWebSocketEndpoint(endpoint) {
    const url = new URL(endpoint);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    return url.toString().replace(/\/$/, "");
}
export function NotificationProvider(props) {
    return _jsx(ScopedNotificationProvider, { ...props }, `${props.platform}:${props.organizationId ?? "signed-out"}`);
}
function ScopedNotificationProvider({ platform, organizationId, onOpenTarget, children }) {
    const [inbox, setInbox] = useState({ items: [], unreadCount: 0, nextCursor: null });
    const { items, unreadCount, nextCursor } = inbox;
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [realtimeAvailable, setRealtimeAvailable] = useState(null);
    const [filter, setFilterState] = useState("all");
    const orgRef = useRef(organizationId);
    const requestRef = useRef(0);
    orgRef.current = organizationId;
    const refreshPage = useCallback(async (append, selectedFilter = filter) => {
        if (!organizationId)
            return;
        const requestId = ++requestRef.current;
        const cursor = append ? nextCursor : null;
        setLoading(true);
        setError("");
        try {
            const page = await listNotifications(platform, organizationId, {
                cursor, unreadOnly: selectedFilter === "unread", limit: 30,
            });
            if (requestId !== requestRef.current || orgRef.current !== organizationId)
                return;
            setInbox(current => {
                const next = append ? [...current.items, ...page.items] : page.items;
                const byId = new Map(next.map(item => [item.id, item]));
                return { items: [...byId.values()], unreadCount: page.unreadCount, nextCursor: page.nextCursor };
            });
        }
        catch (cause) {
            if (requestId === requestRef.current && orgRef.current === organizationId) {
                if (cause instanceof ApiError && (cause.status === 401 || cause.status === 404)) {
                    requestRef.current++;
                    setInbox({ items: [], unreadCount: 0, nextCursor: null });
                    setLoading(false);
                    setRealtimeAvailable(false);
                    setError("Notifications are no longer available.");
                }
                else {
                    setError("Notifications could not be loaded. Try again.");
                }
            }
        }
        finally {
            if (requestId === requestRef.current && orgRef.current === organizationId)
                setLoading(false);
        }
    }, [filter, nextCursor, organizationId, platform]);
    const refresh = useCallback(async () => refreshPage(false), [refreshPage]);
    const setFilter = useCallback((next) => {
        setFilterState(next);
        void refreshPage(false, next);
    }, [refreshPage]);
    const refreshRef = useRef(refresh);
    refreshRef.current = refresh;
    const loadMore = useCallback(async () => {
        if (nextCursor && !loading)
            await refreshPage(true);
    }, [loading, nextCursor, refreshPage]);
    const markRead = useCallback(async (id) => {
        if (!organizationId || !notificationIdPattern.test(id))
            return;
        try {
            await markNotificationRead(platform, organizationId, id);
            const readAt = new Date().toISOString();
            setInbox(current => {
                const item = current.items.find(entry => entry.id === id);
                if (!item || item.readAt !== null)
                    return current;
                return {
                    ...current,
                    items: current.items.map(entry => entry.id === id ? { ...entry, readAt: entry.readAt ?? readAt } : entry),
                    unreadCount: Math.max(0, current.unreadCount - 1),
                };
            });
            if (filter === "unread")
                await refresh();
        }
        catch {
            setError("The notification could not be marked as read.");
        }
    }, [filter, organizationId, platform, refresh]);
    const markAllRead = useCallback(async () => {
        if (!organizationId)
            return;
        try {
            await markAllNotificationsRead(platform, organizationId);
            const readAt = new Date().toISOString();
            setInbox(current => ({
                ...current,
                items: current.items.map(item => ({ ...item, readAt: item.readAt ?? readAt })),
                unreadCount: 0,
            }));
            if (filter === "unread")
                await refresh();
        }
        catch {
            setError("Notifications could not be marked as read.");
        }
    }, [filter, organizationId, platform, refresh]);
    useEffect(() => {
        requestRef.current++;
        setInbox({ items: [], unreadCount: 0, nextCursor: null });
        setError("");
        setFilterState("all");
        setRealtimeAvailable(organizationId ? null : false);
        if (organizationId)
            void refreshPage(false, "all");
        return () => { requestRef.current++; };
    }, [organizationId, platform]); // refreshPage intentionally follows the current filter through the refresh control.
    useEffect(() => {
        if (!organizationId)
            return;
        // Supervises one live connection at a time. A connection that fails to start, or a channel that the server
        // closes (for example after its short-lived token expired while the tab was throttled or the device slept),
        // is never revived by realtime-js itself, so the supervisor replaces it with backoff instead of leaving the
        // inbox permanently "offline".
        let stopped = false;
        let ended = false;
        let generation = 0;
        let phase = "connecting";
        let retryAttempt = 0;
        let retryTimer = null;
        let offlineTimer = null;
        let teardown = null;
        const isCurrent = (attempt) => !stopped && !ended && attempt === generation;
        const clearTimers = () => {
            if (retryTimer)
                clearTimeout(retryTimer);
            if (offlineTimer)
                clearTimeout(offlineTimer);
            retryTimer = null;
            offlineTimer = null;
        };
        const closeConnection = () => {
            const close = teardown;
            teardown = null;
            close?.();
        };
        const markLive = (attempt, reconnected) => {
            if (!isCurrent(attempt))
                return;
            phase = "live";
            retryAttempt = 0;
            clearTimers();
            setRealtimeAvailable(true);
            // Signals sent while this client was not subscribed are lost; reconcile from Core.
            if (reconnected)
                void refreshRef.current();
        };
        const markDown = (attempt) => {
            if (!isCurrent(attempt))
                return;
            const wasLive = phase === "live";
            phase = "down";
            // A brief transport blip that realtime-js rejoins on its own should not flash the offline notice.
            if (wasLive)
                offlineTimer ??= setTimeout(() => { offlineTimer = null; setRealtimeAvailable(false); }, offlineNoticeDelayMs);
            else
                setRealtimeAvailable(false);
            if (retryTimer)
                return;
            const delay = reconnectDelaysMs[Math.min(retryAttempt, reconnectDelaysMs.length - 1)];
            retryAttempt++;
            retryTimer = setTimeout(() => { retryTimer = null; connect(); }, delay);
        };
        const endSession = () => {
            if (stopped || ended)
                return;
            ended = true;
            clearTimers();
            requestRef.current++;
            setInbox({ items: [], unreadCount: 0, nextCursor: null });
            setLoading(false);
            setError("Notifications are no longer available.");
            setRealtimeAvailable(false);
            closeConnection();
        };
        const isSessionEnded = (cause) => cause instanceof ApiError && (cause.status === 401 || cause.status === 404);
        const startDesktopStream = async (attempt) => {
            const bridge = window.ardenDesktop;
            const stopStream = bridge?.stopNotificationStream;
            if (!bridge?.startNotificationStream || !stopStream
                || !bridge.subscribeNotificationEvents || !bridge.subscribeNotificationStatus) {
                throw new DesktopChannelUnavailable();
            }
            const unsubscribeEvent = bridge.subscribeNotificationEvents(id => {
                if (notificationIdPattern.test(id))
                    void refreshRef.current();
            });
            const unsubscribeStatus = bridge.subscribeNotificationStatus(status => {
                if (status === "connected" || status === "reconnected")
                    markLive(attempt, status === "reconnected" || attempt > 1);
                else if (status === "session-ended") {
                    if (isCurrent(attempt))
                        endSession();
                }
                else
                    markDown(attempt);
            });
            const stop = () => {
                unsubscribeEvent();
                unsubscribeStatus();
                // Issued synchronously so the main process handles it before a replacement start request.
                void Promise.resolve(stopStream(organizationId)).catch(() => undefined);
            };
            try {
                await bridge.startNotificationStream(organizationId);
            }
            catch (cause) {
                stop();
                throw cause;
            }
            return stop;
        };
        const startWebStream = async (attempt) => {
            const { RealtimeClient: RealtimeClientClass } = await import("@supabase/realtime-js");
            let credential = await getNotificationRealtimeCredential(platform, organizationId);
            if (!isCurrent(attempt))
                return null;
            let credentialPromise = null;
            const readToken = async () => {
                if (credentialPromise)
                    return credentialPromise;
                credentialPromise = (async () => {
                    if (Date.parse(credential.expiresAt) <= Date.now() + 45_000) {
                        try {
                            const next = await getNotificationRealtimeCredential(platform, organizationId);
                            if (next.topic !== credential.topic || next.endpoint !== credential.endpoint) {
                                throw new Error("Notification channel scope changed");
                            }
                            credential = next;
                        }
                        catch (cause) {
                            if (isSessionEnded(cause) && isCurrent(attempt))
                                endSession();
                            throw cause;
                        }
                    }
                    return credential.accessToken;
                })().finally(() => { credentialPromise = null; });
                return credentialPromise;
            };
            const client = new RealtimeClientClass(realtimeWebSocketEndpoint(credential.endpoint), {
                params: { apikey: credential.apiKey },
                accessToken: readToken,
            });
            let channel = null;
            const stop = () => {
                if (channel)
                    void client.removeChannel(channel);
                client.disconnect();
            };
            await client.setAuth();
            if (!isCurrent(attempt)) {
                client.disconnect();
                return null;
            }
            channel = client.channel(credential.topic, { config: { private: true } });
            channel.on("broadcast", { event: "notification" }, message => {
                const payload = message.payload;
                if (payload && typeof payload.notificationId === "string" && notificationIdPattern.test(payload.notificationId)) {
                    void refreshRef.current();
                }
            });
            let subscribedBefore = false;
            channel.subscribe(status => {
                if (status === "SUBSCRIBED") {
                    markLive(attempt, subscribedBefore || attempt > 1);
                    subscribedBefore = true;
                }
                else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
                    // realtime-js rejoins after CHANNEL_ERROR/TIMED_OUT by itself; the supervisor only replaces the
                    // connection if it stays down past the retry delay. A CLOSED channel is never rejoined.
                    markDown(attempt);
                }
            });
            return stop;
        };
        function connect() {
            if (stopped || ended)
                return;
            const attempt = ++generation;
            phase = "connecting";
            closeConnection();
            const start = platform === "desktop" ? startDesktopStream : startWebStream;
            void start(attempt).then(stop => {
                if (!stop)
                    return;
                if (isCurrent(attempt))
                    teardown = stop;
                else
                    stop();
            }).catch(cause => {
                if (!isCurrent(attempt))
                    return;
                if (isSessionEnded(cause))
                    endSession();
                else if (cause instanceof DesktopChannelUnavailable) {
                    phase = "down";
                    setRealtimeAvailable(false);
                }
                else
                    markDown(attempt);
            });
        }
        connect();
        const reconnectNow = () => {
            if (stopped || ended || phase !== "down" || !retryTimer)
                return;
            clearTimeout(retryTimer);
            retryTimer = null;
            retryAttempt = 0;
            connect();
        };
        const onFocus = () => {
            if (document.hidden)
                return;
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
    const value = useMemo(() => ({
        enabled: Boolean(organizationId), organizationId, items, unreadCount, nextCursor, loading, error,
        realtimeAvailable, filter, setFilter, refresh, loadMore, markRead, markAllRead,
        openTarget: onOpenTarget,
    }), [organizationId, items, unreadCount, nextCursor, loading, error, realtimeAvailable, filter,
        refresh, loadMore, markRead, markAllRead, onOpenTarget]);
    return _jsx(NotificationContext.Provider, { value: value, children: children });
}
export function useNotifications() {
    return useContext(NotificationContext);
}
