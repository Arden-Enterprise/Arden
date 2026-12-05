import { libraryDateLabel } from "../knowledge/libraryDisplay";
import type { SharedWorkspaceGroup } from "../knowledge/knowledgeRoute";
import { Icon } from "../shared/Icon";
import { IslandPagination } from "../shared/IslandPagination";
import { IslandCell, IslandRow } from "../shared/IslandTable";
import { useListPage } from "../shared/useListPage";
import { sharedWorkspaceGroups, type SharedWorkspaceEntry, type SharedWorkspaceLocation } from "./sharedWorkspace";
import {
  WorkspaceBrowseControls, WorkspaceFilterField, workspaceDateCutoff, workspaceDateOptions, workspaceFilterLabel,
  workspaceFormatOptions,
} from "./WorkspaceBrowseControls";
import { WorkspaceFilesTable } from "./WorkspaceFilesTable";

const sourceLabels = {
  department: "Department",
  selected: "Selected members",
  direct: "Direct share",
  legacy: "Other readable",
} satisfies Record<SharedWorkspaceEntry["source"], string>;

const sortOptions = [
  { value: "", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "title", label: "Name A to Z" },
];

export const emptySharedFilters = { format: "", source: "", owner: "", person: "", days: "", sort: "" };
export type SharedFilters = typeof emptySharedFilters;

