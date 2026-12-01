import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { documentRelationshipTypes, } from "@arden/domain";
import { Icon } from "../shared/Icon";
import { hasActiveFacetFilters } from "./query-state";
const TYPE_OPTIONS = [
    { code: "POLICY_AND_STANDARD", label: "Policy & Standard" },
    { code: "PROCEDURE", label: "Procedure" },
    { code: "GUIDE", label: "Guide" },
    { code: "REFERENCE", label: "Reference" },
    { code: "LESSONS_LEARNED", label: "Lessons Learned" },
    { code: "UNCATEGORIZED", label: "Uncategorized" },
];
const SCOPE_OPTIONS = [
    { value: "ORGANIZATION", label: "Whole organization" },
    { value: "DEPARTMENT", label: "Department" },
    { value: "SELECTED_MEMBERS", label: "Selected members" },
    { value: "LEGACY_AUDIENCE", label: "Other readers" },
];
const RELATIONSHIP_LABELS = {
    REFERENCES: "References",
    RELATED: "Related",
    SUPERSEDES: "Supersedes",
};
/**
 * Filter, view-mode, cross-link, and Monitor Mode seam controls for `/graph`.
 * Filter chip toggles use 0ms transition (SPEC-knowledge-graph.md §6.2).
 */
export function GraphFilterBar({ state, displayMode, departments, collections, capabilities, matchedCount, totalCount, partialCounts, onChange, onDisplayModeChange, onClearFilters, onRefresh, busy = false, searchInputRef, }) {
    const hasFilters = hasActiveFacetFilters(state) || state.isolateMatching;
    const toggleRelationshipType = (relType) => {
        const exists = state.relationshipTypes.includes(relType);
        const next = exists
            ? state.relationshipTypes.filter((item) => item !== relType)
            : [...state.relationshipTypes, relType];
        onChange({ relationshipTypes: next });
    };
    return (_jsxs("section", { className: "graph-filter-bar", "aria-label": "Graph filters and display options", children: [_jsxs("div", { className: "graph-filter-row", children: [_jsxs("div", { className: "island-seg graph-seg", role: "group", "aria-label": "Graph hierarchy view", children: [_jsx("button", { type: "button", className: "graph-instant-toggle", "aria-pressed": state.view === "accountability", onClick: () => onChange({ view: "accountability" }), children: "Accountability" }), _jsx("button", { type: "button", className: "graph-instant-toggle", "aria-pressed": state.view === "collections", onClick: () => onChange({ view: "collections" }), children: "Collections" })] }), _jsxs("label", { className: "graph-search-field", children: [_jsx(Icon, { name: "search", size: 14 }), _jsx("input", { ref: searchInputRef, type: "search", "aria-label": "Filter graph", placeholder: "Filter documents\u2026", maxLength: 120, value: state.q, onChange: (event) => onChange({ q: event.target.value.slice(0, 120) }) })] }), _jsx("div", { className: "graph-filter-spacer" }), _jsxs("div", { className: "island-seg graph-seg", role: "group", "aria-label": "Graph display mode", children: [_jsx("button", { type: "button", className: "graph-instant-toggle", "aria-pressed": displayMode === "canvas", onClick: () => onDisplayModeChange("canvas"), children: "Canvas" }), _jsx("button", { type: "button", className: "graph-instant-toggle", "aria-pressed": displayMode === "outline", onClick: () => onDisplayModeChange("outline"), children: "Outline" })] }), _jsx("button", { type: "button", className: "island-icon-button graph-refresh-btn", "aria-label": "Refresh graph", "data-tooltip": "Refresh graph", disabled: busy, onClick: onRefresh, children: _jsx(Icon, { name: "refresh", size: 15 }) })] }), _jsxs("div", { className: "graph-filter-row graph-facets-row", children: [_jsxs("select", { className: "graph-select", "aria-label": "Owner department", value: state.ownerDepartmentId, onChange: (event) => onChange({ ownerDepartmentId: event.target.value }), children: [_jsx("option", { value: "", children: "All departments" }), departments.map((dept) => (_jsx("option", { value: dept.id, children: dept.name }, dept.id)))] }), _jsxs("select", { className: "graph-select", "aria-label": "Document type", value: state.typeCode, onChange: (event) => onChange({ typeCode: event.target.value }), children: [_jsx("option", { value: "", children: "All types" }), TYPE_OPTIONS.map((item) => (_jsx("option", { value: item.code, children: item.label }, item.code)))] }), _jsxs("select", { className: "graph-select", "aria-label": "Collection", value: state.collectionId, onChange: (event) => onChange({ collectionId: event.target.value }), children: [_jsx("option", { value: "", children: "All collections" }), _jsx("option", { value: "UNASSIGNED", children: "Unassigned" }), collections.map((col) => (_jsx("option", { value: col.id, children: col.name }, col.id)))] }), _jsxs("select", { className: "graph-select", "aria-label": "Reader scope", value: state.readerScope, onChange: (event) => onChange({ readerScope: event.target.value }), children: [_jsx("option", { value: "", children: "All scopes" }), SCOPE_OPTIONS.map((item) => (_jsx("option", { value: item.value, children: item.label }, item.value)))] }), _jsxs("select", { className: "graph-select", "aria-label": "Validity", value: state.validity, onChange: (event) => {
                            const validity = event.target.value;
                            onChange({
                                validity,
                                ...(validity === "EXPIRED" ? { includeExpired: true } : {}),
                            });
                        }, children: [_jsx("option", { value: "", children: "All validity" }), _jsx("option", { value: "CURRENT", children: "Current" }), _jsx("option", { value: "EXPIRING_SOON", children: "Expiring soon" }), state.monitor && capabilities.canIncludeExpired && (_jsx("option", { value: "EXPIRED", children: "Expired" }))] }), _jsxs("button", { type: "button", className: `graph-chip-toggle graph-instant-toggle${state.isolateMatching ? " is-active" : ""}`, "aria-pressed": state.isolateMatching, onClick: () => onChange({ isolateMatching: !state.isolateMatching }), children: [_jsx(Icon, { name: "filter", size: 13 }), "Isolate matching"] }), _jsxs("button", { type: "button", className: `graph-chip-toggle graph-instant-toggle${state.includeLinks ? " is-active" : ""}`, "aria-pressed": state.includeLinks, onClick: () => onChange({ includeLinks: !state.includeLinks }), children: [_jsx(Icon, { name: "branch", size: 13 }), "Cross-links"] }), state.includeLinks && (_jsx("div", { className: "graph-rel-types", role: "group", "aria-label": "Relationship types", children: documentRelationshipTypes.map((relType) => (_jsxs("label", { className: "graph-rel-checkbox", children: [_jsx("input", { type: "checkbox", checked: state.relationshipTypes.includes(relType), onChange: () => toggleRelationshipType(relType) }), _jsx("span", { children: RELATIONSHIP_LABELS[relType] })] }, relType))) })), capabilities.canUseMonitorMode && (_jsxs("div", { className: "graph-monitor-seam", role: "group", "aria-label": "Governance Monitor Mode", children: [_jsxs("button", { type: "button", className: `graph-chip-toggle graph-instant-toggle${state.monitor ? " is-active" : ""}`, "aria-pressed": state.monitor, onClick: () => onChange({
                                    monitor: !state.monitor,
                                    ...(!state.monitor ? {} : {
                                        onlyOpenCases: false,
                                        onlyUnassignedOrg: false,
                                        includeExpired: false,
                                        ...(state.validity === "EXPIRED" ? { validity: "" } : {}),
                                    }),
                                }), children: [_jsx(Icon, { name: "shield", size: 13 }), "Monitor"] }), state.monitor && (_jsxs(_Fragment, { children: [_jsx("button", { type: "button", className: `graph-chip-toggle graph-instant-toggle${state.validity === "EXPIRING_SOON" ? " is-active" : ""}`, "aria-pressed": state.validity === "EXPIRING_SOON", onClick: () => onChange({ validity: state.validity === "EXPIRING_SOON" ? "" : "EXPIRING_SOON" }), children: "Expiring \u2264 30d" }), _jsx("button", { type: "button", className: `graph-chip-toggle graph-instant-toggle${state.onlyOpenCases ? " is-active" : ""}`, "aria-pressed": state.onlyOpenCases, onClick: () => onChange({ onlyOpenCases: !state.onlyOpenCases }), children: "Open cases" }), _jsx("button", { type: "button", className: `graph-chip-toggle graph-instant-toggle${state.onlyUnassignedOrg ? " is-active" : ""}`, "aria-pressed": state.onlyUnassignedOrg, onClick: () => onChange({ onlyUnassignedOrg: !state.onlyUnassignedOrg }), children: "No collection" }), capabilities.canIncludeExpired && (_jsx("button", { type: "button", className: `graph-chip-toggle graph-instant-toggle${state.includeExpired ? " is-active" : ""}`, "aria-pressed": state.includeExpired, onClick: () => onChange({
                                            includeExpired: !state.includeExpired,
                                            ...(state.includeExpired && state.validity === "EXPIRED" ? { validity: "" } : {}),
                                        }), children: "Include Expired" }))] }))] })), hasFilters && (_jsx("button", { type: "button", className: "km-text-button graph-clear-btn", onClick: onClearFilters, children: "Clear filters" })), _jsxs("span", { className: "graph-count-summary", role: "status", "aria-live": "polite", children: [matchedCount === totalCount
                                ? `${totalCount} ${totalCount === 1 ? "document" : "documents"}`
                                : `${matchedCount} of ${totalCount} matching`, partialCounts ? " · Partial branch counts while filtered" : ""] })] })] }));
}
