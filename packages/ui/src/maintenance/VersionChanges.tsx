import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { reconcileLinePadding, type DiffRow as VersionRow } from "@arden/domain";
import { findQuoteInSegments } from "../knowledge/citationTextMatch";
import { pdfFileName, usePdfObjectUrl } from "../knowledge/PdfDocument";
import { PdfReader, type PdfReaderFocus } from "../knowledge/PdfReader";
import { Icon } from "../shared/Icon";
import { Expand } from "./Expand";
import type { VersionPair } from "./version-pair";
import type { DiscussionAnchor } from "./maintenance-client";

export type { VersionRow };
export type VersionOriginalOpener = (which: "earlier" | "later", quote?: string) => void;
type Comparison = { unavailable: true; reason?: "NO_TEXT" | "TOO_LARGE" } | { unavailable: false; rows: VersionRow[] } | null;
export type MaintenanceOriginalView = (
  | { unavailable: true; label: string; focusId?: number }
  | { unavailable: false; label: string; text: string; mimeType?: string; pdfBase64?: undefined; focusQuote?: string; focusId?: number }
  | { unavailable: false; label: string; mimeType: "application/pdf"; pdfBase64: string; text?: undefined; focus?: PdfReaderFocus; focusId?: number }
) & { versionId?: string } | null;

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const changeLabel = { added: "+ Added", removed: "− Removed" } as const;

function UnchangedLines({ lines }: { lines: string[] }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return <>
    <button type="button" className="maintenance-text-button" aria-expanded={open} aria-controls={panelId}
      onClick={() => setOpen((value) => !value)}>
      {open ? "Hide unchanged lines" : "Show unchanged lines"}
    </button>
    <Expand id={panelId} open={open}>
      {lines.map((line, index) => <span key={`${index}-${line}`} className="maintenance-diff-text">{line}</span>)}
    </Expand>
  </>;
}

function VersionTag({ side, label, pair }: { side: "earlier" | "later"; label: string; pair: VersionPair }) {
  const isReported = side === "earlier"
    ? (pair.earlierIsReported ?? label === pair.reportedLabel)
    : (pair.laterIsReported ?? label === pair.reportedLabel);
  const isCurrent = side === "earlier"
    ? (pair.earlierIsCurrent ?? label === pair.currentLabel)
    : (pair.laterIsCurrent ?? label === pair.currentLabel);
  const tag = isReported ? "Reported" : isCurrent ? "Current" : null;
  return tag && <small className={`maintenance-version-tag${tag === "Reported" ? " is-reported" : ""}`}>{tag}</small>;
}

function VersionPager({ pair, onVersionPair }: { pair: VersionPair; onVersionPair?: (action: "previous" | "next" | "current") => void }) {
  return <div className="maintenance-pager" role="group" aria-label="Version pair">
    <button type="button" className="maintenance-pager-step is-previous" aria-label="Previous versions" data-tooltip="Previous versions"
      disabled={!pair.canPrevious} onClick={() => onVersionPair?.("previous")}><Icon name="chevron" size={12} /></button>
    <p className="maintenance-pager-label">
      {pair.earlierLabel}<VersionTag side="earlier" label={pair.earlierLabel} pair={pair} /> to {pair.laterLabel}<VersionTag side="later" label={pair.laterLabel} pair={pair} />
    </p>
    <button type="button" className="maintenance-pager-step" aria-label="Next versions" data-tooltip="Next versions"
      disabled={!pair.canNext} onClick={() => onVersionPair?.("next")}><Icon name="chevron" size={12} /></button>
    <button type="button" className="maintenance-text-button maintenance-pager-current" disabled={!pair.canCompareCurrent}
      onClick={() => onVersionPair?.("current")}>Compare with current</button>
  </div>;
}

function DiffRow({ row, index, onOpenOriginal }: { row: VersionRow; index: number; onOpenOriginal?: VersionOriginalOpener }) {
  const order = { "--row": Math.min(index, 8) } as CSSProperties;
  if (row.kind === "added" || row.kind === "removed") {
    const later = row.kind === "added";
    return <li className={`maintenance-diff-row is-${row.kind}`} style={order}>
      <span className="maintenance-diff-label">{changeLabel[row.kind]}</span>
      <span className="maintenance-diff-text">{row.text}</span>
      {onOpenOriginal && <button type="button" className="maintenance-text-button maintenance-diff-source"
        aria-label={`Open ${later ? "later" : "earlier"} version: ${row.text}`} onClick={() => onOpenOriginal(later ? "later" : "earlier", row.text)}>
        {later ? "Later version" : "Earlier version"}
      </button>}
    </li>;
  }
  return <li className={`maintenance-diff-row is-${row.kind}`} style={order}>
    <span className="maintenance-diff-text">{row.text}</span>
    {row.kind === "collapsed" && row.hidden && row.hidden.length > 0 && <UnchangedLines lines={row.hidden} />}
  </li>;
}

