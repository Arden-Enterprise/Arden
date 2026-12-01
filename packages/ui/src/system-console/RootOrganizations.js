import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { OrganizationAdminPage } from "../organization/OrganizationAdminPage";
import { ApiError, createRootOrganization, iamPermissionOptions, loadOrganizationAdministration, listIamAdmins, listNotifications, listRootOrganizations, markAllNotificationsRead, setIamAdminPermissions, setOrganizationApiScope, } from "../shared/api-client";
/** Decision 0041: Root manages organizations and their IAM admins from the System Console. */
/** `onOpen` hands the chosen organization to the Root workspace instead of the built-in management panel. */
export function RootOrganizations({ platform, onOpen }) {
    const [organizations, setOrganizations] = useState(null);
    const [error, setError] = useState(null);
    const [selected, setSelected] = useState(null);
    const [name, setName] = useState("");
    const [departmentName, setDepartmentName] = useState("");
    const [creating, setCreating] = useState(false);
    const load = useCallback(async () => {
        setError(null);
        try {
            setOrganizations(await listRootOrganizations(platform));
        }
        catch (cause) {
            setOrganizations([]);
            setError(rootError(cause, "Couldn’t load organizations."));
        }
    }, [platform]);
    useEffect(() => { void load(); }, [load]);
    const create = async (event) => {
        event.preventDefault();
        const trimmed = name.trim();
        if (!trimmed) {
            setError("Enter a name for the organization.");
            return;
        }
        setCreating(true);
        setError(null);
        try {
            await createRootOrganization(platform, { name: trimmed, ...(departmentName.trim() ? { departmentName: departmentName.trim() } : {}) });
            setName("");
            setDepartmentName("");
            await load();
        }
        catch (cause) {
            setError(rootError(cause, "Couldn’t create the organization."));
        }
        finally {
            setCreating(false);
        }
    };
    if (selected)
        return _jsx(RootOrganizationPanel, { platform: platform, organization: selected, onBack: () => setSelected(null) });
    return _jsxs("section", { className: "root-organizations", "aria-label": "Manage organizations", children: [_jsxs("form", { className: "root-organization-create", onSubmit: create, children: [_jsx("h2", { children: "Create organization" }), _jsxs("label", { children: ["Name", _jsx("input", { value: name, maxLength: 120, onChange: (event) => setName(event.target.value), required: true })] }), _jsxs("label", { children: ["First department (optional)", _jsx("input", { value: departmentName, maxLength: 80, onChange: (event) => setDepartmentName(event.target.value) })] }), _jsx("button", { type: "submit", disabled: creating, children: creating ? "Creating…" : "Create" })] }), error && _jsx("div", { role: "alert", className: "system-console-error", children: error }), organizations === null ? _jsx("p", { role: "status", className: "system-console-loading", children: "Loading organizations\u2026" })
                : _jsxs("div", { className: "system-console-table-wrap", children: [_jsxs("table", { className: "system-console-table", children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { children: "Organization" }), _jsx("th", { children: "Status" }), _jsx("th", {})] }) }), _jsx("tbody", { children: organizations.map((organization) => _jsxs("tr", { children: [_jsxs("td", { children: [_jsx("strong", { children: organization.name }), _jsx("small", { children: organization.id })] }), _jsx("td", { children: organization.status === "ACTIVE" ? "Active" : organization.status }), _jsx("td", { children: _jsx("button", { type: "button", className: "system-console-link", disabled: organization.status !== "ACTIVE", onClick: () => onOpen ? onOpen(organization) : setSelected(organization), children: "Manage" }) })] }, organization.id)) })] }), organizations.length === 0 && _jsx("p", { className: "system-console-empty", children: "No organizations yet." })] })] });
}
function rootError(cause, fallback) {
    if (cause instanceof ApiError && cause.status === 404)
        return "Root access isn’t available for this account.";
    return cause instanceof ApiError && cause.message ? cause.message : fallback;
}
function RootOrganizationPanel({ platform, organization, onBack }) {
    const [tab, setTab] = useState("iam");
    const [contextOpen, setContextOpen] = useState(false);
    // An invitation batch keeps sending after its page unmounts, so leaving is held until it finishes (as in ArdenShell).
    const [sendingInvitations, setSendingInvitations] = useState(false);
    // Organization screens call the member paths; while this panel is mounted they go through Root's route group.
    // A layout effect runs for the whole commit before any child's passive effect starts its first request.
    useLayoutEffect(() => {
        setOrganizationApiScope("root");
        return () => setOrganizationApiScope("member");
    }, []);
    return _jsxs("section", { className: "root-organization-panel", "aria-label": `Manage ${organization.name}`, children: [_jsxs("div", { className: "root-organization-header", children: [_jsx("button", { type: "button", className: "system-console-link", disabled: sendingInvitations, onClick: onBack, children: "\u2190 Back to organizations" }), _jsx("h2", { children: organization.name }), _jsx("div", { role: "tablist", "aria-label": "Organization management", children: [["iam", "IAM admins"], ["notices", "Notices"], ["administration", "Administration"]].map(([id, label]) => _jsx("button", { type: "button", role: "tab", "aria-selected": tab === id, className: tab === id ? "is-active" : "", disabled: sendingInvitations, onClick: () => setTab(id), children: label }, id)) })] }), tab === "iam" ? _jsx(IamAdminsPanel, { platform: platform, organizationId: organization.id })
                : tab === "notices" ? _jsx(RootNoticesPanel, { platform: platform, organizationId: organization.id })
                    : _jsx(OrganizationAdminPage, { platform: platform, organizationId: organization.id, organizationName: organization.name, contextOpen: contextOpen, onToggleContext: () => setContextOpen((open) => !open), onSendingInvitationsChange: setSendingInvitations })] });
}
export function IamAdminsPanel({ platform, organizationId }) {
    const [admins, setAdmins] = useState(null);
    const [members, setMembers] = useState([]);
    const [drafts, setDrafts] = useState({});
    const [candidate, setCandidate] = useState("");
    const [message, setMessage] = useState(null);
    const [error, setError] = useState(null);
    const [busy, setBusy] = useState(false);
    /** `saved` refreshes that card from the server and keeps unsaved edits on the other cards. */
    const load = useCallback(async (saved) => {
        setError(null);
        try {
            const [iam, administration] = await Promise.all([listIamAdmins(platform, organizationId),
                loadOrganizationAdministration(platform, organizationId)]);
            setAdmins(iam);
            setMembers(administration.members.filter((member) => member.status === "ACTIVE"));
            setDrafts((current) => Object.fromEntries(iam.map((admin) => [admin.membershipId,
                saved !== undefined && admin.membershipId !== saved && current[admin.membershipId]
                    ? current[admin.membershipId] : admin.permissions])));
        }
        catch (cause) {
            setAdmins([]);
            setError(rootError(cause, "Couldn’t load IAM admins."));
        }
    }, [platform, organizationId]);
    useEffect(() => { void load(); }, [load]);
    const save = async (membershipId, permissions, done) => {
        setBusy(true);
        setError(null);
        setMessage(null);
        try {
            await setIamAdminPermissions(platform, organizationId, membershipId, permissions);
            setMessage(done);
            await load(membershipId);
        }
        catch (cause) {
            setError(rootError(cause, "Couldn’t save the permissions."));
        }
        finally {
            setBusy(false);
        }
    };
    const toggle = (membershipId, permission) => setDrafts((current) => {
        const held = current[membershipId] ?? [];
        return { ...current, [membershipId]: held.includes(permission) ? held.filter((item) => item !== permission) : [...held, permission] };
    });
    const adminIds = new Set((admins ?? []).map((admin) => admin.membershipId));
    const candidates = members.filter((member) => !adminIds.has(member.id));
    return _jsxs("div", { className: "root-iam-admins", children: [_jsx("p", { className: "system-console-footnote", children: "IAM admins are members with the permissions you enable. They decide submissions only with a reviewer grant and never their own." }), error && _jsx("div", { role: "alert", className: "system-console-error", children: error }), message && _jsx("div", { role: "status", className: "root-iam-message", children: message }), admins === null ? _jsx("p", { role: "status", className: "system-console-loading", children: "Loading IAM admins\u2026" }) : _jsxs(_Fragment, { children: [admins.length === 0 && _jsx("p", { className: "system-console-empty", children: "This organization has no IAM admins. You can manage it yourself." }), admins.map((admin) => {
                        const draft = drafts[admin.membershipId] ?? [];
                        return _jsxs("fieldset", { className: "root-iam-admin", disabled: busy, children: [_jsxs("legend", { children: [_jsx("strong", { children: admin.fullName }), " ", _jsx("small", { children: admin.email })] }), iamPermissionOptions.map((option) => _jsxs("label", { "data-tooltip": option.description, children: [_jsx("input", { type: "checkbox", checked: draft.includes(option.id), onChange: () => toggle(admin.membershipId, option.id) }), option.label] }, option.id)), _jsxs("div", { className: "root-iam-actions", children: [_jsx("button", { type: "button", disabled: draft.length === 0, onClick: () => void save(admin.membershipId, draft, `Saved permissions for ${admin.fullName}.`), children: "Save" }), _jsx("button", { type: "button", className: "danger", onClick: () => void save(admin.membershipId, [], `${admin.fullName} is no longer an IAM admin.`), children: "Remove IAM admin" })] })] }, admin.membershipId);
                    }), _jsxs("form", { className: "root-iam-add", onSubmit: (event) => {
                            event.preventDefault();
                            const member = candidates.find((item) => item.id === candidate);
                            if (member)
                                void save(member.id, iamPermissionOptions.map((option) => option.id), `${member.name} is now an IAM admin.`);
                        }, children: [_jsxs("label", { children: ["Make a member an IAM admin", _jsxs("select", { value: candidate, disabled: busy, onChange: (event) => setCandidate(event.target.value), children: [_jsx("option", { value: "", children: "Choose an active member" }), candidates.map((member) => _jsxs("option", { value: member.id, children: [member.name, " \u00B7 ", member.email] }, member.id))] })] }), _jsx("button", { type: "submit", disabled: busy || !candidate, children: "Add with all permissions" })] })] })] });
}
/**
 * Decision 0041: Root has no member bell, so its notices for this organization (for example an IAM admin changing
 * their own department, or a submission waiting for review) are listed here.
 */