export function useSharedWorkspaceBrowse(entries: readonly SharedWorkspaceEntry[], query: string,
  filters: SharedFilters, group?: SharedWorkspaceGroup) {
  const scoped = group ? entries.filter(entry => entry.source !== "legacy" && entry.group === group) : entries;
  const owners = new Map<string, string>();
  const people = new Set<string>();
  for (const { ownerDepartment, person } of scoped) {
    if (ownerDepartment?.name) owners.set(ownerDepartment.id, ownerDepartment.name);
    if (person) people.add(person);
  }
  const ownerOptions = [{ value: "", label: "All departments" }, ...Array.from(owners, ([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label))];
  const personOptions = [{ value: "", label: "Everyone" }, ...[...people].sort((a, b) => a.localeCompare(b))
    .map(person => ({ value: person, label: person }))];
  const sourceOptions = [{ value: "", label: "All share types" }, ...Object.entries(sourceLabels)
    .filter(([source]) => !group || (group === "department" ? source === "department" : source === "selected" || source === "direct"))
    .map(([value, label]) => ({ value, label }))];
  const activeLabels = [sharedWorkspaceGroups.find(entry => entry.id === group)?.label,
    workspaceFilterLabel(workspaceFormatOptions, filters.format), workspaceFilterLabel(sourceOptions, filters.source),
    workspaceFilterLabel(ownerOptions, filters.owner), workspaceFilterLabel(personOptions, filters.person),
    workspaceFilterLabel(workspaceDateOptions, filters.days), workspaceFilterLabel(sortOptions, filters.sort)]
    .filter((label): label is string => Boolean(label));
  const needle = query.trim().toLocaleLowerCase();
  const cutoff = workspaceDateCutoff(filters.days);
  const matching = scoped.filter(entry =>
    (!filters.format || entry.format === filters.format) && (!filters.source || entry.source === filters.source)
    && (!filters.owner || entry.ownerDepartment?.id === filters.owner) && (!filters.person || entry.person === filters.person)
    && (cutoff === null || Date.parse(entry.sharedAt) >= cutoff)
    && (!needle || [entry.title, entry.ownerDepartment?.name, entry.person]
      .some(value => value?.toLocaleLowerCase().includes(needle))));
  matching.sort((a, b) => {
    if (filters.sort === "title") return a.title.localeCompare(b.title);
    const date = a.sharedAt.localeCompare(b.sharedAt);
    return (filters.sort === "oldest" ? date : -date) || a.title.localeCompare(b.title);
  });
  return { ...useListPage(matching, JSON.stringify([group, needle, filters])), ownerOptions, personOptions, sourceOptions, activeLabels };
}

export function SharedWorkspaceList({ onClearGroup, query, onSearch, browse, filters, onFilters, loading, partial, onRetry, onOpen }: {
  onClearGroup: () => void;
  query: string;
  onSearch: (query: string) => void;
  browse: ReturnType<typeof useSharedWorkspaceBrowse>;
  filters: SharedFilters;
  onFilters: (filters: SharedFilters) => void;
  loading: boolean;
  partial: boolean;
  onRetry: () => void;
  onOpen: (item: SharedWorkspaceLocation) => void;
}) {
  const { visible, pager, ownerOptions, personOptions, sourceOptions, activeLabels } = browse;
  const filtering = Boolean(query.trim() || activeLabels.length);
  const field = (label: string, key: keyof SharedFilters, options: { value: string; label: string }[]) =>
    <WorkspaceFilterField label={label} value={filters[key]} options={options} onChange={value => onFilters({ ...filters, [key]: value })} />;
  return <div className="workspace-item-list">
    <WorkspaceBrowseControls placeholder="Search Shared…" query={query} onSearch={onSearch}
      activeLabels={activeLabels} onClear={() => { onFilters(emptySharedFilters); onClearGroup(); }}>
      {field("Share type", "source", sourceOptions)}
      {field("Format", "format", workspaceFormatOptions)}
      {field("Owner department", "owner", ownerOptions)}
      {field("Person", "person", personOptions)}
      {field("Shared date", "days", workspaceDateOptions)}
      {field("Sort by", "sort", sortOptions)}
    </WorkspaceBrowseControls>
    {partial && <p className="admin-feedback" role="status">Couldn’t load all shared items.{" "}
      <button type="button" className="pn-link-button" onClick={onRetry}>Try again</button></p>}
    <WorkspaceFilesTable label="Shared items" dateLabel="Shared / published" footer={pager.total > pager.pageSize
      ? <IslandPagination label="Shared items" noun="items" {...pager} />
      : !visible.length && <p className="workspace-table-status" role="status">{loading ? "Loading shared items…" : partial
        ? "No shared items loaded." : filtering ? "No matching files." : "No files have been shared with you yet."}</p>}>
      {visible.map(({ location, title, format, tooltip, person, ownerDepartment, source, sharedAt }) => <IslandRow className="library-row" key={`${location.kind}:${location.id}`}>
        <IslandCell className="island-row-cell is-name">
          <button type="button" className="island-row-name library-row-name" data-tooltip={tooltip}
            aria-label={location.kind === "shared-publication" ? `Read ${title}` : `Open ${title}`}
            data-publication-id={location.kind === "shared-publication" ? location.id : undefined}
            onClick={() => onOpen(location)}>
            <span className="library-row-icon"><Icon name={format === "PDF" ? "pdf" : "document"} size={16} /></span>
            <span className="library-row-copy"><strong>{title}</strong>
              <span className="workspace-item-meta"><span className="workspace-format-tag">{format}</span>
                <span>{sourceLabels[source]}</span>
                {ownerDepartment?.name && <span>{ownerDepartment.name}</span>}
                {person && <span>{source === "direct" ? `Shared by ${person}` : person}</span>}
              </span>
            </span>
          </button>
        </IslandCell>
        <IslandCell className="island-row-cell library-row-date">
          {sharedAt && <time dateTime={sharedAt}>
            <span className="sr-only">{source === "direct" ? "Shared " : "Published "}</span>{libraryDateLabel(sharedAt)}
          </time>}
        </IslandCell>
        <IslandCell />
      </IslandRow>)}
    </WorkspaceFilesTable>
    {visible.length > 0 && filtering &&
      <p className="sr-only" role="status">{pager.total} matching {pager.total === 1 ? "file" : "files"}</p>}
  </div>;
}
