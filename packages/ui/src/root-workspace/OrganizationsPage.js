import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useId, useMemo, useRef, useState } from "react";
import { ApiError, createRootOrganization } from "../shared/api-client";
/** RW-AC1, with "Needs Root" also covering organizations without an IAM admin (maintainer, 2026-12-01). */
function needsRoot(item) {
    return item.status === "ACTIVE" && (item.pendingReviewCount > 0 || item.unreadNoticeCount > 0 || item.iamAdminCount === 0);
}
const filters = [
    { id: "all", label: "All", test: (item) => item.status !== "ARCHIVED" },
    { id: "needs-root", label: "Needs Root", test: needsRoot },
    { id: "no-iam-admin", label: "No IAM admin", test: (item) => item.status === "ACTIVE" && item.iamAdminCount === 0 },
    { id: "suspended", label: "Suspended", test: (item) => item.status === "SUSPENDED" },
    // G3: archived organizations are hidden until this filter is chosen.
    { id: "archived", label: "Archived", test: (item) => item.status === "ARCHIVED" },
];
const statusLabels = {
    ACTIVE: { label: "Active", tone: "ok" }, SUSPENDED: { label: "Suspended", tone: "warn" },
    ARCHIVED: { label: "Archived", tone: "muted" },
};
function initials(name) {
    return name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0].toUpperCase()).join("") || "?";
}
function plural(count, one, many) {
    return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}
