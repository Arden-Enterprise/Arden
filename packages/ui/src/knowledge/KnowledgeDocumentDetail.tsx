import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { knowledgeTypeLabel, type DocumentContributor } from "@arden/domain";
import { Icon } from "../shared/Icon";
import type { ActiveEditorState } from "../shared/api-client";
import type { KnowledgeCitationReference } from "./knowledgeCitation";
import { clearHighlight, paintHighlight, quoteRanges } from "./citationHighlight";
import { useReaderSummary, type ReaderSummaryOptions } from "./useReaderSummary";
import { ReaderSummaryPanel } from "./ReaderSummaryPanel";
import { ReaderQuestionPanel } from "./ReaderQuestionPanel";
import { ardenAiMark, ReaderAiPanel, readerAiPanelId, readerAiTabId, type ReaderAiTask } from "./ReaderAiPanel";
import { useReaderAccess } from "./useReaderAccess";

const citationHighlightName = "arden-citation";

export type ReaderDocumentStatus = "EFFECTIVE" | "EXPIRING" | "EXPIRED";

export type ReaderDocumentVersion = {
  id: string;
  label: string;
  status: ReaderDocumentStatus | "PUBLISHED" | "EARLIER";
  publishedAt?: string;
  /** Author of this published version (ADR 0044); null renders as "—". */
  authorDisplayName?: string | null;
  /** Whole days until the expiration date, for EXPIRING. */
  expiresInDays?: number;
};

export type ReaderDocumentMetadata = {
  type?: string;
  publishedDate?: string;
  expirationDate?: string;
  title: string;
  ownerDepartment: string;
  /** Who may read this version, in plain words (Whole organization, a department, selected members). */
  readers?: string;
  summary: string;
  earlier?: boolean;
  currentPublishedVersionId?: string;
  activeVersionId: string;
  versions: ReaderDocumentVersion[];
  sensitiveLabel?: "CONFIDENTIAL" | "RESTRICTED";
  /** ADR 0044 provenance metadata (never includes reviewer identities). */
  showProvenance?: boolean;
  originalAuthorDisplayName?: string | null;
  contributors?: readonly DocumentContributor[];
  activeEditor?: ActiveEditorState | null;
};

const informationCollapsedKey = "arden.reader.informationCollapsed";
const readerInformationInlineMin = 820;

/** Per-viewer preference only; a blocked or empty storage simply starts expanded. */
function readInformationCollapsed(): boolean {
  try { return window.localStorage.getItem(informationCollapsedKey) === "true"; } catch { return false; }
}

function writeInformationCollapsed(collapsed: boolean): void {
  try { window.localStorage.setItem(informationCollapsedKey, String(collapsed)); } catch { /* preference is optional */ }
}

function statusLabel(version: ReaderDocumentVersion): string {
  if (version.status === "EARLIER") return "Earlier version";
  if (version.status === "EXPIRED") return "Expired";
  if (version.status === "EXPIRING") {
    const days = version.expiresInDays ?? 0;
    return days === 0 ? "Expires today" : `Expires in ${days} ${days === 1 ? "day" : "days"}`;
  }
  return "Current";
}

function dateLabel(value: string): string {
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, {
    year: "numeric", month: "short", day: "numeric",
  }).format(date);
}

/**
 * The reader gives the PDF the main column and opens information over it when space is tight.
 */
