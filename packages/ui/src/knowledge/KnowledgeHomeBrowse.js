import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { knowledgeTypes } from "@arden/domain";
import { Icon } from "../shared/Icon";
import { KnowledgeLibraryBrowse, emptyLibraryFilters, visibleHandbooks } from "./KnowledgeLibraryBrowse";
const maxHomeHandbooks = 10;
const typeIcons = {
    "Policy & Standard": "shield", Procedure: "layers", Guide: "knowledge", Reference: "document", "Lessons Learned": "chat",
};
function OrganizationOverview({ items, catalog, catalogError, catalogLoading, onBrowse, onManage }) {
    const handbooks = visibleHandbooks(items, catalog).slice(0, maxHomeHandbooks);
    return _jsxs("div", { className: "km-library", children: [_jsxs("section", { className: "km-browse-types", "aria-labelledby": "km-types", children: [_jsx("header", { className: "km-section-heading", children: _jsx("h2", { id: "km-types", children: "Browse by type" }) }), _jsx("div", { className: "km-types", children: knowledgeTypes.map(type => _jsxs("button", { type: "button", onClick: () => onBrowse({ ...emptyLibraryFilters(), type }), children: [_jsx(Icon, { name: typeIcons[type], size: 20 }), _jsx("strong", { children: type })] }, type)) })] }), _jsxs("section", { "aria-labelledby": "km-handbooks", children: [_jsxs("header", { className: "km-section-heading", children: [_jsx("h2", { id: "km-handbooks", children: "Handbooks" }), catalog?.canManage && _jsxs("button", { className: "km-text-button", type: "button", onClick: onManage, children: ["Manage handbooks ", _jsx(Icon, { name: "sliders", size: 13 })] })] }), catalogError ? _jsx("p", { className: "island-note is-warning", role: "status", children: catalogError })
                        : catalogLoading && !catalog ? _jsx("p", { role: "status", className: "km-empty-inline", children: "Loading handbooks\u2026" })
                            : handbooks.length ? _jsx("div", { className: "km-handbooks", children: handbooks.map(handbook => (_jsxs("button", { className: "km-handbook", type: "button", onClick: () => onBrowse({ ...emptyLibraryFilters(), collectionId: handbook.id }), children: [_jsx("span", { className: "km-handbook-icon", children: _jsx(Icon, { name: handbook.cover === "production" ? "layers" : "book-open", size: 19 }) }), _jsxs("span", { className: "km-handbook-copy", children: [_jsx("strong", { children: handbook.name }), handbook.description && _jsx("span", { children: handbook.description })] }), _jsx(Icon, { name: "arrow", size: 14 })] }, handbook.id))) })
                                : _jsx("p", { className: "km-empty-inline", children: "No handbooks available." })] })] });
}
export function KnowledgeHomeBrowse({ source, state, catalog, catalogError, catalogLoading, query, filters, onFilters, onBrowseMasterList, onOpen, onManage, onViewInGraph, onRetry }) {
    return _jsx("section", { className: "km-home-source", role: "tabpanel", "aria-labelledby": `home-tab-${source}`, children: state.status === "error" ? _jsxs("div", { className: "island island-empty", role: "alert", children: [_jsx("h3", { children: "Documents unavailable" }), _jsx("p", { children: "Couldn\u2019t load this view." }), _jsx("button", { type: "button", className: "secondary-button", onClick: onRetry, children: "Try again" })] })
            : state.status === "loading" ? _jsx("div", { className: "island island-empty", role: "status", children: "Loading documents\u2026" })
                : source === "organization" ? _jsx(OrganizationOverview, { items: state.items, catalog: catalog, catalogError: catalogError, catalogLoading: catalogLoading, onBrowse: onBrowseMasterList, onManage: onManage })
                    : _jsx(KnowledgeLibraryBrowse, { items: state.items, showReaders: source === "shared", query: query, filters: filters, onFilters: onFilters, onOpen: onOpen, onViewInGraph: onViewInGraph }) });
}
