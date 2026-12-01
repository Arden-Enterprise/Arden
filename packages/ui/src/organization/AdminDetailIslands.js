import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "../shared/Icon";
import { departmentDeletionSummary } from "./memberAdministration";
export function memberInitials(name) {
    return name.split(/\s+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join("").toUpperCase();
}
export function memberStatus(status, departmentId, isOrganizationAdmin = false) {
    if (status === "ACTIVE" && !departmentId && !isOrganizationAdmin) {
        return { label: "Awaiting assignment", tone: "tone-info" };
    }
    return status === "ACTIVE" ? { label: "Active", tone: "tone-success" }
        : status === "INVITED" ? { label: "Awaiting assignment", tone: "tone-info" }
            : { label: "Inactive", tone: "" };
}
/** What a grant may review under decision 0015. */
export function grantCoverageLabel(scope) {
    return scope === "ORGANIZATION" ? "Organization-wide documents" : "Department and selected-member documents";
}
/** A grant with an end date shows when it ends; an open-ended grant shows when it started. */
export function grantValidity(grant, formatDate = (iso) => new Date(iso).toLocaleDateString()) {
    return grant.validUntil ? `Until ${formatDate(grant.validUntil)}` : `Since ${formatDate(grant.validFrom)}`;
}
/** Moves focus into a detail island when it opens and back to its opener when it closes. */
function useDetailFocus() {
    const heading = useRef(null);
    useEffect(() => {
        const opener = document.activeElement;
        heading.current?.focus();
        return () => { if (opener instanceof HTMLElement && opener.isConnected)
            opener.focus(); };
    }, []);
    return heading;
}
export function MemberDetailIsland({ member, isAdmin, departmentName, departments, grants, busy, feedback, feedbackError, onClose, onDepartmentChange, onGrant }) {
    const heading = useDetailFocus();
    const titleId = useId();
    const [moving, setMoving] = useState(false);
    const status = memberStatus(member.status, member.departmentId, isAdmin);
    const otherDepartments = (member.departmentIds ?? []).filter((id) => id !== member.departmentId);
    return _jsxs("aside", { className: "island island-panel island-side", "aria-labelledby": titleId, onKeyDown: (event) => { if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
        } }, children: [_jsxs("div", { className: "island-side-header", children: [_jsx("span", { className: "island-avatar is-large", "aria-hidden": "true", children: memberInitials(member.name) }), _jsxs("div", { children: [_jsx("h2", { id: titleId, ref: heading, tabIndex: -1, children: member.name }), _jsx("p", { className: "island-truncate", "data-tooltip": member.email, children: member.email })] }), _jsx("button", { type: "button", className: "island-icon-button", onClick: onClose, "aria-label": "Close member details", children: _jsx(Icon, { name: "close", size: 16 }) })] }), _jsxs("div", { className: "island-chip-row", children: [_jsx("span", { className: `island-chip has-dot ${status.tone}`, children: status.label }), _jsx("span", { className: "island-chip tone-strong", children: isAdmin ? "Organization Admin" : "Member" })] }), feedbackError && _jsx("p", { className: "admin-feedback is-error", role: "alert", children: feedbackError }), feedback && _jsx("p", { className: "admin-feedback", role: "status", children: feedback }), _jsxs("div", { className: "island-property-box", children: [moving ? _jsxs("label", { className: "island-property", children: [_jsxs("span", { children: [_jsx("small", { children: "Department" }), _jsxs("select", { value: member.departmentId ?? "", disabled: busy, autoFocus: true, onKeyDown: (event) => { if (event.key === "Escape") {
                                            event.stopPropagation();
                                            setMoving(false);
                                        } }, onChange: (event) => { onDepartmentChange(event.target.value); setMoving(false); }, children: [!member.departmentId && _jsx("option", { value: "", children: "Choose department\u2026" }), departments.map((item) => _jsx("option", { value: item.id, children: item.name }, item.id))] })] }), _jsx("button", { type: "button", className: "island-link-button", onClick: () => setMoving(false), children: "Cancel" })] })
                        : _jsxs("div", { className: "island-property", children: [_jsxs("span", { children: [_jsx("small", { children: "Department" }), _jsx("strong", { children: departmentName(member.departmentId) })] }), _jsxs("span", { className: "island-property-actions", children: [_jsx("small", { className: "island-property-hint", "aria-live": "polite", children: busy ? "Saving…" : "" }), _jsx("button", { type: "button", className: "island-link-button", disabled: busy || !departments.length, onClick: () => setMoving(true), children: "Move" })] })] }), _jsxs("div", { className: "island-property", children: [_jsxs("span", { children: [_jsx("small", { children: "Review permissions" }), _jsx("strong", { children: grants.length ? grants.map((grant) => grant.scope === "ORGANIZATION"
                                            ? "Whole organization" : departmentName(grant.departmentId)).join(", ") : "None" })] }), _jsx("button", { type: "button", className: "island-link-button", onClick: onGrant, disabled: member.status !== "ACTIVE", children: "Manage" })] })] }), otherDepartments.length > 0 && _jsxs("p", { className: "island-meta", children: ["Also in ", otherDepartments.map(departmentName).join(", ")] })] });
}
export function DepartmentDetailIsland({ department, members, grants, busy, deleteError, onClose, onViewMembers, onDelete }) {
    const heading = useDetailFocus();
    const titleId = useId();
    const inDepartment = members.filter((member) => (member.departmentIds ?? [member.departmentId]).includes(department.id));
    const reviewers = new Set(grants.filter((grant) => grant.status === "ACTIVE" && grant.departmentId === department.id).map((grant) => grant.reviewerMembershipId));
    return _jsxs("aside", { className: "island island-panel island-side", "aria-labelledby": titleId, onKeyDown: (event) => { if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
        } }, children: [_jsxs("div", { className: "island-side-header", children: [_jsx("span", { className: "island-tile", "aria-hidden": "true", children: _jsx(Icon, { name: "building", size: 18 }) }), _jsx("div", { children: _jsx("h2", { id: titleId, ref: heading, tabIndex: -1, children: department.name }) }), _jsx("button", { type: "button", className: "island-icon-button", onClick: onClose, "aria-label": "Close department details", children: _jsx(Icon, { name: "close", size: 16 }) })] }), deleteError && _jsx("p", { className: "admin-feedback is-error", role: "alert", children: deleteError }), _jsxs("dl", { className: "island-kv", children: [_jsx("dt", { children: "Members" }), _jsx("dd", { children: inDepartment.length }), _jsx("dt", { children: "Reviewers" }), _jsxs("dd", { children: [reviewers.size, " assigned"] })] }), _jsxs("section", { className: "island-detail-section", "aria-label": "People", children: [_jsx("h3", { children: "People" }), inDepartment.length ? _jsxs("div", { className: "island-avatar-row", children: [inDepartment.slice(0, 8).map((member) => _jsxs("span", { className: "island-avatar is-small", "data-tooltip": member.name, children: [_jsx("span", { "aria-hidden": "true", children: memberInitials(member.name) }), _jsx("span", { className: "sr-only", children: member.name })] }, member.id)), inDepartment.length > 8 && _jsxs("span", { className: "island-meta", children: ["+", inDepartment.length - 8] })] }) : _jsx("p", { className: "island-meta", children: "No members yet." }), _jsx("button", { type: "button", className: "island-link-button", onClick: onViewMembers, children: "View all" })] }), onDelete ? (_jsxs("section", { className: "island-detail-section", "aria-label": "Department lifecycle", children: [_jsx("h3", { children: "Delete department" }), inDepartment.length > 0 ? (_jsx("p", { className: "island-meta", children: departmentDeletionSummary(inDepartment.length) })) : (_jsx("p", { className: "island-meta", children: "No members assigned." })), _jsx("button", { type: "button", className: "secondary-button is-danger", disabled: busy, onClick: onDelete, children: "Delete department" })] })) : null] });
}
