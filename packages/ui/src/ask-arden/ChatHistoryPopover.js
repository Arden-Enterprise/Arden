import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../shared/Icon";
import { groupChatHistory } from "./chatHistory";
/**
 * Non-modal history popover under the History button: search titles, chats grouped by last update,
 * the open chat marked. Escape, Close or a click outside returns focus to History.
 */
export function ChatHistoryPopover({ id, anchor, items, loading, error, currentId, openingId, onOpen, onRetry, onClose }) {
    const [query, setQuery] = useState("");
    const root = useRef(null), search = useRef(null);
    const groups = useMemo(() => groupChatHistory(items, new Date(), query), [items, query]);
    const latestClose = useRef(onClose);
    latestClose.current = onClose;
    useEffect(() => { search.current?.focus(); }, []);
    useEffect(() => {
        const outside = (event) => {
            const target = event.target;
            if (!root.current?.contains(target) && !anchor.current?.contains(target))
                latestClose.current();
        };
        document.addEventListener("mousedown", outside);
        return () => document.removeEventListener("mousedown", outside);
    }, [anchor]);
    const close = () => { onClose(); anchor.current?.focus(); };
    const rows = () => Array.from(root.current?.querySelectorAll(".ask-history-row:not(:disabled)") ?? []);
    const move = (event) => {
        if (event.key === "Escape") {
            event.stopPropagation();
            close();
            return;
        }
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp")
            return;
        const list = rows();
        if (!list.length)
            return;
        event.preventDefault();
        const index = list.indexOf(document.activeElement);
        if (event.key === "ArrowDown")
            list[index < 0 ? 0 : Math.min(index + 1, list.length - 1)].focus();
        else if (index <= 0)
            search.current?.focus();
        else
            list[index - 1].focus();
    };
    return _jsxs("section", { ref: root, id: id, className: "ask-history", role: "dialog", "aria-label": "Chat history", onKeyDown: move, children: [_jsxs("div", { className: "ask-history-search", children: [_jsx(Icon, { name: "search", size: 14 }), _jsx("label", { className: "sr-only", htmlFor: `${id}-search`, children: "Search chat titles" }), _jsx("input", { ref: search, id: `${id}-search`, type: "search", value: query, placeholder: "Search chat titles", onChange: (event) => setQuery(event.target.value) }), _jsx("button", { type: "button", className: "island-icon-button ask-history-close", "aria-label": "Close history", "data-tooltip": "Close history", onClick: close, children: _jsx(Icon, { name: "close", size: 13 }) })] }), _jsxs("div", { className: "ask-history-list", children: [loading && !items.length ? _jsxs("div", { className: "ask-history-skeleton", role: "status", "aria-label": "Loading chats", children: [_jsx("i", {}), _jsx("i", {}), _jsx("i", {}), _jsx("i", {})] })
                        : error && !items.length ? _jsxs("div", { className: "ask-history-note is-error", role: "alert", children: [_jsx("p", { children: error }), _jsx("button", { type: "button", className: "secondary-button", onClick: onRetry, children: "Try again" })] })
                            : !items.length ? _jsx("div", { className: "ask-history-note", children: "No chats yet." })
                                : !groups.length ? _jsxs("div", { className: "ask-history-note", role: "status", children: [_jsxs("p", { children: ["No chat titles match \u201C", query.trim(), "\u201D."] }), _jsx("button", { type: "button", className: "secondary-button", onClick: () => { setQuery(""); search.current?.focus(); }, children: "Clear search" })] })
                                    : groups.map((group) => _jsxs("div", { role: "group", "aria-labelledby": `${id}-${group.label}`, children: [_jsx("p", { id: `${id}-${group.label}`, className: "ask-history-group", children: group.label }), group.items.map((item) => _jsxs("button", { type: "button", className: "ask-history-row", "aria-current": item.id === currentId ? "page" : undefined, "aria-busy": item.id === openingId || undefined, disabled: Boolean(openingId) && item.id !== openingId, onClick: () => onOpen(item.id), children: [_jsx("span", { className: "ask-history-title", children: item.title }), item.id === openingId ? _jsx("span", { className: "ask-history-spinner", "aria-hidden": "true" })
                                                        : _jsx("span", { className: "ask-history-when", children: item.when })] }, item.id))] }, group.label)), error && items.length > 0 && _jsx("p", { className: "ask-history-inline-error", role: "alert", children: error })] }), _jsxs("p", { className: "ask-history-footer", children: [_jsx(Icon, { name: "lock", size: 11 }), "Only you can see your chats \u00B7 latest 50"] })] });
}
