import { jsxs as _jsxs, jsx as _jsx } from "react/jsx-runtime";
import { AskArdenPage } from "../ask-arden/AskArdenPage";
import { HiddenSurfaceActionsContext } from "../ask-arden/surface/ActionBar";
const rootHiddenActions = new Set(["graph_action", "workflow_handoff"]);
/** RW-AC7: Ask Arden through Root's forward, answering from every current publication (B5: citations notify nobody). */
export function RootAskPage({ platform, organization, onOpenDocument }) {
    return _jsxs("section", { className: "root-ask", "aria-label": "Ask Arden", children: [_jsxs("div", { className: "root-scope-bar", children: [_jsxs("span", { children: ["Answering from every current publication in ", organization.name, "."] }), _jsx("span", { className: "root-status-tag tone-muted", children: "Requests audited \u00B7 authors aren\u2019t notified when cited" })] }), _jsx("p", { className: "root-notice-info", children: "Opening a source\u2019s full text notifies another author once per document per UTC day." }), _jsx(HiddenSurfaceActionsContext.Provider, { value: rootHiddenActions, children: _jsx(AskArdenPage, { platform: platform, organizationId: organization.id, active: true, embedded: true, onOpenCitation: (citation) => onOpenDocument(citation.versionId) }) })] });
}
