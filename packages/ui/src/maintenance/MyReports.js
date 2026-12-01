import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Icon } from "../shared/Icon";
import { MaintenanceStatus } from "./MaintenanceStatus";
function reportTitle(item) {
    return item.kind === "minimal" ? "Document unavailable" : item.title || "Untitled document";
}
export function MyReports({ items, loading, error, onOpen, onRetry }) {
    if (loading)
        return _jsx("div", { className: "island island-empty", role: "status", "aria-busy": "true", children: "Loading reports\u2026" });
    if (error)
        return _jsxs("div", { className: "island island-empty", role: "alert", children: [_jsx("p", { className: "field-error", children: error }), _jsx("button", { type: "button", className: "secondary-button", onClick: onRetry, children: "Retry" })] });
    if (items.length === 0)
        return _jsxs("div", { className: "island island-empty", children: [_jsx("h3", { children: "No reports yet" }), _jsx("p", { children: "Open a document and select Report an issue." })] });
    return _jsx("ul", { className: "report-list", "aria-label": "My reports", children: items.map((item) => {
            const title = reportTitle(item);
            return _jsx("li", { children: _jsxs("button", { type: "button", className: `report-row${item.unread ? " is-unread" : ""}`, onClick: () => onOpen(item.caseId), "aria-label": `Open report for ${title}${item.unread ? ", unread" : ""}`, children: [_jsx("span", { className: `report-dot is-${item.reporterStatus === "Resolved" ? "done" : item.reporterStatus === "In Progress" ? "active" : "new"}`, "aria-hidden": "true" }), _jsxs("span", { className: "report-main", children: [_jsx("strong", { "data-tooltip": title, children: title }), _jsx("span", { className: "maintenance-id", children: item.caseId })] }), _jsx("span", { className: "report-unread", "data-unread": item.unread || undefined, children: item.unread && _jsx("span", { className: "sr-only", children: "Unread" }) }), _jsx(MaintenanceStatus, { status: item.reporterStatus }), _jsx("span", { className: "maintenance-row-chevron", "aria-hidden": "true", children: _jsx(Icon, { name: "chevron", size: 12 }) })] }) }, item.caseId);
        }) });
}
