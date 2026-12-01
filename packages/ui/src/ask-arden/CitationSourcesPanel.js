import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useMemo, useRef } from "react";
import { Icon } from "../shared/Icon";
const passageKey = (citation) => `${citation.versionId}:${citation.blockId ?? ""}:${citation.page ?? ""}:${citation.excerpt}`;
/**
 * Side panel listing the sources of one answer, like a reference drawer: each cited document with its exact
 * version, scope and quoted passages. It shows only citation data already validated with the answer;
 * Open in document takes the governed reader path, which rechecks access and highlights the passage.
 */
export function CitationSourcesPanel({ id, citations, selected, hideOpenDocument, onOpenDocument, onClose }) {
    const root = useRef(null);
    const documents = useMemo(() => {
        const byVersion = new Map();
        const seen = new Set();
        for (const citation of citations) {
            const key = passageKey(citation);
            if (seen.has(key))
                continue;
            seen.add(key);
            const entry = byVersion.get(citation.versionId)
                ?? { title: citation.title, meta: [citation.version, citation.scope].filter(Boolean).join(" · "), passages: [] };
            entry.passages.push(citation);
            byVersion.set(citation.versionId, entry);
        }
        return [...byVersion.entries()];
    }, [citations]);
    const selectedKey = selected ? passageKey(selected) : null;
    useEffect(() => {
        const target = root.current?.querySelector(selectedKey === null ? ".ask-sources-header h2" : ".ask-source-passage.is-selected");
        target?.scrollIntoView?.({ block: "nearest" });
        target?.focus({ preventScroll: true });
    }, [selectedKey]);
    return _jsxs("aside", { ref: root, id: id, className: "ask-sources-panel", "aria-labelledby": `${id}-title`, onKeyDown: (event) => { if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
        } }, children: [_jsxs("header", { className: "ask-sources-header", children: [_jsx("h2", { id: `${id}-title`, tabIndex: -1, children: "Sources" }), _jsxs("span", { className: "ask-sources-count", children: [documents.length, " ", documents.length === 1 ? "document" : "documents"] }), _jsx("button", { type: "button", className: "island-icon-button", "aria-label": "Close sources", "data-tooltip": "Close sources", onClick: onClose, children: _jsx(Icon, { name: "close", size: 13 }) })] }), _jsx("div", { className: "ask-sources-list", children: documents.map(([versionId, document]) => _jsxs("section", { className: "ask-source-document", "aria-label": document.title, children: [_jsxs("div", { className: "ask-source-document-title", children: [_jsx("span", { className: "ask-source-icon", children: _jsx(Icon, { name: "document", size: 14 }) }), _jsxs("div", { children: [_jsx("strong", { children: document.title }), document.meta && _jsx("small", { children: document.meta })] })] }), document.passages.map((citation) => {
                            const key = passageKey(citation), isSelected = key === selectedKey;
                            return _jsxs("article", { tabIndex: -1, className: `ask-source-passage${isSelected ? " is-selected" : ""}`, "aria-current": isSelected ? "true" : undefined, "aria-label": citation.page ? `Passage on page ${citation.page}` : "Cited passage", children: [citation.page && _jsxs("small", { children: ["Page ", citation.page] }), _jsx("q", { children: citation.excerpt }), !hideOpenDocument && _jsxs("button", { type: "button", className: "ask-source-open", disabled: !onOpenDocument, "aria-label": `Open ${citation.title} at this passage`, onClick: () => onOpenDocument?.(citation), children: ["Open in document ", _jsx(Icon, { name: "open-external", size: 11 })] })] }, key);
                        })] }, versionId)) })] });
}
