import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useId, useRef, useState } from "react";
import { KnowledgeDialog } from "../knowledge/KnowledgeDialog";
import { Icon } from "../shared/Icon";
import { ApiError } from "../shared/api-client";
const versionChip = (label) => /^\d/.test(label) ? `v${label}` : label;
/**
 * Report dialog for one published version.
 * Accessibility: labeled required field, error linked with aria-describedby, focus restored by KnowledgeDialog.
 * Baseline and UI engineering: existing dialog, one primary action, helper text beside the field.
 * Save.design had no saved references for this surface.
 */
export function ReportIssueDialog({ title, versionLabel, busy, purpose = "report", onClose, onSubmit, onViewReports }) {
    const descriptionId = useId();
    const pageId = useId();
    const passageId = useId();
    const errorId = useId();
    const descriptionErrorId = useId();
    const pageErrorId = useId();
    const descriptionInput = useRef(null);
    const pageInput = useRef(null);
    const requestKey = useRef(null);
    const [description, setDescription] = useState("");
    const [page, setPage] = useState("");
    const [passage, setPassage] = useState("");
    const [invalidField, setInvalidField] = useState(null);
    const [failure, setFailure] = useState(null);
    const [caseId, setCaseId] = useState(null);
    const reviewing = purpose === "review";
    const descriptionInvalid = invalidField === "description";
    const pageInvalid = invalidField === "page";
    const editField = (field) => {
        if (invalidField === field)
            setInvalidField(null);
        if (failure?.recovery !== "blocked")
            setFailure(null);
    };
    const submit = async () => {
        const text = description.trim();
        if (text.length < 1) {
            setInvalidField("description");
            descriptionInput.current?.focus();
            return;
        }
        const parsedPage = page.trim() === "" ? undefined : Number(page);
        if (parsedPage !== undefined && (!Number.isInteger(parsedPage) || parsedPage < 1 || parsedPage > 10000)) {
            setInvalidField("page");
            pageInput.current?.focus();
            return;
        }
        // An unchanged retry reuses its key; edited text is a different report and gets a new key.
        const payload = JSON.stringify([text, parsedPage ?? null, passage.trim()]);
        if (requestKey.current?.payload !== payload)
            requestKey.current = { payload, key: crypto.randomUUID() };
        setInvalidField(null);
        setFailure(null);
        try {
            setCaseId(await onSubmit(text, requestKey.current.key, {
                page: parsedPage,
                passage: passage.trim() || undefined,
            }));
        }
        catch (cause) {
            const status = cause instanceof ApiError ? cause.status : 0;
            const blocked = status === 401 || status === 403 || status === 404;
            const retryable = status === 0 || status === 408 || status === 429 || status >= 500;
            const message = status === 401 ? "Sign in again to continue."
                : status === 403 || status === 404 ? (reviewing ? "An assigned reviewer who didn’t author this document can start the review." : "This version is unavailable.")
                    : reviewing ? "Couldn’t start the review." : "Couldn’t send the report.";
            setFailure({ message, recovery: blocked ? "blocked" : retryable ? "retry" : "edit" });
        }
    };
    return _jsx(KnowledgeDialog, { title: reviewing ? "Start review" : "Report an issue", onClose: onClose, dismissible: !busy, children: caseId ? _jsxs("div", { className: "maintenance-report-sent maintenance-enter", children: [_jsx("span", { className: "maintenance-sent-mark", "aria-hidden": "true", children: _jsx(Icon, { name: "check", size: 18 }) }), _jsxs("div", { className: "maintenance-sent-copy", role: "status", children: [_jsx("strong", { children: reviewing ? "Review started" : "Report sent" }), _jsxs("p", { children: [title, " \u00B7 ", versionChip(versionLabel)] }), _jsxs("p", { className: "maintenance-id", children: ["Case ", caseId] })] }), _jsxs("div", { className: "dialog-actions", children: [_jsx("button", { type: "button", className: "secondary-button", onClick: onClose, children: "Done" }), _jsx("button", { type: "button", className: "primary-button", onClick: () => onViewReports(caseId), children: reviewing ? "Open in Maintenance" : "View in My reports" })] })] }) : _jsxs("div", { className: "maintenance-dialog-form", children: [_jsxs("p", { className: "maintenance-dialog-context", children: [_jsx(Icon, { name: "document", size: 14 }), _jsx("span", { children: title }), _jsx("span", { className: "maintenance-version-chip", children: versionChip(versionLabel) })] }), _jsxs("div", { className: "maintenance-field", children: [_jsxs("label", { className: "island-field", htmlFor: descriptionId, children: [_jsx("span", { children: reviewing ? "Review objective" : "What needs attention?" }), _jsx("textarea", { id: descriptionId, ref: descriptionInput, required: true, "aria-invalid": descriptionInvalid || undefined, "aria-describedby": descriptionInvalid ? descriptionErrorId : undefined, maxLength: 4000, value: description, disabled: busy, onChange: (event) => { setDescription(event.target.value); editField("description"); } })] }), descriptionInvalid && _jsx("small", { id: descriptionErrorId, className: "field-error", role: "alert", children: reviewing ? "Enter a review objective." : "Describe the issue." })] }), _jsxs("fieldset", { className: "maintenance-location", children: [_jsxs("legend", { children: ["Location ", _jsx("span", { children: "(optional)" })] }), _jsxs("div", { className: "maintenance-location-page", children: [_jsxs("label", { className: "island-field", htmlFor: pageId, children: [_jsx("span", { children: "Page" }), _jsx("input", { id: pageId, ref: pageInput, inputMode: "numeric", value: page, disabled: busy, maxLength: 5, "aria-invalid": pageInvalid || undefined, "aria-describedby": pageInvalid ? pageErrorId : undefined, onChange: (event) => { setPage(event.target.value); editField("page"); } })] }), pageInvalid && _jsx("small", { id: pageErrorId, className: "field-error", role: "alert", children: "Enter a page from 1 to 10,000." })] }), _jsxs("label", { className: "island-field", htmlFor: passageId, children: [_jsx("span", { children: "Passage" }), _jsx("input", { id: passageId, value: passage, disabled: busy, maxLength: 500, onChange: (event) => { setPassage(event.target.value); editField(); } })] })] }), failure && _jsx("p", { id: errorId, className: "field-error", role: "alert", children: failure.message }), _jsxs("div", { className: "dialog-actions", children: [_jsx("button", { type: "button", className: "secondary-button", disabled: busy, onClick: onClose, children: "Cancel" }), _jsx("button", { type: "button", className: "primary-button", disabled: busy || failure?.recovery === "blocked", "aria-busy": busy || undefined, "aria-describedby": failure ? errorId : undefined, onClick: () => void submit(), children: busy ? "Submitting…" : failure?.recovery === "retry" ? "Retry" : reviewing ? "Start review" : "Submit report" })] })] }) });
}
