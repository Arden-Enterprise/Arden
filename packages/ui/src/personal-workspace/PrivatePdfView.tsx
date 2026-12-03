import { useEffect, useState, type ReactNode } from "react";
import { pdfFileName, PdfViewer, usePdfObjectUrl } from "../knowledge/PdfDocument";
import { PdfReader } from "../knowledge/PdfReader";
import { Icon } from "../shared/Icon";
import type { Platform } from "../shared/types";

type PdfLoad = { state: "loading"; base64?: string } | { state: "ready"; base64: string } | { state: "error"; message: string; base64?: string };

/**
 * Decision 0034 (spec F03-FILE): an original PDF kept in Private, opened in the PDF viewer. The file is read
 * only when the item opens, and again after it is replaced (`revision`).
 */
export function PrivatePdfView({ itemId, title, revision, heading, toolbar, loadPdf, allowDownload = true, notice, platform, retainOnRefresh = false }: {
  itemId: string;
  title: string;
  revision: number;
  /** The title area; the owner's view lets it be renamed in place. */
  heading: ReactNode;
  toolbar: ReactNode;
  loadPdf: (itemId: string, signal?: AbortSignal) => Promise<string>;
  /** Keep a directly shared PDF visible until its replacement loads successfully. */
  retainOnRefresh?: boolean;
  /** Recipients of a direct share get no Download action (decision 0034); this is a display rule, not protection. */
  allowDownload?: boolean;
  notice?: ReactNode;
  platform?: Platform;
}) {
  const [load, setLoad] = useState<PdfLoad>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setLoad(previous => ({ state: "loading", base64: retainOnRefresh ? previous.base64 : undefined }));
    loadPdf(itemId, controller.signal).then(
      (base64) => { if (active) setLoad({ state: "ready", base64 }); },
      (cause: unknown) => {
        if (active) setLoad(previous => ({ state: "error", base64: retainOnRefresh ? previous.base64 : undefined,
          message: retainOnRefresh && previous.base64 ? "Updates are paused. The PDF shown may be out of date."
            : cause instanceof Error && cause.message ? cause.message : "The PDF couldn’t be opened." }));
      });
    return () => { active = false; controller.abort(); };
  }, [itemId, revision, attempt, loadPdf, retainOnRefresh]);

  const url = usePdfObjectUrl(load.base64);
  const preview = <>
    {load.state === "error" && <p className="admin-feedback is-error" role="alert">{load.message}{" "}
        <button type="button" className="pn-link-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button>
      </p>}
    {load.base64 && url ? (
      allowDownload && platform === "desktop" ? <PdfReader base64={load.base64} title={title} />
        : <PdfViewer url={url} title={title} readerChrome={!allowDownload} fitPage={allowDownload} />
    )
      : load.state === "loading" && <p className="island-meta" role="status">Opening the PDF…</p>}
  </>;

  if (!allowDownload) return <section className="pn-page pn-pdf-page" aria-label={title}>
    <div className="pn-page-toolbar">{toolbar}</div>
    <div className="pn-page-body pn-pdf-body">
      <div className="pn-page-heading">{heading}</div>
      {notice}
      <div className="knowledge-pdf-document">{preview}</div>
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
