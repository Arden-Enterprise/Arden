import { useEffect, useState } from "react";

export function pdfFileName(title: string): string {
  return `${title.replace(/\.pdf$/i, "").replace(/[\\/:*?"<>|]/g, "-")}.pdf`;
}

/** Decoded size of a base64 PDF, e.g. "412 KB". */
export function pdfSizeLabel(base64: string): string {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return pdfBytesLabel(Math.max(0, Math.floor(base64.length * 3 / 4) - padding));
}

export function pdfBytesLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Object URL for a base64 PDF; revoked when the PDF changes or the caller unmounts. */
export function usePdfObjectUrl(base64: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!base64) return;
    const objectUrl = createPdfObjectUrl(base64);
    setUrl(objectUrl);
    return () => { URL.revokeObjectURL(objectUrl); setUrl(null); };
  }, [base64]);
  return url;
}

function createPdfObjectUrl(base64: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
}

export function downloadPdf(base64: string, title: string): void {
  const link = document.createElement("a");
  const url = createPdfObjectUrl(base64);
  link.href = url;
  link.download = pdfFileName(title);
  document.body.append(link);
  try { link.click(); }
  finally {
    link.remove();
    // Keep the URL alive while Chromium takes ownership of the download.
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }
}

/** The embedded browser PDF viewer only, for layouts that show the title and download elsewhere. */
/**
 * `readerChrome` hides the browser viewer's own toolbar (its duplicate download, print and annotation tools)
 * in the governed reader, which offers a single Download action. Zoom and scrolling still work.
 */
export function PdfViewer({ url, title, page, readerChrome = false, fitPage = false }: {
  url: string; title: string; page?: number; readerChrome?: boolean; fitPage?: boolean;
}) {
  const viewer = readerChrome ? "toolbar=0&navpanes=0&view=FitH" : fitPage ? "navpanes=0&view=Fit" : "";
  const fragment = [page ? `page=${page}` : "", viewer].filter(Boolean).join("&");
  const source = fragment ? `${url}#${fragment}` : url;
  return <object key={source} data={source} type="application/pdf" aria-label={`PDF preview: ${title}${page ? `, page ${page}` : ""}`}>
    <p>PDF preview is unavailable here. Use Download PDF to open the original file.</p>
  </object>;
}

export function PdfDocument({ base64, title, page, showToolbar = true }: { base64: string; title: string; page?: number; showToolbar?: boolean }) {
  const url = usePdfObjectUrl(base64);
  const fileName = pdfFileName(title);
  if (!url) return <p role="status">Preparing PDF preview…</p>;
  return <div className="knowledge-pdf-document">
    {showToolbar && <div className="knowledge-live-actions">
      <strong className="knowledge-pdf-title">{fileName}</strong>
      <a className="secondary-button" href={url} download={fileName}>Download PDF</a>
    </div>}
    <PdfViewer url={url} title={title} page={page} />
  </div>;
}
