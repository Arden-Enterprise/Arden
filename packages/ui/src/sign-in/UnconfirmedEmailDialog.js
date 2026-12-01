import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef } from "react";
/** Modal asking the user to verify their email before signing in (sign-in and invitation pages). */
export function UnconfirmedEmailDialog({ email, onClose }) {
    const dialog = useRef(null);
    useEffect(() => {
        const previous = document.activeElement;
        dialog.current?.showModal();
        return () => {
            dialog.current?.close();
            if (previous instanceof HTMLElement && previous.isConnected)
                previous.focus();
        };
    }, []);
    return (_jsxs("dialog", { ref: dialog, className: "organization-dialog admin-confirm", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "unconfirmed-email-title", onCancel: (event) => { event.preventDefault(); onClose(); }, children: [_jsx("div", { className: "organization-dialog-heading", children: _jsx("h2", { id: "unconfirmed-email-title", children: "Verify your email" }) }), _jsxs("p", { className: "organization-dialog-description", children: ["Check ", _jsx("strong", { children: email }), " for a verification link."] }), _jsx("div", { className: "organization-dialog-actions", children: _jsx("button", { type: "button", className: "auth-primary", autoFocus: true, onClick: onClose, children: "OK" }) })] }));
}
