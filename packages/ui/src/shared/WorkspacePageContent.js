import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
export function WorkspacePageHeader({ eyebrow, title, description, action, titleId, className = "" }) {
    // The action sits beside the whole title block (eyebrow, title, description) so it stays vertically centred on it.
    return _jsx("header", { className: `workspace-page-header${className ? ` ${className}` : ""}`, children: _jsxs("div", { className: "workspace-page-header-row", children: [_jsxs("div", { className: "workspace-page-header-text", children: [eyebrow && _jsx("span", { className: "meta-label", children: eyebrow }), _jsx("h1", { id: titleId, children: title }), description && _jsx("p", { children: description })] }), action] }) });
}
export function WorkspacePageContent({ header, children, className = "", scrollClassName = "" }) {
    return _jsxs("div", { className: `workspace-content${className ? ` ${className}` : ""}`, children: [header, _jsx("div", { className: `workspace-scroll-region${scrollClassName ? ` ${scrollClassName}` : ""}`, children: _jsx("div", { className: "workspace-scroll-content", children: children }) })] });
}
