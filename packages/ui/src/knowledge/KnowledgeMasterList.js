import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Icon } from "../shared/Icon";
import { SearchField } from "../shared/SearchField";
import { WorkspacePageHeader } from "../shared/WorkspacePageContent";
import { KnowledgeLibraryBrowse } from "./KnowledgeLibraryBrowse";
export function KnowledgeMasterList({ state, catalog, catalogError, query, onSearch, filters, onFilters, busy, onRefresh, onOpen, onViewInGraph }) {
    return _jsxs("section", { className: "knowledge-master-list", "aria-labelledby": "master-list-title", children: [_jsx(WorkspacePageHeader, { title: "Master List", titleId: "master-list-title", action: _jsx("button", { type: "button", className: "island-icon-button", "aria-label": "Refresh Master List", "data-tooltip": "Refresh", disabled: busy || state.status === "loading", onClick: onRefresh, children: _jsx(Icon, { name: "refresh", size: 16 }) }) }), state.status === "ready" ? _jsx(KnowledgeLibraryBrowse, { items: state.items, catalog: catalog, catalogError: catalogError, showHandbookFilter: true, query: query, filters: filters, onFilters: onFilters, onOpen: onOpen, onViewInGraph: onViewInGraph, registerLabel: "Master List", search: _jsx(SearchField, { value: query, onChange: onSearch, placeholder: "Search organization documents\u2026", shortcutHint: "" }) })
                : state.status === "loading" ? _jsx("div", { className: "island island-empty", role: "status", children: "Loading documents\u2026" })
                    : _jsxs("div", { className: "island island-empty", role: "alert", children: [_jsx("h2", { children: "Couldn\u2019t load documents" }), _jsx("button", { type: "button", className: "secondary-button", onClick: onRefresh, children: "Retry" })] })] });
}
