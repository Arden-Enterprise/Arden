import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useRef, useState } from "react";
import { ApiError, requestPublicationChange } from "../shared/api-client";
import { KnowledgeDialog } from "./KnowledgeDialog";
import { ReasonField, ReasonNotice } from "./ReasonField";
import { TargetReadersField, targetReadersComplete } from "./TargetReadersField";
const copy = {
    READER_CHANGE: {
        title: "Request a reader change", icon: "people",
        effect: "A reviewer must approve the new readers. Until then, the current readers keep access.",
        submit: "Send for review", sent: "Reader change sent for review",
    },
    WITHDRAWAL: {
        title: "Request withdrawal", icon: "warning",
        effect: "If approved, the document leaves Home, search and Ask Arden. Its history is kept. Republishing requires review.",
        submit: "Send for review", sent: "Withdrawal sent for review",
    },
};
export function publicationChangeSentMessage(type) { return copy[type].sent; }
/**
 * T6.4: the author of a published document asks a reviewer to replace its readers or to withdraw it (T6.1).
 * Nothing changes until a reviewer approves (T6.2). A retry with the same input reuses its idempotency key.
 */
export function PublicationChangeDialog({ type, documentTitle, documentId, platform, organizationId, departments, onClose, onSent }) {
    const [reason, setReason] = useState("");
    const [readers, setReaders] = useState(null);
    const [attempted, setAttempted] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const pending = useRef(null);
    const reasonMissing = !reason.trim();
    const readersMissing = type === "READER_CHANGE" && !targetReadersComplete(readers);
    const send = async () => {
        setAttempted(true);
        if (reasonMissing || readersMissing)
            return;
        const input = type === "READER_CHANGE"
            ? { type, reason: reason.trim(), targetReaders: readers } : { type, reason: reason.trim() };
        const signature = JSON.stringify(input);
        const key = pending.current?.input === signature ? pending.current.key : crypto.randomUUID();
        pending.current = { input: signature, key };
        setBusy(true);
        setError("");
        try {
            const submission = await requestPublicationChange(platform, organizationId, documentId, input, key);
            pending.current = null;
            onSent(submission);
        }
        catch (cause) {
            setError(cause instanceof ApiError ? cause.message : "Couldn’t send this request.");
        }
        finally {
            setBusy(false);
        }
    };
    return _jsx(KnowledgeDialog, { title: copy[type].title, subtitle: documentTitle, icon: copy[type].icon, compact: true, dismissible: !busy, onClose: onClose, children: _jsxs("form", { className: "reason-dialog-form", onSubmit: event => { event.preventDefault(); void send(); }, children: [_jsxs("div", { className: "reason-dialog-body", children: [type === "READER_CHANGE" && _jsxs(_Fragment, { children: [_jsx(TargetReadersField, { readers: readers, departments: departments, busy: busy, platform: platform, organizationId: organizationId, onReaders: setReaders, legend: "New readers" }), attempted && readersMissing && _jsx("small", { className: "field-error", role: "alert", children: "Choose the new readers." })] }), _jsx(ReasonField, { label: "Reason", value: reason, busy: busy, showMissing: attempted && reasonMissing, onChange: setReason, initialFocus: type !== "READER_CHANGE", placeholder: type === "WITHDRAWAL" ? "Why should this document be withdrawn?" : "Why should the readers change?" }), _jsx(ReasonNotice, { icon: "review", children: _jsx("p", { children: copy[type].effect }) }), error && _jsx("p", { role: "alert", className: "knowledge-live-error", children: error })] }), _jsxs("div", { className: "reason-dialog-footer", children: [_jsx("button", { type: "button", className: "secondary-button", disabled: busy, onClick: onClose, children: "Cancel" }), _jsx("button", { type: "submit", className: "primary-button", disabled: busy, children: busy ? "Sending…" : copy[type].submit })] })] }) });
}
