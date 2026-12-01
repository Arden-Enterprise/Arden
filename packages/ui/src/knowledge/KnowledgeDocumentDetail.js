import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../shared/Icon";
import { clearHighlight, paintHighlight, quoteRanges } from "./citationHighlight";
import { useReaderSummary } from "./useReaderSummary";
import { ReaderSummaryPanel } from "./ReaderSummaryPanel";
import { ReaderQuestionPanel } from "./ReaderQuestionPanel";
import { ardenAiMark, ReaderAiPanel, readerAiPanelId, readerAiTabId } from "./ReaderAiPanel";
import { useReaderAccess } from "./useReaderAccess";
const citationHighlightName = "arden-citation";
const informationCollapsedKey = "arden.reader.informationCollapsed";
const readerInformationInlineMin = 820;
/** Per-viewer preference only; a blocked or empty storage simply starts expanded. */
function readInformationCollapsed() {
    try {
        return window.localStorage.getItem(informationCollapsedKey) === "true";
    }
    catch {
        return false;
    }
}
function writeInformationCollapsed(collapsed) {
    try {
        window.localStorage.setItem(informationCollapsedKey, String(collapsed));
    }
    catch { /* preference is optional */ }
}
function statusLabel(version) {
    if (version.status === "EARLIER")
        return "Earlier version";
    if (version.status === "EXPIRED")
        return "Expired";
    if (version.status === "EXPIRING") {
        const days = version.expiresInDays ?? 0;
        return days === 0 ? "Expires today" : `Expires in ${days} ${days === 1 ? "day" : "days"}`;
    }
    return "Current";
}
function dateLabel(value) {
    const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
    return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, {
        year: "numeric", month: "short", day: "numeric",
    }).format(date);
}
/**
 * The reader gives the PDF the main column and opens information over it when space is tight.
 */
