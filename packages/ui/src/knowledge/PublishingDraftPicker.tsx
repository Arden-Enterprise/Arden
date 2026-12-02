import { useId, useState } from "react";
import { Icon } from "../shared/Icon";
import type { UploadedPdf } from "../shared/api-client";
import type { PrivateNote } from "../shared/types";
import { KnowledgeLoading } from "./KnowledgeLoading";

export const workspaceDraftSourceKey = (versionId: string) => `workspace:${versionId}`;
export const uploadedDraftSourceKey = (id: string) => `original:${id}`;

export type PublishingSource =
  | { kind: "workspace"; title: string; key: string; versionId: string; pdf: boolean; hasText?: boolean }
  | { kind: "original"; title: string; key: string; id: string; pdf: true };

export function PublishingDraftPicker({ notes, originals, initialSource, isLoading, retryOriginals, onCancel, onOpenWorkspace, busy, onCreate }: {
  notes: readonly PrivateNote[];
  originals: readonly UploadedPdf[];
  initialSource?: string;
  isLoading: boolean;
  retryOriginals?: () => void;
  onCancel: () => void;
  onOpenWorkspace?: () => void;
  busy: boolean;
  onCreate: (source: PublishingSource) => void;
}) {
  const sourceId = useId();
  const [selection, setSelection] = useState(initialSource ?? "");
  const workspaceSources: PublishingSource[] = notes.flatMap(note => note.sourceVersionId ? [{
    kind: "workspace", key: workspaceDraftSourceKey(note.sourceVersionId),
    versionId: note.sourceVersionId, title: note.title, pdf: note.kind === "pdf", hasText: note.textAvailable,
  }] : []);
  const pdfSources: PublishingSource[] = originals.map(file => ({
    kind: "original", key: uploadedDraftSourceKey(file.id), id: file.id, title: file.name, pdf: true,
  }));
  const sources = [...workspaceSources, ...pdfSources];
  const selected = sources.find(source => source.key === selection);

  return <section className="publishing-source" aria-labelledby={`${sourceId}-heading`}>
    <button type="button" className="knowledge-back-button" disabled={busy} onClick={onCancel}>← Drafts</button>
    <h1 id={`${sourceId}-heading`}>New draft</h1>
    <form className="island publishing-source-form" aria-busy={busy} onSubmit={event => {
      event.preventDefault();
      if (selected && !busy) onCreate(selected);
    }}>
      {isLoading && <KnowledgeLoading label="Loading sources…" />}
      {retryOriginals && <p role="alert">Couldn’t load some PDFs.{" "}
        <button type="button" className="island-link-button" onClick={retryOriginals}>Retry</button></p>}
      {sources.length ? <>
        <label className="island-field">Source<select autoFocus value={selected?.key ?? ""} disabled={busy}
          onChange={event => setSelection(event.target.value)}>
          <option value="">Choose a note or PDF</option>
          {[{ label: "Notes", pdf: false }, { label: "PDFs", pdf: true }].map(group => {
            const items = sources.filter(source => source.pdf === group.pdf);
            return items.length > 0 && <optgroup key={group.label} label={group.label}>
              {items.map(source => <option key={source.key} value={source.key}>{source.title}</option>)}
            </optgroup>;
          })}
        </select></label>
        {initialSource && !isLoading && selection === initialSource && !selected &&
          <p className="island-meta" role="status">This source changed or was removed. Choose a saved source.</p>}
        {selected?.kind === "workspace" && selected.pdf && selected.hasText === false &&
          <p className="island-meta">This PDF needs selectable text before it can be published.</p>}
        {selected && <p className="island-meta">The draft is a copy. The original keeps its current access.</p>}
        <button type="submit" className="primary-button" disabled={busy || !selected}>
          <Icon name="document" size={16} />{busy ? "Creating draft…" : "Create draft"}
        </button>
      </> : !isLoading && <p>No source files or notes yet.</p>}
      {onOpenWorkspace && <button type="button" className="island-link-button" disabled={busy} onClick={onOpenWorkspace}>Open My Workspace</button>}
    </form>
  </section>;
}
