import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useState } from "react";
import { membershipAccessDescription, needsDepartmentAssignment } from "../shared/membershipAssignment";
import { AuthLayout } from "./AuthLayout";
export function WorkspaceSelectPage({ organizationName, memberships, onContinue, onBack, onCreateOrganization, testMode = false, }) {
    const [organizationInput, setOrganizationInput] = useState("");
    const [creating, setCreating] = useState(false);
    const [createError, setCreateError] = useState("");
    const [showCreate, setShowCreate] = useState(false);
    const [showAccountReady, setShowAccountReady] = useState(false);
    const isLive = memberships !== undefined;
    const choices = memberships?.filter((item) => item.status === "active") ?? [];
    const hasNoWorkspaces = isLive && choices.length === 0;
    // Decision 0041: only Root creates organizations; members join by invitation.
    const canCreate = Boolean(onCreateOrganization);
    const handleCreate = async (event) => {
        event.preventDefault();
        if (!onCreateOrganization)
            return;
        const trimmed = organizationInput.trim();
        if (!trimmed)
            return;
        setCreating(true);
        setCreateError("");
        try {
            await onCreateOrganization(trimmed);
            setOrganizationInput("");
            setShowCreate(false);
        }
        catch (error) {
            setCreateError(error instanceof Error ? error.message : "Organization setup could not be completed.");
        }
        finally {
            setCreating(false);
        }
    };
    if (hasNoWorkspaces && (showAccountReady || !canCreate)) {
        return (_jsx(AuthLayout, { wide: true, children: _jsx("section", { className: "auth-card auth-workspace-card", "aria-labelledby": "account-ready-title", children: _jsxs("div", { className: "auth-card-main", children: [_jsx("h1", { id: "account-ready-title", children: "Account setup complete" }), _jsx("p", { className: "auth-helper-text", style: { textAlign: "center", margin: "8px 0 20px" }, children: canCreate ? "Accept an invitation to join an organization, or create one below."
                                : "Your account isn’t in an organization yet. Ask your organization’s administrator to invite you." }), _jsxs("div", { className: "auth-footer-links", style: { justifyContent: "center" }, children: [canCreate && _jsx("button", { type: "button", className: "auth-text-link", onClick: () => setShowAccountReady(false), children: "Create an organization instead" }), _jsx("button", { type: "button", className: "auth-text-link", onClick: onBack, children: "Sign out" })] })] }) }) }));
    }
    return (_jsx(AuthLayout, { wide: true, children: _jsx("section", { className: "auth-card auth-workspace-card", "aria-labelledby": "workspace-select-title", children: _jsx("div", { className: "auth-card-main", children: (hasNoWorkspaces && canCreate) || showCreate ? (_jsxs(_Fragment, { children: [_jsx("h1", { id: "workspace-select-title", children: "Create your organization" }), createError && (_jsx("div", { className: "auth-message", role: "alert", children: createError })), _jsxs("form", { onSubmit: handleCreate, children: [_jsxs("label", { children: [_jsx("span", { children: "Organization name" }), _jsx("input", { type: "text", required: true, maxLength: 120, value: organizationInput, onChange: (event) => setOrganizationInput(event.target.value), placeholder: "e.g. Acme Corporation", autoFocus: true })] }), _jsx("button", { type: "submit", className: "auth-primary", disabled: creating, children: creating ? "Creating organization…" : "Create organization" }), hasNoWorkspaces && (_jsx("div", { className: "auth-footer-links", style: { justifyContent: "center" }, children: _jsx("button", { type: "button", className: "auth-text-link", onClick: () => setShowAccountReady(true), children: "Continue without creating an organization" }) })), _jsx("div", { className: "auth-footer-links", style: { justifyContent: "center" }, children: showCreate && choices.length > 0 ? (_jsx("button", { type: "button", className: "auth-text-link", onClick: () => {
                                            setShowCreate(false);
                                            setCreateError("");
                                        }, children: "\u2190 Back to workspaces" })) : (_jsx("button", { type: "button", className: "auth-text-link", onClick: onBack, children: isLive ? "Sign out" : "Back to sign in" })) })] })] })) : (_jsxs(_Fragment, { children: [!isLive && _jsx("span", { className: "auth-eyebrow", children: "DEMO WORKSPACE" }), _jsx("h1", { id: "workspace-select-title", children: "Choose your workspace" }), testMode && (_jsx("p", { className: "auth-helper-text", role: "status", style: { textAlign: "center", margin: "6px 0 12px", color: "var(--arden-accent)" }, children: "Test mode \u00B7 Emails disabled" })), isLive ? (_jsxs(_Fragment, { children: [_jsxs("div", { className: "workspace-choice-list", children: [choices.map((membership) => {
                                            const isAwaiting = needsDepartmentAssignment(membership);
                                            return (_jsxs("button", { type: "button", className: "workspace-choice-card", onClick: () => onContinue(membership.organization.id), children: [_jsxs("div", { className: "workspace-choice-header", children: [_jsx("strong", { children: membership.organization.name }), _jsx("span", { className: `workspace-status-badge ${isAwaiting ? "is-warning" : "is-active"}`, children: isAwaiting ? "AWAITING ASSIGNMENT" : "AVAILABLE" })] }), _jsx("span", { className: "workspace-choice-desc", children: isAwaiting
                                                            ? "Awaiting department assignment"
                                                            : membershipAccessDescription(membership) })] }, membership.organization.id));
                                        }), memberships?.filter((item) => !choices.includes(item)).map((membership) => (_jsxs("div", { className: "workspace-choice-card is-unavailable", children: [_jsxs("div", { className: "workspace-choice-header", children: [_jsx("strong", { children: membership.organization.name }), _jsx("span", { className: "workspace-status-badge is-muted", children: membership.status.toUpperCase() })] }), _jsx("span", { className: "workspace-choice-desc", children: "Access unavailable" })] }, membership.organization.id)))] }), onCreateOrganization && (_jsx("button", { type: "button", className: "auth-google-button", style: { marginTop: "6px" }, onClick: () => setShowCreate(true), children: "+ Create another organization" })), _jsx("div", { className: "auth-footer-links", style: { justifyContent: "center", marginTop: "16px" }, children: _jsx("button", { type: "button", className: "auth-text-link", onClick: onBack, children: "Sign out" }) })] })) : (_jsxs(_Fragment, { children: [_jsxs("div", { className: "workspace-choice-list", children: [_jsxs("div", { className: "workspace-choice-card is-selected", "aria-label": `${organizationName}, selected sample workspace`, children: [_jsxs("div", { className: "workspace-choice-header", children: [_jsx("strong", { children: organizationName }), _jsx("span", { className: "workspace-status-badge is-active", children: "SELECTED" })] }), _jsx("span", { className: "workspace-choice-desc", children: "Product Engineering \u00B7 Member" })] }), _jsxs("div", { className: "workspace-choice-card is-unavailable", children: [_jsxs("div", { className: "workspace-choice-header", children: [_jsx("strong", { children: "Research Sandbox" }), _jsx("span", { className: "workspace-status-badge is-muted", children: "UNAVAILABLE" })] }), _jsx("span", { className: "workspace-choice-desc", children: "Demo workspace" })] })] }), _jsx("button", { type: "button", className: "auth-primary", style: { marginTop: "16px" }, onClick: () => onContinue(), children: "Continue to workspace" }), _jsx("div", { className: "auth-footer-links", style: { justifyContent: "center", marginTop: "16px" }, children: _jsx("button", { type: "button", className: "auth-text-link", onClick: onBack, children: "Back to sign in" }) })] }))] })) }) }) }));
}