function MaintenancePdfOriginal({ base64, label, documentTitle, focus }: {
  base64: string; label: string; documentTitle?: string | null; focus?: PdfReaderFocus;
}) {
  const url = usePdfObjectUrl(base64);
  const title = documentTitle ? `${documentTitle} - ${label}` : label;
  const fileName = pdfFileName(title);
  return <>
    <div className="maintenance-original-head">
      <h4>{label}</h4>
      {url && <a className="maintenance-text-button" href={url} download={fileName}>Download PDF</a>}
    </div>
    <div className="maintenance-original-pdf">
      <PdfReader base64={base64} title={title} focus={focus} />
    </div>
  </>;
}

function HighlightedOriginalText({ text, quote, focusId }: { text: string; quote?: string; focusId?: number }) {
  const textRef = useRef<HTMLParagraphElement>(null);
  const markRef = useRef<HTMLElement>(null);
  const match = useMemo(() => quote ? findQuoteInSegments([text], quote) : null, [text, quote]);
  useEffect(() => {
    const container = textRef.current;
    const mark = markRef.current;
    if (!container || !mark) return;
    const offset = mark.getBoundingClientRect().top - container.getBoundingClientRect().top;
    container.scrollTo?.({
      top: container.scrollTop + offset - container.clientHeight / 3,
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }, [match, focusId]);
  if (!match?.complete) return <p ref={textRef}>{text}</p>;
  return <p ref={textRef}>
    {text.slice(0, match.start.offset)}
    <mark ref={markRef} className="maintenance-citation-mark">{text.slice(match.start.offset, match.end.offset)}</mark>
    {text.slice(match.end.offset)}
  </p>;
}

function OriginalPanel({ view, documentTitle, onComment, previewAnchor }: {
  view: NonNullable<MaintenanceOriginalView>; documentTitle?: string | null; onComment?: (anchor: DiscussionAnchor) => void;
  previewAnchor?: DiscussionAnchor;
}) {
  const panelRef = useRef<HTMLElement>(null);
  const sourceRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<{ view: typeof view; anchor: DiscussionAnchor } | null>(null);
  const [pageNumber, setPageNumber] = useState("1");
  const [selectionError, setSelectionError] = useState("");
  const pdf = !view.unavailable && view.pdfBase64 !== undefined;
  const hasSource = !view.unavailable && (view.pdfBase64 === undefined || Boolean(view.pdfBase64));
  const versionId = view.versionId;
  const draft = previewAnchor?.versionId === versionId ? previewAnchor : undefined;
  const pdfDraftFocus = useMemo(() => draft?.page ? { page: draft.page, excerpt: draft.passage ?? "", samePage: true } : undefined, [draft]);
  const canComment = Boolean(onComment && versionId && hasSource);
  const anchor = selected?.view === view ? selected.anchor : null;

  function captureSelection() {
    const selection = window.getSelection();
    if (!canComment || !versionId || !selection || selection.isCollapsed
        || !sourceRef.current?.contains(selection.anchorNode) || !sourceRef.current.contains(selection.focusNode)) {
      setSelected(null);
      setSelectionError("");
      return;
    }
    const passage = selection.toString().normalize("NFKC").replace(/\s+/g, " ").trim();
    if (!passage || passage.length > 500) {
      setSelected(null);
      setSelectionError("Select up to 500 characters.");
      return;
    }
    const pageOf = (node: Node | null) =>
      (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>("[data-page-number]")?.dataset.pageNumber;
    const firstPage = pageOf(selection.anchorNode);
    if (pdf && (!firstPage || firstPage !== pageOf(selection.focusNode))) {
      setSelected(null);
      setSelectionError("Select text on one page.");
      return;
    }
    setSelected({ view, anchor: { versionId, passage, ...(firstPage ? { page: Number(firstPage) } : {}) } });
    setSelectionError("");
  }

  useEffect(() => {
    if (view.focusId === undefined) return;
    const panel = panelRef.current;
    if (!panel) return;
    panel.scrollIntoView?.({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
    panel.focus?.({ preventScroll: true });
  }, [view.focusId]);
  return <article ref={panelRef} tabIndex={-1} className="maintenance-original" aria-label={`${view.label} original`}>
    <div ref={sourceRef} className="maintenance-original-source"
      onPointerUp={canComment ? captureSelection : undefined} onKeyUp={canComment ? captureSelection : undefined}>
    {view.unavailable
      ? <><h4>{view.label}</h4><p>This original is unavailable.</p></>
      : view.pdfBase64 !== undefined
        ? (view.pdfBase64
          ? <MaintenancePdfOriginal base64={view.pdfBase64} label={view.label} documentTitle={documentTitle} focus={pdfDraftFocus ?? view.focus} />
          : <><h4>{view.label}</h4><p>This original is unavailable.</p></>)
        : <>
          <h4>{view.label}</h4>
          <HighlightedOriginalText text={view.text} quote={draft?.passage ?? view.focusQuote} focusId={view.focusId} />
        </>}
    </div>
    {canComment && <div className="maintenance-comment-tools">
      {selectionError && <p className="field-error" role="status">{selectionError}</p>}
      {anchor ? <button type="button" className="secondary-button"
        onClick={() => onComment?.(anchor)}>Comment on selection</button>
        : <p className="maintenance-rail-copy">Select a passage to comment on it.</p>}
      {pdf && versionId && <form className="maintenance-page-comment" onSubmit={event => {
        event.preventDefault();
        const page = Number(pageNumber);
        if (Number.isInteger(page) && page >= 1 && page <= 500) onComment?.({ versionId, page });
      }}>
        <label className="island-field"><span>PDF page</span>
          <input type="number" min={1} max={500} required value={pageNumber} onChange={event => setPageNumber(event.target.value)} />
        </label>
        <button type="submit" className="secondary-button">Comment on page</button>
      </form>}
    </div>}
  </article>;
}

function unavailableComparisonMessage(reason?: "NO_TEXT" | "TOO_LARGE") {
  if (reason === "NO_TEXT") {
    return "No extractable text was found in one or both PDF originals. Open either version to review it manually.";
  }
  if (reason === "TOO_LARGE") {
    return "These versions exceed the automatic text comparison limit. Open either original to review it manually.";
  }
  return "Comparison is unavailable. Open the original versions and review them manually.";
}

export function VersionChanges({ comparison, original = null, documentTitle = null,
  onOpenOriginal, pair = null, onVersionPair, onOpenReported, pinnedVersionId, onComment,
  previewAnchor, activityId, activityLabel = "View discussion", onShowActivity }: {
  comparison: Comparison;
  original?: MaintenanceOriginalView;
  documentTitle?: string | null;
  onOpenOriginal?: VersionOriginalOpener;
  pair?: VersionPair | null;
  onVersionPair?: (action: "previous" | "next" | "current") => void;
  /** Opens the exact reported version when there is no pair to compare. */
  onOpenReported?: () => void;
  pinnedVersionId?: string;
  onComment?: (anchor: DiscussionAnchor) => void;
  previewAnchor?: DiscussionAnchor;
  activityId?: string;
  activityLabel?: string;
  onShowActivity?: () => void;
}) {
  const single = !comparison && !pair && Boolean(onOpenReported);
  const rawRows = comparison && !comparison.unavailable ? comparison.rows : null;
  const rows = useMemo(() => rawRows && reconcileLinePadding(rawRows), [rawRows]);
  if (!comparison && !original && !pair && !single) return null;
  return <section className="maintenance-card maintenance-version-changes" aria-labelledby="version-changes-title">
    <header className="maintenance-card-header">
      <h3 id="version-changes-title">Version changes</h3>
      {comparison && onOpenOriginal && <div className="maintenance-card-actions" role="group" aria-label="Original versions">
        <button type="button" className="maintenance-text-button" onClick={() => onOpenOriginal("earlier")}>Open earlier original</button>
        <button type="button" className="maintenance-text-button" onClick={() => onOpenOriginal("later")}>Open later original</button>
      </div>}
      {(single || (onComment && onOpenReported)) && <div className="maintenance-card-actions">
        <button type="button" className="maintenance-text-button" onClick={onOpenReported}>Open reported version</button>
      </div>}
      {activityId && <button type="button" className="maintenance-text-button" aria-controls={activityId} onClick={onShowActivity}>
        {activityLabel}
      </button>}
    </header>
    {single && !original && <p className="maintenance-card-note">This document has one published version, so there is nothing to compare yet.</p>}
    {pair && <VersionPager pair={pair} onVersionPair={onVersionPair} />}
    {original && <OriginalPanel view={original} documentTitle={documentTitle} previewAnchor={previewAnchor} onComment={original.versionId === pinnedVersionId ? onComment : undefined} />}
    {!comparison && pair && <p className="maintenance-card-note" role="status">Comparing {pair.earlierLabel} to {pair.laterLabel}…</p>}
    {comparison?.unavailable && <p className="maintenance-card-note is-warning">{unavailableComparisonMessage(comparison.reason)}</p>}
    {rows && <>
      {rows.every((row) => row.kind !== "added" && row.kind !== "removed") && <p className="maintenance-card-note">These versions have the same lines.</p>}
      <ul className="maintenance-diff">
        {rows.map((row, index) => <DiffRow key={`${row.kind}-${index}`} row={row} index={index} onOpenOriginal={onOpenOriginal} />)}
      </ul>
    </>}
  </section>;
}
