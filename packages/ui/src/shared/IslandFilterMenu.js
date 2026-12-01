import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useId, useRef, useState } from "react";
/** Closed filter control with a menu that matches the text-size menu. */
export function IslandFilterMenu({ label, value, options, onChange }) {
    const [open, setOpen] = useState(false);
    const rootRef = useRef(null);
    const triggerRef = useRef(null);
    const focusListOnOpen = useRef(false);
    const menuId = useId();
    const current = options.find((option) => option.value === value) ?? options[0];
    const close = (restoreFocus) => {
        setOpen(false);
        if (restoreFocus)
            triggerRef.current?.focus();
    };
    useEffect(() => {
        if (!open)
            return;
        if (focusListOnOpen.current) {
            focusListOnOpen.current = false;
            const selected = rootRef.current?.querySelector("[role='option'][aria-selected='true']")
                ?? rootRef.current?.querySelector("[role='option']");
            selected?.focus();
        }
        const onPointer = (event) => {
            if (!rootRef.current?.contains(event.target))
                setOpen(false);
        };
        const onKey = (event) => { if (event.key === "Escape")
            close(true); };
        document.addEventListener("pointerdown", onPointer);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("pointerdown", onPointer);
            document.removeEventListener("keydown", onKey);
        };
    }, [open]);
    const moveOption = (currentOption, direction) => {
        const items = [...rootRef.current?.querySelectorAll("[role='option']") ?? []];
        const index = items.indexOf(currentOption);
        items[Math.min(items.length - 1, Math.max(0, index + direction))]?.focus();
    };
    const onOptionKeyDown = (event) => {
        if (event.key === "ArrowDown") {
            event.preventDefault();
            moveOption(event.currentTarget, 1);
        }
        if (event.key === "ArrowUp") {
            event.preventDefault();
            moveOption(event.currentTarget, -1);
        }
        if (event.key === "Escape") {
            event.preventDefault();
            close(true);
        }
    };
    return _jsxs("div", { className: `island-filter-menu${open ? " is-open" : ""}`, ref: rootRef, children: [_jsx("button", { type: "button", className: "island-filter-trigger", ref: triggerRef, "aria-haspopup": "listbox", "aria-expanded": open, "aria-controls": menuId, "aria-label": current ? `${label}: ${current.label}` : label, onClick: (event) => {
                    const next = !open;
                    focusListOnOpen.current = next && event.detail === 0;
                    setOpen(next);
                }, onKeyDown: (event) => {
                    if (event.key !== "ArrowDown" && event.key !== "ArrowUp")
                        return;
                    event.preventDefault();
                    if (open) {
                        const selected = rootRef.current?.querySelector("[role='option'][aria-selected='true']")
                            ?? rootRef.current?.querySelector("[role='option']");
                        selected?.focus();
                        return;
                    }
                    focusListOnOpen.current = true;
                    setOpen(true);
                }, children: _jsx("span", { children: current?.label }) }), open && _jsx("div", { className: "island-filter-list", id: menuId, role: "listbox", "aria-label": label, children: options.map((option) => _jsx("button", { type: "button", role: "option", "aria-selected": option.value === value, className: option.value === value ? "is-selected" : undefined, onKeyDown: onOptionKeyDown, onClick: () => { onChange(option.value); close(true); }, children: option.label }, option.value)) })] });
}
