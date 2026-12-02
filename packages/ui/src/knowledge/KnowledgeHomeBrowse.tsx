import { knowledgeTypeLabels, knowledgeTypes } from "@arden/domain";
import { Icon } from "../shared/Icon";
import type { KnowledgeCatalog, PublishedKnowledge } from "../shared/api-client";
import { KnowledgeLibraryBrowse, emptyLibraryFilters, visibleHandbooks, type LibraryFilters } from "./KnowledgeLibraryBrowse";
import type { HomeSource, HomeSourceState } from "./useHomePublications";

const maxHomeHandbooks = 10;
const typeIcons = {
  "Policy & Standard": "shield", Procedure: "layers", Guide: "knowledge", Reference: "document", "Lessons Learned": "chat",
} as const;

function OrganizationOverview({ items, catalog, catalogError, catalogLoading, onBrowse, onManage }: {
  items: PublishedKnowledge[];
  catalog: KnowledgeCatalog | null;
  catalogError: string;
  catalogLoading: boolean;
  onBrowse: (filters: LibraryFilters) => void;
  onManage: () => void;
}) {
  const handbooks = visibleHandbooks(items, catalog).slice(0, maxHomeHandbooks);
  return <div className="km-library">
    <section className="km-browse-types" aria-labelledby="km-types">
      <header className="km-section-heading"><h2 id="km-types">Browse by type</h2></header>
      <div className="km-types">
        {knowledgeTypes.map(type => <button key={type} type="button" onClick={() => onBrowse({ ...emptyLibraryFilters(), type })}>
          <Icon name={typeIcons[type]} size={20} /><strong>{knowledgeTypeLabels[type]}</strong>
        </button>)}
      </div>
    </section>
    <section aria-labelledby="km-handbooks">
      <header className="km-section-heading">
        <h2 id="km-handbooks">Handbooks</h2>
        {catalog?.canManage && <button className="km-text-button" type="button" onClick={onManage}>Manage handbooks <Icon name="sliders" size={13} /></button>}
      </header>
      {catalogError ? <p className="island-note is-warning" role="status">{catalogError}</p>
        : catalogLoading && !catalog ? <p role="status" className="km-empty-inline">Loading handbooks…</p>
          : handbooks.length ? <div className="km-handbooks">{handbooks.map(handbook => (
            <button className="km-handbook" type="button" key={handbook.id} onClick={() => onBrowse({ ...emptyLibraryFilters(), collectionId: handbook.id })}>
              <span className="km-handbook-icon"><Icon name={handbook.cover === "production" ? "layers" : "book-open"} size={19} /></span>
              <span className="km-handbook-copy"><strong>{handbook.name}</strong>{handbook.description && <span>{handbook.description}</span>}</span>
              <Icon name="arrow" size={14} />
            </button>
          ))}</div>
            : <p className="km-empty-inline">No handbooks available.</p>}
    </section>
  </div>;
}

export function KnowledgeHomeBrowse({ source, state, catalog, catalogError, catalogLoading, query, filters, onFilters,
  onBrowseMasterList, onOpen, onManage, onViewInGraph, onRetry }: {
  source: HomeSource; state: HomeSourceState; catalog: KnowledgeCatalog | null; catalogError: string; catalogLoading: boolean;
  query: string; filters: LibraryFilters; onFilters: (filters: LibraryFilters) => void;
  onBrowseMasterList: (filters: LibraryFilters) => void;
  onOpen: (id: string) => void; onManage: () => void; onViewInGraph?: (documentId: string) => void; onRetry: () => void;
}) {
  return <section className="km-home-source" role="tabpanel" aria-labelledby={`home-tab-${source}`}>
    {state.status === "error" ? <div className="island island-empty" role="alert"><h3>Documents unavailable</h3><p>Couldn’t load this view.</p>
      <button type="button" className="secondary-button" onClick={onRetry}>Try again</button></div>
      : state.status === "loading" ? <div className="island island-empty" role="status">Loading documents…</div>
        : source === "organization" ? <OrganizationOverview items={state.items} catalog={catalog}
          catalogError={catalogError} catalogLoading={catalogLoading} onBrowse={onBrowseMasterList} onManage={onManage} />
          : <KnowledgeLibraryBrowse items={state.items} showReaders={source === "shared"}
            query={query} filters={filters} onFilters={onFilters} onOpen={onOpen} onViewInGraph={onViewInGraph} />}
  </section>;
}
