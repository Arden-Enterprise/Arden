import { useRef, useState, type ReactNode } from "react";
import { ApiError, deleteUploadedPdf, loadUploadedPdf, renameUploadedPdf,
  type UploadedPdf, type UploadedPdfContent } from "../shared/api-client";
import { Icon } from "../shared/Icon";
import { IslandCell, IslandRow, IslandTable } from "../shared/IslandTable";
import type { Platform } from "../shared/types";
import { SharePeoplePanel } from "./SharePeoplePanel";
import { KnowledgeDialog } from "../knowledge/KnowledgeDialog";
import { KnowledgeLoading } from "../knowledge/KnowledgeLoading";
import { libraryDateLabel } from "../knowledge/libraryDisplay";
import { downloadPdf, pdfBytesLabel, pdfFileName, pdfSizeLabel } from "../knowledge/PdfDocument";
import { PdfReader } from "../knowledge/PdfReader";
import { UploadedPdfActions } from "./UploadedPdfActions";
import { useUploadedPdfs } from "../knowledge/useKnowledgeScreenData";
import { uploadedDraftSourceKey } from "../knowledge/PublishingDraftPicker";
import type { PrivateNotesController } from "./usePrivateNotes";
import { ItemActionsMenu } from "./ItemActionsMenu";
import { itemActions } from "./PrivateNotesTree";
import { noteItem } from "./privateNotesModel";

type Action = { kind: "rename" | "share" | "delete"; file: UploadedPdf };

