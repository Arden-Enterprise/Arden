import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "../shared/Icon";
const sections = [
    { key: "my-documents", label: "My Documents", icon: "folder" },
    { key: "my-contributions", label: "My Contributions", icon: "work" },
    { key: "create", label: "New submission", icon: "plus" },
];
export function ReleaseDocumentNavigation({ label, variant, current, onSelect }) {
    const listId = useId();
    const trigger = useRef(null);
    const sidebar = variant === "sidebar";
    const active = Boolean(current);
    const [expanded, setExpanded] = useState(sidebar && active);
    useEffect(() => {
        if (sidebar && active)
            setExpanded(true);
    }, [sidebar, active]);
    const close = () => {
        trigger.current?.focus();
        setExpanded(false);
    };
    const triggerClass = sidebar ? "sidebar-nav-item release-nav-trigger" : "release-nav-trigger";
    return _jsxs("div", { className: `release-nav release-nav-${variant}`, onBlur: sidebar ? undefined : event => { if (!event.currentTarget.contains(event.relatedTarget))
            setExpanded(false); }, onKeyDown: event => {
            if (event.key !== "Escape" || !expanded)
                return;
            event.stopPropagation();
            close();
        }, children: [_jsxs("button", { ref: trigger, type: "button", className: `${triggerClass}${active && (!sidebar || !expanded) ? " is-active" : ""}`, "aria-label": label, "data-tooltip": label, "aria-expanded": expanded, "aria-controls": listId, onClick: () => setExpanded(value => !value), children: [_jsx(Icon, { name: "document", size: 18 }), _jsx("span", { className: sidebar ? "sidebar-nav-label" : undefined, children: sidebar ? label : "Release" }), sidebar && _jsx("span", { className: "release-nav-chevron", "aria-hidden": "true", children: _jsx(Icon, { name: "chevron", size: 12 }) })] }), _jsx("ul", { id: listId, className: "release-nav-list", "aria-label": label, hidden: !expanded, children: sections.map(section => _jsx("li", { children: _jsxs("button", { type: "button", className: "release-nav-link", "aria-current": current === section.key ? "page" : undefined, "aria-label": section.label, "data-tooltip": section.label, onClick: () => { if (!sidebar)
                            close(); onSelect(section.key); }, children: [_jsx(Icon, { name: section.icon, size: 15 }), _jsx("span", { children: section.label })] }) }, section.key)) })] });
}
