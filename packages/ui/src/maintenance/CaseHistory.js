import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
function historyTime(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : timeFormat.format(date);
}
export function CaseHistory({ history, loading, error, onMore, onRetry }) {
    return _jsxs("section", { className: "maintenance-rail-section", "aria-labelledby": "case-history-title", children: [_jsx("h3", { id: "case-history-title", children: "Audit history" }), loading && _jsx("p", { className: "maintenance-rail-copy", role: "status", "aria-busy": "true", children: "Loading history\u2026" }), error && _jsxs("div", { className: "maintenance-inline-error", role: "alert", children: [_jsx("p", { className: "field-error", children: error }), _jsx("button", { type: "button", className: "secondary-button", onClick: onRetry, children: "Retry" })] }), history && history.items.length === 0 && _jsx("p", { className: "maintenance-rail-copy", children: "No history yet." }), history && history.items.length > 0 && _jsx("ol", { className: "maintenance-timeline", children: history.items.map((item) => _jsxs("li", { children: [_jsx("span", { className: "maintenance-timeline-dot", "aria-hidden": "true" }), _jsx("p", { children: item.message }), _jsx("time", { dateTime: item.occurredAt, children: historyTime(item.occurredAt) })] }, item.sequence)) }), history?.nextCursor && _jsx("button", { type: "button", className: "maintenance-text-button", onClick: onMore, children: "Load more history" })] });
}
