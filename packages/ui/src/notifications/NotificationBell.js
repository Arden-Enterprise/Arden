import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useId, useRef, useState } from "react";
import { useNotifications } from "./NotificationProvider";
function formatNotificationTime(value) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()))
        return "";
    return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}
export function NotificationBell() {
    const notifications = useNotifications();
    const [open, setOpen] = useState(false);
    const buttonRef = useRef(null);
    const closeRef = useRef(null);
    const dialogRef = useRef(null);
    const headingId = useId();
    useEffect(() => { setOpen(false); }, [notifications?.organizationId]);
    useEffect(() => {
        if (!open)
            return;
        const focusFrame = requestAnimationFrame(() => closeRef.current?.focus());
        return () => cancelAnimationFrame(focusFrame);
    }, [open]);
    if (!notifications?.enabled)
        return null;
    const close = () => {
        setOpen(false);
        requestAnimationFrame(() => buttonRef.current?.focus());
    };
    const onDialogKeyDown = (event) => {
        if (event.key === "Escape") {
            event.preventDefault();
            close();
            return;
        }
        if (event.key !== "Tab")
            return;
        const focusable = dialogRef.current?.querySelectorAll('button:not(:disabled), [href], [tabindex]:not([tabindex="-1"])');
        if (!focusable?.length)
            return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
        }
        else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    };
    const openNotification = (item) => {
        void notifications.markRead(item.id);
        if (!item.target)
            return;
        notifications.openTarget(item.target);
        close();
    };
    return _jsxs(_Fragment, { children: [_jsxs("button", { ref: buttonRef, type: "button", className: "notification-bell", "aria-label": `Notifications${notifications.unreadCount ? `, ${notifications.unreadCount} unread` : ""}`, "aria-haspopup": "dialog", "aria-expanded": open, "aria-controls": "arden-notification-dialog", "data-tooltip": "Notifications", onClick: () => {
                    const next = !open;
                    setOpen(next);
                    if (next)
                        void notifications.refresh();
                }, children: [_jsx("svg", { "aria-hidden": "true", viewBox: "0 0 24 24", focusable: "false", children: _jsx("path", { d: "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" }) }), notifications.unreadCount > 0 && _jsx("span", { className: "notification-badge", "aria-hidden": "true", children: notifications.unreadCount > 99 ? "99+" : notifications.unreadCount })] }), open && _jsxs("div", { className: "notification-layer", children: [_jsx("button", { className: "notification-scrim", type: "button", "aria-label": "Close notifications", onClick: close }), _jsxs("section", { ref: dialogRef, id: "arden-notification-dialog", className: "notification-dialog", role: "dialog", "aria-modal": "true", "aria-labelledby": headingId, onKeyDown: onDialogKeyDown, children: [_jsxs("header", { className: "notification-dialog-header", children: [_jsx("h2", { id: headingId, children: "Notifications" }), _jsx("button", { ref: closeRef, type: "button", className: "notification-close", "aria-label": "Close notifications", onClick: close, children: "\u00D7" })] }), _jsxs("div", { className: "notification-controls", children: [_jsxs("div", { className: "notification-filter", role: "group", "aria-label": "Filter notifications", children: [_jsx("button", { type: "button", "aria-pressed": notifications.filter === "all", onClick: () => {
                                                    notifications.setFilter("all");
                                                }, children: "All" }), _jsx("button", { type: "button", "aria-pressed": notifications.filter === "unread", onClick: () => {
                                                    notifications.setFilter("unread");
                                                }, children: "Unread" })] }), _jsx("button", { type: "button", className: "notification-mark-all", disabled: notifications.unreadCount === 0, onClick: () => void notifications.markAllRead(), children: "Mark all read" })] }), notifications.realtimeAvailable === false && _jsx("p", { className: "notification-offline", role: "status", children: "Live updates paused. Reopen to refresh." }), notifications.error && _jsxs("div", { className: "notification-error", role: "alert", children: [_jsx("span", { children: notifications.error }), _jsx("button", { type: "button", onClick: () => void notifications.refresh(), children: "Retry" })] }), _jsxs("div", { className: "notification-list", "aria-live": "polite", "aria-busy": notifications.loading, children: [notifications.items.map(item => _jsxs("button", { type: "button", className: `notification-item${item.readAt ? "" : " is-unread"}`, "aria-label": `${item.message}${item.readAt ? "" : ", unread"}`, onClick: () => openNotification(item), children: [_jsx("span", { className: "notification-unread-dot", "aria-hidden": "true" }), _jsxs("span", { className: "notification-item-copy", children: [_jsx("span", { children: item.message }), _jsx("time", { dateTime: item.createdAt, children: formatNotificationTime(item.createdAt) })] }), item.target && _jsx("span", { className: "notification-open-mark", "aria-hidden": "true", children: "\u203A" })] }, item.id)), !notifications.loading && notifications.items.length === 0 && !notifications.error && _jsx("p", { className: "notification-empty", children: notifications.filter === "unread" ? "No unread notifications." : "No notifications yet." }), notifications.loading && notifications.items.length === 0 && _jsx("p", { className: "notification-empty", role: "status", children: "Loading notifications\u2026" })] }), notifications.nextCursor && _jsx("button", { type: "button", className: "notification-load-more", disabled: notifications.loading, onClick: () => void notifications.loadMore(), children: notifications.loading ? "Loading…" : "Load more" })] })] })] });
}
