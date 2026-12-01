import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useId, useRef } from "react";
import { Icon } from "../shared/Icon";
/**
 * A modal dialog. The compact form is the island used for short tasks such as a required reason: a 480px
 * island with an icon, a 17px title and a one-line subtitle; focus starts on the element marked
 * `data-autofocus`, else the form's first field, instead of the close button.
 */
export function KnowledgeDialog({ title, children, onClose, dismissible = true, confirmation = false, compact = false, subtitle, icon, tone = "default", className = "" }) {
    const dialogRef = useRef(null);
    const titleId = useId();
    const subtitleId = useId();
    useEffect(() => {
        const dialog = dialogRef.current;
        const previousFocus = document.activeElement;
        dialog?.showModal();
        if (compact)
            (dialog?.querySelector("[data-autofocus]")
                ?? dialog?.querySelector("form :is(input, select, textarea):not(:disabled)"))?.focus();
        return () => { dialog?.close(); if (previousFocus instanceof HTMLElement && previousFocus.isConnected)
            previousFocus.focus(); };
    }, [compact]);
    const dialogClass = ["knowledge-dialog", confirmation && "knowledge-confirm-dialog", compact && "is-compact",
        tone === "danger" && "is-danger", className].filter(Boolean).join(" ");
    return _jsxs("dialog", { className: dialogClass, ref: dialogRef, role: confirmation ? "alertdialog" : "dialog", "aria-modal": "true", "aria-labelledby": titleId, "aria-describedby": subtitle ? subtitleId : undefined, onCancel: (event) => { event.preventDefault(); if (dismissible)
            onClose(); }, children: [_jsxs("div", { className: "knowledge-dialog-heading", children: [icon && _jsx("span", { className: "knowledge-dialog-icon", children: _jsx(Icon, { name: icon, size: 16 }) }), _jsxs("div", { className: "knowledge-dialog-titles", children: [_jsx("h2", { id: titleId, children: title }), subtitle && _jsx("p", { id: subtitleId, className: "knowledge-dialog-subtitle", children: subtitle })] }), !confirmation && _jsx("button", { type: "button", className: "knowledge-icon-button", "aria-label": "Close dialog", autoFocus: !compact, disabled: !dismissible, onClick: onClose, children: _jsx(Icon, { name: "close", size: compact ? 16 : 18 }) })] }), children] });
}
