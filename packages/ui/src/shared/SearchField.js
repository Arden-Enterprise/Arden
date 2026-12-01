import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { forwardRef } from "react";
import { Icon } from "./Icon";
export const SearchField = forwardRef(function SearchField({ value, placeholder, onChange, shortcutHint = "Ctrl K" }, ref) {
    return (_jsxs("div", { className: "workspace-search", children: [_jsx(Icon, { name: "search", size: 16 }), _jsx("input", { ref: ref, type: "search", "aria-label": placeholder.replace(/…$/, ""), "aria-keyshortcuts": shortcutHint ? "Control+k Meta+k" : undefined, value: value, onChange: (event) => onChange(event.target.value), placeholder: placeholder }), value ? (_jsx("button", { type: "button", onClick: (event) => {
                    onChange("");
                    event.currentTarget.parentElement?.querySelector("input")?.focus();
                }, "aria-label": "Clear search", children: _jsx(Icon, { name: "close", size: 14 }) })) : shortcutHint ? (_jsx("kbd", { "aria-hidden": "true", children: shortcutHint })) : null] }));
});
