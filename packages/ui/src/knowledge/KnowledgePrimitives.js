import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { WorkspacePageHeader } from "../shared/WorkspacePageContent";
export function KnowledgeNotice({ title, children, tone = "blue" }) {
    return _jsx("div", { className: `knowledge-notice knowledge-tone-${tone}`, children: _jsxs("div", { children: [_jsx("strong", { children: title }), _jsx("p", { children: children })] }) });
}
export function KnowledgeHeading({ eyebrow, title, description, action }) {
    return _jsx(WorkspacePageHeader, { className: "knowledge-heading", eyebrow: eyebrow, title: title, description: description, action: action });
}
