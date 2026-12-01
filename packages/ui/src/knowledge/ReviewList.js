import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { Fragment, useEffect, useId, useRef, useState } from "react";
import { Icon } from "../shared/Icon";
import { reviewRequestPresentation } from "./reviewRequest";
const groupLabels = { pending: "Needs review", approved: "Approved", rejected: "Rejected" };
const statusIcons = { pending: "status-pending", approved: "status-approved", rejected: "status-rejected" };
function shortDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime()))
        return value;
    const sameYear = date.getFullYear() === new Date().getFullYear();
    return date.toLocaleDateString(undefined, sameYear ? { month: "short", day: "numeric" }
        : { month: "short", day: "numeric", year: "numeric" });
}
/** One or two initials for an author avatar; the email domain is ignored. */
export function initialsOf(name) {
    const parts = name.replace(/@.*$/, "").split(/[\s._-]+/).filter(Boolean);
    return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1]?.[0] ?? "" : "")).toUpperCase() || "?";
}
const publicationLabels = {
    NONE: "", PREPARING: "Preparing publication", ACTIVE: "Published", FAILED: "Publication failed",
    SUPERSEDED: "Newer version published", WITHDRAWN: "Withdrawn",
};
export function ReviewList({ pending, decided, departmentName, busy, onOpen, onRefresh, groupByDepartment = false }) {
    const [collapsed, setCollapsed] = useState(new Set());
    const [hidden, setHidden] = useState(new Set());
    const [filterOpen, setFilterOpen] = useState(false);
    const [query, setQuery] = useState("");
    const [optionsOpen, setOptionsOpen] = useState(false);
    const optionsRef = useRef(null);
    const optionsButton = useRef(null);
    const filterInput = useRef(null);
    const optionsId = useId();
    useEffect(() => { if (filterOpen)
        filterInput.current?.focus(); }, [filterOpen]);
    useEffect(() => {
        if (!optionsOpen)
            return;
        const onPointer = (event) => { if (!optionsRef.current?.contains(event.target))
            setOptionsOpen(false); };
        const onKey = (event) => { if (event.key === "Escape") {
            setOptionsOpen(false);
            optionsButton.current?.focus();
        } };
        document.addEventListener("pointerdown", onPointer);
        document.addEventListener("keydown", onKey);
        return () => { document.removeEventListener("pointerdown", onPointer); document.removeEventListener("keydown", onKey); };
    }, [optionsOpen]);
    const rows = [
        ...pending.map((item) => {
            return { id: item.submissionId, title: item.title, versionNo: item.versionNo ?? null,
                requestLabel: item.requestType && item.requestType !== "CONTENT" ? reviewRequestPresentation(item.requestType).label : undefined,
                departmentId: item.departmentId, authorName: item.authorName ?? null, date: item.submittedAt,
                detail: item.approvalBlocked ? "Approval blocked: the readers can no longer be enforced. You can still reject."
                    : `Submitted ${shortDate(item.submittedAt)}`, status: "pending", openable: true };
        }),
        ...decided.map((item) => {
            const outcome = item.decision === "APPROVED" ? "Approved" : "Rejected";
            const publication = item.decision === "APPROVED" ? publicationLabels[item.publicationState] : "";
            return { id: item.submissionId, title: item.title, versionNo: item.versionNo,
                departmentId: item.departmentId, authorName: item.authorName, date: item.decidedAt,
                detail: [`${outcome} ${shortDate(item.decidedAt)}`, publication].filter(Boolean).join(" · "),
                status: item.decision === "APPROVED" ? "approved" : "rejected", openable: false };
        }),
    ];
    const normalized = query.trim().toLocaleLowerCase();
    const matches = (row) => !normalized || [row.title, departmentName(row.departmentId), row.authorName ?? ""]
        .some((value) => value.toLocaleLowerCase().includes(normalized));
    // Names are not unique, so the id keeps each department's rows together under one heading.
    const byDepartment = (a, b) => departmentName(a.departmentId).localeCompare(departmentName(b.departmentId))
        || (a.departmentId ?? "").localeCompare(b.departmentId ?? "");
    const groups = ["pending", "approved", "rejected"].map((key) => {
        const groupRows = rows.filter((row) => row.status === key && matches(row));
        // A stable sort keeps the submission order inside each department.
        return { key, rows: groupByDepartment && key === "pending" ? [...groupRows].sort(byDepartment) : groupRows };
    }).filter((group) => !hidden.has(group.key) && (group.key === "pending" || group.rows.length > 0));
    const toggle = (set, key) => {
        const next = new Set(set);
        if (next.has(key))
            next.delete(key);
        else
            next.add(key);
        return next;
    };
    const pendingBlocked = pending.some((item) => item.approvalBlocked);
    return _jsxs("section", { className: "island review-board", "aria-labelledby": "review-board-title", children: [_jsxs("header", { className: "review-board-toolbar", children: [_jsx("h1", { id: "review-board-title", className: "sr-only", children: "Reviews" }), filterOpen && _jsxs("label", { className: "review-board-filter", children: [_jsx(Icon, { name: "search", size: 14 }), _jsx("input", { ref: filterInput, type: "search", value: query, placeholder: "Filter by title, department or author", "aria-label": "Filter reviews", onChange: (event) => setQuery(event.target.value), onKeyDown: (event) => { if (event.key === "Escape") {
                                    setQuery("");
                                    setFilterOpen(false);
                                } } })] }), _jsx("span", { className: "review-board-spacer" }), _jsx("button", { type: "button", className: "island-link-button review-board-refresh", disabled: busy, onClick: onRefresh, children: "Refresh" }), _jsx("button", { type: "button", className: `island-icon-button review-board-tool${filterOpen ? " is-active" : ""}`, "aria-label": "Filter", "aria-pressed": filterOpen, "data-tooltip": "Filter", onClick: () => { if (filterOpen)
                            setQuery(""); setFilterOpen(!filterOpen); }, children: _jsx(Icon, { name: "filter", size: 14 }) }), _jsxs("div", { className: "review-board-options", ref: optionsRef, children: [_jsx("button", { ref: optionsButton, type: "button", className: `island-icon-button review-board-tool${optionsOpen ? " is-active" : ""}`, "aria-label": "Display options", "data-tooltip": "Display options", "aria-haspopup": "true", "aria-expanded": optionsOpen, "aria-controls": optionsOpen ? optionsId : undefined, onClick: () => setOptionsOpen(!optionsOpen), children: _jsx(Icon, { name: "sliders", size: 14 }) }), optionsOpen && _jsxs("div", { id: optionsId, className: "review-board-menu", role: "group", "aria-label": "Show groups", children: [_jsx("p", { className: "review-board-menu-label", children: "Show groups" }), ["approved", "rejected"].map((key) => _jsxs("label", { className: "review-board-menu-item", children: [_jsx("input", { type: "checkbox", checked: !hidden.has(key), onChange: () => setHidden(toggle(hidden, key)) }), _jsx("span", { children: groupLabels[key] })] }, key))] })] })] }), _jsx("div", { className: "review-board-groups", children: groups.map((group) => {
                    const open = !collapsed.has(group.key);
                    const headingId = `review-group-${group.key}`;
                    return _jsxs("section", { className: `review-group is-${group.key}`, "aria-labelledby": headingId, children: [_jsx("h2", { className: "review-group-heading", children: _jsxs("button", { type: "button", id: headingId, className: "review-group-header", "aria-expanded": open, onClick: () => setCollapsed(toggle(collapsed, group.key)), children: [_jsx("span", { className: "review-group-chevron", "aria-hidden": "true", children: _jsx(Icon, { name: "chevron", size: 12 }) }), _jsx("span", { className: `review-status-icon is-${group.key}`, "aria-hidden": "true", children: _jsx(Icon, { name: statusIcons[group.key], size: 14 }) }), _jsx("span", { className: "review-group-label", children: groupLabels[group.key] }), _jsx("span", { className: "review-group-count", children: group.rows.length }), group.key === "pending" && pendingBlocked && _jsx("span", { className: "sr-only", children: ", some approvals are blocked" })] }) }), open && (group.rows.length ? _jsx("ul", { className: "review-rows", children: group.rows.map((row, index) => {
                                    const department = groupByDepartment && group.key === "pending"
                                        && (index === 0 || group.rows[index - 1].departmentId !== row.departmentId)
                                        ? _jsx("li", { className: "review-department", children: _jsxs("h3", { className: "review-department-heading", children: [departmentName(row.departmentId), _jsx("span", { className: "review-group-count", children: group.rows.filter((item) => item.departmentId === row.departmentId).length })] }) }, `department:${row.departmentId}`) : null;
                                    const content = _jsxs(_Fragment, { children: [_jsx("span", { className: `review-status-icon is-${row.status}`, "aria-hidden": "true", children: _jsx(Icon, { name: statusIcons[row.status], size: 14 }) }), _jsxs("span", { className: "review-row-title", children: [_jsx("strong", { children: row.title }), row.requestLabel && _jsx("span", { className: "island-chip", children: row.requestLabel }), row.versionNo !== null && _jsxs("span", { className: "review-row-version", children: ["v", row.versionNo] }), row.status === "pending" && pending.find((item) => item.submissionId === row.id)?.approvalBlocked
                                                        && _jsx("span", { className: "review-blocked-dot", "data-tooltip": "Approval blocked: the readers can no longer be enforced" })] }), _jsxs("span", { className: "review-row-department", "data-tooltip": departmentName(row.departmentId), children: [_jsx(Icon, { name: "layers", size: 11 }), _jsx("span", { children: departmentName(row.departmentId) })] }), _jsx("span", { className: "review-row-author", "data-tooltip": row.authorName ?? "Author unavailable", children: row.authorName ? _jsxs(_Fragment, { children: [_jsx("span", { className: "review-row-avatar", "aria-hidden": "true", children: initialsOf(row.authorName) }), _jsx("span", { children: row.authorName })] }) : _jsx("span", { className: "review-row-muted", children: "\u2014" }) }), _jsx("time", { className: "review-row-date", dateTime: row.date, children: shortDate(row.date) }), _jsxs("span", { className: "sr-only", children: [", ", groupLabels[row.status], ", ", row.detail] })] });
                                    return _jsxs(Fragment, { children: [department, _jsx("li", { children: row.openable
                                                    ? _jsx("button", { type: "button", className: "review-row", "data-tooltip": row.detail, disabled: busy, onClick: () => onOpen(row.id), children: content })
                                                    : _jsx("div", { className: "review-row is-static", "data-tooltip": row.detail, children: content }) })] }, row.id);
                                }) }) : _jsx("p", { className: "review-rows-empty", children: normalized ? "No matches." : "Nothing to review. You’re caught up." }))] }, group.key);
                }) })] });
}
