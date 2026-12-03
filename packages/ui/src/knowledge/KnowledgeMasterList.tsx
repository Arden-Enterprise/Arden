import { Icon } from "../shared/Icon";
import { SearchField } from "../shared/SearchField";
import { WorkspacePageHeader } from "../shared/WorkspacePageContent";
import type { KnowledgeCatalog } from "../shared/api-client";
import { KnowledgeLibraryBrowse, type LibraryFilters } from "./KnowledgeLibraryBrowse";
import type { HomeSourceState } from "./useHomePublications";

export function KnowledgeMasterList({ state, catalog, catalogError, query, onSearch, filters, onFilters, busy, onRefresh, onOpen, onViewInGraph }: {
  state: HomeSourceState;
  catalog: KnowledgeCatalog | null;
  catalogError: string;
  query: string;
  onSearch: (value: string) => void;
  filters: LibraryFilters;
  onFilters: (filters: LibraryFilters) => void;
  busy: boolean;
  onRefresh: () => void;
  onOpen: (id: string) => void;
  onViewInGraph?: (documentId: string) => void;
}) {
  return <section className="knowledge-master-list" aria-labelledby="master-list-title">
    <WorkspacePageHeader eyebrow="KNOWLEDGE" title="Knowledge Base" titleId="master-list-title" action={
      <button type="button" className="island-icon-button" aria-label="Refresh Knowledge Base" data-tooltip="Refresh"
        disabled={busy || state.status === "loading"} onClick={onRefresh}><Icon name="refresh" size={16} /></button>
    } />
    {state.status === "ready" ? <KnowledgeLibraryBrowse items={state.items} catalog={catalog} catalogError={catalogError} showHandbookFilter
      query={query} filters={filters} onFilters={onFilters} onOpen={onOpen} onViewInGraph={onViewInGraph} registerLabel="Knowledge Base"
      search={<SearchField value={query} onChange={onSearch} placeholder="Search organization documents…" shortcutHint="" />} />
      : state.status === "loading" ? <div className="island island-empty" role="status">Loading documents…</div>
        : <div className="island island-empty" role="alert">
          <h2>Couldn’t load documents</h2>
          <button type="button" className="secondary-button" onClick={onRefresh}>Retry</button>
        </div>}
  </section>;
}
