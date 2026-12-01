import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
import { accountPasswordMaximumLength, accountPasswordMaximumLengthMessage } from "@arden/domain";
import { ApiError, systemSignIn } from "../shared/api-client";
import { AuthLayout } from "../sign-in/AuthLayout";
import { VisiblePasswordField } from "../sign-in/VisiblePasswordField";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function SystemSignInPage({ platform, needsInitialSetup, noticeMessage, onAuthenticated, onOpenSetup, onBackToMemberSignIn, }) {
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const handleSubmit = async (event) => {
        event.preventDefault();
        const normalizedEmail = email.trim();
        setEmail(normalizedEmail);
        if (!EMAIL_PATTERN.test(normalizedEmail)) {
            setError("Enter a valid email address.");
            return;
        }
        if (!password) {
            setError("Enter your password.");
            return;
        }
        if (password.length > accountPasswordMaximumLength) {
            setError(accountPasswordMaximumLengthMessage);
            return;
        }
        setBusy(true);
        setError(null);
        try {
            const session = await systemSignIn(platform, normalizedEmail, password);
            setPassword("");
            onAuthenticated(session);
        }
        catch (cause) {
            setError(cause instanceof ApiError && cause.message ? cause.message : "Sign in could not be completed.");
            setPassword("");
        }
        finally {
            setBusy(false);
        }
    };
    return (_jsx(AuthLayout, { children: _jsx("section", { className: "auth-card", "aria-labelledby": "system-signin-title", children: _jsxs("div", { className: "auth-card-main", children: [_jsx("h1", { id: "system-signin-title", children: "Root sign in" }), _jsx("p", { className: "auth-helper-text", style: { margin: "6px 0 18px" }, children: "Use the installation's Root account." }), noticeMessage && !error && (_jsx("div", { className: "auth-message is-success", role: "status", children: noticeMessage })), error && (_jsx("div", { className: "auth-message", role: "alert", children: error })), needsInitialSetup && (_jsxs("div", { className: "auth-message", role: "status", children: ["No Root has been created yet.", " ", _jsx("button", { type: "button", className: "auth-text-link", onClick: onOpenSetup, children: "Run first-time setup" })] })), _jsxs("form", { noValidate: true, onSubmit: handleSubmit, children: [_jsxs("label", { children: [_jsx("span", { children: "Root email" }), _jsx("input", { type: "email", value: email, onChange: (event) => setEmail(event.target.value), onBlur: (event) => setEmail(event.target.value.trim()), autoComplete: "username", placeholder: "sysadmin@example.com", maxLength: 320, required: true })] }), _jsx(VisiblePasswordField, { label: "Password", value: password, onChange: setPassword, autoComplete: "current-password", placeholder: "Enter your password" }), _jsx("button", { type: "submit", className: "auth-primary", disabled: busy, children: busy ? "Signing in…" : "Sign in to System Console" }), _jsx("div", { className: "auth-footer-links", children: _jsx("button", { type: "button", className: "auth-text-link", onClick: onBackToMemberSignIn, children: "\u2190 Back to member sign in" }) })] })] }) }) }));
}
