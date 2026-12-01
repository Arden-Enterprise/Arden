import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef } from "react";
import { Icon } from "./Icon";
import { useStatusIsland } from "./StatusIslandContext";
const toastDurationMs = 5000;
/**
 * Announces a completed action. Inside the workspace shell the status island
 * renders it; without the shell it falls back to a floating island.
 * An optional action (for example Undo) runs once and dismisses the toast.
 */
export function ActionToast({ message, onDismiss, action }) {
    const island = useStatusIsland();
    const dismiss = useRef(onDismiss);
    dismiss.current = onDismiss;
    const actionRef = useRef(action);
    actionRef.current = action;
    const actionLabel = action?.label;
    const setIslandToast = island?.setToast;
    useEffect(() => {
        if (!message)
            return;
        const toast = { message, onDismiss: () => dismiss.current(),
            action: actionLabel ? { label: actionLabel, run: () => { actionRef.current?.run(); dismiss.current(); } } : undefined };
        setIslandToast?.(toast);
        const timeout = window.setTimeout(() => dismiss.current(), toastDurationMs);
        return () => {
            window.clearTimeout(timeout);
            setIslandToast?.((current) => current === toast ? null : current);
        };
    }, [message, actionLabel, setIslandToast]);
    if (!message || island)
        return null;
    return _jsx("div", { className: "arden-action-toast", role: "status", "aria-live": "polite", children: _jsx(ToastContent, { message: message, onDismiss: onDismiss, action: action ? { label: action.label, run: () => { action.run(); onDismiss(); } } : undefined }) });
}
export function ToastContent({ message, onDismiss, action }) {
    return _jsxs(_Fragment, { children: [_jsx("span", { "aria-hidden": "true", className: "arden-toast-mark", children: _jsx(Icon, { name: "check", size: 16 }) }), _jsx("span", { className: "arden-toast-message", children: message }), action && _jsx("button", { type: "button", className: "arden-toast-action", onClick: action.run, children: action.label }), _jsx("button", { type: "button", className: "arden-toast-dismiss", onClick: onDismiss, "aria-label": "Dismiss notification", children: _jsx(Icon, { name: "close", size: 14 }) })] });
}