export function KnowledgeDocumentDetail({ metadata, content, formatTag, surfaceActions, informationActions, focusTarget, backLabel = "Home", onBack, onVersionChange, onEditSummary, summaryOptions, versionError, versionBusy, onRetryVersions }: {
  metadata: ReaderDocumentMetadata;
  content: ReactNode;
  formatTag?: "PDF" | "Note";
  /** Actions for the viewer bar, such as Download PDF. */
  surfaceActions?: ReactNode;
  /** Actions shown inside the Document Information island (e.g. View in Graph, Manage links). */
  informationActions?: ReactNode;
  focusTarget?: KnowledgeCitationReference | null;
  backLabel?: string;
  onBack: () => void;
  onVersionChange?: (versionId: string) => void;
  /** Opens a standard Flow 2 update draft focused on Document summary (ADR 0046). */
  onEditSummary?: () => void;
  summaryOptions?: ReaderSummaryOptions;
  versionError?: boolean;
  versionBusy?: boolean;
  onRetryVersions?: () => void;
}) {
  const earlier = metadata.earlier === true;
  if (earlier) { summaryOptions = undefined; surfaceActions = undefined; informationActions = undefined; onEditSummary = undefined; focusTarget = null; }
  const [aiOpen, setAiOpen] = useState(false);
  const [panel, setPanel] = useState<ReaderAiTask | null>(null);
  const [questionMounted, setQuestionMounted] = useState(false);
  const access = useReaderAccess(summaryOptions);
  const summary = useReaderSummary(summaryOptions ? { ...summaryOptions, visible: aiOpen && panel === "summary" } : undefined, access);
  const aiId = useId(), aiButton = useRef<HTMLButtonElement>(null);
  const informationId = useId();
  const readerRef = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  const [informationCollapsed, setInformationCollapsed] = useState(readInformationCollapsed);
  const [informationOverlayOpen, setInformationOverlayOpen] = useState(false);
  const [unhighlightedCitation, setUnhighlightedCitation] = useState<KnowledgeCitationReference | null>(null);
  const informationOverlays = compact || aiOpen;
  const informationHidden = informationOverlays ? !informationOverlayOpen : informationCollapsed;
  useLayoutEffect(() => {
    const reader = readerRef.current;
    if (!reader) return;
    const measure = () => {
      if (reader.clientWidth > 0) setCompact(reader.clientWidth < readerInformationInlineMin);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(reader);
    return () => observer.disconnect();
  }, []);
  const chooseTask = (task: ReaderAiTask) => {
    if (task === "summary") {
      if (panel === "summary" && summary.state.status !== "closed") return;
      setPanel("summary"); if (summary.state.status === "closed") void summary.open();
      return;
    }
    if (panel === "question") return;
    setQuestionMounted(true); setPanel("question");
  };
  const closeAi = () => {
    summary.close(); setQuestionMounted(false); setPanel(null); setAiOpen(false); setInformationOverlayOpen(false);
    aiButton.current?.focus();
  };
  const toggleAi = () => {
    if (aiOpen) { closeAi(); return; }
    setAiOpen(true); setInformationOverlayOpen(false);
  };
  const latestToggleAi = useRef(toggleAi); latestToggleAi.current = toggleAi;
  const hasAi = Boolean(summaryOptions);
  useEffect(() => {
    if (!hasAi) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "j") {
        event.preventDefault(); latestToggleAi.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hasAi]);
  const toggleInformation = (collapsed: boolean) => {
    if (informationOverlays) setInformationOverlayOpen(!collapsed);
    else { setInformationCollapsed(collapsed); writeInformationCollapsed(collapsed); }
    // Keep focus on the control that now toggles the panel back.
    requestAnimationFrame(() => readerRef.current?.querySelector<HTMLButtonElement>(collapsed ? ".knowledge-reader-expand" : ".knowledge-reader-collapse")?.focus());
  };
  const activeVersion = metadata.versions.find((version) => version.id === metadata.activeVersionId)
    ?? metadata.versions[0];
  const hasEffectiveVersion = metadata.versions.some((version) => version.status === "EFFECTIVE" || version.status === "EXPIRING" || version.status === "PUBLISHED");
  // A selector appears only when there is something to choose; one version is shown as plain text.
  const canChooseVersion = Boolean(onVersionChange) && metadata.versions.length > 1;
  const visibleFocus = focusTarget?.versionId === activeVersion?.id ? focusTarget : null;

  useEffect(() => {
    const root = readerRef.current?.querySelector<HTMLElement>(".knowledge-reader-content");
    if (!root || !visibleFocus) return;
    const { blockId, excerpt } = visibleFocus;
    const hasExcerpt = Boolean(excerpt.trim());
    if (!blockId) {
      if (hasExcerpt) setUnhighlightedCitation(visibleFocus);
      return;
    }
    let highlighted: HTMLElement | null = null;
    const reveal = () => {
      const candidates = root.querySelectorAll<HTMLElement>("[data-id], [data-source-block-id]");
      const match = Array.from(candidates).find((element) => element.dataset.id === blockId || element.dataset.sourceBlockId === blockId);
      if (!match) return false;
      // The rich-text view owns its DOM and reverts class or markup changes, so the quote is painted
      // with the CSS Custom Highlight API instead. The block outline is the fallback without that API.
      const ranges = hasExcerpt ? quoteRanges(match, excerpt) : [];
      const exactHighlight = paintHighlight(citationHighlightName, ranges);
      if (!exactHighlight) { highlighted = match; match.classList.add("is-citation-source"); }
      setUnhighlightedCitation(hasExcerpt && !exactHighlight ? visibleFocus : null);
      const anchor = ranges[0]?.startContainer.parentElement ?? match;
      anchor.scrollIntoView?.({ block: "center", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      return true;
    };
    const clear = () => { clearHighlight(citationHighlightName); highlighted?.classList.remove("is-citation-source"); };
    if (reveal()) return clear;
    const observer = new MutationObserver(() => {
      if (reveal()) { observer.disconnect(); window.clearTimeout(timeout); }
    });
    observer.observe(root, { childList: true, subtree: true });
    const timeout = window.setTimeout(() => {
      observer.disconnect();
      if (hasExcerpt) setUnhighlightedCitation(visibleFocus);
    }, 15_000);
    return () => { observer.disconnect(); window.clearTimeout(timeout); clear(); };
    // A new citation request (even for the same passage) has a new identity and highlights again.
  }, [visibleFocus]);

  if (!activeVersion) return null;

  return <div ref={readerRef} className="knowledge-reader-page" onKeyDown={event => {
    if (event.key !== "Escape" || (event.target instanceof Element && event.target.closest("dialog[open]"))) return;
    if (informationOverlays && !informationHidden) { event.stopPropagation(); toggleInformation(true); }
    else if (aiOpen) { event.stopPropagation(); closeAi(); }
  }}>
    <button type="button" className="knowledge-reader-back" onClick={onBack}>
      <Icon name="arrow" size={12} />{backLabel}
    </button>
    {versionError && <div className="island-note" role="status">Couldn’t load versions. <button type="button" className="island-link-button" onClick={onRetryVersions}>Try again</button></div>}
    {earlier && <div className="island-note is-warning knowledge-reader-expired" role="note">
      <span>Earlier version · <button type="button" className="island-link-button" disabled={versionBusy}
        onClick={() => metadata.currentPublishedVersionId && onVersionChange?.(metadata.currentPublishedVersionId)}>View current version</button></span>
    </div>}
    {activeVersion.status === "EXPIRED" && <div className="island-note is-warning knowledge-reader-expired" role="note">
      <Icon name="warning" size={16} />
      <span><strong>This version has expired.</strong> {hasEffectiveVersion ? "Choose the current version." : ""}</span>
    </div>}

    <div className={`knowledge-reader-layout${informationHidden || informationOverlays ? " is-information-out-of-flow" : ""}${informationOverlays ? " is-information-overlay" : ""}${aiOpen ? " is-ai-open" : ""}`}>
      <aside id={informationId} hidden={informationHidden} className="island knowledge-reader-information" aria-labelledby={`${informationId}-title`}>
        <div className="knowledge-reader-section-title">
          <Icon name="document" size={14} />
          <h2 id={`${informationId}-title`}>Document information</h2>
          <button type="button" className="island-icon-button knowledge-reader-collapse" aria-expanded="true" aria-controls={informationId}
            aria-label="Hide document information" data-tooltip="Hide document information" onClick={() => toggleInformation(true)}><Icon name="sidebar" size={14} /></button>
        </div>
        <dl>
          {metadata.type && <div><dt>Type</dt><dd>{knowledgeTypeLabel(metadata.type)}</dd></div>}
          <div><dt>Version</dt><dd>{activeVersion.label || "Not recorded"}</dd></div>
          <div><dt>Status</dt><dd><span className={`island-chip knowledge-reader-status is-${activeVersion.status === "PUBLISHED" ? "effective" : activeVersion.status.toLowerCase()}`}>
            {statusLabel(activeVersion)}</span></dd></div>
          {metadata.sensitiveLabel && <div><dt>Classification</dt><dd><span className="island-chip tone-warning">{metadata.sensitiveLabel}</span></dd></div>}
          {metadata.expirationDate && <div><dt>Expiration Date</dt>{activeVersion.status === "EXPIRING"
            // Decision 0032: amber with the days left at 30 days or less.
            ? <dd className="knowledge-reader-expiring">{dateLabel(metadata.expirationDate)}<small>{activeVersion.expiresInDays === 0
              ? "Expires today" : `Expires in ${activeVersion.expiresInDays} ${activeVersion.expiresInDays === 1 ? "day" : "days"}`}</small></dd>
            : <dd>{dateLabel(metadata.expirationDate)}</dd>}</div>}
          {metadata.readers && <div><dt>Readers</dt><dd>{metadata.readers}</dd></div>}
          <div><dt>Owner department</dt><dd>{metadata.ownerDepartment}</dd></div>
          {(metadata.showProvenance || metadata.originalAuthorDisplayName !== undefined) && (
            <div><dt>Original author</dt><dd>{metadata.originalAuthorDisplayName ?? "—"}</dd></div>
          )}
          {metadata.contributors && metadata.contributors.length > 0 && (
            <div><dt>Updated by</dt><dd>{metadata.contributors.map((entry) => entry.displayName ?? "—").join(", ")}</dd></div>
          )}
          {metadata.publishedDate && <div><dt>Published</dt><dd>{dateLabel(metadata.publishedDate)}</dd></div>}
        </dl>
        {!earlier && metadata.activeEditor && (
          <p className="island-note" role="status">
            Currently being edited by {metadata.activeEditor.isSelf ? "you" : (metadata.activeEditor.displayName ?? "a teammate")}.
          </p>
        )}
        {metadata.summary && <section className="knowledge-reader-summary" aria-labelledby="document-summary-title">
          <div className="knowledge-reader-summary-header">
            <h3 id="document-summary-title">Summary</h3>
            {onEditSummary && <button type="button" className="island-link-button" onClick={onEditSummary}>Edit summary</button>}
          </div>
          <p>{metadata.summary}</p>
        </section>}
        {!metadata.summary && onEditSummary && <div className="knowledge-reader-summary-action">
          <button type="button" className="island-link-button" onClick={onEditSummary}>Edit summary</button>
        </div>}
        {informationActions && <div className="knowledge-reader-graph-actions">{informationActions}</div>}
      </aside>

      <article className="island knowledge-reader-surface" aria-label={`${metadata.title}, version ${activeVersion.label}`}>
        <header className="knowledge-reader-surface-bar">
          <div className="knowledge-reader-heading">
            <Icon name="document" size={16} />
            {formatTag ? <div className="workspace-item-heading-copy"><h1>{metadata.title}</h1>
              <span className="workspace-format-tag">{formatTag}</span></div> : <h1>{metadata.title}</h1>}
          </div>
          <div className="knowledge-reader-toolbar">
            {informationHidden && <button type="button" className="island-icon-button knowledge-reader-expand" aria-expanded="false" aria-controls={informationId}
              aria-label="Show document information" data-tooltip="Show document information" onClick={() => toggleInformation(false)}><Icon name="sidebar" size={14} /></button>}
            {canChooseVersion ? <label className="knowledge-reader-title-version"><span className="sr-only">Document version</span><select
              value={activeVersion.id} disabled={versionBusy} onChange={event => onVersionChange?.(event.target.value)}>
              {metadata.versions.map(version => <option key={version.id} value={version.id}>
                {version.label || "Not recorded"}
                {version.publishedAt ? ` · ${dateLabel(version.publishedAt)}` : ""}
                {version.authorDisplayName !== undefined ? ` · ${version.authorDisplayName ?? "—"}` : ""}
              </option>)}
            </select></label> : activeVersion.label && <small>v{activeVersion.label}</small>}
            {(surfaceActions || summaryOptions) && <div className="knowledge-reader-surface-actions">
              {summaryOptions && <button ref={aiButton} type="button" className="reader-ai-trigger"
                aria-expanded={aiOpen} aria-controls={aiOpen ? aiId : undefined} aria-keyshortcuts="Control+J"
                data-tooltip="Arden AI (Ctrl J)" onClick={toggleAi}>
                <img src={ardenAiMark} alt="" width={16} height={16} />Arden AI<kbd aria-hidden="true">Ctrl J</kbd>
              </button>}
              {surfaceActions}
            </div>}
          </div>
          {visibleFocus && unhighlightedCitation === visibleFocus && <span role="status" className="island-meta">
            Couldn’t highlight the exact passage.
          </span>}
        </header>
        <div className="knowledge-reader-content">{content}</div>
      </article>

      {summaryOptions && aiOpen && <ReaderAiPanel id={aiId} title={metadata.title} versionLabel={activeVersion.label}
        task={panel} onTask={chooseTask} onClose={closeAi}>
        {panel === "summary" && <ReaderSummaryPanel id={readerAiPanelId(aiId, "summary")}
          labelledBy={readerAiTabId(aiId, "summary")} summary={summary} />}
        {questionMounted && summaryOptions.active && <ReaderQuestionPanel id={readerAiPanelId(aiId, "question")}
          labelledBy={readerAiTabId(aiId, "question")} options={{ ...summaryOptions, visible: panel === "question" }} access={access}
          key={JSON.stringify([summaryOptions.platform, summaryOptions.context])} />}
      </ReaderAiPanel>}
    </div>
  </div>;
}
