import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef } from "react";
export function DiscardChangesDialog({ exiting, onCancel, onDiscard, switchingMember = false }) {
    const dialogRef = useRef(null);
    useEffect(() => {
        const dialog = dialogRef.current;
        const previousFocus = document.activeElement;
        dialog?.showModal();
        return () => {
            dialog?.close();
            if (previousFocus instanceof HTMLElement && previousFocus.isConnected)
                previousFocus.focus();
        };
    }, []);
    return (_jsxs("dialog", { ref: dialogRef, className: "discard-dialog", "aria-labelledby": "discard-title", "aria-describedby": "discard-description", onCancel: (event) => { event.preventDefault(); onCancel(); }, onKeyDown: (event) => {
            if (event.key !== "Tab")
                return;
            const buttons = event.currentTarget.querySelectorAll("button");
            const first = buttons[0];
            const last = buttons[buttons.length - 1];
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last?.focus();
            }
            else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first?.focus();
            }
        }, children: [_jsx("span", { className: "meta-label", children: "UNSAVED CHANGES" }), _jsx("h2", { id: "discard-title", children: switchingMember ? "Switch preview member?" : exiting ? "Exit this preview?" : "Discard changes?" }), _jsx("p", { id: "discard-description", children: switchingMember
                    ? "This member’s demo notes and drafts will be cleared."
                    : exiting
                        ? "Demo changes will be cleared."
                        : "Unsaved changes will be lost." }), _jsxs("div", { className: "dialog-actions", children: [_jsx("button", { type: "button", className: "secondary-button", autoFocus: true, onClick: onCancel, children: "Keep working" }), _jsx("button", { type: "button", className: "primary-button", onClick: onDiscard, children: switchingMember ? "Discard and switch" : exiting ? "Discard and exit" : "Discard changes" })] })] }));
}
