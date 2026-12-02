import { useEffect, useState, type ReactNode } from "react";
import { pdfFileName, PdfViewer, usePdfObjectUrl } from "../knowledge/PdfDocument";
import { PdfReader } from "../knowledge/PdfReader";
import { Icon } from "../shared/Icon";
import type { Platform } from "../shared/types";

type PdfLoad = { state: "loading" } | { state: "ready"; base64: string } | { state: "error"; message: string };

/**
 * Decision 0034 (spec F03-FILE): an original PDF kept in Private, opened in the PDF viewer. The file is read
 * only when the item opens, and again after it is replaced (`revision`).
 */
export function PrivatePdfView({ itemId, title, revision, heading, toolbar, loadPdf, allowDownload = true, notice, platform }: {
  itemId: string;
  title: string;
  revision: number;
  /** The title area; the owner's view lets it be renamed in place. */
  heading: ReactNode;
  toolbar: ReactNode;
  loadPdf: (itemId: string) => Promise<string>;
  /** Recipients of a direct share get no Download action (decision 0034); this is a display rule, not protection. */
  allowDownload?: boolean;
  notice?: ReactNode;
  platform?: Platform;
}) {
  const [load, setLoad] = useState<PdfLoad>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setLoad({ state: "loading" });
    loadPdf(itemId).then(
      (base64) => { if (active) setLoad({ state: "ready", base64 }); },
      (cause: unknown) => {
        if (active) setLoad({ state: "error", message: cause instanceof Error && cause.message ? cause.message : "The PDF couldn’t be opened." });
      });
    return () => { active = false; };
  }, [itemId, revision, attempt, loadPdf]);

  const url = usePdfObjectUrl(load.state === "ready" ? load.base64 : null);
  const preview = load.state === "error"
    ? <p className="admin-feedback is-error" role="alert">{load.message}{" "}
        <button type="button" className="pn-link-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button>
      </p>
    : load.state === "ready" && url ? (
      allowDownload && platform === "desktop" ? <PdfReader base64={load.base64} title={title} />
        : <PdfViewer url={url} title={title} readerChrome={!allowDownload} fitPage={allowDownload} />
    )
      : <p className="island-meta" role="status">Opening the PDF…</p>;

  if (!allowDownload) return <section className="pn-page pn-pdf-page" aria-label={title}>
    <div className="pn-page-toolbar">{toolbar}</div>
    <div className="pn-page-body pn-pdf-body">
      <div className="pn-page-heading">{heading}</div>
      {notice}
      {url && load.state === "ready" ? <div className="knowledge-pdf-document">{preview}</div> : preview}
    </div>
  </section>;

  return <section className="pn-page pn-workspace-pdf" aria-label={title}>
    <header className="pn-pdf-header">
      <div className="pn-page-heading">{heading}</div>
      <div className="pn-pdf-actions">
        {url && load.state === "ready" && <a className="pn-icon-button pn-header-button" href={url} download={pdfFileName(title)}
          aria-label="Download PDF" data-tooltip="Download PDF"><Icon name="download" size={16} /></a>}
        {toolbar}
      </div>
    </header>
    {notice}
    <div className="pn-pdf-frame">{preview}</div>
  </section>;
}
