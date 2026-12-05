import { useCallback, useEffect, useRef } from "react";
import { ApiError, currentSession, type CurrentSession } from "../shared/api-client";
import { useLiveRefresh } from "../shared/useLiveRefresh";
import type { Platform } from "../shared/types";

/** Refresh identity without re-entering the organization or resetting an editor. */
export function useLiveSession(platform: Platform, actorId: string | null, organizationId: string | null,
  apply: (session: CurrentSession) => void, expired: () => void) {
  const scope = actorId ? `${platform}:${actorId}:${organizationId ?? "chooser"}` : null;
  const generation = useRef(0);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const callbacks = useRef({ apply, expired });
  callbacks.current = { apply, expired };
  useEffect(() => () => { generation.current++; }, [scope]);
  const refresh = useCallback(async () => {
    if (!scope) return;
    const request = ++generation.current;
    const isCurrent = () => currentScope.current === scope && generation.current === request;
    try {
      const next = await currentSession(platform);
      if (!isCurrent()) return;
      if (next.actor.id !== actorId) { callbacks.current.expired(); return; }
      callbacks.current.apply(next);
    } catch (error) {
      if (isCurrent() && error instanceof ApiError && error.status === 401) callbacks.current.expired();
      // A transient failure preserves this session; the next hint/focus/interval retries the authoritative read.
    }
  }, [scope, platform, actorId]);
  return useLiveRefresh(scope, refresh);
}