export function KnowledgeDocumentDetail({ metadata, content, surfaceActions, informationActions, focusTarget, backLabel = "Home", onBack, onVersionChange, summaryOptions, versionError, versionBusy, onRetryVersions }) {
    const earlier = metadata.earlier === true;
    if (earlier) {
        summaryOptions = undefined;
        surfaceActions = undefined;
        informationActions = undefined;
        focusTarget = null;
    }
    const [aiOpen, setAiOpen] = useState(false);
    const [panel, setPanel] = useState(null);
    const [questionMounted, setQuestionMounted] = useState(false);
    const access = useReaderAccess(summaryOptions);
    const summary = useReaderSummary(summaryOptions ? { ...summaryOptions, visible: aiOpen && panel === "summary" } : undefined, access);
    const aiId = useId(), aiButton = useRef(null);
    const informationId = useId();
    const readerRef = useRef(null);
    const [compact, setCompact] = useState(false);
    const [informationCollapsed, setInformationCollapsed] = useState(readInformationCollapsed);
    const [informationOverlayOpen, setInformationOverlayOpen] = useState(false);
    const informationOverlays = compact || aiOpen;
    const informationHidden = informationOverlays ? !informationOverlayOpen : informationCollapsed;
    useLayoutEffect(() => {
        const reader = readerRef.current;
        if (!reader)
            return;
        const measure = () => {
            if (reader.clientWidth > 0)
                setCompact(reader.clientWidth < readerInformationInlineMin);
        };
        measure();
        if (typeof ResizeObserver === "undefined")
            return;
        const observer = new ResizeObserver(measure);
        observer.observe(reader);
        return () => observer.disconnect();
    }, []);
    const chooseTask = (task) => {
        if (task === "summary") {
            if (panel === "summary" && summary.state.status !== "closed")
                return;
            setPanel("summary");
            if (summary.state.status === "closed")
                void summary.open();
            return;
        }
        if (panel === "question")
            return;
        setQuestionMounted(true);
        setPanel("question");
    };
    const closeAi = () => {
        summary.close();
        setQuestionMounted(false);
        setPanel(null);
        setAiOpen(false);
        setInformationOverlayOpen(false);
        aiButton.current?.focus();
    };
    const toggleAi = () => {
        if (aiOpen) {
            closeAi();
            return;
        }
        setAiOpen(true);
        setInformationOverlayOpen(false);
    };
    const latestToggleAi = useRef(toggleAi);
    latestToggleAi.current = toggleAi;
    const hasAi = Boolean(summaryOptions);
    useEffect(() => {
        if (!hasAi)
            return;
        const onKey = (event) => {
            if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "j") {
                event.preventDefault();
                latestToggleAi.current();
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [hasAi]);
    const toggleInformation = (collapsed) => {
        if (informationOverlays)
            setInformationOverlayOpen(!collapsed);
        else {
            setInformationCollapsed(collapsed);
            writeInformationCollapsed(collapsed);
        }
        // Keep focus on the control that now toggles the panel back.
        requestAnimationFrame(() => readerRef.current?.querySelector(collapsed ? ".knowledge-reader-expand" : ".knowledge-reader-collapse")?.focus());
    };
    const activeVersion = metadata.versions.find((version) => version.id === metadata.activeVersionId)
        ?? metadata.versions[0];
    const hasEffectiveVersion = metadata.versions.some((version) => version.status === "EFFECTIVE" || version.status === "EXPIRING" || version.status === "PUBLISHED");
    // A selector appears only when there is something to choose; one version is shown as plain text.
    const canChooseVersion = Boolean(onVersionChange) && metadata.versions.length > 1;
    const visibleFocus = focusTarget?.versionId === activeVersion?.id ? focusTarget : null;
    useEffect(() => {
        const root = readerRef.current?.querySelector(".knowledge-reader-content");
        const blockId = visibleFocus?.blockId;
        // PDF block ids never match rendered elements; the PDF reader highlights its own text layer.
        if (!root || !visibleFocus || !blockId)
            return;
        let highlighted = null;
        const reveal = () => {
            const candidates = root.querySelectorAll("[data-id], [data-source-block-id]");
            const match = Array.from(candidates).find((element) => element.dataset.id === blockId || element.dataset.sourceBlockId === blockId);
            if (!match)
                return false;
            // The rich-text view owns its DOM and reverts class or markup changes, so the quote is painted
            // with the CSS Custom Highlight API instead. The block outline is the fallback without that API.
            const ranges = quoteRanges(match, visibleFocus.excerpt);
            if (!paintHighlight(citationHighlightName, ranges)) {
                highlighted = match;
                match.classList.add("is-citation-source");
            }
            const anchor = ranges[0]?.startContainer.parentElement ?? match;
            anchor.scrollIntoView?.({ block: "center", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
            return true;
        };
        const clear = () => { clearHighlight(citationHighlightName); highlighted?.classList.remove("is-citation-source"); };
        if (reveal())
            return clear;
        const observer = new MutationObserver(() => { if (reveal())
            observer.disconnect(); });
        observer.observe(root, { childList: true, subtree: true });
        const timeout = window.setTimeout(() => observer.disconnect(), 15_000);
        return () => { observer.disconnect(); window.clearTimeout(timeout); clear(); };
        // A new citation request (even for the same passage) has a new identity and highlights again.
    }, [visibleFocus]);
    if (!activeVersion)
        return null;
    return _jsxs("div", { ref: readerRef, className: "knowledge-reader-page", onKeyDown: event => {
            if (event.key !== "Escape")
                return;
            if (informationOverlays && !informationHidden) {
                event.stopPropagation();
                toggleInformation(true);
            }
            else if (aiOpen) {
                event.stopPropagation();
                closeAi();
            }
        }, children: [_jsxs("button", { type: "button", className: "knowledge-reader-back", onClick: onBack, children: [_jsx(Icon, { name: "arrow", size: 12 }), backLabel] }), versionError && _jsxs("div", { className: "island-note", role: "status", children: ["Couldn\u2019t load versions. ", _jsx("button", { type: "button", className: "island-link-button", onClick: onRetryVersions, children: "Try again" })] }), earlier && _jsx("div", { className: "island-note is-warning knowledge-reader-expired", role: "note", children: _jsxs("span", { children: ["Earlier version \u00B7 ", _jsx("button", { type: "button", className: "island-link-button", disabled: versionBusy, onClick: () => metadata.currentPublishedVersionId && onVersionChange?.(metadata.currentPublishedVersionId), children: "View current version" })] }) }), activeVersion.status === "EXPIRED" && _jsxs("div", { className: "island-note is-warning knowledge-reader-expired", role: "note", children: [_jsx(Icon, { name: "warning", size: 16 }), _jsxs("span", { children: [_jsx("strong", { children: "This version has expired." }), " ", hasEffectiveVersion ? "Choose the current version." : ""] })] }), visibleFocus && (() => {
                const hasExcerpt = visibleFocus.excerpt.trim().length > 0;
                return _jsxs("div", { className: "knowledge-citation-focus", role: "status", children: [_jsx("span", { className: "knowledge-citation-focus-icon", children: _jsx(Icon, { name: "search", size: 14 }) }), _jsxs("div", { children: [_jsx("strong", { children: hasExcerpt ? "Cited passage" : visibleFocus.page ? `Page ${visibleFocus.page}` : "Focused section" }), hasExcerpt && _jsx("mark", { children: visibleFocus.excerpt })] }), hasExcerpt && visibleFocus.page && _jsxs("small", { children: ["Page ", visibleFocus.page] })] });
            })(), _jsxs("div", { className: `knowledge-reader-layout${informationHidden || informationOverlays ? " is-information-out-of-flow" : ""}${informationOverlays ? " is-information-overlay" : ""}${aiOpen ? " is-ai-open" : ""}`, children: [_jsxs("aside", { id: informationId, hidden: informationHidden, className: "island knowledge-reader-information", "aria-labelledby": `${informationId}-title`, children: [_jsxs("div", { className: "knowledge-reader-section-title", children: [_jsx(Icon, { name: "document", size: 14 }), _jsx("h2", { id: `${informationId}-title`, children: "Document information" }), _jsx("button", { type: "button", className: "island-icon-button knowledge-reader-collapse", "aria-expanded": "true", "aria-controls": informationId, "aria-label": "Hide document information", "data-tooltip": "Hide document information", onClick: () => toggleInformation(true), children: _jsx(Icon, { name: "sidebar", size: 14 }) })] }), _jsxs("dl", { children: [metadata.type && _jsxs("div", { children: [_jsx("dt", { children: "Type" }), _jsx("dd", { children: metadata.type })] }), _jsxs("div", { children: [_jsx("dt", { children: "Version" }), _jsx("dd", { children: activeVersion.label || "Not recorded" })] }), _jsxs("div", { children: [_jsx("dt", { children: "Status" }), _jsx("dd", { children: _jsx("span", { className: `island-chip knowledge-reader-status is-${activeVersion.status === "PUBLISHED" ? "effective" : activeVersion.status.toLowerCase()}`, children: statusLabel(activeVersion) }) })] }), metadata.sensitiveLabel && _jsxs("div", { children: [_jsx("dt", { children: "Classification" }), _jsx("dd", { children: _jsx("span", { className: "island-chip tone-warning", children: metadata.sensitiveLabel }) })] }), metadata.expirationDate && _jsxs("div", { children: [_jsx("dt", { children: "Expiration Date" }), activeVersion.status === "EXPIRING"
                                                // Decision 0032: amber with the days left at 30 days or less.
                                                ? _jsxs("dd", { className: "knowledge-reader-expiring", children: [dateLabel(metadata.expirationDate), _jsx("small", { children: activeVersion.expiresInDays === 0
                                                                ? "Expires today" : `Expires in ${activeVersion.expiresInDays} ${activeVersion.expiresInDays === 1 ? "day" : "days"}` })] })
                                                : _jsx("dd", { children: dateLabel(metadata.expirationDate) })] }), metadata.readers && _jsxs("div", { children: [_jsx("dt", { children: "Readers" }), _jsx("dd", { children: metadata.readers })] }), _jsxs("div", { children: [_jsx("dt", { children: "Owner department" }), _jsx("dd", { children: metadata.ownerDepartment })] }), metadata.publishedDate && _jsxs("div", { children: [_jsx("dt", { children: "Published" }), _jsx("dd", { children: dateLabel(metadata.publishedDate) })] })] }), metadata.summary && _jsxs("section", { className: "knowledge-reader-summary", "aria-labelledby": "document-summary-title", children: [_jsx("h3", { id: "document-summary-title", children: "Summary" }), _jsx("p", { children: metadata.summary })] }), informationActions && _jsx("div", { className: "knowledge-reader-graph-actions", children: informationActions })] }), _jsxs("article", { className: "island knowledge-reader-surface", "aria-label": `${metadata.title}, version ${activeVersion.label}`, children: [_jsxs("header", { className: "knowledge-reader-surface-bar", children: [_jsxs("div", { className: "knowledge-reader-heading", children: [_jsx(Icon, { name: "document", size: 16 }), _jsx("h1", { children: metadata.title })] }), _jsxs("div", { className: "knowledge-reader-toolbar", children: [informationHidden && _jsx("button", { type: "button", className: "island-icon-button knowledge-reader-expand", "aria-expanded": "false", "aria-controls": informationId, "aria-label": "Show document information", "data-tooltip": "Show document information", onClick: () => toggleInformation(false), children: _jsx(Icon, { name: "sidebar", size: 14 }) }), canChooseVersion ? _jsxs("label", { className: "knowledge-reader-title-version", children: [_jsx("span", { className: "sr-only", children: "Document version" }), _jsx("select", { value: activeVersion.id, disabled: versionBusy, onChange: event => onVersionChange?.(event.target.value), children: metadata.versions.map(version => _jsxs("option", { value: version.id, children: [version.label || "Not recorded", version.publishedAt ? ` · ${dateLabel(version.publishedAt)}` : ""] }, version.id)) })] }) : activeVersion.label && _jsxs("small", { children: ["v", activeVersion.label] }), (surfaceActions || summaryOptions) && _jsxs("div", { className: "knowledge-reader-surface-actions", children: [summaryOptions && _jsxs("button", { ref: aiButton, type: "button", className: "reader-ai-trigger", "aria-expanded": aiOpen, "aria-controls": aiOpen ? aiId : undefined, "aria-keyshortcuts": "Control+J", "data-tooltip": "Arden AI (Ctrl J)", onClick: toggleAi, children: [_jsx("img", { src: ardenAiMark, alt: "", width: 16, height: 16 }), "Arden AI", _jsx("kbd", { "aria-hidden": "true", children: "Ctrl J" })] }), surfaceActions] })] })] }), _jsx("div", { className: "knowledge-reader-content", children: content })] }), summaryOptions && aiOpen && _jsxs(ReaderAiPanel, { id: aiId, title: metadata.title, versionLabel: activeVersion.label, task: panel, onTask: chooseTask, onClose: closeAi, children: [panel === "summary" && _jsx(ReaderSummaryPanel, { id: readerAiPanelId(aiId, "summary"), labelledBy: readerAiTabId(aiId, "summary"), summary: summary }), questionMounted && summaryOptions.active && _jsx(ReaderQuestionPanel, { id: readerAiPanelId(aiId, "question"), labelledBy: readerAiTabId(aiId, "question"), options: { ...summaryOptions, visible: panel === "question" }, access: access }, JSON.stringify([summaryOptions.platform, summaryOptions.context]))] })] })] });
}