export function WorkspacePdfs({ platform, organizationId, authorEmail, sections, controller, onUpload, onCreateReviewDraft, onMessage }: {
  platform: Platform; organizationId: string; authorEmail: string;
  sections: ReactNode;
  controller?: PrivateNotesController;
  onUpload?: () => void;
  onCreateReviewDraft: (sourceKey: string) => void;
  onMessage: (message: string) => void;
}) {
  const state = useUploadedPdfs(platform, organizationId, Boolean(organizationId));
  const working = useRef(false);
  const [action, setAction] = useState<Action | null>(null);
  const [preview, setPreview] = useState<UploadedPdfContent | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState<"preview" | "download" | null>(null);
  const [error, setError] = useState("");
  const originals = state.data ?? [];
  const workspaceFiles = controller?.state.notes.filter(note => note.kind === "pdf") ?? [];
  const close = () => { setAction(null); setPreview(null); setError(""); };

  async function run(work: () => Promise<void>, fallback: string) {
    if (working.current) return;
    working.current = true;
    setError(""); setBusy(true);
    try { await work(); }
    catch (cause) { setError(cause instanceof ApiError ? cause.message : fallback); }
    finally { working.current = false; setBusy(false); }
  }

  function open(file: UploadedPdf, download = false) {
    void run(async () => {
      setOpening(download ? "download" : "preview");
      try {
        const content = await loadUploadedPdf(platform, organizationId, file.id);
        if (download) downloadPdf(content.pdfBase64, content.name);
        else setPreview(content);
      } finally { setOpening(null); }
    }, "Couldn’t open this PDF. Try again.");
  }

  function saveName() {
    if (action?.kind !== "rename") return;
    const title = name.trim();
    if (!title) { setError("Enter a name."); return; }
    void run(async () => {
      await renameUploadedPdf(platform, organizationId, action.file.id, title);
      onMessage("PDF renamed");
      close();
      void state.refresh();
    }, "Couldn’t rename this PDF. Try again.");
  }

  function remove(file: UploadedPdf) {
    void run(async () => {
      await deleteUploadedPdf(platform, organizationId, file.id);
      close();
      onMessage("PDF deleted");
      void state.refresh();
    }, "Couldn’t delete this PDF. Try again.");
  }

  return <div className="workspace-pdfs">
    <div className="workspace-overview-toolbar">
      {sections}
      <div className="draft-actions workspace-pdf-actions">
        <button type="button" className="island-icon-button" aria-label="Refresh PDFs" data-tooltip="Refresh"
          disabled={busy || state.loading || state.refreshing || controller?.loading}
          onClick={() => { void state.refresh(); void controller?.refresh(); }}><Icon name="refresh" size={16} /></button>
        {onUpload && <button type="button" className="primary-button" aria-haspopup="dialog" disabled={busy} onClick={onUpload}>
          <Icon name="plus" size={16} />Upload PDF
        </button>}
      </div>
    </div>
    {!action && !preview && error && <p className="field-error" role="alert">{error}</p>}
    {opening && <KnowledgeLoading label={opening === "preview" ? "Opening PDF…" : "Preparing download…"} className="knowledge-loading-notice" />}
    {state.refreshing && !state.loading && <KnowledgeLoading label="Refreshing PDFs…" className="knowledge-loading-notice" />}
    {state.loading && <KnowledgeLoading label="Loading PDFs…" className="island knowledge-loading-surface" />}
    {Boolean(state.error) && <div className="island island-empty"><p role="alert">Couldn’t load your original PDFs.</p>
      <button type="button" className="secondary-button" onClick={() => void state.refresh()}>Retry</button></div>}
    {originals.length + workspaceFiles.length > 0 && <IslandTable label="PDFs" className="release-document-register knowledge-flow-enter"
        minWidth={355} columns="minmax(150px, 1fr) minmax(104px, .35fr) 40px" headers={["Name", "Uploaded at", <span className="sr-only">Actions</span>]}>
        {controller && workspaceFiles.map(note => {
          const item = noteItem(note, controller.collections);
          const folder = controller.collections.find(entry => entry.id === note.collectionId);
          return <IslandRow key={`workspace:${note.id}`} className="library-row">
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
        {originals.map(file => <IslandRow key={`original:${file.id}`} className="library-row">
          <IslandCell className="island-row-cell is-name">
            <button type="button" className="island-row-name library-row-name" disabled={busy} onClick={() => open(file)}
              aria-label={`Open ${file.name}`} data-tooltip={file.name}>
              <span className="library-row-icon" aria-hidden="true"><Icon name="pdf" size={16} /></span>
              <strong className="library-row-title">{file.name}</strong>
            </button>
          </IslandCell>
          <IslandCell className="island-row-cell library-row-date"><time dateTime={file.createdAt}>{libraryDateLabel(file.createdAt)}</time></IslandCell>
          <IslandCell className="island-row-cell release-document-actions">
            <UploadedPdfActions name={file.name} disabled={busy} onAction={kind => {
              if (kind === "create-draft") { onCreateReviewDraft(uploadedDraftSourceKey(file.id)); return; }
              if (kind === "download") { open(file, true); return; }
              setError("");
              if (kind === "rename") setName(file.name);
              setAction({ kind, file });
            }} />
          </IslandCell>
        </IslandRow>)}
      </IslandTable>}
    {!state.loading && !state.error && !controller?.loading && !originals.length && !workspaceFiles.length &&
      <div className="island island-empty"><h3>No PDFs yet</h3></div>}
    {action?.kind === "rename" && <KnowledgeDialog compact dismissible={!busy} onClose={close} title="Rename PDF">
      <form aria-busy={busy} onSubmit={event => { event.preventDefault(); saveName(); }}>
        <div className="reason-dialog-body">
          <label className="island-field">Name<input value={name} maxLength={160} onChange={event => setName(event.target.value)} disabled={busy} /></label>
          {error && <p className="field-error" role="alert">{error}</p>}
        </div>
        <div className="reason-dialog-footer">
          <button type="button" className="secondary-button" disabled={busy} onClick={close}>Cancel</button>
          <button type="submit" className="primary-button" disabled={busy}>{busy ? "Saving…" : "Save name"}</button>
        </div>
      </form>
    </KnowledgeDialog>}
    {action?.kind === "share" && <KnowledgeDialog compact title="Share PDF" subtitle={action.file.name} onClose={close}>
      <SharePeoplePanel platform={platform} organizationId={organizationId} item={{ id: action.file.id, title: action.file.name }}
        scope="uploaded-pdfs" authorEmail={authorEmail} onBack={close} />
    </KnowledgeDialog>}
    {action?.kind === "delete" && <KnowledgeDialog compact confirmation tone="danger" title="Delete original PDF?" dismissible={!busy} onClose={close}>
      <div className="reason-dialog-body"><p><strong>{action.file.name}</strong> will be removed and its direct shares will end. Drafts and submitted or published versions are kept.</p>
        {error && <p className="field-error" role="alert">{error}</p>}
      </div>
      <div className="reason-dialog-footer">
        <button type="button" className="secondary-button" data-autofocus disabled={busy} onClick={close}>Keep PDF</button>
        <button type="button" className="secondary-button contribution-withdraw-confirm" disabled={busy}
          onClick={() => remove(action.file)}>{busy ? "Deleting…" : "Delete PDF"}</button>
      </div>
    </KnowledgeDialog>}
    {preview && <KnowledgeDialog className="uploaded-pdf-preview" title={preview.name} onClose={close}>
      <div className="uploaded-pdf-preview-body">
        <PdfReader base64={preview.pdfBase64} title={preview.name} />
        <aside className="uploaded-pdf-details" aria-label="File details">
          <h3>File details</h3>
          <dl>
            <div><dt>File name</dt><dd>{pdfFileName(preview.name)}</dd></div>
            <div><dt>Uploaded at</dt><dd><time dateTime={preview.createdAt}>
              {new Date(preview.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
            </time></dd></div>
            <div><dt>Size</dt><dd>{preview.sizeBytes === null ? pdfSizeLabel(preview.pdfBase64) : pdfBytesLabel(preview.sizeBytes)}</dd></div>
          </dl>
          <button type="button" className="secondary-button" onClick={() => downloadPdf(preview.pdfBase64, preview.name)}>
            <Icon name="download" size={16} />Download PDF
          </button>
        </aside>
      </div>
    </KnowledgeDialog>}
  </div>;
}
