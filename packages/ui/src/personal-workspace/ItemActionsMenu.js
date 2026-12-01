import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../shared/Icon";
const MENU_WIDTH = 240;
/**
 * `···` menu for a private note or collection, used on sidebar rows and in the page header.
 * Real buttons with menu roles; Escape, Tab and outside clicks close it and return focus to the trigger.
 * The popover is fixed-positioned against the trigger so the scrolling sidebar cannot clip it.
 */
export function ItemActionsMenu({ actions, label, placement = "side", triggerClassName = "pn-icon-button", disabled = false, onOpenChange }) {
    const [open, setOpen] = useState(false);
    const [mode, setMode] = useState("main");
    const [position, setPosition] = useState({ visibility: "hidden" });
    const trigger = useRef(null);
    const menu = useRef(null);
    const menuId = useId();
    const onOpenChangeRef = useRef(onOpenChange);
    onOpenChangeRef.current = onOpenChange;
    const close = (returnFocus) => {
        setOpen(false);
        setMode("main");
        onOpenChangeRef.current?.(false);
        if (returnFocus)
            trigger.current?.focus();
    };
    useLayoutEffect(() => {
        if (!open || !trigger.current || !menu.current)
            return;
        const anchor = trigger.current.getBoundingClientRect();
        // A transformed or contained ancestor can become the containing block of a fixed element; measure its origin.
        menu.current.style.left = "0px";
        menu.current.style.top = "0px";
        const box = menu.current.getBoundingClientRect();
        const originX = box.left;
        const originY = box.top;
        const width = box.width || MENU_WIDTH;
        const height = box.height;
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;
        let left = placement === "side" ? anchor.right + 8 : anchor.right - width;
        let top = placement === "side" ? anchor.top - 6 : anchor.bottom + 6;
        if (left + width > viewportWidth - 8)
            left = Math.max(8, Math.min(anchor.left, viewportWidth - width - 8));
        if (placement === "side" && left < anchor.right && left + width > anchor.left)
            top = anchor.bottom + 6;
        if (top + height > viewportHeight - 8)
            top = Math.max(8, viewportHeight - height - 8);
        setPosition({ left: Math.max(8, left) - originX, top: top - originY });
    }, [open, mode, placement]);
    useEffect(() => {
        if (!open)
            return;
        menu.current?.querySelector("[role=menuitem]:not(:disabled)")?.focus();
    }, [open, mode]);
    useEffect(() => {
        if (!open)
            return;
        const onPointer = (event) => {
            const target = event.target;
            if (menu.current?.contains(target) || trigger.current?.contains(target))
                return;
            close(false);
            // Focus returns to the trigger unless the click moved it somewhere useful.
            requestAnimationFrame(() => {
                if (!document.activeElement || document.activeElement === document.body)
                    trigger.current?.focus();
            });
        };
        const onViewportChange = (event) => {
            if (event.type === "scroll" && menu.current?.contains(event.target))
                return;
            close(false);
        };
        document.addEventListener("pointerdown", onPointer);
        window.addEventListener("resize", onViewportChange);
        window.addEventListener("scroll", onViewportChange, true);
        return () => {
            document.removeEventListener("pointerdown", onPointer);
            window.removeEventListener("resize", onViewportChange);
            window.removeEventListener("scroll", onViewportChange, true);
        };
    }, [open]);
    const choose = (run, returnFocus = true) => {
        close(returnFocus);
        run();
    };
    const onKeyDown = (event) => {
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            close(true);
            return;
        }
        if (event.key === "Tab") {
            event.preventDefault();
            close(true);
            return;
        }
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key))
            return;
        event.preventDefault();
        const items = [...(menu.current?.querySelectorAll("[role=menuitem]:not(:disabled)") ?? [])];
        if (!items.length)
            return;
        const index = items.indexOf(document.activeElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
            : event.key === "ArrowDown" ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
        items[next]?.focus();
    };
    const kindLabel = actions.kind === "note" ? "Note" : "Collection";
    return _jsxs(_Fragment, { children: [_jsx("button", { type: "button", ref: trigger, className: triggerClassName, "aria-label": label, "data-tooltip": label, disabled: disabled, "aria-haspopup": "menu", "aria-expanded": open, "aria-controls": open ? menuId : undefined, onClick: () => {
                    if (open) {
                        close(false);
                        return;
                    }
                    setPosition({ visibility: "hidden" });
                    setMode("main");
                    setOpen(true);
                    onOpenChangeRef.current?.(true);
                }, children: _jsx(Icon, { name: "more", size: 15 }) }), open && _jsx("div", { ref: menu, id: menuId, className: "pn-menu", role: "menu", "aria-label": `Actions for ${actions.title}`, style: { position: "fixed", ...position }, onKeyDown: onKeyDown, children: mode === "main" ? _jsxs(_Fragment, { children: [_jsx("div", { className: "pn-menu-label", "aria-hidden": "true", children: kindLabel }), _jsxs("button", { type: "button", role: "menuitem", disabled: !actions.saved, onClick: () => choose(actions.onToggleFavorite), children: [_jsx(Icon, { name: "star", size: 15 }), _jsx("span", { children: actions.favorite ? "Remove from favorites" : "Add to favorites" })] }), _jsx("div", { className: "pn-menu-separator", role: "separator" }), _jsxs("button", { type: "button", role: "menuitem", disabled: !actions.saved, onClick: () => choose(actions.onDuplicate), children: [_jsx(Icon, { name: "copy", size: 15 }), _jsx("span", { children: "Duplicate" })] }), _jsxs("button", { type: "button", role: "menuitem", onClick: () => choose(actions.onRename, false), children: [_jsx(Icon, { name: "edit", size: 15 }), _jsx("span", { children: "Rename" })] }), actions.onImportPdf && _jsxs("button", { type: "button", role: "menuitem", onClick: () => choose(actions.onImportPdf, false), children: [_jsx(Icon, { name: "pdf", size: 15 }), _jsx("span", { children: "Import PDF" })] }), _jsxs("button", { type: "button", role: "menuitem", "aria-haspopup": "menu", onClick: () => setMode("move"), children: [_jsx(Icon, { name: "move", size: 15 }), _jsx("span", { className: "pn-menu-grow", children: "Move to" }), _jsx(Icon, { name: "chevron", size: 13 })] }), actions.order && _jsxs(_Fragment, { children: [_jsxs("button", { type: "button", role: "menuitem", disabled: !actions.order.canMoveUp, onClick: () => choose(actions.order.onMoveUp), children: [_jsx(Icon, { name: "arrow-up", size: 15 }), _jsx("span", { children: "Move up" })] }), _jsxs("button", { type: "button", role: "menuitem", disabled: !actions.order.canMoveDown, onClick: () => choose(actions.order.onMoveDown), children: [_jsx(Icon, { name: "arrow-down", size: 15 }), _jsx("span", { children: "Move down" })] })] }), _jsx("div", { className: "pn-menu-separator", role: "separator" }), actions.archive && _jsxs("button", { type: "button", role: "menuitem", disabled: !actions.archive.available, "data-tooltip": actions.archive.available ? undefined : "Save or discard your changes first", onClick: () => choose(actions.archive.onArchive, false), children: [_jsx(Icon, { name: "archive", size: 15 }), _jsx("span", { children: "Archive" })] }), _jsxs("button", { type: "button", role: "menuitem", className: "is-danger", onClick: () => choose(actions.onTrash, false), children: [_jsx(Icon, { name: "trash", size: 15 }), _jsx("span", { children: "Move to trash" })] })] }) : _jsxs(_Fragment, { children: [_jsxs("div", { className: "pn-menu-head", children: [_jsx("button", { type: "button", role: "menuitem", className: "pn-icon-button", "aria-label": "Back to actions", onClick: () => setMode("main"), children: _jsx("span", { className: "pn-flip", children: _jsx(Icon, { name: "chevron", size: 13 }) }) }), _jsx("span", { children: "Move to\u2026" })] }), actions.destinations.map((destination) => _jsxs("button", { type: "button", role: "menuitem", disabled: destination.current, "aria-label": `Move to ${destination.title}`, style: { paddingLeft: 8 + destination.depth * 14 }, onClick: () => choose(() => actions.onMove(destination.id)), children: [_jsx(Icon, { name: destination.id ? "folder" : "lock", size: 15 }), _jsx("span", { className: "pn-menu-grow pn-ellipsis", children: destination.title }), destination.current && _jsx("span", { className: "pn-menu-current", children: "Current" })] }, destination.id ?? "root"))] }) })] });
}
