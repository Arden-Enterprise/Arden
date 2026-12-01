import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ApiError } from "../shared/api-client";
import { loadSharedItem, type SharedItem } from "../shared/direct-share-api";
import type { Platform } from "../shared/types";
import { useNotifications } from "../notifications/NotificationProvider";

/** Also repairs missed broadcasts and rechecks access when Realtime is unavailable. */
const reconciliationIntervalMs = 15_000;
const accessEnded = (cause: unknown) => cause instanceof ApiError && [401, 403, 404].includes(cause.status);
const sameContent = (left: SharedItem, right: SharedItem) => left.version === right.version && left.body === right.body
  && left.title === right.title && left.kind === right.kind && left.updatedAt === right.updatedAt;

export function useLiveSharedItem(platform: Platform, organizationId: string, itemId: string, onLost: () => void) {
  const [item, setItem] = useState<SharedItem | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const current = useRef<SharedItem | null>(null);
  const pendingRef = useRef(false);
  const lost = useRef(onLost);
  lost.current = onLost;
  const refreshRef = useRef<(force?: boolean) => void>(() => undefined);
  const endAccessRef = useRef<() => void>(() => undefined);
  const reportAccessFailure = useCallback((cause: unknown) => {
    if (accessEnded(cause)) endAccessRef.current();
  }, []);
  const scroll = useRef<{ element: HTMLElement; top: number; left: number }[]>([]);
  const subscribe = useNotifications()?.subscribeSharedItems;

  useLayoutEffect(() => {
    for (const position of scroll.current) {
      position.element.scrollTop = position.top;
      position.element.scrollLeft = position.left;
    }
    scroll.current = [];
  }, [item]);

  useEffect(() => {
    let active = true;
    let ended = false;
    let running = false;
    let queued = false;
    let forceNext = false;
    let controller: AbortController | null = null;
    const endAccess = () => {
      if (!active || ended) return;
      ended = true;
      controller?.abort();
      setUnavailable(true);
      current.current = null; setItem(null);
      pendingRef.current = false; setPending(false);
      setError("You no longer have access to this item.");
      lost.current();
    };
    endAccessRef.current = endAccess;
    const refresh = async (force = false) => {
      if (!active || ended) return;
      forceNext ||= force;
      if (running) { queued = true; return; }
      running = true;
      const applyNow = forceNext;
      forceNext = false;
      controller = new AbortController();
      try {
        const next = await loadSharedItem(platform, organizationId, itemId, controller.signal);
        if (!active || ended) return;
        setError("");
        const previous = current.current;
        if (!previous || !sameContent(previous, next)) {
          const selection = window.getSelection();
          const selecting = selection && !selection.isCollapsed
            && (root.current?.contains(selection.anchorNode) || root.current?.contains(selection.focusNode));
          // Embedded PDF selection/page position cannot be inspected safely. Let its reader choose when to reload.
          if (previous && !applyNow && (pendingRef.current || selecting || previous.kind === "pdf")) {
            pendingRef.current = true; setPending(true);
          } else {
            scroll.current = [];
            for (const element of root.current?.querySelectorAll<HTMLElement>(".pn-page") ?? []) {
              scroll.current.push({ element, top: element.scrollTop, left: element.scrollLeft });
            }
            for (let element: HTMLElement | null = root.current; element; element = element.parentElement) {
              scroll.current.push({ element, top: element.scrollTop, left: element.scrollLeft });
            }
            current.current = next; setItem(next);
            pendingRef.current = false; setPending(false);
          }
        } else {
          pendingRef.current = false; setPending(false);
        }
      } catch (cause) {
        if (!active || ended) return;
        if (accessEnded(cause)) {
          endAccess();
        } else {
          setError(current.current ? "Updates are paused. The content shown may be out of date." : "This item couldn’t be opened.");
        }
      } finally {
        controller = null;
        running = false;
        if (queued && active && !ended) { queued = false; void refresh(); }
      }
    };
    refreshRef.current = (force = false) => { void refresh(force); };
    const reconcile = () => { if (!document.hidden) void refresh(); };
    const unsubscribe = subscribe?.(id => { if (id === null || id === itemId) void refresh(); });
    const timer = setInterval(reconcile, reconciliationIntervalMs);
    window.addEventListener("focus", reconcile);
    window.addEventListener("online", reconcile);
    document.addEventListener("visibilitychange", reconcile);
    void refresh();
    return () => {
      active = false;
      controller?.abort();
      endAccessRef.current = () => undefined;
      clearInterval(timer); unsubscribe?.();
      window.removeEventListener("focus", reconcile);
      window.removeEventListener("online", reconcile);
      document.removeEventListener("visibilitychange", reconcile);
    };
  }, [platform, organizationId, itemId, subscribe]);

  return { item, pending, error, unavailable, root, reportAccessFailure, refresh: () => refreshRef.current(true) };
}
