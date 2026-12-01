import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useId, useState } from "react";
import { Icon } from "../shared/Icon";
import { CaseDecision } from "./CaseDecision";
import { CaseHistory } from "./CaseHistory";
import { IdField, NoteField } from "./CaseFields";
import { Expand } from "./Expand";
import { MaintenanceStatus } from "./MaintenanceStatus";
function Conversation({ label, placeholder, actionLabel, busy, onSend }) {
    const [text, setText] = useState("");
    const send = () => {
        const message = text.trim();
        void Promise.resolve(onSend(message)).then(() => setText((current) => current.trim() === message ? "" : current)).catch(() => undefined);
    };
    return _jsxs("section", { className: "maintenance-rail-section maintenance-conversation", children: [_jsx(NoteField, { label: label, placeholder: placeholder, value: text, onChange: setText, maxLength: 2000 }), _jsx("button", { type: "button", className: "secondary-button", disabled: busy || !text.trim(), onClick: send, children: actionLabel })] });
}
function Reassign({ reviewers, busy, onReassign }) {
    const headingId = useId();
    const pickerId = useId();
    const pickerHelpId = useId();
    const [membershipId, setMembershipId] = useState("");
    const [reason, setReason] = useState("");
    const ready = reviewers.some((reviewer) => reviewer.membershipId === membershipId) && Boolean(reason.trim());
    return _jsxs("section", { className: "maintenance-rail-section", "aria-labelledby": headingId, children: [_jsx("h3", { id: headingId, children: "Reassign" }), _jsxs("div", { className: "maintenance-field", children: [_jsxs("label", { className: "island-field", htmlFor: pickerId, children: [_jsx("span", { children: "Reviewer" }), _jsxs("select", { id: pickerId, value: membershipId, "aria-describedby": reviewers.length ? undefined : pickerHelpId, onChange: (event) => setMembershipId(event.target.value), children: [_jsx("option", { value: "", children: "Choose a reviewer" }), reviewers.map((reviewer) => _jsx("option", { value: reviewer.membershipId, children: reviewer.displayName }, reviewer.membershipId))] })] }), !reviewers.length && _jsx("small", { id: pickerHelpId, children: "No eligible reviewer." })] }), _jsx(NoteField, { label: "Reason for reassignment", placeholder: "Why this case needs a new reviewer", value: reason, onChange: setReason, maxLength: 500, required: true }), _jsx("button", { type: "button", className: "secondary-button", disabled: busy || !ready, onClick: () => onReassign(membershipId.trim(), reason.trim()), children: "Reassign" })] });
}
function RelatedCases({ relatedCases, busy, onOpenRelated, onLinkRelated }) {
    const headingId = useId();
    const panelId = useId();
    const [linking, setLinking] = useState(false);
    const [relatedId, setRelatedId] = useState("");
    if (!relatedCases.length && !onLinkRelated)
        return null;
    return _jsxs("section", { className: "maintenance-rail-section", "aria-labelledby": headingId, children: [_jsxs("div", { className: "maintenance-rail-heading", children: [_jsx("h3", { id: headingId, children: "Related cases" }), onLinkRelated && _jsx("button", { type: "button", className: "maintenance-text-button", "aria-expanded": linking, "aria-controls": panelId, onClick: () => setLinking((open) => !open), children: "Link a case" })] }), relatedCases.length > 0 && _jsx("ul", { className: "maintenance-related", children: relatedCases.map((related) => _jsx("li", { children: _jsxs("button", { type: "button", className: "maintenance-related-row", "aria-label": `Open ${related.title || "related case"}, ${related.reporterStatus}`, onClick: () => onOpenRelated?.(related.caseId), children: [_jsx("span", { "data-tooltip": related.title || undefined, children: related.title || "Related case" }), _jsx(MaintenanceStatus, { status: related.reporterStatus })] }) }, related.caseId)) }), onLinkRelated && _jsx(Expand, { id: panelId, open: linking, children: _jsx(IdField, { label: "Case ID", help: "Paste the ID of another case about this document.", value: relatedId, onChange: setRelatedId, actionLabel: "Link case", busy: busy, onAction: onLinkRelated }) })] });
}
export function CaseRail({ item, history, busy, reviewers, relatedCases, actionError, onClaim, onResolve, onReassign, onMoreHistory, onRetry, onAsk, onConfirmPublication, onLinkPublication, onLinkPublicationRequest, onOpenRelated, onLinkRelated }) {
    const open = item.reporterStatus !== "Resolved";
    const reviewerView = item.kind === "assigned" || item.kind === "queue";
    return _jsxs("aside", { className: "case-aside", "aria-label": "Case actions", children: [actionError && _jsxs("p", { className: "island-note is-warning", role: "alert", children: [_jsx(Icon, { name: "warning", size: 14 }), actionError] }), item.needsReassignment && _jsxs("p", { className: "island-note is-warning", role: "status", children: [_jsx(Icon, { name: "warning", size: 14 }), "Needs reassignment. You can no longer decide this case."] }), item.kind === "queue" && _jsxs("div", { className: "maintenance-claim", children: [_jsx("p", { className: "maintenance-rail-copy", children: "Read-only until you claim it." }), _jsx("button", { type: "button", className: "primary-button", disabled: busy, "aria-busy": busy || undefined, onClick: onClaim, children: busy ? "Claiming…" : "Claim" })] }), open && onAsk && item.canDecide && _jsx(Conversation, { label: "Question for the reporter", placeholder: "Ask for a page, a photo or more detail\u2026", actionLabel: "Ask", busy: busy, onSend: onAsk }), open && onAsk && item.kind === "reporter" && _jsx(Conversation, { label: "Reply", placeholder: "Write a reply to the reviewer\u2026", actionLabel: "Send reply", busy: busy, onSend: onAsk }), open && item.canDecide && _jsx(CaseDecision, { item: item, busy: busy, onResolve: onResolve, onConfirmPublication: onConfirmPublication, onLinkPublication: onLinkPublication, onLinkPublicationRequest: onLinkPublicationRequest }), open && item.canReassign && _jsx(Reassign, { reviewers: reviewers, busy: busy, onReassign: onReassign }), reviewerView && _jsx(RelatedCases, { relatedCases: relatedCases, busy: busy, onOpenRelated: onOpenRelated, onLinkRelated: onLinkRelated }), _jsx(CaseHistory, { history: history, loading: false, error: "", onMore: onMoreHistory, onRetry: onRetry })] });
}
