import { jsxs as _jsxs, jsx as _jsx } from "react/jsx-runtime";
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
const UnsavedContext = createContext({ setDirty() { }, requestLeave: (leave) => leave(),
    hasUnsaved: () => false });
export function RootUnsavedProvider({ organizationName, children }) {
    const dirty = useRef(new Set());
    const [pending, setPending] = useState(null);
    const titleId = useId();
    useEffect(() => {
        const warnBeforeClosing = (event) => {
            if (dirty.current.size === 0)
                return;
            event.preventDefault();
            event.returnValue = "";
        };
        window.addEventListener("beforeunload", warnBeforeClosing);
        return () => window.removeEventListener("beforeunload", warnBeforeClosing);
    }, []);
    const value = useMemo(() => ({
        setDirty(key, isDirty) { if (isDirty)
            dirty.current.add(key);
        else
            dirty.current.delete(key); },
        requestLeave(leave) { if (dirty.current.size === 0)
            leave();
        else
            setPending({ leave }); },
        hasUnsaved: () => dirty.current.size > 0,
    }), []);
    return _jsxs(UnsavedContext.Provider, { value: value, children: [children, pending && _jsx("div", { className: "root-overlay", children: _jsxs("div", { role: "alertdialog", "aria-modal": "true", "aria-labelledby": titleId, className: "root-confirm", onKeyDown: trapFocus, children: [_jsxs("h2", { id: titleId, children: ["You have unsaved changes in ", organizationName ?? "this organization"] }), _jsx("p", { children: "Leaving now discards them." }), _jsxs("div", { children: [_jsx("button", { type: "button", autoFocus: true, onClick: () => setPending(null), children: "Stay" }), _jsx("button", { type: "button", className: "is-primary", onClick: () => {
                                        dirty.current.clear();
                                        setPending(null);
                                        pending.leave();
                                    }, children: "Discard and switch" })] })] }) })] });
}
export function useRootUnsavedChanges() {
    return useContext(UnsavedContext);
}
/** Keeps Tab and Shift+Tab inside a modal dialog. */
export function trapFocus(event) {
    if (event.key !== "Tab")
        return;
    const focusable = [...event.currentTarget.querySelectorAll("button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])")];
    if (focusable.length === 0)
        return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
    }
    else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
    }
}
/** Left and Right arrows move between the tabs of a tablist and select the focused tab. */
export function moveBetweenTabs(event) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
        return;
    const tabs = [...event.currentTarget.querySelectorAll("[role='tab']:not(:disabled)")];
    const index = tabs.indexOf(document.activeElement);
    if (index < 0)
        return;
    event.preventDefault();
    const next = tabs[(index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
    next.focus();
    next.click();
}
