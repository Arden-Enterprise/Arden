import { Icon } from "../shared/Icon";
import { IslandPagination } from "../shared/IslandPagination";
import { SearchField } from "../shared/SearchField";
import type { useListPage } from "../shared/useListPage";
import { sharedWorkspaceGroups, type SharedWorkspaceEntry, type SharedWorkspaceLocation } from "./sharedWorkspace";
import type { SharedWorkspaceGroup } from "../knowledge/knowledgeRoute";

export function SharedWorkspaceList({ group, onGroupChange, query, onSearch, results, loading, partial, onRetry, onOpen }: {
  group?: SharedWorkspaceGroup;
  onGroupChange: (group?: SharedWorkspaceGroup) => void;
  query: string;
  onSearch: (query: string) => void;
  results: ReturnType<typeof useListPage<SharedWorkspaceEntry>>;
  loading: boolean;
  partial: boolean;
  onRetry: () => void;
  onOpen: (item: SharedWorkspaceLocation) => void;
}) {
  const { visible, pager, transitionKey } = results;
  return <div className="workspace-item-list">
    <div className="workspace-list-controls">
      <SearchField value={query} onChange={onSearch} placeholder="Search Shared…" shortcutHint="" />
      <div className="island-seg" role="group" aria-label="Shared scope">
        <button type="button" aria-pressed={!group} onClick={() => onGroupChange()}>All</button>
        {sharedWorkspaceGroups.map(({ id, label }) => <button type="button" key={id} aria-pressed={group === id}
          onClick={() => onGroupChange(id)}>{label}</button>)}
      </div>
    </div>
    {partial && <p className="admin-feedback" role="status">Couldn’t load all shared items.{" "}
      <button type="button" className="pn-link-button" onClick={onRetry}>Try again</button></p>}
    {loading ? <p className="pn-empty-page" role="status">Loading shared items…</p>
      : visible.length ? <ul className="pn-card-list list-results-enter" key={transitionKey} aria-label="Shared items list">
        {visible.map(({ location, title, format, tooltip }) => <li className="workspace-item-row" key={`${location.kind}:${location.id}`}>
          <button type="button" className="pn-card" data-tooltip={tooltip}
            aria-label={location.kind === "shared-publication" ? `Read ${title}` : `Open ${title}`}
            data-publication-id={location.kind === "shared-publication" ? location.id : undefined}
            onClick={() => onOpen(location)}>
            <Icon name={format === "PDF" ? "pdf" : "document"} size={17} />
            <span className="pn-card-copy"><strong>{title}</strong>
              <span className="workspace-item-meta"><span className="workspace-format-tag">{format}</span></span>
            </span>
          </button>
        </li>)}
      </ul> : !partial && <p className="pn-empty-page" role="status">{query ? "No matching items." : "No items shared in this view."}</p>}
    {pager.total > pager.pageSize && <IslandPagination label="Shared items" noun="items" {...pager} />}
  </div>;
}
