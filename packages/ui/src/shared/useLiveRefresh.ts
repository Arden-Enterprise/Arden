import { useCallback, useEffect, useRef } from "react";

export const liveReconciliationMs = 15_000;
export type SubscribeChanges = (listener: () => void) => () => void;

/** Push hints are best effort. Reconcile visible screens after sleep, reconnect, or a missed hint. */
export function useLiveRefresh(scope: string | null, refresh: (isCurrent: () => boolean) => Promise<void>, subscribe?: SubscribeChanges) {
  const refreshRef = useRef(refresh);
  const requestRef = useRef<() => Promise<void>>(async () => undefined);
  refreshRef.current = refresh;
  useEffect(() => {
    if (!scope) return;
    let stopped = false;
    let running = false;
    let queued = false;
    const run = async () => {
      if (stopped || document.hidden) return;
      if (running) { queued = true; return; }
      running = true;
      try { await refreshRef.current(() => !stopped); }
      finally {
        running = false;
        if (queued && !stopped) { queued = false; void run(); }
      }
    };
    const request = () => { void run(); };
    requestRef.current = run;
    const unsubscribe = subscribe?.(request);
    const timer = window.setInterval(request, liveReconciliationMs);
    window.addEventListener("focus", request);
    window.addEventListener("online", request);
    document.addEventListener("visibilitychange", request);
    return () => {
      stopped = true;
      requestRef.current = async () => undefined;
      window.clearInterval(timer);
      unsubscribe?.();
      window.removeEventListener("focus", request);
      window.removeEventListener("online", request);
      document.removeEventListener("visibilitychange", request);
    };
  }, [scope, subscribe]);
  return useCallback(() => requestRef.current(), []);
}
