import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
import { accountPasswordMaximumLength, accountPasswordMaximumLengthMessage, meetsAccountPasswordRequirements, } from "@arden/domain";
import { ApiError, completeSystemSetup } from "../shared/api-client";
import { AuthLayout } from "../sign-in/AuthLayout";
import { NewPasswordField, accountPasswordRequirementMessage } from "../sign-in/NewPasswordField";
import { VisiblePasswordField } from "../sign-in/VisiblePasswordField";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Matches the API schema for the one-time setup token. */
export const systemSetupTokenMaximumLength = 512;
export function SystemSetupPage({ platform, hasOrganizations, onCompleted, onOpenSystemSignIn, onBackToMemberSignIn, }) {
    const [setupToken, setSetupToken] = useState("");
    const [fullName, setFullName] = useState("");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const [alreadyCompleted, setAlreadyCompleted] = useState(false);
    const handleSubmit = async (event) => {
        event.preventDefault();
        const trimmedToken = setupToken.trim();
        const trimmedName = fullName.trim();
        const normalizedEmail = email.trim();
        setEmail(normalizedEmail);
        if (!trimmedToken) {
            setError("Enter the one-time setup token provided by your Arden operator.");
            return;
        }
        if (!trimmedName) {
            setError("Enter your name.");
            return;
        }
        if (!EMAIL_PATTERN.test(normalizedEmail)) {
            setError("Enter a valid email address.");
            return;
        }
        if (password.length > accountPasswordMaximumLength) {
            setError(accountPasswordMaximumLengthMessage);
            return;
        }
        if (!meetsAccountPasswordRequirements(password)) {
            setError(accountPasswordRequirementMessage);
            return;
        }
        if (password !== confirmPassword) {
            setError("Passwords do not match.");
            return;
        }
        setBusy(true);
        setError(null);
        try {
            const session = await completeSystemSetup(platform, {
                setupToken: trimmedToken,
                email: normalizedEmail,
                fullName: trimmedName,
                password,
            });
            setSetupToken("");
            setPassword("");
            setConfirmPassword("");
            onCompleted(session);
        }
        catch (cause) {
            if (cause instanceof ApiError && cause.code === "SYSTEM_SETUP_ALREADY_COMPLETED") {
                setAlreadyCompleted(true);
                setError("Root has already been created. Sign in as Root.");
            }
            else if (cause instanceof ApiError && cause.message) {
                setError(cause.message);
            }
            else {
                setError("Root could not be created. Please try again.");
            }
        }
        finally {
            setBusy(false);
        }
    };
    return (_jsx(AuthLayout, { wide: true, children: _jsx("section", { className: "auth-card auth-workspace-card", "aria-labelledby": "system-setup-title", children: _jsxs("div", { className: "auth-card-main", children: [_jsx("h1", { id: "system-setup-title", children: "Create Root" }), _jsx("p", { className: "auth-helper-text", style: { textAlign: "center", margin: "8px 0 20px" }, children: "Setup closes permanently after this account is created." }), error && (_jsx("div", { className: "auth-message", role: "alert", children: error })), alreadyCompleted ? (_jsxs("div", { style: { display: "grid", gap: "12px" }, children: [_jsx("button", { type: "button", className: "auth-primary", onClick: onOpenSystemSignIn, children: "Go to System Console sign in" }), onBackToMemberSignIn && (_jsx("div", { className: "auth-footer-links", style: { justifyContent: "center" }, children: _jsx("button", { type: "button", className: "auth-text-link", onClick: onBackToMemberSignIn, children: "\u2190 Back to member sign in" }) }))] })) : (_jsxs("form", { noValidate: true, onSubmit: handleSubmit, children: [_jsx(VisiblePasswordField, { label: "One-time setup token", value: setupToken, onChange: setSetupToken, autoComplete: "off", placeholder: "Provided by your Arden operator", maxLength: systemSetupTokenMaximumLength }), _jsxs("label", { children: [_jsx("span", { children: "Full name" }), _jsx("input", { type: "text", value: fullName, onChange: (event) => setFullName(event.target.value), placeholder: "System Operator", maxLength: 200, required: true })] }), _jsxs("label", { children: [_jsx("span", { children: "Root email" }), _jsx("input", { type: "email", value: email, onChange: (event) => setEmail(event.target.value), onBlur: (event) => setEmail(event.target.value.trim()), autoComplete: "username", placeholder: "root@example.com", maxLength: 320, required: true })] }), _jsx(NewPasswordField, { value: password, onChange: setPassword }), _jsx(VisiblePasswordField, { label: "Confirm password", value: confirmPassword, onChange: setConfirmPassword, autoComplete: "new-password", placeholder: "Re-enter your password" }), _jsx("button", { type: "submit", className: "auth-primary", disabled: busy, children: busy ? "Creating Root…" : "Create Root" }), _jsxs("div", { className: "auth-footer-links", style: { justifyContent: "center" }, children: [_jsx("button", { type: "button", className: "auth-text-link", onClick: onOpenSystemSignIn, children: "Already configured? System Console sign in" }), hasOrganizations && onBackToMemberSignIn && (_jsx("button", { type: "button", className: "auth-text-link", onClick: onBackToMemberSignIn, children: "\u2190 Back to member sign in" }))] })] }))] }) }) }));
}
