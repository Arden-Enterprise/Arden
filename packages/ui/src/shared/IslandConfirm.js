import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useId, useRef } from "react";
import { useStatusIsland } from "./StatusIslandContext";
/**
 * Asks to confirm a destructive action. Inside the workspace shell the status island
 * morphs into the confirmation; without the shell it falls back to a modal dialog.
 * Focus returns to the control that opened it when it closes.
 */
export function IslandConfirm(props) {
    const island = useStatusIsland();
    const setConfirm = island?.setConfirm;
    const { title, description, actionLabel, busy, error } = props;
    const handlers = useRef(props);
    handlers.current = props;
    useEffect(() => {
        if (!setConfirm)
            return; // The native dialog restores focus after leaving the top layer.
        const opener = document.activeElement;
        return () => { if (opener instanceof HTMLElement && opener.isConnected)
            opener.focus(); };
    }, [setConfirm]);
    useEffect(() => {
        if (!setConfirm)
            return;
        const value = { title, description, actionLabel, busy, error,
            onCancel: () => handlers.current.onCancel(), onConfirm: () => handlers.current.onConfirm() };
        setConfirm(value);
        return () => setConfirm((current) => current === value ? null : current);
    }, [setConfirm, title, description, actionLabel, busy, error]);
    return island ? null : _jsx(ConfirmDialog, { ...props });
}
function ConfirmDialog({ title, description, actionLabel, busy, error, onCancel, onConfirm }) {
    const dialog = useRef(null);
    const titleId = useId();
    useEffect(() => {
        const element = dialog.current;
        const opener = document.activeElement;
        element?.showModal();
        return () => {
            element?.close();
            if (opener instanceof HTMLElement && opener.isConnected)
                opener.focus();
        };
    }, []);
    return _jsxs("dialog", { ref: dialog, className: "organization-dialog admin-confirm", role: "alertdialog", "aria-modal": "true", "aria-labelledby": titleId, onCancel: (event) => { event.preventDefault(); if (!busy)
            onCancel(); }, children: [_jsx("h2", { id: titleId, children: title }), _jsx("p", { children: description }), error && _jsx("p", { className: "admin-feedback is-error", role: "alert", children: error }), _jsxs("div", { className: "organization-dialog-actions", children: [_jsx("button", { type: "button", className: "secondary-button", autoFocus: true, disabled: busy, onClick: onCancel, children: "Cancel" }), _jsx("button", { type: "button", className: "admin-danger-button", disabled: busy, onClick: onConfirm, children: busy ? "Working…" : actionLabel })] })] });
}
