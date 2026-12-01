import { jsxs as _jsxs, jsx as _jsx, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useRef, useState } from "react";
import { canPinGraphDocument } from "./context-basket";
import { Icon } from "../shared/Icon";
const SCOPE_LABELS = {
    ORGANIZATION: { icon: "building", label: "Organization" },
    DEPARTMENT: { icon: "people", label: "Department" },
    SELECTED_MEMBERS: { icon: "lock", label: "Selected" },
    LEGACY_AUDIENCE: { icon: "layers", label: "Other readers" },
};
const RELATIONSHIP_LABELS = {
    REFERENCES: "references",
    RELATED: "is related to",
    SUPERSEDES: "supersedes",
};
function iconForKind(kind) {
    switch (kind) {
        case "org":
            return "organization";
        case "department":
            return "building";
        case "type":
            return "layers";
        case "collection":
        case "unassigned":
            return "folder";
        case "shared":
            return "people";
        case "document":
            return "document";
    }
}
function openLabelFor(doc) {
    switch (doc.openTarget) {
        case "MY_CONTRIBUTIONS":
            return "Open in Contributions";
        case "ADMIN_INSPECTION":
            return "Inspect in Admin";
        case "RESPONSIBLE_VIEW":
            return "Responsible view";
        case "READER":
        default:
            return "Open";
    }
}
/**
 * Full WCAG 2.2 AA `role="treegrid"` parity surface for `/graph`.
 * Shares the exact same `OutlineNode[]` tree as `GraphCanvas` with zero animation (`0ms`) on keyboard movement.
 */
