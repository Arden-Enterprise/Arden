import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useId, useRef, useState } from "react";
import { noteText } from "./noteDocument";
import { ApiError, createKnowledgeDraft } from "../shared/api-client";
/**
 * Contribute-a-copy form shown inside the status island (passed to WorkspaceTopbar as its panel).
 * Focus moves to its heading when it opens and back to the opener when it closes.
 */
export function ContributePrivateNoteDialog({ platform, organizationId, source, attempt, onAttemptChange, onClose, onCreated }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [retryPending, setRetryPending] = useState(Boolean(attempt));
    const mounted = useRef(true);
    const inFlight = useRef(false);
    const heading = useRef(null);
    const titleId = useId();
    const excerpt = noteText(source.body).replace(/\s+/g, " ").trim();
    useEffect(() => {
        mounted.current = true;
        const opener = document.activeElement;
        heading.current?.focus();
        return () => {
            mounted.current = false;
            if (opener instanceof HTMLElement && opener.isConnected)
                opener.focus();
        };
    }, []);
    const submit = async (event) => {
        event.preventDefault();
        if (inFlight.current)
            return;
        inFlight.current = true;
        setBusy(true);
        setError("");
        const request = attempt ?? { sourceVersionId: source.versionId, idempotencyKey: crypto.randomUUID() };
        onAttemptChange(request);
        try {
            // Decision 0013: no classification is sent; readers chosen in the draft decide how it is reviewed.
            const created = await createKnowledgeDraft(platform, organizationId, request.sourceVersionId, undefined, request.idempotencyKey);
            if (mounted.current)
                onCreated(created);
        }
        catch (cause) {
            if (!mounted.current)
                return;
            const finalRejection = cause instanceof ApiError && cause.status >= 400 && cause.status < 500;
            if (finalRejection)
                onAttemptChange(null);
            setRetryPending(!finalRejection);
            setError(cause instanceof Error ? cause.message : "The shared draft could not be created.");
        }
        finally {
            inFlight.current = false;
            if (mounted.current)
                setBusy(false);
        }
    };
    return _jsxs("div", { className: "contribute-island", role: "dialog", "aria-labelledby": titleId, onKeyDown: (event) => { if (event.key === "Escape" && !busy) {
            event.stopPropagation();
            onClose();
        } }, children: [_jsxs("div", { children: [_jsx("h2", { id: titleId, ref: heading, tabIndex: -1, children: "Create review draft" }), _jsx("p", { className: "island-meta", children: "The original keeps its current access." })] }), _jsxs("div", { className: "knowledge-source-preview", children: [_jsx("strong", { children: source.title }), source.isPdf ? _jsx("p", { children: "PDF file" })
                        : _jsx("p", { className: excerpt ? undefined : "is-empty", children: excerpt || "Nothing written in this note yet." })] }), source.isPdf && source.hasText === false && _jsx("p", { className: "share-choice-reason", role: "note", children: "This PDF needs selectable text before it can be published." }), _jsxs("form", { className: "knowledge-contribute-form", onSubmit: (event) => void submit(event), children: [retryPending && !error && _jsx("p", { role: "status", children: "Couldn\u2019t confirm draft creation." }), error && _jsx("p", { role: "alert", className: "knowledge-form-error", children: error }), _jsxs("div", { className: "dialog-actions", children: [_jsx("button", { type: "button", className: "secondary-button", disabled: busy, onClick: onClose, children: "Cancel" }), _jsx("button", { type: "submit", className: "primary-button", disabled: busy, children: busy ? "Creating…" : retryPending ? "Retry" : "Create draft" })] })] })] });
}
