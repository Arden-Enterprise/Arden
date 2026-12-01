import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { accountPasswordMaximumLength, accountPasswordMaximumLengthMessage, meetsAccountPasswordRequirements } from "@arden/domain";
import { beginGoogleSignIn, signIn, signUp, requestPasswordReset, resetPasswordFromLink, ApiError, } from "../shared/api-client";
import { AuthLayout } from "./AuthLayout";
import { GoogleMark } from "./GoogleMark";
import { NewPasswordField, accountPasswordRequirementMessage } from "./NewPasswordField";
import { UnconfirmedEmailDialog } from "./UnconfirmedEmailDialog";
import { VisiblePasswordField } from "./VisiblePasswordField";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function isValidEmail(value) {
    return EMAIL_PATTERN.test(value.trim());
}
export function SignInPage({ platform, onAuthenticated, onRecoveryComplete, onOpenSystemConsole, needsSystemSetup = false, initialMode = "sign-in", recoveryTokens = null, }) {
    const [mode, setMode] = useState(initialMode);
    const [fullName, setFullName] = useState("");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const checkEmailHeading = useRef(null);
    const [notice, setNotice] = useState(() => {
        if (typeof window === "undefined")
            return null;
        const searchParams = new URLSearchParams(window.location.search);
        const hash = window.location.hash;
        const hashParams = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
        const error = searchParams.get("error") || hashParams.get("error");
        if (error) {
            if (error === "verification_failed" ||
                error === "verify_unavailable" ||
                error === "otp_expired") {
                return {
                    text: "Email confirmation link is invalid or has expired. Please try signing in or request a new link.",
                    isSuccess: false,
                };
            }
            return { text: "Sign in could not be completed.", isSuccess: false };
        }
        const type = searchParams.get("type") || hashParams.get("type");
        if (type === "signup" || type === "email_change") {
            return {
                text: "Your email has been confirmed successfully! You can now sign in to your account.",
                isSuccess: true,
            };
        }
        const status = searchParams.get("status");
        return status === "error" ? { text: "Sign in could not be completed." } : null;
    });
    useEffect(() => {
        if (typeof window === "undefined")
            return;
        const searchParams = new URLSearchParams(window.location.search);
        const hashParams = new URLSearchParams(window.location.hash.slice(1));
        if (searchParams.has("type") ||
            searchParams.has("error") ||
            ["signup", "email_change"].includes(hashParams.get("type") ?? "") ||
            hashParams.has("error")) {
            try {
                window.history.replaceState(null, "", window.location.pathname);
            }
            catch { }
        }
    }, []);
    const [busy, setBusy] = useState(null);
    useEffect(() => {
        if (mode === "check-email" && busy === null)
            checkEmailHeading.current?.focus();
    }, [mode, busy]);
    const [unconfirmedEmail, setUnconfirmedEmail] = useState(null);
    const switchMode = (newMode) => {
        if (typeof window !== "undefined" && window.location.pathname === "/reset-password") {
            try {
                window.history.replaceState(null, "", "/");
            }
            catch { }
        }
        setMode(newMode);
        setNotice(null);
        setPassword("");
        setConfirmPassword("");
    };
    const handleSignIn = async (event) => {
        event.preventDefault();
        const normalizedEmail = email.trim();
        setEmail(normalizedEmail);
        if (!isValidEmail(normalizedEmail)) {
            setNotice({ text: "Enter a valid email address." });
            return;
        }
        if (!password) {
            setNotice({ text: "Enter your password." });
            return;
        }
        if (password.length > accountPasswordMaximumLength) {
            setNotice({ text: accountPasswordMaximumLengthMessage });
            return;
        }
        setBusy("submit");
        setNotice(null);
        try {
            await onAuthenticated(await signIn(platform, normalizedEmail, password));
        }
        catch (error) {
            if (error instanceof ApiError && error.code === "EMAIL_NOT_CONFIRMED") {
                setUnconfirmedEmail(normalizedEmail);
                setNotice({ text: "Check your email to verify your account." });
            }
            else {
                setNotice({ text: error instanceof Error ? error.message : "Sign in could not be completed." });
            }
        }
        finally {
            setBusy(null);
            setPassword("");
        }
    };
    const handleSignUp = async (event) => {
        event.preventDefault();
        const normalizedEmail = email.trim();
        setEmail(normalizedEmail);
        if (!isValidEmail(normalizedEmail)) {
            setNotice({ text: "Enter a valid email address." });
            return;
        }
        if (!fullName.trim()) {
            setNotice({ text: "Enter your name." });
            return;
        }
        if (password.length > accountPasswordMaximumLength) {
            setNotice({ text: accountPasswordMaximumLengthMessage });
            return;
        }
        if (!meetsAccountPasswordRequirements(password)) {
            setNotice({ text: accountPasswordRequirementMessage });
            return;
        }
        setBusy("submit");
        setNotice(null);
        try {
            await signUp(platform, normalizedEmail, password, fullName.trim());
            setNotice({
                text: "If email confirmation is required, check your inbox. Otherwise, sign in to continue.",
                isSuccess: true,
            });
            setMode("sign-in");
            setPassword("");
        }
        catch (cause) {
            if (cause instanceof ApiError && (cause.code === "ACCOUNT_ALREADY_EXISTS" || cause.status === 409)) {
                setNotice({ text: "An account with this email address already exists. Please sign in instead." });
                setMode("sign-in");
                setPassword("");
            }
            else if (cause instanceof ApiError && (cause.code === "INVALID_EMAIL" || cause.message === "Enter a valid email address.")) {
                setNotice({ text: "Enter a valid email address." });
            }
            else if (cause instanceof ApiError && cause.code === "ACCOUNT_SETUP_UNAVAILABLE") {
                setNotice({ text: "Your password meets the listed requirements, but account setup could not be completed. Try a different password or sign in." });
            }
            else if (cause instanceof ApiError && cause.message) {
                setNotice({ text: cause.message });
            }
            else {
                setNotice({ text: "Account setup could not be completed. Try again or sign in." });
            }
        }
        finally {
            setBusy(null);
        }
    };
    const handleForgotPassword = async (event) => {
        event.preventDefault();
        const normalizedEmail = email.trim();
        setEmail(normalizedEmail);
        if (!isValidEmail(normalizedEmail)) {
            setNotice({ text: "Enter a valid email address." });
            return;
        }
        setBusy("submit");
        setNotice(null);
        try {
            await requestPasswordReset(platform, normalizedEmail);
            setMode("check-email");
        }
        catch (cause) {
            setNotice({
                text: cause instanceof ApiError ? cause.message : "Password reset could not be requested. Try again later.",
            });
        }
        finally {
            setBusy(null);
        }
    };
    const handleResetPassword = async (event) => {
        event.preventDefault();
        if (!recoveryTokens) {
            setNotice({ text: "This reset link is invalid or has expired. Request a new link." });
            return;
        }
        if (password.length > accountPasswordMaximumLength) {
            setNotice({ text: accountPasswordMaximumLengthMessage });
            return;
        }
        if (password.length < 8) {
            setNotice({ text: "Password must be at least 8 characters long." });
            return;
        }
        if (password !== confirmPassword) {
            setNotice({ text: "Passwords do not match." });
            return;
        }
        setBusy("submit");
        setNotice(null);
        try {
            await resetPasswordFromLink(platform, {
                accessToken: recoveryTokens.accessToken,
                refreshToken: recoveryTokens.refreshToken,
                newPassword: password,
            });
            if (typeof window !== "undefined" && window.location.pathname === "/reset-password") {
                try {
                    window.history.replaceState(null, "", "/");
                }
                catch { }
            }
            onRecoveryComplete?.();
            setNotice({
                text: "Password updated successfully. You can now sign in with your new password.",
                isSuccess: true,
            });
            setMode("sign-in");
        }
        catch (cause) {
            setNotice({
                text: cause instanceof ApiError ? cause.message : "Couldn’t reset password.",
            });
        }
        finally {
            setBusy(null);
            setPassword("");
            setConfirmPassword("");
        }
    };
    const handleGoogle = async () => {
        setBusy("google");
        setNotice(null);
        try {
            const session = await beginGoogleSignIn(platform);
            if (session)
                await onAuthenticated(session);
        }
        catch (error) {
            setNotice({ text: error instanceof Error ? error.message : "Sign in could not be completed." });
            setBusy(null);
        }
    };
    return (_jsxs(AuthLayout, { children: [_jsxs("section", { className: "auth-card", "aria-labelledby": "auth-title", children: [_jsxs("div", { className: "auth-card-main", children: [mode === "sign-in" && (_jsxs(_Fragment, { children: [_jsx("h1", { id: "auth-title", children: "Sign in to your account" }), _jsxs("p", { className: "auth-new-account", children: ["New to Arden? ", _jsx("button", { type: "button", onClick: () => switchMode("register"), children: "Create an account" })] }), notice && (_jsx("div", { className: `auth-message ${notice.isSuccess ? "is-success" : ""}`, role: "alert", children: notice.text })), _jsxs("form", { noValidate: true, onSubmit: handleSignIn, children: [_jsxs("label", { children: [_jsx("span", { children: "Email address" }), _jsx("input", { type: "email", value: email, onChange: (event) => setEmail(event.target.value), onBlur: (event) => setEmail(event.target.value.trim()), autoComplete: "username", placeholder: "name@company.com", maxLength: 320, required: true })] }), _jsx(VisiblePasswordField, { label: "Password", value: password, onChange: setPassword, autoComplete: "current-password", placeholder: "Enter your password" }), _jsx("button", { type: "submit", className: "auth-primary", disabled: busy !== null, children: busy === "submit" ? "Signing in..." : "Sign in" }), _jsxs("div", { className: "auth-footer-links", children: [_jsx("button", { type: "button", className: "auth-text-link", onClick: () => switchMode("forgot-password"), children: "Forgot password?" }), onOpenSystemConsole && (_jsx("button", { type: "button", className: "auth-text-link", onClick: onOpenSystemConsole, children: needsSystemSetup ? "Create Root" : "System Console" }))] })] })] })), mode === "register" && (_jsxs(_Fragment, { children: [_jsx("h1", { id: "auth-title", children: "Create your account" }), _jsxs("p", { className: "auth-new-account", children: ["Already have an account? ", _jsx("button", { type: "button", onClick: () => switchMode("sign-in"), children: "Sign in" })] }), notice && (_jsx("div", { className: `auth-message ${notice.isSuccess ? "is-success" : ""}`, role: "alert", children: notice.text })), _jsxs("form", { noValidate: true, onSubmit: handleSignUp, children: [_jsxs("label", { children: [_jsx("span", { children: "Full name" }), _jsx("input", { type: "text", value: fullName, onChange: (event) => setFullName(event.target.value), placeholder: "Your name", maxLength: 200, required: true })] }), _jsxs("label", { children: [_jsx("span", { children: "Email address" }), _jsx("input", { type: "email", value: email, onChange: (event) => setEmail(event.target.value), onBlur: (event) => setEmail(event.target.value.trim()), autoComplete: "username", placeholder: "name@company.com", maxLength: 320, required: true })] }), _jsx(NewPasswordField, { value: password, onChange: setPassword }), _jsx("button", { type: "submit", className: "auth-primary", disabled: busy !== null, children: busy === "submit" ? "Creating account..." : "Create account" })] })] })), mode === "forgot-password" && (_jsxs(_Fragment, { children: [_jsx("h1", { id: "auth-title", children: "Reset your password" }), _jsxs("p", { className: "auth-new-account", children: ["Remember your password? ", _jsx("button", { type: "button", onClick: () => switchMode("sign-in"), children: "Sign in" })] }), notice && (_jsx("div", { className: `auth-message ${notice.isSuccess ? "is-success" : ""}`, role: "alert", children: notice.text })), _jsxs("form", { noValidate: true, onSubmit: handleForgotPassword, children: [_jsx("p", { className: "auth-helper-text", children: "Enter your email address and we will send you a password reset link." }), _jsxs("label", { children: [_jsx("span", { children: "Email address" }), _jsx("input", { type: "email", value: email, onChange: (event) => setEmail(event.target.value), onBlur: (event) => setEmail(event.target.value.trim()), autoComplete: "email", placeholder: "name@company.com", maxLength: 320, required: true })] }), _jsx("button", { type: "submit", className: "auth-primary", disabled: busy !== null, children: busy === "submit" ? "Sending link..." : "Send reset link" }), _jsx("div", { className: "auth-footer-links", children: _jsx("button", { type: "button", className: "auth-text-link", onClick: () => switchMode("sign-in"), children: "\u2190 Back to sign in" }) })] })] })), mode === "check-email" && (_jsxs(_Fragment, { children: [_jsx("h1", { id: "auth-title", ref: checkEmailHeading, tabIndex: -1, children: "Check your email" }), _jsx("div", { className: "auth-message is-success", role: "status", children: "If an account with this email exists, check your inbox for a password reset link. Open it to set a new password. Another link may take time." }), _jsx("button", { type: "button", className: "auth-primary", onClick: () => switchMode("forgot-password"), children: "Send another link" }), _jsx("div", { className: "auth-footer-links", children: _jsx("button", { type: "button", className: "auth-text-link", onClick: () => switchMode("sign-in"), children: "\u2190 Back to sign in" }) })] })), mode === "reset-password" && (_jsxs(_Fragment, { children: [_jsx("h1", { id: "auth-title", children: recoveryTokens ? "Set a new password" : "Reset link unavailable" }), notice && recoveryTokens && (_jsx("div", { className: `auth-message ${notice.isSuccess ? "is-success" : ""}`, role: "alert", children: notice.text })), !recoveryTokens ? (_jsxs(_Fragment, { children: [_jsx("p", { className: "auth-helper-text", children: "This reset link is invalid or has expired. Request a new link to continue." }), _jsx("button", { type: "button", className: "auth-primary", onClick: () => switchMode("forgot-password"), children: "Request a new link" }), _jsx("div", { className: "auth-footer-links", children: _jsx("button", { type: "button", className: "auth-text-link", onClick: () => switchMode("sign-in"), children: "\u2190 Back to sign in" }) })] })) : (_jsxs("form", { noValidate: true, onSubmit: handleResetPassword, children: [_jsx(VisiblePasswordField, { label: "New password", value: password, onChange: setPassword, autoComplete: "new-password", placeholder: "Enter new password (min. 8 characters)", minLength: 8 }), _jsx(VisiblePasswordField, { label: "Confirm new password", value: confirmPassword, onChange: setConfirmPassword, autoComplete: "new-password", placeholder: "Confirm new password", minLength: 8 }), _jsx("button", { type: "submit", className: "auth-primary", disabled: busy !== null, children: busy === "submit" ? "Updating password..." : "Update password" }), _jsxs("div", { className: "auth-footer-links", children: [_jsx("button", { type: "button", className: "auth-text-link", onClick: () => switchMode("sign-in"), children: "\u2190 Back to sign in" }), _jsx("button", { type: "button", className: "auth-text-link", onClick: () => switchMode("forgot-password"), children: "Request a new link" })] })] }))] }))] }), _jsx("div", { className: "auth-card-social", children: (mode === "sign-in" || mode === "register") && (_jsxs(_Fragment, { children: [_jsx("div", { className: "auth-divider", children: _jsx("span", { children: "OR CONTINUE WITH" }) }), _jsxs("button", { type: "button", className: "auth-google-button", onClick: handleGoogle, disabled: busy !== null, children: [_jsx(GoogleMark, {}), busy === "google" ? "Opening Google..." : "Continue with Google"] })] })) })] }), unconfirmedEmail && (_jsx(UnconfirmedEmailDialog, { email: unconfirmedEmail, onClose: () => setUnconfirmedEmail(null) }))] }));
}
