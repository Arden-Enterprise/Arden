import { useRef, useState } from "react";
import { KnowledgeDialog } from "../knowledge/KnowledgeDialog";
import { validatePdfFile } from "../knowledge/knowledgeStatus";
import { pdfBytesLabel } from "../knowledge/PdfDocument";

export function WorkspacePdfUpload({ onUpload, onClose, uploadError }: {
  onUpload: (file: File, name: string) => Promise<boolean>;
  onClose: () => void;
  uploadError: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [failed, setFailed] = useState(false);

  return <KnowledgeDialog compact icon="pdf" title="Upload PDF" dismissible={!busy} onClose={onClose}>
    <form aria-busy={busy} onSubmit={async event => {
      event.preventDefault();
      if (!file || !name.trim() || inFlight.current) return;
      inFlight.current = true;
      setBusy(true); setFailed(false);
      try {
        if (await onUpload(file, name.trim())) onClose();
        else setFailed(true);
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    }}>
      <div className="reason-dialog-body">
        <div className="uploaded-pdf-picker">
          <div aria-live="polite"><strong>{file?.name ?? "PDF file"}</strong>
            <small>{file ? pdfBytesLabel(file.size) : "Up to 5 MB"}</small></div>
          <input ref={input} className="knowledge-hidden-file-input" type="file" accept=".pdf,application/pdf" tabIndex={-1}
            aria-label="Choose PDF to upload" disabled={busy} onChange={event => {
              const picked = event.target.files?.[0];
              event.target.value = "";
              if (!picked) return;
              const invalid = validatePdfFile(picked);
              setError(invalid); setFailed(false);
              setFile(invalid ? null : picked);
              setName(invalid ? "" : picked.name.replace(/\.pdf$/i, "").slice(0, 160));
            }} />
          <button type="button" className="secondary-button" data-autofocus disabled={busy} onClick={() => input.current?.click()}>
            {file ? "Change file" : "Choose file"}
          </button>
        </div>
        <label className="island-field">Name<input value={name} maxLength={160} placeholder="Document name" disabled={!file || busy}
          onChange={event => { setName(event.target.value); setFailed(false); }} /></label>
        {(error || (failed && uploadError)) && <p className="field-error" role="alert">{error || uploadError}</p>}
      </div>
      <div className="reason-dialog-footer">
        <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className="primary-button" disabled={busy || !file || !name.trim()}>{busy ? "Uploading…" : "Upload"}</button>
      </div>
    </form>
  </KnowledgeDialog>;
}
