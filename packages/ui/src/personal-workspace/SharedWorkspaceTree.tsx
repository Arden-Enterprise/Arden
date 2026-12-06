import { useId, useState } from "react";
import type { SharedWorkspaceGroup } from "../knowledge/knowledgeRoute";
import { Icon } from "../shared/Icon";
import { sharedWorkspaceGroups, useSharedWorkspace, type SharedWorkspaceLocation } from "./sharedWorkspace";

const limit = 10;

export function SharedWorkspaceTree({ selected, group, active, onOpen, onBrowse }: {
  selected?: SharedWorkspaceLocation;
  group?: SharedWorkspaceGroup;
  active: boolean;
  onOpen: (location: SharedWorkspaceLocation) => void;
  onBrowse: (group?: SharedWorkspaceGroup) => void;
}) {
  const groupId = useId();
  const [expanded, setExpanded] = useState(true);
  const shared = useSharedWorkspace();
  if (!shared) return null;
  const { entries, loading, partial, refresh } = shared;
  const departments = entries.filter(entry => entry.group === "department");
  const people = entries.filter(entry => entry.group === "people");
  const departmentCount = Math.min(departments.length, Math.max(limit / 2, limit - people.length));
  const grouped = { department: departments.slice(0, departmentCount), people: people.slice(0, limit - departmentCount) };

  return <section aria-label="Shared items">
    <div className="pn-nav-row">
      <button type="button" className={`pn-row-main workspace-shared-heading${active && !group ? " is-current" : ""}`}
        aria-current={active && !group ? "page" : undefined} onClick={() => { setExpanded(true); onBrowse(); }}>Shared</button>
      <button type="button" className={`pn-icon-button pn-chevron${expanded ? " is-open" : ""}`}
        aria-label={expanded ? "Collapse Shared" : "Expand Shared"} aria-expanded={expanded} aria-controls={groupId}
        onClick={() => setExpanded(!expanded)}><Icon name="chevron" size={12} /></button>
    </div>
    <div className="pn-tree workspace-shared-tree" id={groupId} hidden={!expanded}>
      {loading && <span className="pn-empty" role="status">Loading…</span>}
      {!loading && !partial && entries.length === 0 && <span className="pn-empty">No shared items</span>}
      <div className="workspace-shared-groups">
        {sharedWorkspaceGroups.map(({ id, label }) => grouped[id].length > 0 && <div key={id} className="workspace-shared-group">
          <button type="button" className="pn-row-main workspace-shared-group-heading"
            aria-current={active && group === id ? "page" : undefined} onClick={() => onBrowse(id)}>{label}</button>
          {grouped[id].map(({ location, title, format, tooltip }) => {
            const current = location.kind === selected?.kind && location.id === selected.id;
            return <div className={`pn-row${current ? " is-selected" : ""}`} key={`${location.kind}:${location.id}`}>
              <button type="button" className="pn-row-main" aria-current={current ? "page" : undefined}
                data-tooltip={tooltip} data-tooltip-placement="right" onClick={() => onOpen(location)}>
                <Icon name={format === "PDF" ? "pdf" : "document"} size={15} /><span className="pn-ellipsis">{title}</span>
              </button>
            </div>;
          })}
        </div>)}
      </div>
      {entries.length > limit && <button type="button" className="pn-row-main workspace-overflow-trigger"
        onClick={() => onBrowse()}><Icon name="more" size={15} />View all</button>}
      {partial && <div className="pn-feedback" role="status">Couldn’t load all shared items.
        <button type="button" className="pn-link-button" onClick={refresh}>Try again</button>
      </div>}
    </div>
  </section>;
}
