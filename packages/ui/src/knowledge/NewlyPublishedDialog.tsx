import { KnowledgeDialog } from "./KnowledgeDialog";
import { defaultRegisterSort, DocumentRegister, sortRegister } from "./KnowledgeLibraryBrowse";
import type { HomeSourceState } from "./useHomePublications";

export function NewlyPublishedDialog({ state, onOpen, onRetry, onClose }: {
  state: HomeSourceState;
  onOpen: (id: string) => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const items = sortRegister(state.items.filter(item => !item.earlier && item.targetReaders?.mode === "ORGANIZATION"),
    defaultRegisterSort).slice(0, 8);

  return <KnowledgeDialog title="Newly published" className="knowledge-newly-published" onClose={onClose}>
    {state.status === "loading" ? <div className="island island-empty" role="status">Loading documents…</div>
      : state.status === "error" ? <div className="island island-empty">
        <p role="alert">Couldn’t load documents.</p>
        <button type="button" className="secondary-button" onClick={onRetry}>Retry</button>
      </div>
      : items.length === 0 ? <div className="island island-empty">No recently published documents.</div>
      : <DocumentRegister label="Newly published documents" items={items} onOpen={onOpen} showRelease />}
  </KnowledgeDialog>;
}
