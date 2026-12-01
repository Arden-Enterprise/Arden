import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useId, useState } from "react";
import { IdField, NoteField } from "./CaseFields";
const proofChip = {
    pending: { label: "Pending", tone: "tone-warning" },
    upcoming: { label: "Upcoming", tone: "tone-info" },
    rejected: { label: "Rejected", tone: "tone-danger" },
    applicable: { label: "Applicable", tone: "tone-success" },
};
function proofMessage(proof) {
    if (proof.state === "applicable") {
        return proof.outcome === "WITHDRAWN" ? "The withdrawal has applied and can close this case." : "A newer version is in effect and can close this case.";
    }
    if (proof.state === "upcoming")
        return "A newer version is published but not in effect yet. Confirm it once it applies.";
    if (proof.state === "rejected")
        return "The latest publication request was rejected. It can't close this case.";
    return "No applicable change yet. The case stays open until a correction or withdrawal applies.";
}
function PublicationChange({ item, busy, onLinkPublication, onLinkPublicationRequest }) {
    const titleId = useId();
    const [requestId, setRequestId] = useState("");
    const proof = item.publicationProof;
    const applicableVersion = proof?.state === "applicable" ? proof.publishedVersionId : null;
    return _jsxs("div", { className: "maintenance-subcard", role: "group", "aria-labelledby": titleId, children: [_jsxs("div", { className: "maintenance-subcard-head", children: [_jsx("p", { id: titleId, children: "Publication change" }), proof && _jsx("span", { className: `island-chip has-dot ${proofChip[proof.state].tone}`, children: proofChip[proof.state].label })] }), proof && _jsx("p", { className: "maintenance-rail-copy", role: "status", children: proofMessage(proof) }), item.publicationLinkSubmissionId && _jsx("p", { className: "island-note", role: "status", children: "Request linked. The case stays open until it takes effect." }), onLinkPublicationRequest && _jsx(IdField, { label: "Publication request ID", help: "Paste the ID of the author's replacement or withdrawal request.", value: requestId, onChange: setRequestId, actionLabel: "Link request", busy: busy, onAction: onLinkPublicationRequest }), applicableVersion && item.publicationLinkVersionId !== applicableVersion && _jsx("button", { type: "button", className: "secondary-button", disabled: busy, onClick: () => onLinkPublication?.(), children: "Link current publication" }), item.publicationLinkVersionId && _jsx("p", { className: "island-note is-success", role: "status", children: "Publication linked." })] });
}
export function CaseDecision({ item, busy, onResolve, onConfirmPublication, onLinkPublication, onLinkPublicationRequest }) {
    const headingId = useId();
    const helpId = useId();
    const [explanation, setExplanation] = useState("");
    const [rationale, setRationale] = useState("");
    const notesReady = Boolean(explanation.trim() && rationale.trim());
    const proof = item.publicationProof;
    const applicable = proof?.state === "applicable" && Boolean(proof.publishedVersionId);
    const linked = applicable && Boolean(item.publicationReady);
    const help = !notesReady ? `Add both notes before recording ${applicable ? "the outcome" : "no change"}.`
        : applicable && !linked ? "Link the applicable publication, or an approved request that produced it, before recording the outcome."
            : "This closes the case.";
    const noChange = _jsx("button", { type: "button", className: applicable ? "secondary-button" : "primary-button", disabled: busy || !notesReady, "aria-describedby": helpId, onClick: () => onResolve(explanation.trim(), rationale.trim()), children: "No change needed" });
    return _jsxs("section", { className: "maintenance-rail-section", "aria-labelledby": headingId, children: [_jsx("h3", { id: headingId, children: "Decision" }), _jsx(NoteField, { label: "Reporter explanation", placeholder: "What the reporter will read", help: "Visible to the reporter.", value: explanation, onChange: setExplanation, maxLength: 2000, required: true }), _jsx(NoteField, { label: "Reviewer rationale", placeholder: "Evidence and reasoning for reviewers", help: "Only reviewers see this.", value: rationale, onChange: setRationale, maxLength: 2000, required: true }), _jsx(PublicationChange, { item: item, busy: busy, onLinkPublication: onLinkPublication, onLinkPublicationRequest: onLinkPublicationRequest }), _jsxs("div", { className: "maintenance-decision-actions", children: [applicable && _jsx("button", { type: "button", className: "primary-button", disabled: busy || !notesReady || !linked, "aria-describedby": helpId, onClick: () => onConfirmPublication?.(explanation.trim(), rationale.trim()), children: "Record published outcome" }), noChange, _jsx("small", { id: helpId, children: help })] })] });
}
