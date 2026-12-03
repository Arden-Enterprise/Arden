import { useEffect, useId, useState } from "react";
import { homeSourceItems } from "../knowledge/useHomePublications";
import { listPublishedKnowledge } from "../shared/api-client";
import { listSharedWithMe } from "../shared/direct-share-api";
import { Icon, type IconName } from "../shared/Icon";
import type { Platform } from "../shared/types";

export type SharedWorkspaceLocation = { kind: "shared" | "shared-publication"; id: string };

type SharedEntry = {
  location: SharedWorkspaceLocation;
  title: string;
  icon: IconName;
  tooltip?: string;
  sharedAt: string;
};

const pageSize = 10;

export function SharedWorkspaceTree({ platform, organizationId, departmentId, selected, onOpen }: {
  platform: Platform;
  organizationId: string;
  departmentId?: string | null;
  selected?: SharedWorkspaceLocation;
  onOpen: (location: SharedWorkspaceLocation) => void;
}) {
  const groupId = useId();
  const [expanded, setExpanded] = useState(true);
  const [limit, setLimit] = useState(pageSize);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ entries: SharedEntry[]; partial: boolean }>();

  useEffect(() => {
    if (!expanded) return;
    let current = true;
    let request = 0;
    const refresh = () => {
      const latest = ++request;
      void Promise.allSettled([
        listPublishedKnowledge(platform, organizationId, "SHARED").then(items => homeSourceItems(items, "shared")),
        listSharedWithMe(platform, organizationId),
      ]).then(([publications, shares]) => {
        if (!current || latest !== request) return;
        const entries: SharedEntry[] = [];
        if (publications.status === "fulfilled") {
          for (const item of publications.value) {
            if (item.earlier) continue;
            const readers = item.targetReaders;
            const sharedInDepartment = departmentId && readers?.mode === "DEPARTMENT" && readers.departmentId === departmentId;
            entries.push({
              location: { kind: "shared-publication", id: item.id }, title: item.title,
              icon: item.mimeType === "application/pdf" ? "pdf" : "document", sharedAt: item.publishedAt,
              tooltip: sharedInDepartment ? "Shared in your department" : undefined,
            });
          }
        }
        if (shares.status === "fulfilled") {
          for (const item of shares.value) entries.push({
            location: { kind: "shared", id: item.id }, title: item.title, icon: item.kind === "pdf" ? "pdf" : "document",
            tooltip: `Shared by ${item.ownerName}`, sharedAt: item.sharedAt,
          });
        }
        entries.sort((a, b) => b.sharedAt.localeCompare(a.sharedAt) || a.title.localeCompare(b.title));
        setResult({ entries, partial: publications.status === "rejected" || shares.status === "rejected" });
      });
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      current = false;
      window.removeEventListener("focus", refresh);
    };
  }, [platform, organizationId, expanded, attempt, departmentId]);

  const entries = result?.entries ?? [];
  const selectedIndex = entries.findIndex(({ location }) => location.kind === selected?.kind && location.id === selected.id);
  const visibleCount = Math.max(limit, selectedIndex + 1);
  return <section aria-label="Shared items">
    <button type="button" className="pn-row-main workspace-shared-heading" aria-expanded={expanded}
      aria-controls={expanded ? groupId : undefined} onClick={() => setExpanded(!expanded)}>
      <span className={`pn-chevron${expanded ? " is-open" : ""}`}><Icon name="chevron" size={12} /></span>Shared
    </button>
    {expanded && <div className="pn-tree workspace-shared-tree" id={groupId}>
      {!result && <span className="pn-empty" role="status">Loading…</span>}
      {result && !result.partial && !entries.length && <span className="pn-empty">No shared items</span>}
      {entries.slice(0, visibleCount).map(({ location, title, icon, tooltip }, index) => (
        <div className={`pn-row${index === selectedIndex ? " is-selected" : ""}`} key={`${location.kind}:${location.id}`}>
          <button type="button" className="pn-row-main" aria-current={index === selectedIndex ? "page" : undefined}
            data-tooltip={tooltip} data-tooltip-placement={tooltip ? "right" : undefined} onClick={() => onOpen(location)}>
            <Icon name={icon} size={15} /><span className="pn-ellipsis">{title}</span>
          </button>
        </div>
      ))}
      {entries.length > visibleCount && <button type="button" className="pn-row-main workspace-overflow-trigger"
        onClick={() => setLimit(visibleCount + pageSize)}><Icon name="more" size={15} />Show more</button>}
      {result?.partial && <div className="pn-feedback" role="status">Couldn’t load all shared items.
        <button type="button" className="pn-link-button" onClick={() => setAttempt(attempt + 1)}>Try again</button>
      </div>}
    </div>}
  </section>;
}
