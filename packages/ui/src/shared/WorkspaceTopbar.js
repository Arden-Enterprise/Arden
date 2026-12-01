import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Icon } from "./Icon";
import { useEffect, useId, useRef, useState } from "react";
import { useWorkspaceNavigation } from "./WorkspaceNavigationContext";
import { useStatusIsland } from "./StatusIslandContext";
import { ToastContent } from "./ActionToast";
import { NotificationBell } from "../notifications/NotificationBell";
const ardenMark = new URL("../assets/arden-logo-white.png", import.meta.url).href;
function initials(label) {
    return label.split(/\s+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join("").toUpperCase();
}
/**
 * Workspace top bar. Its centre is the status island: it shows where the member is,
 * expands into the page's search (Ctrl K), morphs to announce completed actions and to confirm destructive ones.
 */
export function WorkspaceTopbar({ breadcrumb, crumbs: crumbSteps, previewLabel, contextOpen, onToggleContext, search, searchActive = false, panel, beforeNotifications, chrome = "full" }) {
    const navigation = useWorkspaceNavigation();
    const island = useStatusIsland();
    const menuButton = useRef(null);
    const islandRef = useRef(null);
    const wasOpen = useRef(false);
    const [searchOpen, setSearchOpen] = useState(false);
    useEffect(() => {
        if (navigation?.open)
            document.querySelector("#arden-primary-navigation .sidebar-nav-item:not(:disabled)")?.focus();
        else if (wasOpen.current && menuButton.current?.getClientRects().length)
            menuButton.current.focus();
        wasOpen.current = navigation?.open ?? false;
    }, [navigation?.open]);
    const hasSearch = Boolean(search);
    useEffect(() => {
        if (!hasSearch)
            return;
        const openSearch = (event) => {
            if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k")
                return;
            // Hidden pages stay mounted; only the visible top bar responds.
            if (!islandRef.current?.getClientRects().length)
                return;
            event.preventDefault();
            setSearchOpen(true);
        };
        window.addEventListener("keydown", openSearch);
        return () => window.removeEventListener("keydown", openSearch);
    }, [hasSearch]);
    useEffect(() => {
        if (searchOpen)
            requestAnimationFrame(() => islandRef.current?.querySelector("input")?.focus());
    }, [searchOpen]);
    const toast = island?.toast ?? null;
    const confirm = island?.confirm ?? null;
    const confirmTitleId = useId();
    const confirmDescriptionId = useId();
    const hasConfirm = Boolean(confirm);
    useEffect(() => {
        if (hasConfirm)
            requestAnimationFrame(() => islandRef.current?.querySelector(".status-island-confirm .secondary-button")?.focus());
    }, [hasConfirm]);
    const expanded = hasSearch && (searchOpen || searchActive);
    const mode = confirm ? "confirm" : panel ? "panel" : toast ? "toast" : expanded ? "search" : "idle";
    const crumbs = breadcrumb.split(" / ");
    const trail = crumbSteps ?? (crumbs.length > 1 ? crumbs.slice(1) : crumbs).map((label) => ({ label }));
    const reader = chrome === "reader";
    const closeSearch = () => {
        setSearchOpen(false);
        requestAnimationFrame(() => islandRef.current?.querySelector(".status-island-trigger")?.focus());
    };
    return (_jsxs("header", { className: `workspace-topbar${reader ? " is-reader" : ""}`, children: [_jsx("div", { className: "topbar-leading", children: navigation && _jsx("button", { ref: menuButton, type: "button", className: "topbar-menu-button", "aria-label": navigation.open ? "Close navigation" : "Open navigation", "aria-controls": "arden-primary-navigation", "aria-expanded": navigation.open, onClick: () => navigation.setOpen((open) => !open), children: _jsx(Icon, { name: navigation.open ? "close" : "menu", size: 18 }) }) }), _jsxs("div", { ref: islandRef, className: `status-island is-${mode}${reader && mode === "idle" ? " is-hidden" : ""}`, role: "region", "aria-label": "Status island", onKeyDown: (event) => {
                    if (event.key !== "Escape")
                        return;
                    if (confirm) {
                        event.stopPropagation();
                        if (!confirm.busy)
                            confirm.onCancel();
                    }
                    else if (mode === "search" && !searchActive) {
                        event.stopPropagation();
                        closeSearch();
                    }
                }, onBlur: (event) => { if (mode === "search" && !searchActive && !event.currentTarget.contains(event.relatedTarget))
                    setSearchOpen(false); }, children: [_jsx("div", { className: "status-island-live", role: "status", "aria-live": "polite", children: toast && mode === "toast" && _jsx("div", { className: "status-island-content status-island-toast", children: _jsx(ToastContent, { message: toast.message, onDismiss: toast.onDismiss, action: toast.action }) }) }), confirm && _jsxs("div", { className: "status-island-content status-island-confirm", role: "alertdialog", "aria-labelledby": confirmTitleId, "aria-describedby": confirmDescriptionId, children: [_jsx("span", { className: "status-island-confirm-mark", "aria-hidden": "true", children: _jsx(Icon, { name: "warning", size: 18 }) }), _jsxs("span", { className: "status-island-confirm-copy", children: [_jsx("strong", { id: confirmTitleId, "data-tooltip": confirm.title, children: confirm.title }), _jsx("span", { id: confirmDescriptionId, className: confirm.error ? "is-error" : "", role: confirm.error ? "alert" : undefined, "data-tooltip": confirm.error || confirm.description, children: confirm.error || confirm.description })] }), _jsx("button", { type: "button", className: "secondary-button", disabled: confirm.busy, onClick: confirm.onCancel, children: "Cancel" }), _jsx("button", { type: "button", className: "admin-danger-button", disabled: confirm.busy, onClick: confirm.onConfirm, children: confirm.busy ? "Working…" : confirm.actionLabel })] }), mode === "panel" && _jsx("div", { className: "status-island-content status-island-panel", children: panel }), mode === "search" && _jsxs("div", { className: "status-island-content status-island-search", children: [search, !searchActive && _jsx("button", { type: "button", className: "status-island-key", onClick: closeSearch, children: "Esc" })] }), mode === "idle" && !reader && _jsxs("div", { className: "status-island-content", children: [_jsx("span", { className: "status-island-mark", "aria-hidden": "true", children: initials(crumbs[0] ?? "Arden") }), _jsx("nav", { "aria-label": "Breadcrumb", children: _jsx("ol", { className: "topbar-breadcrumb", children: trail.map((crumb, index) => _jsx("li", { "aria-current": index === trail.length - 1 ? "page" : undefined, children: crumb.onSelect && index < trail.length - 1
                                            ? _jsx("button", { type: "button", className: "topbar-crumb-link", "data-tooltip": crumb.label, onClick: crumb.onSelect, children: crumb.label })
                                            : crumb.label }, `${index}:${crumb.label}`)) }) }), hasSearch && _jsxs("button", { type: "button", className: "status-island-trigger", "aria-label": "Search (Ctrl K)", "aria-keyshortcuts": "Control+k Meta+k", onClick: () => setSearchOpen(true), children: [_jsx(Icon, { name: "search", size: 14 }), _jsx("span", { "aria-hidden": "true", children: "Ctrl K" })] })] })] }), !reader && _jsxs("div", { className: "topbar-actions", children: [previewLabel && _jsx("span", { className: "preview-state", children: previewLabel }), beforeNotifications, _jsx(NotificationBell, {}), _jsx("button", { type: "button", className: "context-toggle", onClick: onToggleContext, "aria-expanded": contextOpen, "aria-controls": "arden-agent-panel", "aria-label": "Ask Arden", "data-tooltip": "Ask Arden", children: _jsx("img", { className: "context-toggle-mark", src: ardenMark, alt: "" }) })] })] }));
}
