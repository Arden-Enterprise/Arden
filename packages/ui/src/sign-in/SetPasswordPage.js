import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
import { accountPasswordMaximumLength, accountPasswordMaximumLengthMessage, meetsAccountPasswordRequirements } from "@arden/domain";
import { setAccountPassword } from "../shared/api-client";
import { AuthLayout } from "./AuthLayout";
import { NewPasswordField, accountPasswordRequirementMessage } from "./NewPasswordField";
const text = { title: "Create your Arden password", eyebrow: "GOOGLE ACCOUNT VERIFIED", password: "New password", confirm: "Confirm password", placeholder: "Create a secure password", action: "Create password", busy: "Creating password...", mismatch: "Passwords do not match.", error: "Password could not be created." };
export function SetPasswordPage({ platform, email, onComplete }) {
    const [password, setPassword] = useState("");
    const [confirmation, setConfirmation] = useState("");
    const [notice, setNotice] = useState(null);
    const [busy, setBusy] = useState(false);
    const submit = async (event) => {
        event.preventDefault();
        if (password.length > accountPasswordMaximumLength)
            return setNotice(accountPasswordMaximumLengthMessage);
        if (!meetsAccountPasswordRequirements(password))
            return setNotice(accountPasswordRequirementMessage);
        if (password !== confirmation)
            return setNotice(text.mismatch);
        setBusy(true);
        setNotice(null);
        try {
            await onComplete(await setAccountPassword(platform, password));
        }
        catch (error) {
            setNotice(error instanceof Error ? error.message : text.error);
            setBusy(false);
        }
    };
    return (_jsx(AuthLayout, { children: _jsx("section", { className: "auth-card auth-password-card", "aria-labelledby": "password-title", children: _jsxs("div", { className: "auth-card-main", children: [_jsx("span", { className: "auth-eyebrow", children: text.eyebrow }), _jsx("h1", { id: "password-title", children: text.title }), email && _jsx("span", { className: "auth-account-email", children: email }), notice && _jsx("div", { className: "auth-message", role: "alert", children: notice }), _jsxs("form", { noValidate: true, onSubmit: submit, children: [_jsx(NewPasswordField, { label: text.password, placeholder: text.placeholder, value: password, onChange: setPassword }), _jsxs("label", { children: [_jsx("span", { children: text.confirm }), _jsx("input", { type: "password", value: confirmation, onChange: (event) => setConfirmation(event.target.value), autoComplete: "new-password", placeholder: text.placeholder, minLength: 8, maxLength: accountPasswordMaximumLength, required: true })] }), _jsx("button", { type: "submit", className: "auth-primary", disabled: busy, children: busy ? text.busy : text.action })] })] }) }) }));
}
