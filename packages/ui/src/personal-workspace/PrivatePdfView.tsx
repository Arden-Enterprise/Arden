import { useEffect, useState, type ReactNode } from "react";
import { PdfDocument, PdfViewer, usePdfObjectUrl } from "../knowledge/PdfDocument";

/** The browser viewer without its own toolbar (download, print), as in the governed reader. */
function ViewOnlyPdf({ base64, title }: { base64: string; title: string }) {
  const url = usePdfObjectUrl(base64);
  return url ? <div className="knowledge-pdf-document"><PdfViewer url={url} title={title} readerChrome /></div>
    : <p role="status">Preparing PDF preview…</p>;
}

type PdfLoad = { state: "loading"; base64?: string } | { state: "ready"; base64: string } | { state: "error"; message: string; base64?: string };

/**
 * Decision 0034 (spec F03-FILE): an original PDF kept in Private, opened in the PDF viewer. The file is read
 * only when the item opens, and again after it is replaced (`revision`).
 */
export function PrivatePdfView({ itemId, title, revision, heading, toolbar, loadPdf, allowDownload = true, notice, retainOnRefresh = false }: {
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

  return <section className="pn-page pn-pdf-page" aria-label={title}>
    <div className="pn-page-toolbar">{toolbar}</div>
    <div className="pn-page-body pn-pdf-body">
      <div className="pn-page-heading">{heading}</div>
      {notice}
      {load.state === "loading" && !load.base64 && <p className="island-meta" role="status">Opening the PDF…</p>}
      {load.state === "error" && <p className="admin-feedback is-error" role="alert">{load.message}{" "}
        <button type="button" className="pn-link-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button></p>}
      {load.base64 && (allowDownload ? <PdfDocument base64={load.base64} title={title} />
        : <ViewOnlyPdf base64={load.base64} title={title} />)}
    </div>
  </section>;
}
