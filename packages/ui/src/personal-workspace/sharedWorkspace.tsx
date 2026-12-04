import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { homeSourceItems } from "../knowledge/useHomePublications";
import type { SharedWorkspaceGroup } from "../knowledge/knowledgeRoute";
import { useNotifications } from "../notifications/NotificationProvider";
import { listPublishedKnowledge } from "../shared/api-client";
import { listSharedWithMe } from "../shared/direct-share-api";
import type { Platform } from "../shared/types";

export type SharedWorkspaceLocation = { kind: "shared" | "shared-publication"; id: string };
export type SharedWorkspaceEntry = {
  location: SharedWorkspaceLocation;
  title: string;
  format: "PDF" | "Note";
  group: SharedWorkspaceGroup;
  tooltip?: string;
  sharedAt: string;
};
export const sharedWorkspaceGroups = [
  { id: "department", label: "Department" },
  { id: "people", label: "Shared with you" },
] as const;

type SharedState = { entries: SharedWorkspaceEntry[]; loading: boolean; partial: boolean };
const initial: SharedState = { entries: [], loading: true, partial: false };
const SharedWorkspaceContext = createContext<ReturnType<typeof useSharedWorkspaceState> | null>(null);
export const useSharedWorkspace = () => useContext(SharedWorkspaceContext);

export function useSharedWorkspaceState(platform: Platform, organizationId: string | null, departmentId?: string | null) {
  const [state, setState] = useState(initial);
  const request = useRef(0);
  const subscribe = useNotifications()?.subscribeSharedItems;
  const refresh = useCallback(() => {
    if (!organizationId) return;
    const latest = ++request.current;
    void Promise.allSettled([
      listPublishedKnowledge(platform, organizationId, "SHARED").then(items => homeSourceItems(items, "shared")),
      listSharedWithMe(platform, organizationId),
    ]).then(([publications, shares]) => {
      if (request.current !== latest) return;
      const entries: SharedWorkspaceEntry[] = [];
      if (publications.status === "fulfilled") {
        for (const item of publications.value) {
          if (item.earlier) continue;
          const department = item.targetReaders?.mode === "DEPARTMENT";
          entries.push({
            location: { kind: "shared-publication", id: item.id }, title: item.title,
            format: item.mimeType === "application/pdf" ? "PDF" : "Note",
            group: department ? "department" : "people", sharedAt: item.publishedAt,
            tooltip: department && departmentId && item.targetReaders?.departmentId === departmentId
              ? "Shared in your department" : undefined,
          });
        }
      }
      if (shares.status === "fulfilled") {
        for (const item of shares.value) entries.push({
          location: { kind: "shared", id: item.id }, title: item.title, format: item.kind === "pdf" ? "PDF" : "Note",
          group: "people", tooltip: `Shared by ${item.ownerName}`, sharedAt: item.sharedAt,
        });
      }
      entries.sort((a, b) => b.sharedAt.localeCompare(a.sharedAt) || a.title.localeCompare(b.title));
      setState({ entries, loading: false, partial: publications.status === "rejected" || shares.status === "rejected" });
    });
  }, [platform, organizationId, departmentId]);
  useEffect(() => {
    if (!organizationId) return;
    refresh();
    window.addEventListener("focus", refresh);
    const unsubscribe = subscribe?.(refresh);
    return () => {
      request.current++;
      unsubscribe?.();
      window.removeEventListener("focus", refresh);
    };
  }, [organizationId, refresh, subscribe]);

  return { ...state, refresh };
}

export function SharedWorkspaceProvider({ platform, organizationId, departmentId, children }: {
  platform: Platform; organizationId: string | null; departmentId?: string | null; children: ReactNode;
}) {
  const shared = useSharedWorkspaceState(platform, organizationId, departmentId);
  return <SharedWorkspaceContext.Provider value={shared}>{children}</SharedWorkspaceContext.Provider>;
}
