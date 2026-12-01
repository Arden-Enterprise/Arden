import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { ApiError, deleteKnowledgeDraft } from "../shared/api-client";
import { KnowledgeDialog } from "./KnowledgeDialog";
export function DeleteDraftDialog({ draft, platform, organizationId, onClose, onDeleted, onRefresh }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [needsRefresh, setNeedsRefresh] = useState(false);
    const active = useRef(true);
    const writing = useRef(false);
    useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
    const confirm = async () => {
        if (writing.current)
            return;
        writing.current = true;
        setBusy(true);
        setError("");
        try {
            await deleteKnowledgeDraft(platform, organizationId, draft.id, draft.currentVersion);
            if (active.current)
                onDeleted();
        }
        catch (cause) {
            if (active.current) {
                setError(cause instanceof ApiError ? cause.message : "Couldn’t delete this draft. Try again.");
                setNeedsRefresh(cause instanceof ApiError && [404, 409, 412].includes(cause.status));
            }
        }
        finally {
            writing.current = false;
            if (active.current)
                setBusy(false);
        }
    };
    return _jsxs(KnowledgeDialog, { title: "Delete this draft?", compact: true, confirmation: true, tone: "danger", dismissible: !busy, onClose: onClose, children: [_jsxs("div", { className: "reason-dialog-body", children: [_jsxs("p", { style: { overflowWrap: "anywhere" }, children: [_jsx("strong", { children: draft.title }), " will be removed. You cannot reopen the draft after deletion."] }), _jsx("p", { children: "Any private original and retained review history stay unchanged." }), error && _jsx("p", { role: "alert", className: "knowledge-live-error", children: error })] }), _jsxs("div", { className: "reason-dialog-footer", children: [_jsx("button", { type: "button", className: "secondary-button", "data-autofocus": true, disabled: busy, onClick: onClose, children: "Keep draft" }), needsRefresh
                        ? _jsx("button", { type: "button", className: "secondary-button", onClick: onRefresh, children: "Refresh drafts" })
                        : _jsx("button", { type: "button", className: "secondary-button contribution-withdraw-confirm", disabled: busy, onClick: () => void confirm(), children: busy ? "Deleting…" : "Delete draft" })] })] });
}
