import { useState, type ReactNode } from "react";
import { Icon } from "../shared/Icon";
import { IslandCell, IslandRow, IslandTable } from "../shared/IslandTable";
import { IslandPagination } from "../shared/IslandPagination";
import { SearchField } from "../shared/SearchField";
import { useListPage } from "../shared/useListPage";
import { KnowledgeLoading } from "../knowledge/KnowledgeLoading";
import { libraryDateLabel } from "../knowledge/libraryDisplay";
import type { PrivateNotesController } from "./usePrivateNotes";
import { ItemActionsMenu } from "./ItemActionsMenu";
import { itemActions } from "./PrivateNotesTree";
import { noteItem } from "./privateNotesModel";

export function WorkspacePdfs({ sections, controller, onUpload }: {
  sections: ReactNode;
  controller: PrivateNotesController;
  onUpload?: () => void;
}) {
  const [query, setQuery] = useState("");
  const { loading, error } = controller;
  const rows = controller.state.notes.filter(note => note.kind === "pdf");
  const needle = query.trim().toLocaleLowerCase();
  const { visible, pager, transitionKey } = useListPage(
    rows.filter(note => note.title.toLocaleLowerCase().includes(needle)), needle);

  return <div className="workspace-pdfs">
    <div className="workspace-overview-toolbar">
      {sections}
      <div className="draft-actions workspace-pdf-actions">
        <button type="button" className="island-icon-button" aria-label="Refresh PDFs" data-tooltip="Refresh"
          disabled={loading} onClick={() => void controller.refresh()}><Icon name="refresh" size={16} /></button>
        {onUpload && <button type="button" className="primary-button" aria-haspopup="dialog" onClick={onUpload}>
          <Icon name="plus" size={16} />Upload PDF
        </button>}
      </div>
    </div>
    {loading && <KnowledgeLoading label="Loading PDFs…" className="island knowledge-loading-surface" />}
    {error && <div className="island island-empty"><p role="alert">Couldn’t load your PDFs.</p>
      <button type="button" className="secondary-button" onClick={() => void controller.refresh()}>Retry</button></div>}
    {rows.length > 0 && <SearchField value={query} onChange={setQuery} placeholder="Search PDFs…" shortcutHint="" />}
    {visible.length > 0 && <IslandTable label="PDFs" className="release-document-register knowledge-flow-enter" transitionKey={transitionKey}
        minWidth={355} columns="minmax(150px, 1fr) minmax(104px, .35fr) 40px" headers={["Name", "Uploaded at", <span className="sr-only">Actions</span>]}
        footer={pager.total > pager.pageSize && <IslandPagination label="PDFs" noun="PDFs" {...pager} />}>
        {visible.map(note => {
          const item = noteItem(note, controller.collections);
          const folder = controller.collections.find(entry => entry.id === note.collectionId);
          return <IslandRow key={note.id} className="library-row">
            <IslandCell className="island-row-cell is-name">
              <button type="button" className="island-row-name library-row-name" onClick={() => controller.openNote(note.id)}
                aria-label={`Open ${note.title}`} data-tooltip={note.title}>
                <span className="library-row-icon" aria-hidden="true"><Icon name="pdf" size={16} /></span>
                <span className="library-row-main"><strong className="library-row-title">{note.title}</strong>
                  {folder && <small>{folder.title}</small>}</span>
              </button>
            </IslandCell>
            <IslandCell className="island-row-cell library-row-date">{note.createdAt
              ? <time dateTime={note.createdAt}>{libraryDateLabel(note.createdAt)}</time> : "—"}</IslandCell>
            <IslandCell className="island-row-cell release-document-actions">
              <ItemActionsMenu placement="below" triggerClassName="island-icon-button" label={`Actions for ${note.title}`}
                actions={itemActions(controller, item, () => { controller.openNote(note.id); controller.startRename(item, "page"); })} />
            </IslandCell>
          </IslandRow>;
        })}
      </IslandTable>}
    {rows.length > 0 && !visible.length && <div className="island island-empty"><p role="status">No matching PDFs.</p></div>}
    {!loading && !error && rows.length === 0 &&
      <div className="island island-empty"><h3>No PDFs yet</h3></div>}
  </div>;
}
