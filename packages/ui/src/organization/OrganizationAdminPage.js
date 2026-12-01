import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useRef, useState } from "react";
import { WorkspaceTopbar } from "../shared/WorkspaceTopbar";
import { WorkspacePageContent, WorkspacePageHeader } from "../shared/WorkspacePageContent";
import { ActionToast } from "../shared/ActionToast";
import { IslandConfirm } from "../shared/IslandConfirm";
import { ApiError, changePrimaryDepartment, createDepartment, createReviewerGrant, deactivateReviewerGrant, deleteDepartment, inviteOrganizationMember, listReviewerGrants, loadOrganizationAdministration, resendOrganizationInvitation, revokeOrganizationInvitation, } from "../shared/api-client";
import { libraryDateLabel } from "../knowledge/libraryDisplay";
import { Icon } from "../shared/Icon";
import { IslandFilterMenu } from "../shared/IslandFilterMenu";
import { DirectSharingSettings } from "./DirectSharingSettings";
import { IslandCell, IslandRow, IslandTable } from "../shared/IslandTable";
import { countInvitations, invitationFilters, invitationState, visibleInvitations } from "./invitationStatus";
import { DepartmentDetailIsland, grantCoverageLabel, grantValidity, MemberDetailIsland, memberInitials, memberStatus as describeMemberStatus } from "./AdminDetailIslands";
import { departmentDeletionSummary, filterOrganizationMembers, isOrganizationAdminMember, membersInDepartment } from "./memberAdministration";
import { GovernanceDocumentsPanel } from "../knowledge/PublicationGovernance";
import { MAX_INVITATIONS_PER_BATCH, planInvitationBatch, sendInvitationBatch } from "./invitationBatch";
const tabNames = {
    members: "Members", departments: "Departments", invitations: "Invitations", reviewers: "Review permissions",
    documents: "Documents", sharing: "Sharing",
};
const invitationTone = { PENDING: "tone-info", ACCEPTED: "tone-success", EXPIRED: "", REVOKED: "" };
function titleCase(value) { return value[0] + value.slice(1).toLowerCase(); }
const invitationCandidateLabels = { ready: "Ready", invalid: "Invalid email", member: "Already a member", pending: "Invitation pending" };
function invitationResultLabel(result) {
    switch (result.status) {
        case "sent": return "Accepted by mail server · delivery pending";
        case "saved-locally": return "Saved locally · no email sent";
        case "delivery-failed": return "Saved · mail handoff unconfirmed. Check provider status before resending.";
        case "conflict": return "Invitation already pending";
        case "rejected": return "Not sent · invalid email";
        case "blocked": return `Not sent · ${result.message ?? "Invitations unavailable"}`;
        case "unconfirmed": return "Could not confirm · check the list before retrying";
        case "not-sent": return "Not sent · batch stopped";
    }
}
export function OrganizationAdminPage({ platform, organizationId, organizationName, initialTab, contextOpen, onToggleContext, requestedInspection, onInspectionRequestHandled, onSendingInvitationsChange, embedded = false }) {
    const [data, setData] = useState(null);
    const [reviewerGrants, setReviewerGrants] = useState([]);
    const [tab, setTab] = useState(initialTab ?? "members");
    useEffect(() => {
        if (initialTab)
            setTab(initialTab);
    }, [initialTab]);
    const [selectedMemberId, setSelectedMemberId] = useState(null);
    const [selectedDepartmentId, setSelectedDepartmentId] = useState(null);
    const [invitationFilter, setInvitationFilter] = useState("ALL");
    const [memberQuery, setMemberQuery] = useState("");
    const [memberStatus, setMemberStatus] = useState("ALL");
    const [memberDepartment, setMemberDepartment] = useState("ALL");
    const [reviewerId, setReviewerId] = useState("");
    const [reviewScope, setReviewScope] = useState("DEPARTMENT");
    const [reviewDepartmentId, setReviewDepartmentId] = useState("");
    const [grantFilter, setGrantFilter] = useState("ACTIVE");
    const [departmentNameInput, setDepartmentNameInput] = useState("");
    const [inviteEmail, setInviteEmail] = useState("");
    const [inviteError, setInviteError] = useState("");
    const [inviteProgress, setInviteProgress] = useState(null);
    const [inviteReport, setInviteReport] = useState(null);
    const [departmentError, setDepartmentError] = useState("");
    const [grantSubmitted, setGrantSubmitted] = useState(false);
    const [lastCreatedGrantId, setLastCreatedGrantId] = useState(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [message, setMessage] = useState("");
    const [confirmation, setConfirmation] = useState(null);
    const departmentFocusPending = useRef(false);
    useEffect(() => {
        if (busy || !departmentFocusPending.current)
            return;
        departmentFocusPending.current = false;
        if (!confirmation && tab === "departments")
            document.getElementById("admin-department-name")?.focus();
    }, [departmentError, busy, confirmation, tab]);
    const reload = useCallback(async () => {
        const [administration, grants] = await Promise.all([
            loadOrganizationAdministration(platform, organizationId), listReviewerGrants(platform, organizationId),
        ]);
        setData(administration);
        setReviewerGrants(grants);
    }, [platform, organizationId]);
    useEffect(() => {
        let active = true;
        void Promise.all([loadOrganizationAdministration(platform, organizationId), listReviewerGrants(platform, organizationId)])
            .then(([administration, grants]) => {
            if (!active)
                return;
            setData(administration);
            setReviewerGrants(grants);
        }).catch(() => { if (active)
            setError("Organization administration is unavailable for this account."); })
            .finally(() => { if (active)
            setLoading(false); });
        return () => { active = false; };
    }, [platform, organizationId]);
    useEffect(() => {
        const onFocus = () => { void reload().catch(() => undefined); };
        window.addEventListener("focus", onFocus);
        return () => window.removeEventListener("focus", onFocus);
    }, [reload]);
    useEffect(() => {
        if (!data?.invitations.some((item) => item.status === "PENDING"))
            return;
        const interval = setInterval(() => { void reload().catch(() => undefined); }, 4000);
        return () => clearInterval(interval);
    }, [data?.invitations, reload]);
    const perform = async (action, successMessage, onError) => {
        setBusy(true);
        setError("");
        setMessage("");
        try {
            const actionMessage = await action();
            try {
                await reload();
            }
            catch {
                setError("Change saved, but the list could not refresh. Use Refresh to load the latest data.");
            }
            setMessage(actionMessage ?? successMessage);
            return true;
        }
        catch (cause) {
            const message = cause instanceof ApiError ? cause.message : "The change could not be saved. Refresh and try again.";
            if (onError)
                onError(message);
            else
                setError(message);
            return false;
        }
        finally {
            setBusy(false);
        }
    };
    const selectTab = (next) => {
        if (inviteProgress)
            return;
        setError("");
        setMessage("");
        setTab(next);
        document.querySelector(".organization-live-admin .workspace-scroll-region")?.scrollTo(0, 0);
    };
    const departmentName = (id) => data?.departments.find((item) => item.id === id)?.name ?? "Unassigned";
    const members = data?.members ?? [];
    const isOrgAdmin = (member) => isOrganizationAdminMember(member);
    const selectedMember = members.find((member) => member.id === selectedMemberId);
    const matchingMembers = filterOrganizationMembers(members, {
        query: memberQuery, status: memberStatus, department: memberDepartment,
    });
    const canGrant = Boolean(reviewerId && (reviewScope === "ORGANIZATION" || reviewDepartmentId));
    const submitDepartment = (event) => {
        event.preventDefault();
        const name = departmentNameInput.trim();
        if (!name) {
            setDepartmentError("Enter a department name.");
            document.getElementById("admin-department-name")?.focus();
            return;
        }
        if (data?.departments.some((item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
            setDepartmentError("A department with this name already exists.");
            document.getElementById("admin-department-name")?.focus();
            return;
        }
        setDepartmentError("");
        void perform(async () => { await createDepartment(platform, organizationId, name); setDepartmentNameInput(""); }, "Department created", (message) => {
            departmentFocusPending.current = true;
            setDepartmentError(message);
        });
    };
    const handleDeleteDepartment = (department) => {
        if (!data)
            return;
        const inDepartment = membersInDepartment(members, department.id);
        setError("");
        setConfirmation({
            title: `Delete department “${department.name}”?`,
            description: inDepartment.length > 0
                ? `${departmentDeletionSummary(inDepartment.length)} Deleting it will revoke their access to “Everyone in ${department.name}”.`
                : `Readership “Everyone in ${department.name}” will be removed.`,
            action: inDepartment.length > 0 ? `Delete and unassign ${inDepartment.length} member${inDepartment.length > 1 ? "s" : ""}` : "Delete department",
            run: async () => {
                await deleteDepartment(platform, organizationId, department.id);
                if (selectedDepartmentId === department.id) {
                    setSelectedDepartmentId(null);
                }
            },
        });
    };
    const submitInvite = (event) => {
        event.preventDefault();
        if (busy || !data)
            return;
        const plan = planInvitationBatch(inviteEmail, data, Date.now());
        const readyEmails = plan.candidates.filter((candidate) => candidate.status === "ready").map((candidate) => candidate.email);
        const validation = !plan.candidates.length ? "Enter at least one email address."
            : plan.overLimit ? `Enter no more than ${MAX_INVITATIONS_PER_BATCH} unique email addresses at a time.`
                : !readyEmails.length ? "No new addresses to invite. Check the addresses below." : "";
        if (validation) {
            setInviteError(validation);
            document.getElementById("admin-invite-email")?.focus();
            return;
        }
        setInviteError("");
        setInviteReport(null);
        setError("");
        setMessage("");
        setBusy(true);
        onSendingInvitationsChange?.(true);
        void sendInvitationBatch(readyEmails, (email) => inviteOrganizationMember(platform, organizationId, null, email), (current, total) => setInviteProgress({ current, total }))
            .then((results) => {
            setInviteReport({ plan, results });
            setInviteEmail("");
            void reload().catch(() => setError("Invitations processed, but the list could not refresh. Refresh before retrying any uncertain addresses."));
        })
            .catch(() => setInviteError("The batch could not be completed. Check the invitation list before retrying."))
            .finally(() => { setInviteProgress(null); setBusy(false); onSendingInvitationsChange?.(false); });
    };
    const submitReviewerGrant = (event) => {
        event.preventDefault();
        setGrantSubmitted(true);
        if (!canGrant) {
            document.querySelector(!reviewerId ? "#admin-reviewer-select" : "#admin-review-department")?.focus();
            return;
        }
        if (overlappingGrant)
            return;
        void perform(async () => {
            const created = await createReviewerGrant(platform, organizationId, {
                reviewerMembershipId: reviewerId, scope: reviewScope,
                departmentId: reviewScope === "DEPARTMENT" ? reviewDepartmentId : null,
                validUntil: null,
            });
            setLastCreatedGrantId(created.id);
            setGrantFilter("ACTIVE");
            setGrantSubmitted(false);
        }, "Reviewer assigned");
    };
    const confirmAction = () => {
        if (!confirmation)
            return;
        void perform(confirmation.run, `${confirmation.action} completed.`).then((succeeded) => { if (succeeded)
            setConfirmation(null); });
    };
    const tabCount = {
        members: members.length, departments: data?.departments.length ?? 0,
        invitations: data?.invitations.filter((item) => item.status === "PENDING" && new Date(item.expiresAt).getTime() > Date.now()).length ?? 0,
        reviewers: reviewerGrants.filter((grant) => grant.status === "ACTIVE").length,
        documents: 0,
        sharing: 0,
    };
    const focusTabForm = (targetTab, selector) => {
        selectTab(targetTab);
        window.setTimeout(() => document.querySelector(selector)?.focus(), 0);
    };
    const overlappingGrant = reviewerGrants.some((grant) => grant.status === "ACTIVE" && grant.reviewerMembershipId === reviewerId
        && grant.scope === reviewScope
        && (reviewScope === "ORGANIZATION" || grant.departmentId === reviewDepartmentId)
        && grant.level === "STANDARD" && ["INTERNAL", "CONFIDENTIAL", "RESTRICTED"].every((value) => grant.classifications.includes(value))
        && (!grant.validUntil || new Date(grant.validUntil).getTime() > Date.now()));
    const now = Date.now();
    const invitationCounts = countInvitations(data?.invitations ?? [], now);
    const shownInvitations = visibleInvitations(data?.invitations ?? [], invitationFilter, now);
    const invitePlan = data ? planInvitationBatch(inviteEmail, data, now) : null;
    const readyInviteCount = invitePlan?.candidates.filter((candidate) => candidate.status === "ready").length ?? 0;
    const skippedInviteCount = (invitePlan?.candidates.length ?? 0) - readyInviteCount + (invitePlan?.duplicateCount ?? 0);
    const sentInviteCount = inviteReport?.results.filter((result) => result.status === "sent").length ?? 0;
    const localInviteCount = inviteReport?.results.filter((result) => result.status === "saved-locally").length ?? 0;
    const reportAttentionCount = inviteReport ? inviteReport.plan.candidates.length - sentInviteCount - localInviteCount : 0;
    const selectedDepartment = data?.departments.find((item) => item.id === selectedDepartmentId);
    const headerAction = tab === "members" ? _jsxs("button", { type: "button", className: "primary-button", disabled: busy || loading, onClick: () => focusTabForm("invitations", "#admin-invite-email"), children: [_jsx(Icon, { name: "plus", size: 14 }), "Invite member"] })
        : tab === "departments" ? _jsxs("button", { type: "button", className: "primary-button", disabled: busy || loading, onClick: () => focusTabForm("departments", "#admin-department-name"), children: [_jsx(Icon, { name: "plus", size: 14 }), "New department"] })
            : undefined;
    const Wrapper = embedded ? "div" : "main";
    return _jsxs(Wrapper, { id: embedded ? undefined : "arden-main", className: "workspace-page organization-live-admin", "aria-labelledby": "organization-live-admin-title", tabIndex: -1, children: [!embedded && _jsx(WorkspaceTopbar, { breadcrumb: `${organizationName} / Administration / ${tabNames[tab]}`, contextOpen: contextOpen, onToggleContext: onToggleContext }), _jsx(WorkspacePageContent, { className: "organization-access-content", header: _jsxs("div", { className: "admin-page-header", children: [_jsx(WorkspacePageHeader, { className: "organization-access-heading", title: tabNames[tab], titleId: "organization-live-admin-title", action: headerAction }), _jsx("div", { className: "island-seg admin-tabs", role: "tablist", "aria-label": "Administration sections", children: Object.keys(tabNames).map((name) => _jsxs("button", { type: "button", role: "tab", "aria-selected": tab === name, disabled: Boolean(inviteProgress), onClick: () => selectTab(name), children: [tabNames[name], name !== "documents" && name !== "sharing" && _jsx("span", { className: "island-badge", children: tabCount[name] })] }, name)) })] }), children: loading ? _jsxs("div", { role: "status", className: "admin-loading island", children: [_jsx("span", { className: "sr-only", children: "Loading organization data\u2026" }), [0, 1, 2].map((index) => _jsxs("div", { className: "admin-skeleton-row", "aria-hidden": "true", children: [_jsx("span", {}), _jsxs("div", { children: [_jsx("span", {}), _jsx("span", {})] })] }, index))] }) : error && !data ? _jsxs("div", { className: "organization-notice is-danger", role: "alert", children: [_jsx("strong", { children: "Couldn\u2019t load administration." }), _jsx("button", { type: "button", className: "secondary-button", onClick: () => { setLoading(true); setError(""); void reload().catch(() => setError("Organization data could not be refreshed.")).finally(() => setLoading(false)); }, children: "Try again" })] }) : data && _jsxs(_Fragment, { children: [error && !selectedMember && _jsx("p", { className: "admin-feedback is-error", role: "alert", children: error }), tab === "members" && _jsxs("div", { role: "tabpanel", "aria-label": "Members", className: "admin-tabpanel", children: [_jsxs("div", { className: "admin-filters", children: [_jsxs("label", { className: "workspace-search admin-search", children: [_jsx(Icon, { name: "search", size: 15 }), _jsx("span", { className: "sr-only", children: "Search members" }), _jsx("input", { type: "search", placeholder: "Filter by name or email", value: memberQuery, onChange: (event) => setMemberQuery(event.target.value) })] }), _jsx(IslandFilterMenu, { label: "Filter department", value: memberDepartment, onChange: setMemberDepartment, options: [{ value: "ALL", label: "Department: All" }, ...data.departments.map((item) => ({ value: item.id, label: item.name }))] }), _jsx(IslandFilterMenu, { label: "Filter membership status", value: memberStatus, onChange: setMemberStatus, options: [{ value: "ALL", label: "Status: Any" }, { value: "ACTIVE", label: "Active" }, { value: "INVITED", label: "Awaiting assignment" }, { value: "INACTIVE", label: "Inactive" }] })] }), _jsxs("div", { className: "island-split", children: [_jsx("div", { className: "island-main", children: matchingMembers.length ? _jsx(IslandTable, { label: "Members", minWidth: 700, columns: "minmax(200px, 1.7fr) minmax(110px, .9fr) minmax(180px, 1.2fr) minmax(120px, .8fr) 84px", headers: ["MEMBER", "DEPARTMENT", "ACCESS", "STATUS", _jsx("span", { className: "sr-only", children: "Actions" })], footer: _jsxs("span", { "aria-live": "polite", children: ["Showing ", matchingMembers.length, " of ", members.length, " members"] }), children: matchingMembers.map((member) => {
                                                    const grants = reviewerGrants.filter((grant) => grant.reviewerMembershipId === member.id && grant.status === "ACTIVE");
                                                    const status = describeMemberStatus(member.status, member.departmentId, isOrgAdmin(member));
                                                    const otherDepartments = (member.departmentIds ?? []).filter((id) => id !== member.departmentId);
                                                    return _jsxs(IslandRow, { selected: selectedMemberId === member.id, children: [_jsx(IslandCell, { className: "island-row-cell is-name", children: _jsxs("button", { type: "button", className: "island-row-name", onClick: () => setSelectedMemberId(member.id), "aria-label": `Open details for ${member.name}`, children: [_jsx("span", { className: "island-avatar", "aria-hidden": "true", children: memberInitials(member.name) }), _jsxs("span", { children: [_jsx("strong", { children: member.name }), _jsx("small", { children: member.email })] })] }) }), _jsxs(IslandCell, { children: [_jsx("span", { children: departmentName(member.departmentId) }), otherDepartments.length > 0 && _jsxs("small", { children: ["also ", otherDepartments.map(departmentName).join(", ")] })] }), _jsxs(IslandCell, { className: "island-row-cell is-chips", children: [_jsx("span", { className: "island-chip tone-strong", children: isOrgAdmin(member) ? "Org Admin" : "Member" }), grants.length > 0 && _jsxs("span", { className: "island-chip", "data-tooltip": `Reviewer grant: ${grants.map((grant) => grant.scope === "ORGANIZATION" ? "Whole organization" : departmentName(grant.departmentId)).join(", ")}`, children: [_jsx(Icon, { name: "shield", size: 12 }), "Reviewer"] })] }), _jsx(IslandCell, { children: _jsx("span", { className: `island-chip has-dot ${status.tone}`, children: status.label }) }), _jsx(IslandCell, { className: "island-row-actions", children: _jsx("button", { type: "button", className: "secondary-button", onClick: () => setSelectedMemberId(member.id), "aria-label": `Manage ${member.name}`, children: "Manage" }) })] }, member.id);
                                                }) }) : _jsxs("div", { className: "island island-empty", children: [_jsx("h3", { children: members.length ? "No matching members" : "No members yet" }), members.length > 0 && _jsx("button", { type: "button", className: "secondary-button", onClick: () => { setMemberQuery(""); setMemberStatus("ALL"); setMemberDepartment("ALL"); }, children: "Clear filters" })] }) }), selectedMember && _jsx(MemberDetailIsland, { member: selectedMember, isAdmin: isOrgAdmin(selectedMember), departmentName: departmentName, departments: data.departments, feedback: message, feedbackError: error, busy: busy, grants: reviewerGrants.filter((grant) => grant.reviewerMembershipId === selectedMember.id && grant.status === "ACTIVE"), onClose: () => setSelectedMemberId(null), onDepartmentChange: (targetDepartmentId) => {
                                                const targetDept = data.departments.find((d) => d.id === targetDepartmentId);
                                                const deptName = targetDept?.name ?? "selected department";
                                                const isMoving = Boolean(selectedMember.departmentId);
                                                setConfirmation({
                                                    title: isMoving
                                                        ? `Move ${selectedMember.name} to ${deptName}?`
                                                        : `Assign ${selectedMember.name} to ${deptName}?`,
                                                    description: isMoving
                                                        ? `Department access will move from ${departmentName(selectedMember.departmentId)} to ${deptName}.`
                                                        : `This gives them department access in ${deptName}.`,
                                                    action: isMoving ? "Move department" : "Assign department",
                                                    run: () => changePrimaryDepartment(platform, organizationId, selectedMember.id, targetDepartmentId),
                                                });
                                            }, onGrant: () => { setReviewerId(selectedMember.id); setReviewDepartmentId(selectedMember.departmentId ?? ""); setSelectedMemberId(null); focusTabForm("reviewers", "#admin-reviewer-select"); } }, selectedMember.id)] })] }), tab === "departments" && _jsxs("div", { role: "tabpanel", "aria-label": "Departments", className: "island-split", children: [_jsxs("div", { className: "island-main", children: [_jsxs("form", { className: "island admin-inline-form", noValidate: true, onSubmit: submitDepartment, children: [_jsxs("label", { className: "organization-field", children: [_jsx("span", { children: "New department" }), _jsx("input", { id: "admin-department-name", maxLength: 80, placeholder: "Customer Success", value: departmentNameInput, disabled: busy, "aria-invalid": Boolean(departmentError), "aria-describedby": "admin-department-help", onChange: (event) => { setDepartmentNameInput(event.target.value); setDepartmentError(""); } }), _jsx("small", { id: "admin-department-help", className: departmentError ? "field-error" : "", children: departmentError || "" })] }), (departmentNameInput || departmentError) && _jsx("button", { type: "button", className: "secondary-button", disabled: busy, onClick: () => { setDepartmentNameInput(""); setDepartmentError(""); setError(""); }, children: "Cancel" }), _jsx("button", { className: "primary-button", type: "submit", disabled: busy, children: busy ? "Saving…" : "Create department" })] }), data.departments.length ? _jsx(IslandTable, { label: "Departments", minWidth: 600, columns: "minmax(220px, 2fr) minmax(90px, 1fr) minmax(90px, 1fr) minmax(90px, 1fr) 96px", headers: ["DEPARTMENT", "MEMBERS", "PRIMARY", "REVIEWERS", _jsx("span", { className: "sr-only", children: "Actions" })], children: data.departments.map((department) => {
                                                const inDepartment = membersInDepartment(members, department.id);
                                                return _jsxs(IslandRow, { selected: selectedDepartmentId === department.id, className: "is-clickable", onClick: () => setSelectedDepartmentId(department.id), children: [_jsx(IslandCell, { className: "island-row-cell is-name", children: _jsx("button", { type: "button", className: "island-row-name", onClick: () => setSelectedDepartmentId(department.id), "aria-label": `Open ${department.name}`, children: _jsx("strong", { children: department.name }) }) }), _jsx(IslandCell, { className: "island-row-cell is-number", children: inDepartment.length }), _jsx(IslandCell, { className: "island-row-cell is-number", children: members.filter((member) => member.departmentId === department.id).length }), _jsx(IslandCell, { className: "island-row-cell is-number", children: new Set(reviewerGrants.filter((grant) => grant.status === "ACTIVE" && grant.departmentId === department.id).map((grant) => grant.reviewerMembershipId)).size }), _jsx(IslandCell, { className: "island-row-actions", children: _jsx("button", { type: "button", className: "secondary-button is-danger", disabled: busy, onClick: (event) => { event.stopPropagation(); handleDeleteDepartment(department); }, "aria-label": `Delete ${department.name}`, children: "Delete" }) })] }, department.id);
                                            }) }) : _jsx("div", { className: "island island-empty", children: _jsx("h3", { children: "No departments yet" }) })] }), selectedDepartment && _jsx(DepartmentDetailIsland, { department: selectedDepartment, members: members, grants: reviewerGrants, busy: busy, deleteError: error, onClose: () => setSelectedDepartmentId(null), onViewMembers: () => { setMemberDepartment(selectedDepartment.id); setSelectedDepartmentId(null); selectTab("members"); }, onDelete: () => handleDeleteDepartment(selectedDepartment) }, selectedDepartment.id)] }), tab === "invitations" && _jsxs("div", { role: "tabpanel", "aria-label": "Invitations", className: "admin-tabpanel", children: [_jsx("div", { className: "island-seg is-filter", role: "group", "aria-label": "Filter by status", children: invitationFilters.map((filter) => _jsxs("button", { type: "button", "aria-pressed": invitationFilter === filter, onClick: () => setInvitationFilter(filter), children: [filter === "ALL" ? "All" : titleCase(filter), _jsx("span", { className: "island-badge", children: invitationCounts[filter] })] }, filter)) }), _jsxs("div", { className: "island-split", children: [_jsx("div", { className: "island-main", children: shownInvitations.length ? _jsx(IslandTable, { label: "Invitations", minWidth: 680, columns: "minmax(200px, 1.7fr) minmax(96px, .8fr) 108px 128px 104px", headers: ["EMAIL", "DEPARTMENT", "EXPIRES", "STATUS", _jsx("span", { className: "sr-only", children: "Actions" })], children: shownInvitations.map((invitation) => {
                                                    const state = invitationState(invitation, now);
                                                    return _jsxs(IslandRow, { children: [_jsx(IslandCell, { className: "island-row-cell is-name", children: _jsx("strong", { className: "island-row-title", "data-tooltip": invitation.email, children: invitation.email }) }), _jsx(IslandCell, { children: departmentName(invitation.departmentId) }), _jsx(IslandCell, { className: "island-row-cell is-number", children: state === "PENDING" || state === "EXPIRED" ? libraryDateLabel(invitation.expiresAt) : "—" }), _jsx(IslandCell, { children: _jsx("span", { className: `island-chip has-dot ${invitationTone[state]}`, children: titleCase(state) }) }), _jsx(IslandCell, { className: "island-row-actions", children: state === "PENDING" ? _jsxs(_Fragment, { children: [_jsx("button", { type: "button", className: "secondary-button", disabled: busy, onClick: () => void perform(async () => {
                                                                                const result = await resendOrganizationInvitation(platform, organizationId, invitation.id);
                                                                                return result.deliveryMode === "local-test-no-email" ? `Invitation for ${invitation.email} updated locally. No email was sent.` : `Invitation for ${invitation.email} accepted by the mail server. Delivery is pending.`;
                                                                            }, `Invitation for ${invitation.email} accepted by the mail server. Delivery is pending.`), children: "Resend" }), _jsx("button", { type: "button", className: "island-icon-button is-danger", disabled: busy, "data-tooltip": "Revoke", "aria-label": `Revoke invitation for ${invitation.email}`, onClick: () => setConfirmation({
                                                                                title: `Revoke invitation to ${invitation.email}?`, description: "This invitation link will no longer work.", action: "Revoke",
                                                                                run: () => revokeOrganizationInvitation(platform, organizationId, invitation.id),
                                                                            }), children: _jsx(Icon, { name: "close", size: 14 }) })] }) : _jsx("span", { className: "island-action-slot", "aria-hidden": "true" }) })] }, invitation.id);
                                                }) }) : _jsx("div", { className: "island island-empty", children: _jsx("h3", { children: data.invitations.length ? "No invitations with this status" : "No invitations yet" }) }) }), _jsxs("aside", { className: "island island-panel island-side admin-form-island", "aria-labelledby": "admin-invite-title", children: [_jsx("h2", { id: "admin-invite-title", children: "Invite people" }), _jsxs("form", { className: "admin-side-form", noValidate: true, onSubmit: submitInvite, children: [_jsxs("label", { className: "organization-field", children: [_jsx("span", { id: "admin-invite-label", children: "Work emails" }), _jsx("textarea", { id: "admin-invite-email", rows: 4, inputMode: "email", spellCheck: false, placeholder: "name@company.com\ncolleague@company.com", value: inviteEmail, disabled: busy, "aria-invalid": Boolean(inviteError || invitePlan?.overLimit), "aria-labelledby": "admin-invite-label", "aria-describedby": "admin-invite-help", onChange: (event) => { setInviteEmail(event.target.value); setInviteError(""); setInviteReport(null); } }), _jsx("small", { id: "admin-invite-help", className: inviteError || invitePlan?.overLimit ? "field-error" : "", children: inviteError || (invitePlan?.overLimit ? `Enter no more than ${MAX_INVITATIONS_PER_BATCH} unique email addresses at a time.` : `Up to ${MAX_INVITATIONS_PER_BATCH} addresses. Separate them with commas or new lines.`) })] }), invitePlan && invitePlan.candidates.length > 0 && _jsxs("div", { className: "admin-invite-preview", children: [_jsxs("p", { "aria-live": "polite", children: [readyInviteCount, " ready \u00B7 ", skippedInviteCount, " skipped", invitePlan.duplicateCount > 0 ? ` (${invitePlan.duplicateCount} duplicate${invitePlan.duplicateCount === 1 ? "" : "s"} ignored)` : ""] }), _jsx("ul", { "aria-label": "Email addresses to review", children: invitePlan.candidates.slice(0, MAX_INVITATIONS_PER_BATCH).map((candidate) => _jsxs("li", { children: [_jsx("span", { children: candidate.email }), _jsx("small", { className: candidate.status === "ready" ? "is-ready" : "is-skipped", children: invitationCandidateLabels[candidate.status] })] }, candidate.email)) }), invitePlan.overLimit && _jsxs("small", { children: ["Previewing the first ", MAX_INVITATIONS_PER_BATCH, " addresses."] })] }), _jsx("button", { className: "primary-button", type: "submit", disabled: busy, children: inviteProgress ? `Sending ${inviteProgress.current} of ${inviteProgress.total}…` : busy ? "Please wait…" : invitePlan?.overLimit ? `Reduce to ${MAX_INVITATIONS_PER_BATCH} emails` : readyInviteCount <= 1 ? "Send invitation" : `Send ${readyInviteCount} invitations` }), _jsx("p", { className: "sr-only", role: "status", children: inviteProgress ? `Sending invitation ${inviteProgress.current} of ${inviteProgress.total}.` : "" }), (inviteEmail || inviteError) && _jsx("button", { type: "button", className: "secondary-button", disabled: busy, onClick: () => { setInviteEmail(""); setInviteError(""); setInviteReport(null); }, children: "Cancel" }), inviteReport && _jsxs("div", { className: "admin-invite-report", children: [_jsxs("p", { role: "status", children: [sentInviteCount, " accepted by mail server \u00B7 ", localInviteCount, " saved locally \u00B7 ", reportAttentionCount, " need attention"] }), _jsx("ul", { "aria-label": "Invitation results", children: inviteReport.plan.candidates.map((candidate) => {
                                                                        const result = inviteReport.results.find((item) => item.email === candidate.email);
                                                                        const label = result ? invitationResultLabel(result) : invitationCandidateLabels[candidate.status];
                                                                        const succeeded = result?.status === "sent" || result?.status === "saved-locally";
                                                                        return _jsxs("li", { children: [_jsx("span", { children: candidate.email }), _jsx("small", { className: succeeded ? "is-ready" : "is-skipped", children: label })] }, candidate.email);
                                                                    }) }), inviteReport.plan.duplicateCount > 0 && _jsxs("small", { children: [inviteReport.plan.duplicateCount, " duplicate address", inviteReport.plan.duplicateCount === 1 ? " was" : "es were", " ignored."] }), _jsx("button", { type: "button", className: "secondary-button", onClick: () => setInviteReport(null), children: "Clear results" })] })] })] })] })] }), tab === "documents" && _jsx("div", { role: "tabpanel", "aria-label": "Documents", children: _jsx(GovernanceDocumentsPanel, { platform: platform, organizationId: organizationId, departmentName: departmentName, requestedInspection: requestedInspection, onInspectionRequestHandled: onInspectionRequestHandled }) }), tab === "sharing" && _jsx("div", { role: "tabpanel", "aria-label": "Sharing", children: _jsx(DirectSharingSettings, { platform: platform, organizationId: organizationId }) }), tab === "reviewers" && _jsxs("div", { role: "tabpanel", "aria-label": "Review permissions", className: "admin-tabpanel", children: [_jsx("div", { className: "island-seg is-filter", role: "group", "aria-label": "Filter review permissions", children: ["ACTIVE", "INACTIVE"].map((filter) => _jsxs("button", { type: "button", "aria-pressed": grantFilter === filter, onClick: () => setGrantFilter(filter), children: [titleCase(filter), _jsx("span", { className: "island-badge", children: reviewerGrants.filter((item) => item.status === filter).length })] }, filter)) }), _jsxs("div", { className: "island-split", children: [_jsx("div", { className: "island-main", children: reviewerGrants.filter((grant) => grant.status === grantFilter).length ? _jsx(IslandTable, { label: "Review permissions", minWidth: 680, columns: "minmax(180px, 1.4fr) minmax(130px, .9fr) minmax(180px, 1.3fr) 124px 84px", headers: ["REVIEWER", "COVERS", "DOCUMENTS", "STATUS", _jsx("span", { className: "sr-only", children: "Actions" })], children: reviewerGrants.filter((grant) => grant.status === grantFilter).map((grant) => {
                                                    const reviewer = data.members.find((member) => member.id === grant.reviewerMembershipId);
                                                    return _jsxs(IslandRow, { selected: lastCreatedGrantId === grant.id, className: grant.status === "INACTIVE" ? "is-muted" : "", children: [_jsx(IslandCell, { className: "island-row-cell is-name", children: _jsxs("span", { className: "island-row-name is-static", children: [_jsx("span", { className: "island-avatar is-small", "aria-hidden": "true", children: memberInitials(reviewer?.name ?? "Member") }), _jsx("span", { children: _jsxs("strong", { children: [reviewer?.name ?? "Member", lastCreatedGrantId === grant.id && _jsx("span", { className: "admin-new-tag", children: " New" })] }) })] }) }), _jsx(IslandCell, { children: grant.scope === "ORGANIZATION" ? "Whole organization" : departmentName(grant.departmentId) }), _jsx(IslandCell, { children: grantCoverageLabel(grant.scope) }), _jsxs(IslandCell, { className: "island-row-cell is-status", children: [_jsx("span", { className: `island-chip has-dot${grant.status === "ACTIVE" ? " tone-success" : ""}`, children: titleCase(grant.status) }), _jsx("small", { children: grantValidity(grant) })] }), _jsx(IslandCell, { className: "island-row-actions", children: grant.status === "ACTIVE" ? _jsx("button", { type: "button", className: "secondary-button", disabled: busy, onClick: () => setConfirmation({
                                                                        title: `Remove ${reviewer?.name ?? "this member"}'s review permission?`, description: "Previous decisions will be kept.", action: "Remove permission", run: () => deactivateReviewerGrant(platform, organizationId, grant.id),
                                                                    }), children: "Remove" }) : _jsx("span", { className: "island-action-slot", "aria-hidden": "true" }) })] }, grant.id);
                                                }) }) : _jsx("div", { className: "island island-empty", children: _jsxs("h3", { children: ["No ", grantFilter.toLowerCase(), " review permissions"] }) }) }), _jsxs("form", { id: "admin-grant-form", className: "island island-panel island-side admin-form-island admin-grant-form", "aria-labelledby": "admin-grant-title", onSubmit: submitReviewerGrant, children: [_jsx("h2", { id: "admin-grant-title", children: "Assign reviewer" }), _jsxs("label", { className: "organization-field", children: [_jsx("span", { children: "Reviewer" }), _jsxs("select", { id: "admin-reviewer-select", disabled: busy, value: reviewerId, "aria-invalid": grantSubmitted && !reviewerId, "aria-describedby": "admin-reviewer-help", onChange: (event) => setReviewerId(event.target.value), children: [_jsx("option", { value: "", children: "Choose an active member" }), data.members.filter((member) => member.status === "ACTIVE").map((member) => _jsxs("option", { value: member.id, children: [member.name, " \u00B7 ", member.email] }, member.id))] }), _jsx("small", { id: "admin-reviewer-help", className: grantSubmitted && !reviewerId ? "field-error" : "", children: grantSubmitted && !reviewerId ? "Choose a reviewer." : "" })] }), _jsxs("div", { className: "organization-field admin-grant-scope", children: [_jsx("span", { children: "Documents to review" }), _jsxs("div", { className: "island-seg is-filter", role: "group", "aria-label": "Review scope", children: [_jsx("button", { type: "button", "aria-pressed": reviewScope === "DEPARTMENT", disabled: busy, onClick: () => setReviewScope("DEPARTMENT"), children: "One department" }), _jsx("button", { type: "button", "aria-pressed": reviewScope === "ORGANIZATION", disabled: busy, onClick: () => setReviewScope("ORGANIZATION"), children: "Whole organization" })] })] }), reviewScope === "ORGANIZATION" && _jsx("p", { className: "island-meta", children: "Covers documents shared with the whole organization." }), reviewScope === "DEPARTMENT" && _jsxs("label", { className: "organization-field", children: [_jsx("span", { children: "Department" }), _jsxs("select", { id: "admin-review-department", disabled: busy, value: reviewDepartmentId, "aria-invalid": grantSubmitted && !reviewDepartmentId, "aria-describedby": "admin-review-department-help", onChange: (event) => setReviewDepartmentId(event.target.value), children: [_jsx("option", { value: "", children: "Choose department" }), data.departments.map((item) => _jsx("option", { value: item.id, children: item.name }, item.id))] }), _jsx("small", { id: "admin-review-department-help", className: grantSubmitted && !reviewDepartmentId ? "field-error" : "", children: grantSubmitted && !reviewDepartmentId ? "Choose a department." : "" })] }), overlappingGrant && _jsx("p", { className: "admin-feedback is-warning", role: "status", children: "Review permission already assigned for this scope." }), _jsxs("div", { className: "admin-grant-actions", children: [_jsx("button", { type: "submit", className: "primary-button", disabled: busy || overlappingGrant, children: busy ? "Saving…" : "Assign reviewer" }), _jsx("button", { type: "button", className: "secondary-button", disabled: busy, onClick: () => { setReviewerId(""); setReviewScope("DEPARTMENT"); setReviewDepartmentId(""); setGrantSubmitted(false); setError(""); }, children: "Cancel" })] })] })] })] })] }) }), confirmation && _jsx(IslandConfirm, { title: confirmation.title, description: confirmation.description, actionLabel: confirmation.action, busy: busy, error: error, onCancel: () => setConfirmation(null), onConfirm: confirmAction }), _jsx(ActionToast, { message: message, onDismiss: () => setMessage("") })] });
}
