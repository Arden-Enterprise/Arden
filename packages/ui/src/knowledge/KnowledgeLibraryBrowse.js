import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useRef, useState } from "react";
import { knowledgeTypes, validityStatus } from "@arden/domain";
import { Icon } from "../shared/Icon";
import { IslandCell, IslandRow, IslandTable } from "../shared/IslandTable";
import { IslandPagination, pageCountFor } from "../shared/IslandPagination";
import { libraryDateLabel } from "./libraryDisplay";
export const emptyLibraryFilters = () => ({ type: "", ownerId: "", collectionId: "" });
export function visibleHandbooks(items, catalog, selectedId = "") {
    if (!catalog)
        return [];
    const publicationIds = new Set(items.map(item => item.id));
    return catalog.collections.filter(item => item.status === "ACTIVE"
        && (item.id === selectedId || item.documentIds.some(id => publicationIds.has(id))));
}
export function filterLibrary(items, catalog, query, filters) {
    const terms = query.trim().toLocaleLowerCase();
    const collection = filters.collectionId ? catalog?.collections.find(item => item.id === filters.collectionId) : null;
    const assigned = filters.collectionId === "unassigned"
        ? new Set(catalog?.collections.filter(item => item.status === "ACTIVE").flatMap(item => item.documentIds))
        : null;
    return items.filter(item => (!filters.type || item.management?.type === filters.type)
        && (!filters.ownerId || item.responsibleDepartmentId === filters.ownerId)
        && (!filters.collectionId || (assigned ? Boolean(catalog) && !assigned.has(item.id)
            : collection?.status === "ACTIVE" && collection.documentIds.includes(item.id)))
        && (!terms || [item.title, item.management?.type,
            item.responsibleDepartmentName].some(value => value?.toLocaleLowerCase().includes(terms))))
        .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt) || a.id.localeCompare(b.id));
}
/** Validity words shared by My Documents, Administration and the reader. */
export function validityLabel({ status, daysLeft }) {
    if (status === "Expiring soon")
        return daysLeft === 0 ? "Expires today" : `Expires in ${daysLeft} ${daysLeft === 1 ? "day" : "days"}`;
    return status;
}
export const todayIso = () => new Date().toLocaleDateString("en-CA");
/** Decision 0032: readers see only a small amber clock for a document expiring in 30 days or less. */
export function expiringLabel(item, today = todayIso()) {
    const validity = validityStatus(item.management, today);
    if (validity.status !== "Expiring soon" || !item.management?.expirationDate)
        return null;
    return `${validityLabel(validity)} · ${libraryDateLabel(`${item.management.expirationDate}T00:00:00`)}`;
}
function ClockIcon() {
    return _jsxs("svg", { className: "arden-icon", width: 14, height: 14, viewBox: "0 0 24 24", "aria-hidden": "true", focusable: "false", fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinecap: "round", children: [_jsx("circle", { cx: "12", cy: "12", r: "9" }), _jsx("path", { d: "M12 7v5l3 2" })] });
}
export const defaultRegisterSort = { key: "updated", direction: "descending" };
const sortColumns = [
    { key: "title", label: "DOCUMENT" }, { key: "type", label: "TYPE" }, { key: "owner", label: "OWNER" },
    { key: "author", label: "AUTHOR" }, { key: "updated", label: "UPDATED" }
];
export function sortRegister(items, sort) {
    const text = (item) => ({ title: item.title, type: item.management?.type ?? "",
        owner: item.responsibleDepartmentName ?? "", author: item.authorName ?? "", updated: "" })[sort.key];
    const sign = sort.direction === "ascending" ? 1 : -1;
    return [...items].sort((a, b) => {
        const order = sort.key === "updated" ? Date.parse(a.publishedAt) - Date.parse(b.publishedAt)
            // Missing values ("—") stay last in either direction.
            : !text(a) !== !text(b) ? (text(a) ? -1 : 1) * sign : text(a).localeCompare(text(b), undefined, { sensitivity: "base" });
        return order * sign || a.id.localeCompare(b.id);
    });
}
/** Larger registers are paged. */
const pagedFrom = 10;
/** Who may read a publication, for the register's meta line (all Target Reader modes and legacy rows). */
export function readersLabel(mode) {
    if (mode === "ORGANIZATION")
        return "Whole organization";
    if (mode === "DEPARTMENT")
        return "Department readers";
    if (mode === "SELECTED_MEMBERS")
        return "Selected readers";
    return "Readers not recorded";
}
export function DocumentRegister({ items, onOpen, onViewInGraph, showReaders = false, showRelease = false, resetKey = "", label = "All documents" }) {
    const [sort, setSort] = useState(defaultRegisterSort);
    const [pageSize, setPageSize] = useState(20);
    const [position, setPosition] = useState({ resetKey, page: 1 });
    const sorted = sortRegister(items, sort);
    const paged = items.length > pagedFrom;
    // A background refresh can shrink the list, so the remembered page is clamped rather than trusted.
    const page = paged && position.resetKey === resetKey ? Math.min(position.page, pageCountFor(items.length, pageSize)) : 1;
    const visible = paged ? sorted.slice((page - 1) * pageSize, page * pageSize) : sorted;
    const today = todayIso();
    const tableRef = useRef(null);
    const showPage = (next) => {
        setPosition({ resetKey, page: next });
        // Paging from the footer would otherwise leave the reader below the new rows.
        const table = tableRef.current;
        if (table && table.getBoundingClientRect().top < 0)
            table.scrollIntoView({ block: "start" });
    };
    const toggle = (key) => {
        setSort((current) => current.key === key
            ? { key, direction: current.direction === "ascending" ? "descending" : "ascending" }
            : { key, direction: key === "updated" ? "descending" : "ascending" });
        setPosition({ resetKey, page: 1 });
    };
    return _jsxs("div", { ref: tableRef, className: "library-register-frame", children: [_jsx(IslandTable, { label: label, minWidth: 760, className: "library-register", columns: "minmax(260px, 2.6fr) minmax(110px, 1fr) minmax(120px, 1fr) minmax(120px, 1fr) 120px", sort: { index: sortColumns.findIndex((column) => column.key === sort.key), direction: sort.direction }, headers: sortColumns.map((column) => _jsxs("button", { type: "button", className: "library-sort", onClick: () => toggle(column.key), "aria-label": `Sort by ${column.label.toLowerCase()}`, children: [column.label, sort.key === column.key
                            && _jsx(Icon, { name: sort.direction === "ascending" ? "arrow-up" : "arrow-down", size: 11 })] })), children: visible.map(item => {
                    const expiring = expiringLabel(item, today);
                    const release = showRelease ? item.management?.releaseKind : undefined;
                    const openButton = _jsxs("button", { className: "island-row-name library-row-name", type: "button", "data-publication-id": item.id, "aria-label": `Read ${item.title}`, "data-tooltip": item.title, onClick: () => onOpen(item.id), children: [_jsx("span", { className: "library-row-icon", children: _jsx(Icon, { name: "document", size: 17 }) }), _jsxs("span", { className: "library-row-copy", children: [_jsxs("span", { className: "library-row-heading", children: [_jsx("strong", { className: "library-row-title", children: item.title }), expiring && _jsx("span", { className: "library-row-expiring", role: "img", "aria-label": expiring, "data-tooltip": expiring, children: _jsx(ClockIcon, {}) })] }), (showReaders || release) && _jsxs("span", { className: "library-row-meta", children: [showReaders && readersLabel(item.targetReaders?.mode), release && _jsx("span", { className: "km-release", children: release === "UPDATED" ? "Updated" : "New" })] })] })] });
                    return _jsxs(IslandRow, { className: "library-row", children: [_jsx(IslandCell, { className: "island-row-cell is-name", children: onViewInGraph ? (_jsxs("div", { className: "library-row-name-wrap", children: [openButton, _jsx("button", { type: "button", className: "island-icon-button library-row-graph-btn", "aria-label": `View ${item.title} in Graph`, "data-tooltip": "View in Graph", onClick: () => onViewInGraph(item.draftId), children: _jsx(Icon, { name: "graph", size: 14 }) })] })) : openButton }), _jsx(IslandCell, { className: "library-row-secondary", children: item.management?.type ?? "—" }), _jsx(IslandCell, { className: "library-row-secondary", children: item.responsibleDepartmentName ?? "—" }), _jsx(IslandCell, { className: "library-row-secondary library-row-author", children: item.authorName || "—" }), _jsx(IslandCell, { className: "library-row-date", children: libraryDateLabel(item.publishedAt) })] }, item.id);
                }) }), paged && _jsx(IslandPagination, { label: label, noun: "documents", page: page, pageSize: pageSize, total: items.length, onPage: showPage, onPageSize: (size) => { setPageSize(size); setPosition({ resetKey, page: 1 }); } })] });
}
export function KnowledgeLibraryBrowse({ items, catalog = null, catalogError, query, filters, onFilters, onOpen, onViewInGraph, showHandbookFilter = false, showReaders = false, registerLabel, search }) {
    const filtered = filterLibrary(items, catalog, query, filters);
    const owners = [...new Map(items.map(item => [item.responsibleDepartmentId, item.responsibleDepartmentName ?? "Unknown department"])).entries()]
        .sort((a, b) => a[1].localeCompare(b[1]));
    const selectedCollection = catalog?.collections.find(item => item.id === filters.collectionId);
    const handbooks = visibleHandbooks(items, catalog, filters.collectionId);
    const unavailableCollection = Boolean(filters.collectionId && (!catalog || (filters.collectionId !== "unassigned" && selectedCollection?.status !== "ACTIVE")));
    return _jsxs("div", { className: "km-library", children: [catalogError && _jsx("p", { className: "island-note is-warning", role: "status", children: catalogError }), _jsxs("div", { className: "km-register-bar", children: [_jsxs("div", { className: "km-filters", children: [search, _jsxs("label", { children: [_jsx("span", { className: "sr-only", children: "Type" }), _jsxs("select", { value: filters.type, onChange: event => onFilters({ ...filters, type: event.target.value }), children: [_jsx("option", { value: "", children: "All types" }), knowledgeTypes.map(type => _jsx("option", { children: type }, type))] })] }), _jsxs("label", { children: [_jsx("span", { className: "sr-only", children: "Owner department" }), _jsxs("select", { value: filters.ownerId, onChange: event => onFilters({ ...filters, ownerId: event.target.value }), children: [_jsx("option", { value: "", children: "All departments" }), owners.map(([id, name]) => _jsx("option", { value: id, children: name }, id))] })] }), showHandbookFilter && _jsxs("label", { children: [_jsx("span", { className: "sr-only", children: "Handbook" }), _jsxs("select", { value: filters.collectionId, disabled: !catalog, onChange: event => onFilters({ ...filters, collectionId: event.target.value }), children: [_jsx("option", { value: "", children: "All handbooks" }), _jsx("option", { value: "unassigned", children: "Unassigned" }), unavailableCollection && filters.collectionId !== "unassigned" && _jsx("option", { value: filters.collectionId, disabled: true, children: "Unavailable handbook" }), handbooks.map(item => _jsx("option", { value: item.id, children: item.name }, item.id))] })] }), Object.values(filters).some(Boolean) && _jsx("button", { type: "button", className: "km-text-button", onClick: () => onFilters(emptyLibraryFilters()), children: "Clear filters" })] }), !unavailableCollection && _jsxs("span", { className: "island-meta", role: "status", children: [filtered.length, " ", filtered.length === 1 ? "document" : "documents"] })] }), unavailableCollection ? _jsx("p", { role: "status", className: "island-note is-warning", children: "Handbook unavailable. Clear filters to browse documents." })
                : filtered.length ? _jsx(DocumentRegister, { items: filtered, onOpen: onOpen, onViewInGraph: onViewInGraph, showReaders: showReaders, label: registerLabel, resetKey: JSON.stringify([query.trim(), filters]) }) : _jsxs("div", { className: "island island-empty", children: [_jsx("h3", { children: items.length ? "No results" : "No documents available" }), _jsx("p", { children: items.length ? "Try another search or filter." : "Published documents will appear here." })] })] });
}
