import { useRef, useState } from "react";
import { ApiError, deleteUploadedPdf, loadUploadedPdf, renameUploadedPdf, uploadPdf,
  type UploadedPdf, type UploadedPdfContent } from "../shared/api-client";
import { Icon } from "../shared/Icon";
import { IslandCell, IslandRow, IslandTable } from "../shared/IslandTable";
import type { Platform } from "../shared/types";
import { SharePeoplePanel } from "../personal-workspace/SharePeoplePanel";
import { KnowledgeDialog } from "./KnowledgeDialog";
import { KnowledgeLoading } from "./KnowledgeLoading";
import { libraryDateLabel } from "./libraryDisplay";
import { validatePdfFile } from "./knowledgeStatus";
import { downloadPdf, pdfBytesLabel, pdfFileName, pdfSizeLabel } from "./PdfDocument";
import { PdfReader } from "./PdfReader";
import { UploadedPdfActions } from "./UploadedPdfActions";

type Action = { kind: "upload"; file: File | null } | { kind: "rename" | "share" | "delete"; file: UploadedPdf };

export function UploadedPdfLibrary({ platform, organizationId, authorEmail, query, state, onMessage }: {
  platform: Platform; organizationId: string; authorEmail: string; query: string;
  state: { data?: UploadedPdf[]; loading: boolean; refreshing: boolean; error: unknown; refresh: () => Promise<void> };
  onMessage: (message: string) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadAttempt = useRef<{ name: string; key: string; id?: string } | null>(null);
  const working = useRef(false);
  const [action, setAction] = useState<Action | null>(null);
  const [preview, setPreview] = useState<UploadedPdfContent | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState<"preview" | "download" | null>(null);
  const [error, setError] = useState("");
  const visible = (state.data ?? []).filter(item => item.name.toLocaleLowerCase().includes(query));
  const close = () => { setAction(null); setPreview(null); setError(""); uploadAttempt.current = null; };

  function choose(file: File) {
    const invalid = validatePdfFile(file);
    setError(invalid);
    setName(invalid ? "" : file.name.replace(/\.pdf$/i, "").slice(0, 160));
    uploadAttempt.current = null;
    setAction({ kind: "upload", file: invalid ? null : file });
  }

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
    if (action?.kind !== "upload" && action?.kind !== "rename") return;
    const title = name.trim();
    if (!title) { setError("Enter a name."); return; }
    void run(async () => {
      if (action.kind === "upload") {
        if (!action.file) return;
        // Replay the same upload after an uncertain response, then apply any name edit.
        const attempt = uploadAttempt.current ??= { name: title, key: crypto.randomUUID() };
        attempt.id ??= (await uploadPdf(platform, organizationId, action.file, attempt.name, attempt.key)).id;
        if (attempt.name !== title) await renameUploadedPdf(platform, organizationId, attempt.id, title);
      } else await renameUploadedPdf(platform, organizationId, action.file.id, title);
      onMessage(action.kind === "upload" ? "PDF uploaded" : "PDF renamed");
      close();
      void state.refresh();
    }, action.kind === "upload" ? "Couldn’t upload this PDF. Try again." : "Couldn’t rename this PDF. Try again.");
  }

  function remove(file: UploadedPdf) {
    void run(async () => {
      await deleteUploadedPdf(platform, organizationId, file.id);
      close();
      onMessage("PDF deleted");
      void state.refresh();
    }, "Couldn’t delete this PDF. Try again.");
  }

  return <section aria-labelledby="my-documents-heading">
    <header className="draft-details-header my-documents-header">
      <h1 id="my-documents-heading">My Documents</h1>
      <div className="draft-actions">
        <button type="button" className="island-icon-button" aria-label="Refresh my documents" data-tooltip="Refresh"
          disabled={busy || state.loading || state.refreshing} onClick={() => void state.refresh()}><Icon name="refresh" size={16} /></button>
        <button type="button" className="primary-button" aria-haspopup="dialog" disabled={busy} onClick={() => {
          setError(""); setName(""); setAction({ kind: "upload", file: null });
        }}>
          <Icon name="plus" size={16} />Upload PDF
        </button>
      </div>
    </header>
    {!action && !preview && error && <p className="field-error" role="alert">{error}</p>}
    {opening && <KnowledgeLoading label={opening === "preview" ? "Opening PDF…" : "Preparing download…"} className="knowledge-loading-notice" />}
    {state.refreshing && !state.loading && <KnowledgeLoading label="Refreshing PDFs…" className="knowledge-loading-notice" />}
    {state.loading ? <KnowledgeLoading label="Loading PDFs…" className="island knowledge-loading-surface" />
      : state.error ? <div className="island island-empty"><p role="alert">Couldn’t load your PDFs.</p>
        <button type="button" className="secondary-button" onClick={() => void state.refresh()}>Retry</button></div>
      : visible.length ? <IslandTable label="My Documents" className="release-document-register knowledge-flow-enter"
        minWidth={460} columns="minmax(160px, 1fr) 104px 124px 32px" headers={["NAME", "SIZE", "Uploaded At", <span className="sr-only">Actions</span>]}>
        {visible.map(file => <IslandRow key={file.id} className="library-row">
          <IslandCell className="island-row-cell is-name">
            <button type="button" className="island-row-name library-row-name" disabled={busy} onClick={() => open(file)}
              aria-label={`Open ${file.name}`} data-tooltip={file.name}>
              <span className="library-row-icon" aria-hidden="true"><Icon name="pdf" size={16} /></span>
              <strong className="library-row-title">{file.name}</strong>
            </button>
          </IslandCell>
          <IslandCell className="island-row-cell library-row-secondary">{file.sizeBytes === null ? "—" : pdfBytesLabel(file.sizeBytes)}</IslandCell>
          <IslandCell className="island-row-cell library-row-date"><time dateTime={file.createdAt}>{libraryDateLabel(file.createdAt)}</time></IslandCell>
          <IslandCell className="island-row-cell release-document-actions">
            <UploadedPdfActions name={file.name} disabled={busy} onAction={kind => {
              if (kind === "download") { open(file, true); return; }
              setError("");
              if (kind === "rename") setName(file.name);
              setAction({ kind, file });
            }} />
          </IslandCell>
        </IslandRow>)}
      </IslandTable> : <div className="island island-empty"><h3>{state.data?.length ? "No matching PDFs" : "No PDFs yet"}</h3></div>}

    {action?.kind === "upload" && <KnowledgeDialog compact icon="pdf" dismissible={!busy} onClose={close} title="Upload PDF">
      <form aria-busy={busy} onSubmit={event => { event.preventDefault(); saveName(); }}>
        <div className="reason-dialog-body">
          <div className="uploaded-pdf-picker">
            <div aria-live="polite">
              <strong>{action.file?.name ?? "PDF file"}</strong>
              <small>{action.file ? pdfBytesLabel(action.file.size) : "Up to 5 MB"}</small>
            </div>
            <input ref={fileInput} className="knowledge-hidden-file-input" type="file" accept=".pdf,application/pdf" tabIndex={-1}
              aria-label="Choose PDF to upload" disabled={busy} onChange={event => {
                const file = event.target.files?.[0];
                if (file) choose(file);
                event.target.value = "";
              }} />
            <button type="button" className="secondary-button" data-autofocus disabled={busy} onClick={() => fileInput.current?.click()}>
              {action.file ? "Change file" : "Choose file"}
            </button>
          </div>
          <label className="island-field">Name<input value={name} maxLength={160} placeholder="Document name"
            onChange={event => setName(event.target.value)} disabled={!action.file || busy} /></label>
          {error && <p className="field-error" role="alert">{error}</p>}
        </div>
        <div className="reason-dialog-footer">
          <button type="button" className="secondary-button" disabled={busy} onClick={close}>Cancel</button>
          <button type="submit" className="primary-button" disabled={busy || !action.file || !name.trim()}>{busy ? "Uploading…" : "Upload"}</button>
        </div>
      </form>
    </KnowledgeDialog>}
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
  </section>;
}
