import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useRef, useState } from "react";
import { emptyKnowledgeMetadata, validityStatus } from "@arden/domain";
import { ApiError, decidePublicationRenewal, requestPublicationRenewal } from "../shared/api-client";
import { KnowledgeDialog } from "./KnowledgeDialog";
import { libraryDateLabel } from "./libraryDisplay";
import { todayIso, validityLabel } from "./KnowledgeLibraryBrowse";
/** Decision 0032: validity words for people responsible for a document (never shown to ordinary readers). */
export function renewalStatus(state, today = todayIso()) {
    if (state.pending?.canDecide)
        return { label: "Renewal awaiting your decision", tone: "is-attention" };
    if (state.renewalPending)
        return { label: "Renewal awaiting review", tone: "is-info" };
    const validity = validityStatus({ ...emptyKnowledgeMetadata(), expirationDate: state.expirationDate }, today);
    if (validity.status === "Expired")
        return { label: "Expired", tone: "is-danger" };
    if (validity.status === "Expiring soon")
        return { label: validityLabel(validity), tone: "is-attention" };
    return { label: "Current", tone: "" };
}
const randomKey = () => globalThis.crypto.randomUUID();
/** A reviewed renewal: only the expiration date changes, and only after another person approves it. */
export function RenewPublicationDialog({ target, platform, organizationId, departmentName, onClose, onSent }) {
    const department = departmentName?.(target.responsibleDepartmentId) ?? "the responsible department";
    const [date, setDate] = useState("");
    const [noExpiry, setNoExpiry] = useState(false);
    const [reason, setReason] = useState("");
    const [attempted, setAttempted] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    // One key per dialog: a retry after a lost response replays instead of creating a second request.
    const key = useRef(randomKey());
    const today = todayIso();
    const dateMissing = !noExpiry && !(date > today);
    const reasonMissing = !reason.trim();
    const submit = async () => {
        setAttempted(true);
        if (dateMissing || reasonMissing)
            return;
        setBusy(true);
        setError("");
        try {
            await requestPublicationRenewal(platform, organizationId, target.documentId, { expirationDate: noExpiry ? null : date, reason: reason.trim() }, key.current);
            onSent();
        }
        catch (cause) {
            setError(cause instanceof ApiError ? cause.message : "Couldn’t send the renewal request.");
            setBusy(false);
        }
    };
    return _jsx(KnowledgeDialog, { title: "Renew document", dismissible: !busy, onClose: onClose, children: _jsxs("form", { className: "publication-change-form", onSubmit: (event) => { event.preventDefault(); void submit(); }, children: [_jsxs("div", { className: "publication-change-effect", children: [_jsxs("p", { children: [_jsx("strong", { children: target.title }), target.expirationDate && _jsxs(_Fragment, { children: [" \u00B7 valid until ", libraryDateLabel(`${target.expirationDate}T00:00:00`)] })] }), _jsx("p", { children: "Only the expiration date changes; content, readers and owner stay the same. Readers see the document again only after the renewal is approved." }), target.isAuthor ? _jsxs("p", { children: ["A reviewer for ", department, " decides it."] })
                            : target.authorActive ? _jsxs("p", { children: ["You\u2019re renewing on behalf of ", target.authorName || "the author", ". They\u2019ll see your name and reason and can approve or reject it within 3 days; after that a reviewer for ", department, " can decide."] })
                                : _jsxs("p", { children: ["The author is no longer active, so a reviewer for ", department, " decides it."] })] }), _jsxs("label", { className: "island-field", children: ["New Expiration Date *", _jsx("input", { type: "date", min: today, value: date, disabled: busy || noExpiry, "aria-invalid": attempted && dateMissing, onChange: (event) => setDate(event.target.value) }), attempted && dateMissing && _jsx("small", { className: "field-error", role: "alert", children: "Choose a date after today, or no expiry." })] }), _jsxs("label", { className: "organization-confirm-check", children: [_jsx("input", { type: "checkbox", checked: noExpiry, disabled: busy, onChange: (event) => setNoExpiry(event.target.checked) }), _jsx("span", { children: "No expiry" })] }), _jsxs("label", { className: "island-field publication-change-reason", children: ["Reason *", _jsx("textarea", { rows: 3, maxLength: 1000, value: reason, disabled: busy, "aria-invalid": attempted && reasonMissing, placeholder: "Why is this document still valid?", onChange: (event) => setReason(event.target.value) }), _jsx("small", { className: attempted && reasonMissing ? "field-error" : "", role: attempted && reasonMissing ? "alert" : undefined, children: attempted && reasonMissing ? "Enter a reason." : `${reason.length}/1000` })] }), error && _jsx("p", { role: "alert", className: "knowledge-live-error", children: error }), _jsxs("div", { className: "publication-change-actions", children: [_jsx("button", { type: "button", className: "secondary-button", disabled: busy, onClick: onClose, children: "Cancel" }), _jsx("button", { type: "submit", className: "primary-button", disabled: busy, children: busy ? "Sending…" : "Send for review" })] })] }) });
}
/**
 * Decision 0032: the author decides a renewal someone asked for on their behalf. They have the first say for
 * 3 days (or until the document expires); a rejection is final.
 */
