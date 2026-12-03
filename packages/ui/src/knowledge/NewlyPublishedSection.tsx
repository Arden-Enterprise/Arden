import { defaultRegisterSort, DocumentRegister, sortRegister } from "./KnowledgeLibraryBrowse";
import type { HomeSourceState } from "./useHomePublications";

export function NewlyPublishedSection({ state, onOpen, onRetry }: {
  state: HomeSourceState;
  onOpen: (id: string) => void;
  onRetry: () => void;
}) {
  const items = sortRegister(state.items.filter(item => !item.earlier && item.targetReaders?.mode === "ORGANIZATION"),
    defaultRegisterSort).slice(0, 8);

  return <section className="knowledge-newly-published" aria-labelledby="newly-published-heading">
    <header className="km-section-heading"><h2 id="newly-published-heading">Newly published</h2></header>
    {state.status === "loading" ? <div className="island island-empty" role="status">Loading documents…</div>
      : state.status === "error" ? <div className="island island-empty">
        <p role="alert">Couldn’t load documents.</p>
        <button type="button" className="secondary-button" onClick={onRetry}>Retry</button>
      </div>
      : items.length === 0 ? <div className="island island-empty">No recently published documents.</div>
      : <DocumentRegister label="Newly published documents" items={items} onOpen={onOpen} showRelease />}
  </section>;
}
