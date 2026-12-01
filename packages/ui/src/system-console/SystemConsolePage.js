import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useState } from "react";
import { ApiError, getSystemConsoleOrganization, getSystemConsoleReport } from "../shared/api-client";
import { RootOrganizations } from "./RootOrganizations";
import { moveBetweenTabs } from "../root-workspace/rootUnsaved";
/** Sections whose report returns a bounded page of rows (at most 50). */
const pagedSections = new Set(["organizations", "contributions", "quality"]);
const nav = [
    { id: "overview", label: "Overview" },
    { id: "manage", label: "Manage organizations" },
    { id: "organizations", label: "Organizations" },
    { id: "knowledge", label: "Knowledge" },
    { id: "ai-usage", label: "AI usage" },
    { id: "contributions", label: "Contributions" },
    { id: "feedback", label: "Feedback & reports" },
    { id: "private-feedback", label: "Private AI feedback" },
    { id: "quality", label: "Knowledge quality" },
    { id: "health", label: "Service health" },
];
const labelNames = {
    organizations: "Tổ chức", total: "Total", active: "Active", suspended: "Suspended", archived: "Archived",
    knowledge: "Kho tri thức", drafts: "Drafts", activeDrafts: "Active", archivedDrafts: "Archived",
    publications: "Publications", current: "Current", expired: "Expired", contributions: "Contributions",
    pending: "Pending review", approved: "Approved", rejected: "Rejected", ai: "AI", calls: "Recorded requests",
    inputTokens: "Input tokens", outputTokens: "Output tokens", estimatedCostMicroUsd: "Estimated cost (USD)",
    avgLatencyMs: "Average latency (ms)", citationRate: "Answers with citations (%)",
    usageComplete: "Complete usage data", positive: "Helpful",
    negative: "Unhelpful", openCases: "Open cases", caseAgeOver30Days: "Open over 30 days",
    status: "Status", createdAt: "Created", published: "Published", storageBytes: "Referenced storage (bytes)",
    organizationId: "Organization ID", departmentId: "Department ID", submitted: "Submitted", operation: "Operation",
    provider: "Provider", model: "Model", documentRef: "Anonymous document ID", signal: "Signal",
    count: "Count", database: "Database", indexing: "Indexing queue", notifications: "Notification queue",
    oldestPendingSeconds: "Oldest pending job (seconds)",
    auth: "Authentication", ardenAi: "Arden-AI", latencyMs: "Latency (ms)", failed: "Failed", running: "Running",
    weekStart: "Week of", good: "Good", bad: "Bad",
};
function record(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value : null;
}
function rows(value) {
    return Array.isArray(value) ? value.map(record).filter((item) => item !== null) : [];
}
function display(key, value) {
    if (value === null || value === undefined)
        return "Insufficient data";
    if (typeof value === "boolean")
        return value ? "Yes" : "No";
    if (typeof value === "number") {
        if (key === "estimatedCostMicroUsd")
            return `$${(value / 1_000_000).toFixed(4)}`;
        return value.toLocaleString("en-US");
    }
    if (typeof value === "string") {
        // PostgreSQL returns timestamps as ISO strings.
        if (key === "createdAt") {
            const date = new Date(value);
            return Number.isNaN(date.valueOf()) ? value : date.toLocaleDateString("en-US");
        }
        const statuses = { ok: "Healthy", unavailable: "Unavailable",
            not_configured: "Not configured", degraded: "Degraded", ACTIVE: "Active", SUSPENDED: "Suspended", ARCHIVED: "Archived",
            OPEN: "Open", REVIEW: "Needs review", EXPIRED: "Expired" };
        return statuses[value] ?? value;
    }
    return "";
}
function label(key) { return labelNames[key] ?? key; }
function metrics(value, prefix = "") {
    const result = [];
    for (const [key, item] of Object.entries(value)) {
        const title = prefix ? `${prefix} · ${label(key)}` : label(key);
        const nested = record(item);
        if (nested)
            result.push(...metrics(nested, title));
        else if (!Array.isArray(item))
            result.push({ label: title, value: item, key });
    }
    return result;
}
function isoDay(value) { return value.toISOString().slice(0, 10); }
function formatDateRange(from, to) {
    if (!from || !to)
        return null;
    const fromDate = new Date(`${from}T00:00:00.000Z`), toDate = new Date(`${to}T00:00:00.000Z`);
    if (Number.isNaN(fromDate.valueOf()) || Number.isNaN(toDate.valueOf()) || fromDate > toDate)
        return null;
    const exclusiveTo = toDate.valueOf() + 24 * 60 * 60 * 1000;
    if (exclusiveTo - fromDate.valueOf() > 366 * 24 * 60 * 60 * 1000)
        return null;
    return { from: fromDate.toISOString(), to: new Date(exclusiveTo).toISOString() };
}
function safeError(error) {
    return error instanceof ApiError && error.status === 404 ? "You don’t have access to the System Console." : "Couldn’t load the report.";
}
export function SystemConsolePage({ platform, onSignOut, embedded }) {
    const [section, setSection] = useState(embedded === "health" ? "health" : "overview");
    const [report, setReport] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const [preset, setPreset] = useState("30");
    const today = isoDay(new Date());
    const [fromDay, setFromDay] = useState(() => isoDay(new Date(Date.now() - 29 * 24 * 60 * 60 * 1000)));
    const [toDay, setToDay] = useState(today);
    const [search, setSearch] = useState("");
    const [status, setStatus] = useState("");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(25);
    const [selectedOrganization, setSelectedOrganization] = useState(null);
    const query = useMemo(() => {
        const range = formatDateRange(fromDay, toDay);
        if (!range)
            return null;
        return { ...range,
            ...(section === "organizations" ? { search, status } : {}),
            ...(pagedSections.has(section) && !selectedOrganization ? { page, pageSize } : {}),
            ...(selectedOrganization ? { organizationId: selectedOrganization } : {}),
        };
    }, [fromDay, toDay, section, search, status, page, pageSize, selectedOrganization]);
    useEffect(() => {
        if (preset === "custom")
            return;
        const end = new Date();
        setToDay(isoDay(end));
        setFromDay(isoDay(new Date(end.valueOf() - (Number(preset) - 1) * 24 * 60 * 60 * 1000)));
    }, [preset]);
    useEffect(() => {
        let current = true;
        if (!query) {
            setLoading(false);
            setReport(null);
            setError("Choose a date range of up to 366 days.");
            return () => { current = false; };
        }
        if (section === "manage") {
            setLoading(false);
            setReport(null);
            setError(null);
            return () => { current = false; };
        }
        setLoading(true);
        setError(null);
        const request = selectedOrganization
            ? getSystemConsoleOrganization(platform, selectedOrganization, query)
            : getSystemConsoleReport(platform, section, query);
        void request.then(data => { if (current)
            setReport(data); })
            .catch(cause => { if (current) {
            setReport(null);
            setError(safeError(cause));
        } })
            .finally(() => { if (current)
            setLoading(false); });
        return () => { current = false; };
    }, [platform, section, query, selectedOrganization]);
    const sectionInfo = nav.find(item => item.id === section);
    const orgItems = rows(report?.items);
    const total = typeof report?.total === "number" ? report.total : 0;
    const flatMetrics = report ? metrics(report) : [];
    const listSection = section === "organizations" && !selectedOrganization;
    const Wrapper = embedded ? "div" : "main";
    const reportTabs = nav.filter((item) => item.id !== "manage" && item.id !== "health");
    return _jsxs(Wrapper, { className: embedded ? "system-console is-embedded" : "system-console", id: embedded ? undefined : "arden-main", children: [!embedded && _jsxs("aside", { className: "system-console-sidebar", children: [_jsxs("div", { className: "system-console-brand", children: [_jsx("span", { className: "system-console-mark", children: "A" }), _jsxs("div", { children: [_jsx("strong", { children: "Arden" }), _jsx("small", { children: "System Console" })] })] }), _jsx("nav", { "aria-label": "System Console", children: nav.map(item => _jsx("button", { type: "button", className: section === item.id ? "is-active" : "", "aria-current": section === item.id ? "page" : undefined, onClick: () => { setSection(item.id); setSelectedOrganization(null); setPage(1); }, children: item.label }, item.id)) }), _jsx("button", { type: "button", className: "system-console-signout", onClick: onSignOut, children: "Sign out" })] }), _jsxs("div", { className: "system-console-main", children: [embedded === "reports" && _jsx("div", { role: "tablist", "aria-label": "Reports", className: "system-console-report-tabs", onKeyDown: moveBetweenTabs, children: reportTabs.map((item) => _jsx("button", { type: "button", role: "tab", "aria-selected": section === item.id, className: section === item.id ? "is-active" : "", onClick: () => { setSection(item.id); setSelectedOrganization(null); setPage(1); }, children: item.label }, item.id)) }), _jsxs("header", { className: "system-console-header", children: [_jsx("h1", { children: selectedOrganization ? "Organization details" : sectionInfo.label }), section !== "manage" && _jsxs("div", { className: "system-console-live", children: [_jsx("span", {}), " Read only"] })] }), section === "manage" ? _jsx(RootOrganizations, { platform: platform }) : _jsxs(_Fragment, { children: [_jsxs("section", { className: "system-console-filters", "aria-label": "Date filters", children: [_jsxs("label", { children: ["Date range", _jsxs("select", { value: preset, onChange: event => setPreset(event.target.value), children: [_jsx("option", { value: "7", children: "7 days" }), _jsx("option", { value: "30", children: "30 days" }), _jsx("option", { value: "90", children: "90 days" }), _jsx("option", { value: "custom", children: "Custom" })] })] }), preset === "custom" && _jsxs(_Fragment, { children: [_jsxs("label", { children: ["From", _jsx("input", { type: "date", value: fromDay, onChange: event => setFromDay(event.target.value) })] }), _jsxs("label", { children: ["To", _jsx("input", { type: "date", value: toDay, onChange: event => setToDay(event.target.value) })] })] }), selectedOrganization && _jsx("button", { type: "button", className: "system-console-link", onClick: () => setSelectedOrganization(null), children: "\u2190 Back to organizations" })] }), listSection && _jsxs("section", { className: "system-console-org-filters", "aria-label": "Organization filters", children: [_jsxs("label", { children: ["Search organizations", _jsx("input", { value: search, maxLength: 120, onChange: event => { setSearch(event.target.value); setPage(1); }, placeholder: "Organization name" })] }), _jsxs("label", { children: ["Status", _jsxs("select", { value: status, onChange: event => { setStatus(event.target.value); setPage(1); }, children: [_jsx("option", { value: "", children: "All" }), _jsx("option", { value: "ACTIVE", children: "Active" }), _jsx("option", { value: "SUSPENDED", children: "Suspended" }), _jsx("option", { value: "ARCHIVED", children: "Archived" })] })] }), _jsxs("label", { children: ["Rows per page", _jsxs("select", { value: pageSize, onChange: event => { setPageSize(Math.min(50, Number(event.target.value))); setPage(1); }, children: [_jsx("option", { value: 25, children: "25" }), _jsx("option", { value: 50, children: "50" })] })] })] }), error && _jsx("div", { role: "alert", className: "system-console-error", children: error }), loading && _jsx("p", { role: "status", className: "system-console-loading", children: "Loading report\u2026" }), !loading && !error && report && _jsx(_Fragment, { children: listSection ? _jsxs(_Fragment, { children: [_jsxs("div", { className: "system-console-table-wrap", children: [_jsxs("table", { className: "system-console-table", children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { children: "Organization" }), _jsx("th", { children: "Status" }), _jsx("th", { children: "Drafts" }), _jsx("th", { children: "Published" }), _jsx("th", { children: "Open cases" }), _jsx("th", {})] }) }), _jsx("tbody", { children: orgItems.map(item => _jsxs("tr", { children: [_jsxs("td", { children: [_jsx("strong", { children: display("name", item.name) }), _jsx("small", { children: String(item.id ?? "") })] }), _jsx("td", { children: _jsx("span", { className: `system-console-status status-${String(item.status).toLowerCase()}`, children: display("status", item.status) }) }), _jsx("td", { children: display("drafts", item.drafts) }), _jsx("td", { children: display("published", item.published) }), _jsx("td", { children: display("openCases", item.openCases) }), _jsx("td", { children: _jsx("button", { type: "button", className: "system-console-link", onClick: () => setSelectedOrganization(String(item.id)), children: "Details" }) })] }, String(item.id))) })] }), orgItems.length === 0 && _jsx("p", { className: "system-console-empty", children: "No matching organizations." })] }), _jsx(Pagination, { total: total, page: page, pageSize: pageSize, unit: total === 1 ? "organization" : "organizations", onPage: setPage })] }) : _jsxs(_Fragment, { children: [_jsx("div", { className: "system-console-metrics", children: flatMetrics.map((item, index) => _jsxs("article", { className: "system-console-metric", children: [_jsx("span", { children: item.label }), _jsx("strong", { children: display(item.key, item.value) })] }, `${item.label}:${index}`)) }), section === "ai-usage" && _jsxs(_Fragment, { children: [_jsx("p", { className: "system-console-footnote", children: "Counts cover recorded requests. Cost is estimated." }), _jsx(RowsTable, { title: "By operation", data: rows(report.byOperation), columns: ["operation", "provider", "model", "calls", "inputTokens", "outputTokens", "estimatedCostMicroUsd", "usageComplete"] })] }), section === "contributions" && _jsx(RowsTable, { title: "By organization and department", data: rows(report.items), columns: ["organizationId", "departmentId", "submitted", "approved", "rejected", "pending"] }), section === "quality" && _jsx(RowsTable, { title: "Quality signals", data: rows(report.items), columns: ["documentRef", "signal", "count", "status"] }), (section === "contributions" || section === "quality") && _jsx(Pagination, { total: total, page: page, pageSize: pageSize, unit: total === 1 ? "row" : "rows", onPage: setPage }), section === "private-feedback" && _jsx(RowsTable, { title: "Past 12 weeks (UTC)", data: rows(report.weeks), columns: ["weekStart", "good", "bad"] })] }) })] })] })] });
}
function Pagination({ total, page, pageSize, unit, onPage }) {
    return _jsxs("div", { className: "system-console-pagination", children: [_jsxs("span", { children: [total.toLocaleString("en-US"), " ", unit] }), _jsx("button", { type: "button", disabled: page <= 1, onClick: () => onPage(value => Math.max(1, value - 1)), children: "Previous" }), _jsxs("span", { children: ["Page ", page] }), _jsx("button", { type: "button", disabled: page * pageSize >= total, onClick: () => onPage(value => value + 1), children: "Next" })] });
}
function RowsTable({ title, data, columns }) {
    if (!data.length)
        return _jsxs("section", { className: "system-console-report-table", children: [_jsx("h2", { children: title }), _jsx("p", { className: "system-console-empty", children: "No data for this period." })] });
    return _jsxs("section", { className: "system-console-report-table", children: [_jsx("h2", { children: title }), _jsx("div", { className: "system-console-table-wrap", children: _jsxs("table", { className: "system-console-table", children: [_jsx("thead", { children: _jsx("tr", { children: columns.map(column => _jsx("th", { children: label(column) }, column)) }) }), _jsx("tbody", { children: data.map((row, index) => _jsx("tr", { children: columns.map(column => _jsx("td", { children: display(column, row[column]) }, column)) }, index)) })] }) })] });
}
