import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useId, useState } from "react";
import { pdfFileName, usePdfObjectUrl } from "../knowledge/PdfDocument";
import { PdfReader } from "../knowledge/PdfReader";
import { Icon } from "../shared/Icon";
import { Expand } from "./Expand";
const changeLabel = { added: "+ Added", removed: "− Removed" };
function UnchangedLines({ lines }) {
    const [open, setOpen] = useState(false);
    const panelId = useId();
    return _jsxs(_Fragment, { children: [_jsx("button", { type: "button", className: "maintenance-text-button", "aria-expanded": open, "aria-controls": panelId, onClick: () => setOpen((value) => !value), children: open ? "Hide unchanged lines" : "Show unchanged lines" }), _jsx(Expand, { id: panelId, open: open, children: lines.map((line, index) => _jsx("span", { className: "maintenance-diff-text", children: line }, `${index}-${line}`)) })] });
}
function VersionTag({ label, pair }) {
    const tag = label === pair.reportedLabel ? "Reported" : label === pair.currentLabel ? "Current" : null;
    return tag && _jsx("small", { className: `maintenance-version-tag${tag === "Reported" ? " is-reported" : ""}`, children: tag });
}
function VersionPager({ pair, onVersionPair }) {
    return _jsxs("div", { className: "maintenance-pager", role: "group", "aria-label": "Version pair", children: [_jsx("button", { type: "button", className: "maintenance-pager-step is-previous", "aria-label": "Previous versions", "data-tooltip": "Previous versions", disabled: !pair.canPrevious, onClick: () => onVersionPair?.("previous"), children: _jsx(Icon, { name: "chevron", size: 12 }) }), _jsxs("p", { className: "maintenance-pager-label", children: [pair.earlierLabel, _jsx(VersionTag, { label: pair.earlierLabel, pair: pair }), " to ", pair.laterLabel, _jsx(VersionTag, { label: pair.laterLabel, pair: pair })] }), _jsx("button", { type: "button", className: "maintenance-pager-step", "aria-label": "Next versions", "data-tooltip": "Next versions", disabled: !pair.canNext, onClick: () => onVersionPair?.("next"), children: _jsx(Icon, { name: "chevron", size: 12 }) }), _jsx("button", { type: "button", className: "maintenance-text-button maintenance-pager-current", disabled: !pair.canCompareCurrent, onClick: () => onVersionPair?.("current"), children: "Compare with current" })] });
}
function DiffRow({ row, index, onOpenOriginal }) {
    const order = { "--row": Math.min(index, 8) };
    if (row.kind === "added" || row.kind === "removed") {
        const later = row.kind === "added";
        return _jsxs("li", { className: `maintenance-diff-row is-${row.kind}`, style: order, children: [_jsx("span", { className: "maintenance-diff-label", children: changeLabel[row.kind] }), _jsx("span", { className: "maintenance-diff-text", children: row.text }), onOpenOriginal && _jsx("button", { type: "button", className: "maintenance-text-button maintenance-diff-source", "aria-label": `Open ${later ? "later" : "earlier"} version: ${row.text}`, onClick: () => onOpenOriginal(later ? "later" : "earlier"), children: later ? "Later version" : "Earlier version" })] });
    }
    return _jsxs("li", { className: `maintenance-diff-row is-${row.kind}`, style: order, children: [_jsx("span", { className: "maintenance-diff-text", children: row.text }), row.kind === "collapsed" && row.hidden && row.hidden.length > 0 && _jsx(UnchangedLines, { lines: row.hidden })] });
}
function MaintenancePdfOriginal({ base64, label, documentTitle }) {
    const url = usePdfObjectUrl(base64);
    const title = documentTitle ? `${documentTitle} - ${label}` : label;
    const fileName = pdfFileName(title);
    return _jsxs(_Fragment, { children: [_jsxs("div", { className: "maintenance-original-head", children: [_jsx("h4", { children: label }), url && _jsx("a", { className: "maintenance-text-button", href: url, download: fileName, children: "Download PDF" })] }), _jsx("div", { className: "maintenance-original-pdf", children: _jsx(PdfReader, { base64: base64, title: title }, `${label}:${base64.slice(0, 24)}`) })] });
}
export function VersionChanges({ comparison, original = null, documentTitle = null, onOpenOriginal, pair = null, onVersionPair, onOpenReported }) {
    const single = !comparison && !pair && Boolean(onOpenReported);
    if (!comparison && !original && !pair && !single)
        return null;
    const rows = comparison && !comparison.unavailable ? comparison.rows : null;
    return _jsxs("section", { className: "maintenance-card maintenance-version-changes", "aria-labelledby": "version-changes-title", children: [_jsxs("header", { className: "maintenance-card-header", children: [_jsx("h3", { id: "version-changes-title", children: "Version changes" }), comparison && onOpenOriginal && _jsxs("div", { className: "maintenance-card-actions", role: "group", "aria-label": "Original versions", children: [_jsx("button", { type: "button", className: "maintenance-text-button", onClick: () => onOpenOriginal("earlier"), children: "Open earlier original" }), _jsx("button", { type: "button", className: "maintenance-text-button", onClick: () => onOpenOriginal("later"), children: "Open later original" })] }), single && _jsx("div", { className: "maintenance-card-actions", children: _jsx("button", { type: "button", className: "maintenance-text-button", onClick: onOpenReported, children: "Open reported version" }) })] }), single && !original && _jsx("p", { className: "maintenance-card-note", children: "This document has one published version, so there is nothing to compare yet." }), pair && _jsx(VersionPager, { pair: pair, onVersionPair: onVersionPair }), original && _jsx("article", { className: "maintenance-original", "aria-label": `${original.label} original`, children: !original.unavailable && original.mimeType === "application/pdf" && original.pdfBase64
                    ? _jsx(MaintenancePdfOriginal, { base64: original.pdfBase64, label: original.label, documentTitle: documentTitle })
                    : _jsxs(_Fragment, { children: [_jsx("h4", { children: original.label }), _jsx("p", { children: original.unavailable ? "This original is unavailable." : original.text })] }) }), !comparison && pair && _jsxs("p", { className: "maintenance-card-note", role: "status", children: ["Comparing ", pair.earlierLabel, " to ", pair.laterLabel, "\u2026"] }), comparison?.unavailable && _jsx("p", { className: "maintenance-card-note is-warning", children: "Comparison is unavailable. Open the original versions and review them manually." }), rows && _jsxs(_Fragment, { children: [rows.every((row) => row.kind !== "added" && row.kind !== "removed") && _jsx("p", { className: "maintenance-card-note", children: "These versions have the same lines." }), _jsx("ul", { className: "maintenance-diff", children: rows.map((row, index) => _jsx(DiffRow, { row: row, index: index, onOpenOriginal: onOpenOriginal }, `${row.kind}-${index}`)) })] })] });
}