/** RW-AC9: every notice type Root can receive has a visible label; an unknown future type still gets one. */
const noticeTags = {
    ADMIN_DEPARTMENT_CHANGED: { label: "Department change", tone: "warn" },
    REVIEW_REQUESTED: { label: "Review request", tone: "info" },
    REVIEW_APPROVED: { label: "Approved", tone: "ok" },
    REVIEW_REJECTED: { label: "Rejected", tone: "danger" },
    PUBLICATION_ACTIVE: { label: "Published", tone: "ok" },
    PUBLICATION_FAILED: { label: "Publication failed", tone: "danger" },
    PUBLICATION_EXPIRING: { label: "Expiring", tone: "warn" },
    PUBLICATION_RENEWAL_ON_BEHALF: { label: "Renewal on your behalf", tone: "info" },
    MAINTENANCE_CASE_UPDATED: { label: "Maintenance case", tone: "info" },
    DOCUMENT_INSPECTED: { label: "Inspection of your document", tone: "danger" },
    PUBLICATION_WITHDRAWN: { label: "Withdrawal of your document", tone: "danger" },
};
function noticeTag(type) {
    return noticeTags[type] ?? { label: "Notice", tone: "muted" };
}
export function RootNoticesPanel({ platform, organizationId }) {
    const [items, setItems] = useState(null);
    const [unread, setUnread] = useState(0);
    const [nextCursor, setNextCursor] = useState(null);
    const [error, setError] = useState(null);
    const [busy, setBusy] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);
    const requestRef = useRef(0);
    const load = useCallback(async () => {
        const requestId = ++requestRef.current;
        setError(null);
        setLoadingMore(false);
        try {
            const page = await listNotifications(platform, organizationId, { limit: 50 });
            if (requestId !== requestRef.current)
                return;
            setItems(page.items);
            setUnread(page.unreadCount);
            setNextCursor(page.nextCursor);
        }
        catch (cause) {
            if (requestId !== requestRef.current)
                return;
            setItems([]);
            setNextCursor(null);
            setError(rootError(cause, "Couldn’t load notices."));
        }
    }, [platform, organizationId]);
    useEffect(() => {
        setItems(null);
        setNextCursor(null);
        void load();
    }, [load]);
    const loadMore = async () => {
        if (!nextCursor || loadingMore || busy)
            return;
        const cursor = nextCursor;
        const requestId = ++requestRef.current;
        setLoadingMore(true);
        setError(null);
        try {
            const page = await listNotifications(platform, organizationId, { limit: 50, cursor });
            if (requestId !== requestRef.current)
                return;
            setItems((current) => {
                const merged = new Map([...(current ?? []), ...page.items].map((item) => [item.id, item]));
                return [...merged.values()];
            });
            setUnread(page.unreadCount);
            setNextCursor(page.nextCursor);
        }
        catch (cause) {
            if (requestId !== requestRef.current)
                return;
            setError(rootError(cause, "Couldn’t load older notices."));
        }
        finally {
            if (requestId === requestRef.current)
                setLoadingMore(false);
        }
    };
    const markAll = async () => {
        setBusy(true);
        setError(null);
        try {
            await markAllNotificationsRead(platform, organizationId);
            await load();
        }
        catch (cause) {
            setError(rootError(cause, "Couldn’t mark the notices as read."));
        }
        finally {
            setBusy(false);
        }
    };
    return _jsxs("div", { className: "root-notices", children: [error && _jsx("div", { role: "alert", className: "system-console-error", children: error }), items === null ? _jsx("p", { role: "status", className: "system-console-loading", children: "Loading notices\u2026" }) : _jsxs(_Fragment, { children: [_jsxs("div", { className: "root-notices-actions", children: [_jsx("span", { children: unread === 0 ? "No unread notices" : `${unread} unread` }), _jsx("button", { type: "button", disabled: busy || loadingMore || unread === 0, onClick: () => void markAll(), children: "Mark all as read" })] }), items.length === 0 ? _jsx("p", { className: "system-console-empty", children: "No notices for this organization." })
                        : _jsxs(_Fragment, { children: [_jsx("ul", { className: "root-notices-list", children: items.map((item) => _jsxs("li", { className: item.readAt ? "" : "is-unread", children: [_jsx("span", { className: `root-status-tag tone-${noticeTag(item.type).tone}`, children: noticeTag(item.type).label }), _jsx("span", { children: item.message }), _jsx("time", { dateTime: item.createdAt, children: new Date(item.createdAt).toLocaleString() })] }, item.id)) }), nextCursor && _jsx("div", { className: "root-notices-more", children: _jsx("button", { type: "button", disabled: busy || loadingMore, onClick: () => void loadMore(), children: loadingMore ? "Loading…" : "Load older notices" }) })] })] })] });
}
