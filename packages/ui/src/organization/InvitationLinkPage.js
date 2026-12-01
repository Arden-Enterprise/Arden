import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { accountPasswordMaximumLength, accountPasswordMaximumLengthMessage, meetsAccountPasswordRequirements } from "@arden/domain";
import { AuthLayout } from "../sign-in/AuthLayout";
import { NewPasswordField, accountPasswordRequirementMessage } from "../sign-in/NewPasswordField";
import { UnconfirmedEmailDialog } from "../sign-in/UnconfirmedEmailDialog";
import { VisiblePasswordField } from "../sign-in/VisiblePasswordField";
import { acceptInvitation, ApiError, currentSession, getInvitationPreview, signIn, signOut as apiSignOut, signUp, } from "../shared/api-client";
import { invitationFeedback } from "./invitationFeedback";
/**
 * Renders the organization invitation acceptance and account registration page.
 */
export function InvitationLinkPage({ platform, token, authenticated = false, session = null, onSessionChange, onAccepted }) {
    const [invitation, setInvitation] = useState(null);
    const [loadingInvitation, setLoadingInvitation] = useState(true);
    const [invitationInvalid, setInvitationInvalid] = useState(false);
    const [mode, setMode] = useState("sign-in");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [fullName, setFullName] = useState("");
    const [signedIn, setSignedIn] = useState(authenticated || Boolean(session));
    const [currentAccountEmail, setCurrentAccountEmail] = useState(session?.actor?.email ?? null);
    const [unconfirmedEmail, setUnconfirmedEmail] = useState(null);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");
    useEffect(() => {
        let active = true;
        setLoadingInvitation(true);
        getInvitationPreview(platform, token)
            .then((preview) => {
            if (!active)
                return;
            setInvitation(preview);
            setEmail(preview.email);
            setLoadingInvitation(false);
        })
            .catch((cause) => {
            if (!active)
                return;
            if (cause instanceof ApiError && cause.status === 404) {
                setInvitationInvalid(true);
            }
            else {
                setError("Couldn’t load invitation details. Please check your connection and try again.");
            }
            setLoadingInvitation(false);
        });
        return () => { active = false; };
    }, [platform, token]);
    useEffect(() => {
        if (session) {
            setSignedIn(true);
            if (session.actor?.email)
                setCurrentAccountEmail(session.actor.email);
        }
    }, [session]);
    useEffect(() => {
        if (signedIn && !currentAccountEmail) {
            void currentSession(platform).then((resolved) => {
                if (resolved?.actor?.email)
                    setCurrentAccountEmail(resolved.actor.email);
                onSessionChange?.(resolved);
            }).catch(() => undefined);
        }
    }, [platform, signedIn, currentAccountEmail, onSessionChange]);
    const handleSignIn = async (event) => {
        event.preventDefault();
        setBusy(true);
        setError("");
        setMessage("");
        setEmail(email.trim());
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
            setError("Enter a valid email address.");
            setBusy(false);
            return;
        }
        if (invitation && email.trim().toLowerCase() !== invitation.email.toLowerCase()) {
            setError(`Use ${invitation.email}.`);
            setBusy(false);
            return;
        }
        if (!password) {
            setError("Enter your password.");
            setBusy(false);
            return;
        }
        try {
            const signedInSession = await signIn(platform, email.trim(), password);
            onSessionChange?.(signedInSession);
            setSignedIn(true);
            if (signedInSession.actor?.email)
                setCurrentAccountEmail(signedInSession.actor.email);
            await acceptInvitation(platform, token);
            const updatedSession = await currentSession(platform);
            onAccepted(updatedSession);
        }
        catch (cause) {
            if (cause instanceof ApiError && cause.code === "EMAIL_NOT_CONFIRMED") {
                setUnconfirmedEmail(email.trim());
                setError("Check your email to verify your account.");
            }
            else if (cause instanceof ApiError && cause.status === 401) {
                setError("Couldn’t sign in.");
            }
            else if (cause instanceof ApiError && cause.status === 404) {
                setError(`Invitation unavailable for ${email}.`);
            }
            else if (cause instanceof ApiError && cause.status >= 500) {
                setError("Couldn’t accept invitation.");
            }
            else if (cause instanceof ApiError && cause.status === 0) {
                setError("Couldn’t confirm invitation acceptance.");
            }
            else {
                setError("Invitation unavailable for this account.");
            }
        }
        finally {
            setBusy(false);
        }
    };
    const handleSignUp = async (event) => {
        event.preventDefault();
        setBusy(true);
        setError("");
        setMessage("");
        setEmail(email.trim());
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
            setError("Enter a valid email address.");
            setBusy(false);
            return;
        }
        if (invitation && email.trim().toLowerCase() !== invitation.email.toLowerCase()) {
            setError(`Use ${invitation.email}.`);
            setBusy(false);
            return;
        }
        if (!fullName.trim()) {
            setError("Enter your name.");
            setBusy(false);
            return;
        }
        if (password.length > accountPasswordMaximumLength) {
            setError(accountPasswordMaximumLengthMessage);
            setBusy(false);
            return;
        }
        if (!meetsAccountPasswordRequirements(password)) {
            setError(accountPasswordRequirementMessage);
            setBusy(false);
            return;
        }
        try {
            const redirectTo = typeof window !== "undefined" && window.location
                ? `${window.location.origin}/invite/${encodeURIComponent(token)}`
                : undefined;
            await signUp(platform, email.trim(), password, fullName.trim(), redirectTo);
            setMessage("If email confirmation is required, check your inbox. Otherwise, sign in to accept the invitation.");
            setMode("sign-in");
            setPassword("");
        }
        catch (cause) {
            if (cause instanceof ApiError && (cause.code === "ACCOUNT_ALREADY_EXISTS" || cause.status === 409)) {
                setError("Account already exists. Sign in.");
                setMode("sign-in");
                setPassword("");
            }
            else if (cause instanceof ApiError && cause.code === "ACCOUNT_SETUP_UNAVAILABLE") {
                setError("Your password meets the listed requirements, but account setup could not be completed. Try a different password or sign in.");
            }
            else if (cause instanceof ApiError && cause.message) {
                setError(cause.message);
            }
            else {
                setError("Couldn’t create account.");
            }
        }
        finally {
            setBusy(false);
        }
    };
    const handleAccept = async () => {
        setBusy(true);
        setError("");
        setMessage("");
        try {
            await acceptInvitation(platform, token);
            const updatedSession = await currentSession(platform);
            onAccepted(updatedSession);
        }
        catch (cause) {
            if (cause instanceof ApiError && cause.status === 404) {
                setError(currentAccountEmail
                    ? `Invitation unavailable for ${currentAccountEmail}.`
                    : "Invitation unavailable for this account.");
            }
            else if (cause instanceof ApiError && cause.status >= 500) {
                setError("Couldn’t accept invitation.");
            }
            else if (cause instanceof ApiError && cause.status === 0) {
                setError("Couldn’t confirm invitation acceptance.");
            }
            else {
                setError("Invitation unavailable for this account.");
            }
        }
        finally {
            setBusy(false);
        }
    };
    const changeAccount = async () => {
        setBusy(true);
        setError("");
        setMessage("");
        try {
            await apiSignOut(platform);
            onSessionChange?.(null);
            setSignedIn(false);
            setCurrentAccountEmail(null);
            setEmail(invitation?.email ?? "");
            setPassword("");
            setMessage("Sign in with the invited email.");
        }
        catch {
            setError("Couldn’t sign out.");
        }
        finally {
            setBusy(false);
        }
    };
    if (loadingInvitation) {
        return (_jsx(AuthLayout, { children: _jsx("section", { className: "auth-card", "aria-busy": "true", children: _jsx("div", { className: "auth-card-main", style: { textAlign: "center", padding: "40px 20px" }, children: _jsx("p", { style: { color: "var(--arden-text-secondary)", fontSize: "14px" }, children: "Checking invitation details\u2026" }) }) }) }));
    }
    if (invitationInvalid) {
        return (_jsx(AuthLayout, { children: _jsx("section", { className: "auth-card", "aria-labelledby": "invalid-invite-title", children: _jsxs("div", { className: "auth-card-main", style: { textAlign: "center" }, children: [_jsx("div", { style: { display: "flex", justifyContent: "center", marginBottom: "16px" }, children: _jsx("span", { className: "welcome-status", style: { color: "#f0b0a5", borderColor: "rgba(233, 151, 138, .34)" }, children: "INVALID INVITATION" }) }), _jsx("h1", { id: "invalid-invite-title", style: { marginTop: "12px", marginBottom: "16px" }, children: "Invitation link unavailable" }), _jsx("p", { style: { color: "var(--arden-text-secondary)", fontSize: "13px", lineHeight: "1.6", marginBottom: "24px" }, children: "This invitation link is invalid, has expired, or has already been accepted. Please contact your organization administrator to request a new invitation." }), _jsx("button", { type: "button", className: "auth-primary", onClick: () => { window.location.assign("/"); }, children: "Return to sign in" })] }) }) }));
    }
    const isAccountMismatch = Boolean(currentAccountEmail && invitation && currentAccountEmail.toLowerCase() !== invitation.email.toLowerCase());
    const feedback = invitationFeedback(error, message);
    return (_jsxs(AuthLayout, { children: [_jsx("section", { className: "auth-card", "aria-labelledby": "invitation-link-title", children: _jsxs("div", { className: "auth-card-main", children: [_jsx("div", { style: { display: "flex", justifyContent: "center" }, children: _jsx("span", { className: "welcome-status", children: "ORGANIZATION INVITATION" }) }), _jsx("h1", { id: "invitation-link-title", style: { marginTop: "16px", marginBottom: "6px" }, children: signedIn ? "Accept your invitation" : (invitation ? `Join ${invitation.organizationName}` : "Join your organization") }), invitation && (_jsxs("p", { style: { margin: "0 0 16px", textAlign: "center", fontSize: "12px", color: "var(--arden-text-secondary)" }, children: ["Invitation for ", _jsx("strong", { style: { color: "var(--arden-warm)" }, children: invitation.email })] })), feedback && (_jsx("div", { className: feedback.className, role: feedback.role, children: feedback.text })), signedIn ? (_jsx(_Fragment, { children: isAccountMismatch ? (_jsxs(_Fragment, { children: [_jsxs("div", { className: "auth-message", role: "alert", style: { marginBottom: "20px" }, children: ["You are signed in as ", _jsx("strong", { children: currentAccountEmail }), ", but this invitation was sent to ", _jsx("strong", { children: invitation?.email }), "."] }), _jsxs("div", { style: { display: "flex", flexDirection: "column", gap: "12px" }, children: [_jsxs("button", { type: "button", className: "auth-primary", disabled: busy, onClick: () => void changeAccount(), children: ["Sign out and use ", invitation?.email] }), session && session.memberships.length > 0 && (_jsx("button", { type: "button", className: "auth-text-link", disabled: busy, onClick: () => onAccepted(session), children: "\u2190 Continue to existing workspace" }))] })] })) : (_jsxs(_Fragment, { children: [_jsxs("div", { className: "auth-message is-success", role: "status", style: { marginBottom: "20px" }, children: ["You are signed in as ", _jsx("strong", { children: currentAccountEmail ?? invitation?.email ?? "your account" }), "."] }), _jsxs("div", { style: { display: "flex", flexDirection: "column", gap: "12px" }, children: [_jsx("button", { type: "button", className: "auth-primary", disabled: busy, onClick: () => void handleAccept(), children: busy ? "Accepting invitation…" : "Accept invitation" }), _jsx("button", { type: "button", className: "auth-text-link", disabled: busy, onClick: () => void changeAccount(), children: "Sign out and use another account" }), session && session.memberships.length > 0 && (_jsx("button", { type: "button", className: "auth-text-link", disabled: busy, onClick: () => onAccepted(session), children: "\u2190 Continue to existing workspace" }))] })] })) })) : (_jsxs(_Fragment, { children: [_jsx("p", { className: "auth-new-account", children: mode === "sign-in" ? (_jsxs(_Fragment, { children: ["Need an account?", " ", _jsx("button", { type: "button", onClick: () => { setMode("create-account"); setPassword(""); setError(""); setMessage(""); }, children: "Create account" })] })) : (_jsxs(_Fragment, { children: ["Already have an account?", " ", _jsx("button", { type: "button", onClick: () => { setMode("sign-in"); setPassword(""); setError(""); setMessage(""); }, children: "Sign in" })] })) }), mode === "sign-in" ? (_jsxs("form", { noValidate: true, onSubmit: (event) => void handleSignIn(event), children: [_jsxs("label", { children: [_jsx("span", { children: "Email address" }), _jsx("input", { autoComplete: "email", type: "email", required: true, maxLength: 320, placeholder: "name@company.com", value: email, onChange: (event) => setEmail(event.target.value), onBlur: (event) => setEmail(event.target.value.trim()) }), invitation && email.trim() && email.trim().toLowerCase() !== invitation.email.toLowerCase() && (_jsxs("span", { style: { color: "#f0b0a5", fontSize: "11px", marginTop: "4px" }, children: ["Email does not match invited address (", invitation.email, ")"] }))] }), _jsx(VisiblePasswordField, { label: "Password", value: password, onChange: setPassword, autoComplete: "current-password", placeholder: "Enter your password" }), _jsx("button", { type: "submit", className: "auth-primary", disabled: busy, children: busy ? "Signing in and accepting…" : "Sign in and accept invitation" })] })) : (_jsxs("form", { noValidate: true, onSubmit: (event) => void handleSignUp(event), children: [_jsxs("label", { children: [_jsx("span", { children: "Full name" }), _jsx("input", { autoComplete: "name", type: "text", required: true, maxLength: 200, placeholder: "Your full name", value: fullName, onChange: (event) => setFullName(event.target.value) })] }), _jsxs("label", { children: [_jsx("span", { children: "Email address" }), _jsx("input", { autoComplete: "email", type: "email", required: true, maxLength: 320, placeholder: "name@company.com", value: email, onChange: (event) => setEmail(event.target.value), onBlur: (event) => setEmail(event.target.value.trim()) }), invitation && email.trim() && email.trim().toLowerCase() !== invitation.email.toLowerCase() && (_jsxs("span", { style: { color: "#f0b0a5", fontSize: "11px", marginTop: "4px" }, children: ["Email does not match invited address (", invitation.email, ")"] }))] }), _jsx(NewPasswordField, { value: password, onChange: setPassword }), _jsx("button", { type: "submit", className: "auth-primary", disabled: busy, children: busy ? "Creating account…" : "Create account and accept" })] }))] }))] }) }), unconfirmedEmail && (_jsx(UnconfirmedEmailDialog, { email: unconfirmedEmail, onClose: () => setUnconfirmedEmail(null) }))] }));
}
