import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useId } from "react";
import { Icon } from "../../shared/Icon";
import { CitedAnswer } from "../CitedAnswer";
import { defaultGovernanceFields, formatCalloutMeta, formatGovernanceFieldLabel, formatReaderScope, formatRelationshipType, formatSurfaceDate, formatValidityBadge, safeGetOwn, } from "./formatters";
function CitationChips({ citationIndexes, citations, onOpenCitation, }) {
    if (!citationIndexes || citationIndexes.length === 0)
        return null;
    const resolved = citationIndexes
        .map((index) => ({ index, citation: citations[index - 1] }))
        .filter((entry) => Boolean(entry.citation));
    if (resolved.length === 0)
        return null;
    return (_jsx("span", { className: "arden-surface-citations", children: resolved.map(({ index, citation }) => (_jsx("button", { type: "button", className: "ask-citation-chip", "data-tooltip": citation.title, "aria-label": `Source ${index}: ${citation.title}`, onClick: (event) => onOpenCitation?.(citation, event.currentTarget), children: index }, index))) }));
}
function ValidityBadge({ doc, }) {
    const badge = formatValidityBadge(doc.validityStatus, doc.daysUntilExpiry);
    return (_jsxs("span", { className: `arden-surface-badge tone-${badge.tone}`, "data-tooltip": badge.detail ? `${badge.label} (${badge.detail})` : badge.label, children: [_jsx(Icon, { name: badge.icon, size: 12 }), _jsx("span", { children: badge.label })] }));
}
export function ProseBlock({ node, ctx, }) {
    return (_jsx("div", { className: "arden-surface-prose", children: _jsx(CitedAnswer, { body: node.markdown, citations: ctx.citations, onOpen: ctx.onOpenCitation }) }));
}
export function DocumentItemBlock({ node, ctx, }) {
    const doc = safeGetOwn(ctx.hydratedDocuments, node.publishedVersionId);
    if (!doc) {
        return (_jsxs("div", { className: "arden-surface-doc is-unavailable", role: "status", children: [_jsx(Icon, { name: "document", size: 15 }), _jsx("span", { children: "Document details unavailable." })] }));
    }
    return (_jsxs("div", { className: "arden-surface-doc", children: [_jsxs("div", { className: "arden-surface-doc-facts", children: [_jsxs("div", { className: "arden-surface-doc-head", children: [_jsx("span", { className: "arden-surface-doc-icon", children: _jsx(Icon, { name: "document", size: 15 }) }), _jsx("strong", { className: "arden-surface-doc-title", children: doc.title }), _jsx(ValidityBadge, { doc: doc })] }), _jsxs("div", { className: "arden-surface-doc-meta", children: [_jsx("span", { className: "arden-surface-meta-pill", children: doc.ownerDepartmentName }), _jsx("span", { className: "arden-surface-meta-pill", children: doc.type ?? "Uncategorized" }), _jsx("span", { className: "arden-surface-meta-pill is-numeric", "aria-label": `Version ${doc.version}`, children: doc.version }), _jsx("span", { className: "arden-surface-meta-pill", children: formatReaderScope(doc.readerScope) })] })] }), node.highlightNote && (_jsxs("aside", { className: "arden-surface-ai-note", "aria-label": "AI note", "data-ai-quarantine": "true", children: [_jsx("span", { className: "arden-surface-ai-note-label", children: "Note" }), _jsx("p", { className: "arden-surface-ai-note-text", children: node.highlightNote })] }))] }));
}
function renderGovernanceFieldValue(field, doc) {
    switch (field) {
        case "ownerDepartment":
            return doc.ownerDepartmentName;
        case "authorDisplayName":
            return doc.authorDisplayName ?? "—";
        case "type":
            return doc.type ?? "Uncategorized";
        case "version":
            return doc.version;
        case "publishedAt":
            return formatSurfaceDate(doc.publishedAt);
        case "validUntil":
            return formatSurfaceDate(doc.validUntil);
        case "validityStatus":
            return _jsx(ValidityBadge, { doc: doc });
        case "readerScope":
            return formatReaderScope(doc.readerScope);
        case "collectionName":
            return doc.collectionName ?? "Unassigned";
        case "openMaintenanceCaseCount":
            if (doc.openMaintenanceCaseCount === null)
                return null;
            return String(doc.openMaintenanceCaseCount);
        default: {
            const exhaustive = field;
            return exhaustive;
        }
    }
}
export function GovernanceKvBlock({ node, ctx, }) {
    const doc = safeGetOwn(ctx.hydratedDocuments, node.publishedVersionId);
    if (!doc) {
        return (_jsx("div", { className: "arden-surface-kv-unavailable", role: "status", children: "Governance details unavailable." }));
    }
    const fields = node.fields && node.fields.length > 0 ? node.fields : defaultGovernanceFields;
    const rows = [];
    for (const field of fields) {
        const value = renderGovernanceFieldValue(field, doc);
        if (value === null)
            continue;
        rows.push({ key: field, label: formatGovernanceFieldLabel(field), value });
    }
    if (rows.length === 0)
        return null;
    return (_jsx("dl", { className: "arden-surface-kv", children: rows.map((row) => (_jsxs("div", { className: "arden-surface-kv-row", "data-field": row.key, children: [_jsx("dt", { children: row.label }), _jsx("dd", { children: row.value })] }, row.key))) }));
}
export function ComparisonTableBlock({ node, ctx, }) {
    const captionId = useId();
    return (_jsx("div", { className: "arden-surface-table-frame", tabIndex: 0, role: "region", "aria-labelledby": node.caption ? captionId : undefined, "aria-label": node.caption ? undefined : "Comparison table", children: _jsxs("table", { className: "arden-surface-table", children: [node.caption && _jsx("caption", { id: captionId, children: node.caption }), _jsx("thead", { children: _jsx("tr", { children: node.columns.map((column, colIdx) => (_jsx("th", { scope: "col", children: column }, colIdx))) }) }), _jsx("tbody", { children: node.rows.map((row, rowIdx) => (_jsx("tr", { children: row.cells.map((cell, cellIdx) => (_jsxs("td", { children: [_jsx("span", { className: "arden-surface-cell-text", children: cell.text }), _jsx(CitationChips, { citationIndexes: cell.citationIndexes, citations: ctx.citations, onOpenCitation: ctx.onOpenCitation })] }, cellIdx))) }, rowIdx))) })] }) }));
}
export function CalloutBlock({ node, ctx, }) {
    const meta = formatCalloutMeta(node.tone);
    return (_jsxs("aside", { className: "arden-surface-callout", "data-tone": node.tone, "aria-label": `${meta.badge}: ${node.title}`, children: [_jsxs("div", { className: "arden-surface-callout-head", children: [_jsxs("span", { className: "arden-surface-callout-badge", children: [_jsx(Icon, { name: meta.icon, size: 13 }), _jsx("span", { children: meta.badge })] }), _jsx("strong", { className: "arden-surface-callout-title", children: node.title })] }), _jsxs("p", { className: "arden-surface-callout-body", children: [_jsx("span", { children: node.body }), _jsx(CitationChips, { citationIndexes: node.citationIndexes, citations: ctx.citations, onOpenCitation: ctx.onOpenCitation })] })] }));
}
export function MetricStripBlock({ nodeId, node, ctx, }) {
    const rawTiles = safeGetOwn(ctx.turnHydration?.metrics, nodeId);
    if (!Array.isArray(rawTiles) || rawTiles.length === 0)
        return null;
    const allowedKeys = new Set(node.metricKeys);
    const tiles = rawTiles.filter((tile) => allowedKeys.has(tile.key));
    if (tiles.length === 0)
        return null;
    return (_jsx("div", { className: "arden-surface-metrics", role: "list", "aria-label": "Document summary metrics", children: tiles.map((tile) => (_jsxs("div", { role: "listitem", className: "arden-surface-metric-tile", "data-tone": tile.tone, "data-metric-key": tile.key, children: [_jsx("span", { className: "arden-surface-metric-value", children: tile.value }), _jsx("span", { className: "arden-surface-metric-label", children: tile.label })] }, tile.key))) }));
}
export function LineageTreeBlock({ nodeId, node, ctx, }) {
    const preview = safeGetOwn(ctx.turnHydration?.lineages, nodeId);
    const rootDoc = safeGetOwn(ctx.hydratedDocuments, node.rootPublishedVersionId);
    const edges = preview?.edges ?? [];
    return (_jsxs("div", { className: "arden-surface-lineage", children: [_jsxs("div", { className: "arden-surface-lineage-root", children: [_jsx(Icon, { name: "branch", size: 14 }), _jsx("strong", { children: rootDoc?.title ?? "Document relationships" })] }), edges.length === 0 ? (_jsx("p", { className: "arden-surface-lineage-empty", children: "No direct document relationships visible" })) : (_jsx("ul", { className: "arden-surface-lineage-list", children: edges.map((edge) => (_jsxs("li", { className: "arden-surface-lineage-edge", "data-direction": edge.direction, children: [_jsxs("span", { className: "arden-surface-lineage-direction", children: [_jsx(Icon, { name: "arrow", size: 11 }), _jsx("span", { children: edge.direction === "OUTGOING" ? "Outgoing" : "Incoming" })] }), _jsx("span", { className: "arden-surface-lineage-rel", children: formatRelationshipType(edge.relationshipType) }), _jsx("span", { className: "arden-surface-lineage-peer", children: edge.peerTitle }), _jsx("span", { className: "arden-surface-meta-pill", children: edge.peerType ?? "Uncategorized" })] }, edge.relationshipId))) }))] }));
}