export function OnBehalfRenewalDecision({ pending, platform, organizationId, onDecided }) {
    const [rejecting, setRejecting] = useState(false);
    const [note, setNote] = useState("");
    const [attempted, setAttempted] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    // One key per action, reused if the same action is retried after a lost response.
    const keys = useRef({ APPROVE: randomKey(), REJECT: randomKey() });
    const decide = async (action) => {
        if (action === "REJECT") {
            setAttempted(true);
            if (!note.trim())
                return;
        }
        setBusy(true);
        setError("");
        try {
            await decidePublicationRenewal(platform, organizationId, pending, action, action === "REJECT" ? note.trim() : null, keys.current[action]);
            onDecided(action);
        }
        catch (cause) {
            setError(cause instanceof ApiError ? cause.message : "Couldn’t record your decision.");
            setBusy(false);
        }
    };
    const until = pending.expirationDate ? libraryDateLabel(`${pending.expirationDate}T00:00:00`) : "no expiry";
    return _jsxs("section", { className: "island-box contribution-renewal", "aria-labelledby": "renewal-decision-title", children: [_jsx("strong", { id: "renewal-decision-title", children: "Renewal requested on your behalf" }), _jsxs("p", { children: [pending.requestedByName ?? "A colleague", " asked to renew this document until ", until, ": ", pending.reason] }), pending.authorWindowUntil && _jsxs("p", { className: "island-meta", children: ["You decide first, until ", new Date(pending.authorWindowUntil)
                        .toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }), ". After that a reviewer can decide."] }), rejecting && _jsxs("label", { className: "island-field", children: ["Note for the requester *", _jsx("textarea", { rows: 3, maxLength: 2000, value: note, disabled: busy, "aria-invalid": attempted && !note.trim(), onChange: (event) => setNote(event.target.value) }), attempted && !note.trim() && _jsx("small", { className: "field-error", role: "alert", children: "Enter a note." })] }), error && _jsx("p", { role: "alert", className: "knowledge-live-error", children: error }), _jsx("div", { className: "contribution-withdraw-actions", children: rejecting ? _jsxs(_Fragment, { children: [_jsx("button", { type: "button", className: "secondary-button", disabled: busy, onClick: () => setRejecting(false), children: "Cancel" }), _jsx("button", { type: "button", className: "secondary-button contribution-withdraw-confirm", disabled: busy, onClick: () => void decide("REJECT"), children: busy ? "Rejecting…" : "Reject renewal" })] }) : _jsxs(_Fragment, { children: [_jsx("button", { type: "button", className: "primary-button", disabled: busy, onClick: () => void decide("APPROVE"), children: busy ? "Approving…" : "Approve" }), _jsx("button", { type: "button", className: "secondary-button", disabled: busy, onClick: () => setRejecting(true), children: "Reject" })] }) })] });
}