function footnote(item) {
    if (item.status === "SUSPENDED")
        return "Read-only while suspended";
    if (item.status === "ARCHIVED")
        return "Archived";
    if (item.iamAdminCount === 0)
        return "No IAM admin — only you manage it";
    if (item.pendingReviewCount > 0)
        return `${plural(item.pendingReviewCount, "review", "reviews")} waiting`;
    if (item.unreadNoticeCount > 0)
        return `${plural(item.unreadNoticeCount, "unread notice", "unread notices")}`;
    return "Nothing waiting for Root";
}
export function OrganizationsPage({ platform, organizations, onOpen, onCreated }) {
    const [filter, setFilter] = useState("all");
    const [creating, setCreating] = useState(false);
    const grid = useRef(null);
    const visible = useMemo(() => {
        const rule = filters.find((item) => item.id === filter);
        return (organizations ?? []).filter(rule.test);
    }, [organizations, filter]);
    const moveFocus = (event) => {
        const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1
            : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
        if (!step || !grid.current)
            return;
        const buttons = [...grid.current.querySelectorAll("button.root-org-open:not(:disabled)")];
        const index = buttons.indexOf(document.activeElement);
        if (index < 0)
            return;
        event.preventDefault();
        buttons[Math.min(Math.max(index + step, 0), buttons.length - 1)]?.focus();
    };
    return _jsxs("section", { className: "root-organizations-page", "aria-label": "Organizations", children: [_jsxs("div", { className: "root-page-head", children: [_jsx("p", { children: "You act inside one organization at a time. Everything you open, decide or change there is audited, and authors are told when you open their documents." }), _jsx("button", { type: "button", className: "root-primary", onClick: () => setCreating(true), children: "Create organization" })] }), organizations === null ? _jsx("p", { role: "status", className: "system-console-loading", children: "Loading organizations\u2026" }) : _jsxs(_Fragment, { children: [_jsx("div", { className: "root-filter-chips", "aria-label": "Filter organizations", children: filters.map((item) => _jsxs("button", { type: "button", "aria-pressed": filter === item.id, className: filter === item.id ? "is-active" : "", onClick: () => setFilter(item.id), children: [item.label, " ", _jsx("span", { children: organizations.filter(item.test).length })] }, item.id)) }), organizations.length === 0 ? _jsxs("div", { className: "root-empty", children: [_jsx("p", { children: "No organizations yet." }), _jsx("button", { type: "button", className: "root-primary", onClick: () => setCreating(true), children: "Create organization" })] }) : visible.length === 0 ? _jsx("p", { className: "system-console-empty", children: "No organizations match this filter." })
                        : _jsx("ul", { className: "root-org-grid", ref: grid, onKeyDown: moveFocus, children: visible.map((item) => _jsx(OrganizationCard, { organization: item, onOpen: onOpen }, item.id)) })] }), creating && _jsx(CreateOrganizationDialog, { platform: platform, onClose: () => setCreating(false), onCreated: async (created) => { setCreating(false); await onCreated(created); } })] });
}
function OrganizationCard({ organization, onOpen }) {
    const titleId = useId();
    const status = statusLabels[organization.status] ?? { label: organization.status, tone: "muted" };
    const openable = organization.status === "ACTIVE";
    return _jsxs("li", { className: `root-org-card${openable ? "" : " is-readonly"}`, "aria-labelledby": titleId, children: [_jsxs("div", { className: "root-org-head", children: [_jsx("span", { className: "root-org-avatar", "aria-hidden": "true", children: initials(organization.name) }), _jsxs("div", { children: [_jsx("h2", { id: titleId, title: organization.name, children: organization.name }), _jsxs("small", { children: [plural(organization.memberCount, "member", "members"), " \u00B7 ", plural(organization.departmentCount, "department", "departments")] })] }), _jsx("span", { className: `root-status-tag tone-${status.tone}`, children: status.label })] }), _jsxs("dl", { className: "root-org-stats", children: [_jsxs("div", { children: [_jsx("dd", { className: organization.pendingReviewCount > 0 ? "is-warn" : "", children: organization.pendingReviewCount }), _jsx("dt", { children: "Pending reviews" })] }), _jsxs("div", { children: [_jsx("dd", { children: organization.unreadNoticeCount }), _jsx("dt", { children: "Unread notices" })] }), _jsxs("div", { children: [_jsx("dd", { className: organization.iamAdminCount === 0 && openable ? "is-warn" : "", children: organization.iamAdminCount }), _jsx("dt", { children: "IAM admins" })] })] }), _jsxs("div", { className: "root-org-foot", children: [_jsx("span", { children: footnote(organization) }), _jsx("button", { type: "button", className: "root-org-open", disabled: !openable, onClick: () => onOpen(organization), children: "Open" })] })] });
}
function CreateOrganizationDialog({ platform, onClose, onCreated }) {
    const titleId = useId();
    const [name, setName] = useState("");
    const [departmentName, setDepartmentName] = useState("");
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(null);
    const submit = async (event) => {
        event.preventDefault();
        const trimmed = name.trim();
        if (!trimmed) {
            setError("Enter a name for the organization.");
            return;
        }
        setSaving(true);
        setError(null);
        try {
            const created = await createRootOrganization(platform, { name: trimmed,
                ...(departmentName.trim() ? { departmentName: departmentName.trim() } : {}) });
            await onCreated(created);
        }
        catch (cause) {
            setError(cause instanceof ApiError && cause.message ? cause.message : "Couldn’t create the organization.");
            setSaving(false);
        }
    };
    return _jsx("div", { className: "root-overlay", onKeyDown: (event) => { if (event.key === "Escape" && !saving)
            onClose(); }, children: _jsxs("form", { role: "dialog", "aria-modal": "true", "aria-labelledby": titleId, className: "root-confirm root-create", onSubmit: submit, children: [_jsx("h2", { id: titleId, children: "Create organization" }), _jsx("p", { children: "You won\u2019t become a member admin. Invite people, then make IAM admins." }), _jsxs("label", { children: ["Name", _jsx("input", { autoFocus: true, value: name, maxLength: 120, onChange: (event) => setName(event.target.value) })] }), _jsxs("label", { children: ["First department (optional)", _jsx("input", { value: departmentName, maxLength: 80, onChange: (event) => setDepartmentName(event.target.value) })] }), error && _jsx("p", { role: "alert", className: "system-console-error", children: error }), _jsxs("div", { children: [_jsx("button", { type: "button", onClick: onClose, disabled: saving, children: "Cancel" }), _jsx("button", { type: "submit", className: "is-primary", disabled: saving, children: saving ? "Creating…" : "Create" })] })] }) });
}
