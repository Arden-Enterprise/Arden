import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useState } from "react";
import { accountPasswordMaximumLength, accountPasswordMaximumLengthMessage } from "@arden/domain";
import { setAccountPassword, updateAccountPassword } from "../../shared/api-client";
import { initialsOf } from "../../app/AppSidebar";
import { Icon } from "../../shared/Icon";
export function AccountSettingsSection({ platform, session, organizationName, memberName = "Member", memberRole = "Member", memberDepartment, onRefreshSession, onSignOut, }) {
    const [currentPassword, setCurrentPassword] = useState("");
    const [newPassword, setNewPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const [success, setSuccess] = useState(null);
    const email = session?.actor.email ?? "sample@example.com";
    const isPreview = !session;
    const passwordSetupRequired = session?.account.passwordSetupRequired === true;
    const handlePasswordSubmit = async (event) => {
        event.preventDefault();
        setError(null);
        setSuccess(null);
        if (currentPassword.length > accountPasswordMaximumLength || newPassword.length > accountPasswordMaximumLength) {
            setError(accountPasswordMaximumLengthMessage);
            return;
        }
        if (newPassword.length < 8) {
            setError("Password must be at least 8 characters long.");
            return;
        }
        if (newPassword !== confirmPassword) {
            setError("Passwords do not match.");
            return;
        }
        if (!passwordSetupRequired && !currentPassword) {
            setError("Enter your current password.");
            return;
        }
        setBusy(true);
        try {
            if (passwordSetupRequired) {
                await setAccountPassword(platform, newPassword);
                setSuccess("Password has been set successfully.");
                await onRefreshSession?.();
            }
            else {
                await updateAccountPassword(platform, currentPassword, newPassword);
                setSuccess("Password updated successfully.");
            }
            setCurrentPassword("");
            setNewPassword("");
            setConfirmPassword("");
        }
        catch (err) {
            setError(err instanceof Error ? err.message : "Failed to update password.");
        }
        finally {
            setBusy(false);
        }
    };
    return (_jsxs("div", { className: "settings-section settings-account-section", children: [_jsx("div", { className: "settings-section-header", children: _jsx("h2", { children: "Account Settings" }) }), _jsxs("section", { className: "settings-card", "aria-labelledby": "settings-profile-heading", children: [_jsx("h3", { id: "settings-profile-heading", className: "settings-card-title", children: "Profile Information" }), _jsxs("div", { className: "settings-profile-summary", children: [_jsx("div", { className: "settings-avatar", "aria-hidden": "true", children: initialsOf(memberName || email) }), _jsxs("div", { className: "settings-profile-details", children: [_jsxs("div", { className: "settings-profile-name", children: [_jsx("strong", { children: memberName }), _jsx("span", { className: "island-chip settings-role-chip", children: memberRole })] }), _jsxs("div", { className: "settings-profile-meta", children: [_jsxs("span", { className: "settings-meta-item", children: [_jsx(Icon, { name: "review", size: 14 }), _jsx("span", { children: email })] }), memberDepartment && (_jsxs("span", { className: "settings-meta-item", children: [_jsx(Icon, { name: "work", size: 14 }), _jsx("span", { children: memberDepartment })] })), organizationName && (_jsxs("span", { className: "settings-meta-item", children: [_jsx(Icon, { name: "organization", size: 14 }), _jsx("span", { children: organizationName })] }))] })] })] })] }), _jsxs("section", { className: "settings-card", "aria-labelledby": "settings-security-heading", children: [_jsx("h3", { id: "settings-security-heading", className: "settings-card-title", children: "Security & Password" }), isPreview ? (_jsxs("div", { className: "settings-banner settings-banner-info", children: [_jsx(Icon, { name: "warning", size: 16 }), _jsxs("div", { children: [_jsx("strong", { children: "Not signed in" }), _jsx("p", { children: "Sign in to change your password." })] })] })) : (_jsxs(_Fragment, { children: [passwordSetupRequired ? (_jsxs("div", { className: "settings-banner settings-banner-notice", children: [_jsx(Icon, { name: "shield", size: 16 }), _jsx("span", { children: "Set a password to sign in with email." })] })) : null, error && (_jsxs("div", { className: "settings-banner settings-banner-error", role: "alert", children: [_jsx(Icon, { name: "warning", size: 16 }), _jsx("span", { children: error })] })), success && (_jsxs("div", { className: "settings-banner settings-banner-success", role: "status", children: [_jsx(Icon, { name: "check", size: 16 }), _jsx("span", { children: success })] })), _jsxs("form", { className: "settings-form", onSubmit: handlePasswordSubmit, children: [!passwordSetupRequired && (_jsxs("label", { className: "organization-field", children: [_jsx("span", { children: "Current password" }), _jsx("input", { type: "password", value: currentPassword, onChange: (event) => { setCurrentPassword(event.target.value); setError(null); }, autoComplete: "current-password", maxLength: accountPasswordMaximumLength, required: true, disabled: busy })] })), _jsxs("label", { className: "organization-field", children: [_jsx("span", { children: passwordSetupRequired ? "Create password" : "New password" }), _jsx("input", { type: "password", value: newPassword, onChange: (e) => { setNewPassword(e.target.value); setError(null); }, autoComplete: "new-password", placeholder: "At least 8 characters", minLength: 8, maxLength: accountPasswordMaximumLength, required: true, disabled: busy })] }), _jsxs("label", { className: "organization-field", children: [_jsx("span", { children: "Confirm password" }), _jsx("input", { type: "password", value: confirmPassword, onChange: (e) => { setConfirmPassword(e.target.value); setError(null); }, autoComplete: "new-password", placeholder: "Re-enter password", minLength: 8, maxLength: accountPasswordMaximumLength, required: true, disabled: busy })] }), _jsx("div", { className: "settings-form-actions", children: _jsx("button", { type: "submit", className: "primary-button", disabled: busy || !newPassword || !confirmPassword, children: busy ? "Saving..." : passwordSetupRequired ? "Set password" : "Update password" }) })] })] }))] }), _jsxs("section", { className: "settings-card", "aria-labelledby": "settings-session-heading", children: [_jsx("h3", { id: "settings-session-heading", className: "settings-card-title", children: "Session & Environment" }), _jsxs("dl", { className: "settings-details-list", children: [_jsxs("div", { children: [_jsx("dt", { children: "Client Platform" }), _jsx("dd", { children: platform === "desktop" ? "Windows Desktop App" : "Web Browser" })] }), _jsxs("div", { children: [_jsx("dt", { children: "Session State" }), _jsx("dd", { children: session ? "Authenticated" : "Signed out" })] }), session?.testMode && (_jsxs("div", { children: [_jsx("dt", { children: "Environment" }), _jsx("dd", { className: "settings-tag-test", children: "Local Test Mode (kiet-local)" })] })), session?.actor.id && (_jsxs("div", { children: [_jsx("dt", { children: "Account ID" }), _jsx("dd", { className: "settings-monospace", children: session.actor.id })] }))] }), onSignOut && (_jsx("div", { className: "settings-card-footer", children: _jsxs("button", { type: "button", className: "secondary-button is-danger", onClick: onSignOut, children: [_jsx(Icon, { name: "logout", size: 16 }), _jsx("span", { children: "Log out" })] }) }))] })] }));
}
