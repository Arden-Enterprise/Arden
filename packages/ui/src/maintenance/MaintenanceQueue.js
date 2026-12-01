import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
import { Icon } from "../shared/Icon";
import { MaintenanceStatus } from "./MaintenanceStatus";
const filters = [
    { id: "unassigned", label: "Unassigned" },
    { id: "mine", label: "Mine" },
    { id: "all", label: "All I can review" },
];
function matches(item, filter) {
    if (filter === "all")
        return true;
    if (filter === "mine")
        return Boolean(item.canDecide || item.needsReassignment);
    // Claim and reassignment both move a case to In Progress, so Submitted means unassigned for every role.
    return item.reporterStatus === "Submitted";
}
function caseTitle(item) {
    return item.kind === "minimal" ? "Document unavailable" : item.title || "Untitled document";
}
export function MaintenanceQueue({ items, loading, error, onOpen, onRetry, focusDocumentId }) {
    const [filter, setFilter] = useState(focusDocumentId ? "all" : "unassigned");
    const isFocused = (item) => Boolean(focusDocumentId && item.documentId === focusDocumentId);
    const visible = items.filter((item) => matches(item, filter))
        .sort((left, right) => Number(isFocused(right)) - Number(isFocused(left)));
    const empty = filter === "mine" ? "Nothing is assigned to you" : filter === "unassigned" ? "No unassigned cases" : "No cases you can review";
    return _jsxs("section", { className: "island review-board maintenance-queue maintenance-enter", "aria-labelledby": "maintenance-queue-title", children: [_jsxs("header", { className: "review-board-toolbar", children: [_jsx("h2", { id: "maintenance-queue-title", className: "sr-only", children: "Maintenance queue" }), _jsx("div", { className: "island-seg", role: "group", "aria-label": "Maintenance queue", children: filters.map((item) => {
                            const count = items.filter((row) => matches(row, item.id)).length;
                            return _jsxs("button", { type: "button", "aria-pressed": filter === item.id, onClick: () => setFilter(item.id), children: [item.label, _jsx("span", { className: "island-badge", children: count })] }, item.id);
                        }) }), _jsx("span", { className: "review-board-spacer" }), _jsx("button", { type: "button", className: "secondary-button", onClick: onRetry, children: "Refresh" })] }), _jsxs("div", { className: "review-board-groups", children: [loading && _jsx("p", { role: "status", "aria-busy": "true", children: "Loading cases\u2026" }), error && _jsxs("div", { className: "island-empty", role: "alert", children: [_jsx("p", { className: "field-error", children: error }), _jsx("button", { type: "button", className: "secondary-button", onClick: onRetry, children: "Retry" })] }), !loading && !error && visible.length === 0 && _jsxs("div", { className: "island-empty", children: [_jsx("h3", { children: empty }), _jsx("button", { type: "button", className: "secondary-button", onClick: onRetry, children: "Refresh" })] }), visible.length > 0 && _jsx("ul", { className: "maintenance-queue-list", children: visible.map((item) => {
                            const title = caseTitle(item);
                            return _jsx("li", { children: _jsxs("button", { type: "button", className: `maintenance-queue-row${item.unread ? " is-unread" : ""}`, onClick: () => onOpen(item.caseId), "aria-label": `Open ${title}, ${item.reporterStatus}${item.unread ? ", unread" : ""}`, children: [_jsx("span", { className: "maintenance-row-icon", "aria-hidden": "true", children: _jsx(Icon, { name: "document", size: 14 }) }), _jsxs("span", { className: "maintenance-queue-title", children: [_jsx("strong", { "data-tooltip": title, children: title }), item.unread && _jsx("span", { className: "maintenance-unread", children: _jsx("span", { className: "sr-only", children: "Unread" }) })] }), _jsxs("span", { className: "maintenance-queue-flags", children: [isFocused(item) && _jsx("span", { className: "island-chip has-dot tone-info", children: "Selected document" }), item.needsReassignment && _jsx("span", { className: "island-chip has-dot tone-warning", children: "Needs reassignment" }), _jsx(MaintenanceStatus, { status: item.reporterStatus })] }), _jsx("span", { className: "maintenance-row-chevron", "aria-hidden": "true", children: _jsx(Icon, { name: "chevron", size: 12 }) })] }) }, item.caseId);
                        }) })] })] });
}
