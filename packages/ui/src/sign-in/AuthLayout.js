import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { ArdenGlyphOrb } from "./ArdenGlyphOrb";
export function AuthLayout({ children, wide = false }) {
    return (_jsxs("main", { className: "auth-entry-page", children: [_jsx("div", { className: "auth-ambient", "aria-hidden": "true", children: _jsx(ArdenGlyphOrb, {}) }), _jsx("div", { className: "auth-entry-content", children: _jsx("div", { className: `auth-entry-panel ${wide ? "is-wide" : ""}`, children: children }) })] }));
}