export function GraphOutlineView({ rows, edges, selectedNodeId, pinnedDocumentIds, onSelectNode, onToggleBranch, onOpenDocument, onManageLinks, onPinDocument, onPinBranch, onReportIssue, }) {
    const [focusedRowId, setFocusedRowId] = useState(() => selectedNodeId ?? rows[0]?.id ?? null);
    const rowRefs = useRef(new Map());
    const crossLinks = useMemo(() => {
        const names = new Map(rows.map((row) => [row.id, row.label]));
        return edges.flatMap((edge) => {
            const source = names.get(edge.source), target = names.get(edge.target);
            return edge.kind === "relationship" && edge.relationshipType && source && target
                ? [{ id: edge.id, source, target, label: RELATIONSHIP_LABELS[edge.relationshipType] }]
                : [];
        });
    }, [edges, rows]);
    useEffect(() => {
        if (selectedNodeId && rows.some((row) => row.id === selectedNodeId)) {
            setFocusedRowId(selectedNodeId);
        }
        else if (!focusedRowId || !rows.some((row) => row.id === focusedRowId)) {
            setFocusedRowId(rows[0]?.id ?? null);
        }
    }, [rows, selectedNodeId, focusedRowId]);
    const focusRowAt = (index) => {
        const target = rows[index];
        if (!target)
            return;
        setFocusedRowId(target.id);
        onSelectNode(target.id);
        rowRefs.current.get(target.id)?.focus();
    };
    const handleRowKeyDown = (event, row, index) => {
        if (event.key === "Escape") {
            event.preventDefault();
            if (event.target !== event.currentTarget) {
                rowRefs.current.get(row.id)?.focus();
            }
            else {
                onSelectNode(null);
            }
            return;
        }
        // Allow buttons inside cells to handle Enter/Space natively without swallowing them.
        if (event.target !== event.currentTarget)
            return;
        switch (event.key) {
            case "ArrowDown":
                event.preventDefault();
                focusRowAt(Math.min(rows.length - 1, index + 1));
                break;
            case "ArrowUp":
                event.preventDefault();
                focusRowAt(Math.max(0, index - 1));
                break;
            case "Home":
                event.preventDefault();
                focusRowAt(0);
                break;
            case "End":
                event.preventDefault();
                focusRowAt(rows.length - 1);
                break;
            case "ArrowRight":
                event.preventDefault();
                if (row.hasChildren) {
                    if (!row.expanded) {
                        onToggleBranch(row.id, false);
                    }
                    else if (rows[index + 1]?.parentId === row.id) {
                        focusRowAt(index + 1);
                    }
                }
                break;
            case "ArrowLeft":
                event.preventDefault();
                if (row.hasChildren && row.expanded) {
                    onToggleBranch(row.id, true);
                }
                else if (row.parentId) {
                    const parentIndex = rows.findIndex((item) => item.id === row.parentId);
                    if (parentIndex >= 0)
                        focusRowAt(parentIndex);
                }
                break;
            case "Enter":
                event.preventDefault();
                if (row.document) {
                    onOpenDocument(row.document);
                }
                else if (row.hasChildren) {
                    onToggleBranch(row.id, row.expanded);
                }
                break;
            case " ":
                event.preventDefault();
                onSelectNode(row.id);
                break;
            case "p":
            case "P":
                if (row.document && onPinDocument && canPinGraphDocument(row.document)) {
                    event.preventDefault();
                    onPinDocument(row.document);
                }
                else if (!row.document && row.branchKind && row.branchId && onPinBranch && row.documentIds.length > 0) {
                    event.preventDefault();
                    onPinBranch({
                        kind: row.branchKind,
                        id: row.branchId,
                        label: row.label,
                        documentIds: row.documentIds,
                    });
                }
                break;
        }
    };
    const activeId = focusedRowId && rows.some((r) => r.id === focusedRowId)
        ? focusedRowId
        : (rows[0]?.id ?? null);
    return (_jsxs("div", { className: "graph-outline-wrapper island", children: [crossLinks.length > 0 && _jsxs("details", { className: "graph-outline-links", children: [_jsxs("summary", { children: ["Cross-links (", crossLinks.length, ")"] }), _jsx("ul", { children: crossLinks.map(({ id, source, target, label }) => _jsxs("li", { children: [_jsx("strong", { children: source }), " ", label, " ", _jsx("strong", { children: target })] }, id)) })] }), _jsxs("div", { role: "treegrid", "aria-label": "Knowledge Graph outline", "aria-readonly": "true", className: "graph-treegrid", children: [_jsxs("div", { role: "row", className: "graph-treegrid-header", children: [_jsx("div", { role: "columnheader", children: "Name" }), _jsx("div", { role: "columnheader", children: "Type" }), _jsx("div", { role: "columnheader", children: "Scope" }), _jsx("div", { role: "columnheader", children: "Version" }), _jsx("div", { role: "columnheader", children: "Status" }), _jsx("div", { role: "columnheader", children: "Actions" })] }), rows.map((row, index) => {
                        const doc = row.document;
                        const isSelected = selectedNodeId === row.id;
                        const isPinned = doc ? pinnedDocumentIds.has(doc.documentId) : false;
                        const scopeMeta = doc ? SCOPE_LABELS[doc.readerScope] : null;
                        const openCases = doc?.monitorSignals?.openMaintenanceCaseCount ?? null;
                        return (_jsxs("div", { ref: (el) => {
                                if (el)
                                    rowRefs.current.set(row.id, el);
                                else
                                    rowRefs.current.delete(row.id);
                            }, role: "row", "aria-level": row.level, "aria-expanded": row.hasChildren ? row.expanded : undefined, "aria-selected": isSelected, tabIndex: row.id === activeId ? 0 : -1, className: `graph-treegrid-row${isSelected ? " is-selected" : ""}${row.dimmed ? " is-dimmed" : ""}${isPinned ? " is-pinned" : ""}`, onClick: () => {
                                setFocusedRowId(row.id);
                                onSelectNode(row.id);
                            }, onKeyDown: (event) => handleRowKeyDown(event, row, index), children: [_jsxs("div", { role: "gridcell", className: "graph-treegrid-name", style: { paddingLeft: `${(row.level - 1) * 18 + 10}px` }, children: [row.hasChildren ? (_jsx("button", { type: "button", className: "graph-tree-expand-btn", tabIndex: -1, "aria-label": row.expanded ? `Collapse ${row.label}` : `Expand ${row.label}`, onClick: (event) => {
                                                event.stopPropagation();
                                                onToggleBranch(row.id, row.expanded);
                                            }, children: _jsx(Icon, { name: "chevron", size: 11 }) })) : (_jsx("span", { className: "graph-tree-expand-spacer", "aria-hidden": "true" })), _jsx("span", { className: "graph-tree-kind-icon", "aria-hidden": "true", children: _jsx(Icon, { name: iconForKind(row.kind), size: 14 }) }), _jsx("span", { className: "graph-tree-label", "data-tooltip": row.label, children: row.label }), !doc && row.badge && (_jsx("span", { className: "graph-count-pill", children: row.badge })), isPinned && (_jsx("span", { className: "graph-pinned-pill", children: "Pinned" }))] }), _jsx("div", { role: "gridcell", className: "graph-treegrid-cell", children: doc ? (doc.type ?? "Uncategorized") : "—" }), _jsx("div", { role: "gridcell", className: "graph-treegrid-cell", children: scopeMeta ? (_jsxs("span", { className: "graph-scope-inline", children: [_jsx(Icon, { name: scopeMeta.icon, size: 12 }), _jsx("span", { children: scopeMeta.label })] })) : "—" }), _jsx("div", { role: "gridcell", className: "graph-treegrid-cell graph-mono", children: doc ? doc.version : "—" }), _jsx("div", { role: "gridcell", className: "graph-treegrid-cell graph-status-cell", children: doc ? (_jsxs("span", { className: "graph-status-group", children: [doc.validityStatus === "Expired" ? (_jsxs("span", { className: "graph-chip is-danger", children: [_jsx(Icon, { name: "warning", size: 11 }), "Expired"] })) : doc.validityStatus === "Expiring soon" ? (_jsxs("span", { className: "graph-chip is-warning", children: [_jsx(Icon, { name: "calendar", size: 11 }), doc.daysUntilExpiry === 0 ? "Expires today" : `Expires in ${doc.daysUntilExpiry}d`] })) : (_jsxs("span", { className: "graph-chip is-current", children: [_jsx(Icon, { name: "check", size: 11 }), "Current"] })), openCases !== null && openCases > 0 && (_jsxs("span", { className: "graph-chip is-danger", children: [_jsx(Icon, { name: "flag", size: 11 }), openCases, " ", openCases === 1 ? "case" : "cases"] })), doc.monitorSignals?.isUnassignedOrgDoc && (_jsxs("span", { className: "graph-chip is-warning", children: [_jsx(Icon, { name: "folder", size: 11 }), "Unassigned"] }))] })) : "—" }), _jsx("div", { role: "gridcell", className: "graph-treegrid-actions", children: doc ? (_jsxs(_Fragment, { children: [_jsx("button", { type: "button", className: "secondary-button graph-inline-btn", onClick: (event) => {
                                                    event.stopPropagation();
                                                    onOpenDocument(doc);
                                                }, children: openLabelFor(doc) }), doc.canEditRelationships && onManageLinks && (_jsx("button", { type: "button", className: "secondary-button graph-inline-btn", onClick: (event) => {
                                                    event.stopPropagation();
                                                    onManageLinks(doc);
                                                }, children: "Manage links" })), onPinDocument && canPinGraphDocument(doc) && (_jsx("button", { type: "button", className: "secondary-button graph-inline-btn", "aria-pressed": isPinned, onClick: (event) => {
                                                    event.stopPropagation();
                                                    onPinDocument(doc);
                                                }, children: isPinned ? "Unpin" : "Pin" })), onReportIssue && canPinGraphDocument(doc) && (_jsx("button", { type: "button", className: "secondary-button graph-inline-btn", onClick: (event) => {
                                                    event.stopPropagation();
                                                    onReportIssue(doc);
                                                }, children: "Report" }))] })) : row.branchKind && row.branchId && onPinBranch ? (_jsx("button", { type: "button", className: "secondary-button graph-inline-btn", disabled: row.documentIds.length === 0, "data-tooltip": row.documentIds.length === 0 ? "No matching documents in this branch to pin" : "Pin branch to Ask Arden", onClick: (event) => {
                                            event.stopPropagation();
                                            if (row.documentIds.length === 0)
                                                return;
                                            onPinBranch({
                                                kind: row.branchKind,
                                                id: row.branchId,
                                                label: row.label,
                                                documentIds: row.documentIds,
                                            });
                                        }, children: "Pin branch" })) : null })] }, row.id));
                    })] })] }));
}
