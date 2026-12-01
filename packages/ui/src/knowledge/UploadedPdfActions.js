import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../shared/Icon";
const actions = [
    { key: "rename", label: "Rename", icon: "edit" },
    { key: "share", label: "Share", icon: "people" },
    { key: "download", label: "Download", icon: "download" },
    { key: "delete", label: "Delete", icon: "trash" },
];
export function UploadedPdfActions({ name, disabled, onAction }) {
    const menuId = useId();
    const trigger = useRef(null);
    const menu = useRef(null);
    const [openAt, setOpenAt] = useState(null);
    const open = openAt !== null && !disabled;
    useLayoutEffect(() => {
        const button = trigger.current;
        const panel = menu.current;
        if (!open || !button || !panel)
            return;
        panel.showPopover?.();
        const positionMenu = () => {
            const rect = button.getBoundingClientRect();
            const gap = 6;
            const fitsBelow = rect.bottom + gap + panel.offsetHeight <= window.innerHeight;
            panel.style.left = `${Math.max(gap, rect.right - panel.offsetWidth)}px`;
            panel.style.top = `${fitsBelow ? rect.bottom + gap : Math.max(gap, rect.top - gap - panel.offsetHeight)}px`;
        };
        positionMenu();
        panel.querySelectorAll('[role="menuitem"]')[openAt === "last" ? actions.length - 1 : 0]?.focus();
        const dismissOutside = (event) => {
            if (event.target instanceof Node && !panel.contains(event.target) && !button.contains(event.target))
                setOpenAt(null);
        };
        document.addEventListener("pointerdown", dismissOutside, true);
        window.addEventListener("resize", positionMenu);
        window.addEventListener("scroll", positionMenu, true);
        return () => {
            document.removeEventListener("pointerdown", dismissOutside, true);
            window.removeEventListener("resize", positionMenu);
            window.removeEventListener("scroll", positionMenu, true);
        };
    }, [open, openAt]);
    const close = () => {
        trigger.current?.focus({ preventScroll: true });
        setOpenAt(null);
    };
    return _jsxs(_Fragment, { children: [_jsx("button", { type: "button", ref: trigger, className: "island-icon-button", disabled: disabled, "aria-label": `Actions for ${name}`, "aria-haspopup": "menu", "aria-expanded": open, "aria-controls": open ? menuId : undefined, "data-tooltip": "More actions", onClick: () => setOpenAt(open ? null : "first"), onKeyDown: (event) => {
                    if (event.key !== "ArrowDown" && event.key !== "ArrowUp")
                        return;
                    event.preventDefault();
                    setOpenAt(event.key === "ArrowDown" ? "first" : "last");
                }, children: _jsx(Icon, { name: "more", size: 17 }) }), open && _jsx("div", { className: "uploaded-pdf-menu", ref: menu, id: menuId, role: "menu", "aria-label": `Actions for ${name}`, popover: typeof trigger.current?.showPopover === "function" ? "manual" : undefined, onBlur: event => {
                    if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)
                        && event.relatedTarget !== trigger.current)
                        setOpenAt(null);
                }, onKeyDown: event => {
                    if (event.key === "Tab" || event.key === "Escape") {
                        if (event.key === "Escape") {
                            event.preventDefault();
                            event.stopPropagation();
                        }
                        close();
                        return;
                    }
                    const items = [...event.currentTarget.querySelectorAll('[role="menuitem"]')];
                    const index = items.findIndex(item => item === event.target);
                    const next = {
                        Home: 0, End: items.length - 1,
                        ArrowDown: (index + 1) % items.length,
                        ArrowUp: (index - 1 + items.length) % items.length,
                    }[event.key];
                    if (next === undefined)
                        return;
                    event.preventDefault();
                    items[next]?.focus();
                }, children: actions.map(action => _jsxs("button", { type: "button", role: "menuitem", tabIndex: -1, className: action.key === "delete" ? "is-danger" : undefined, onClick: () => { close(); onAction(action.key); }, children: [_jsx(Icon, { name: action.icon, size: 15 }), action.label] }, action.key)) })] });
}
