import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useRef, useState } from "react";
import { ApiError, deleteUploadedPdf, loadUploadedPdf, renameUploadedPdf, uploadPdf } from "../shared/api-client";
import { Icon } from "../shared/Icon";
import { IslandCell, IslandRow, IslandTable } from "../shared/IslandTable";
import { SharePeoplePanel } from "../personal-workspace/SharePeoplePanel";
import { KnowledgeDialog } from "./KnowledgeDialog";
import { libraryDateLabel } from "./libraryDisplay";
import { validatePdfFile } from "./knowledgeStatus";
import { downloadPdf, pdfBytesLabel } from "./PdfDocument";
import { PdfReader } from "./PdfReader";
import { UploadedPdfActions } from "./UploadedPdfActions";
export function UploadedPdfLibrary({ platform, organizationId, authorEmail, query, state, onMessage }) {
    const fileInput = useRef(null);
    const uploadAttempt = useRef(null);
    const working = useRef(false);
    const [action, setAction] = useState(null);
    const [preview, setPreview] = useState(null);
    const [name, setName] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const visible = (state.data ?? []).filter(item => item.name.toLocaleLowerCase().includes(query));
    const close = () => { setAction(null); setPreview(null); setError(""); uploadAttempt.current = null; };
    function choose(file) {
        const invalid = validatePdfFile(file);
        setError(invalid);
        if (invalid)
            return;
        setName(file.name.replace(/\.pdf$/i, "").slice(0, 160));
        uploadAttempt.current = null;
        setAction({ kind: "upload", file });
    }
    async function run(work, fallback) {
        if (working.current)
            return;
        working.current = true;
        setError("");
        setBusy(true);
        try {
            await work();
        }
        catch (cause) {
            setError(cause instanceof ApiError ? cause.message : fallback);
        }
        finally {
            working.current = false;
            setBusy(false);
        }
    }
    function open(file, download = false) {
        void run(async () => {
            const content = await loadUploadedPdf(platform, organizationId, file.id);
            if (download)
                downloadPdf(content.pdfBase64, content.name);
            else
                setPreview(content);
        }, "Couldn’t open this PDF. Try again.");
    }
    function saveName() {
        if (action?.kind !== "upload" && action?.kind !== "rename")
            return;
        const title = name.trim();
        if (!title) {
            setError("Enter a name.");
            return;
        }
        void run(async () => {
            if (action.kind === "upload") {
                // Replay the same upload after an uncertain response, then apply any name edit.
                const attempt = uploadAttempt.current ??= { name: title, key: crypto.randomUUID() };
                attempt.id ??= (await uploadPdf(platform, organizationId, action.file, attempt.name, attempt.key)).id;
                if (attempt.name !== title)
                    await renameUploadedPdf(platform, organizationId, attempt.id, title);
            }
            else
                await renameUploadedPdf(platform, organizationId, action.file.id, title);
            onMessage(action.kind === "upload" ? "PDF uploaded" : "PDF renamed");
            close();
            void state.refresh();
        }, action.kind === "upload" ? "Couldn’t upload this PDF. Try again." : "Couldn’t rename this PDF. Try again.");
    }
    function remove(file) {
        void run(async () => {
            await deleteUploadedPdf(platform, organizationId, file.id);
            close();
            onMessage("PDF deleted");
            void state.refresh();
        }, "Couldn’t delete this PDF. Try again.");
    }
    return _jsxs("section", { "aria-labelledby": "my-documents-heading", children: [_jsxs("header", { className: "draft-details-header my-documents-header", children: [_jsx("h1", { id: "my-documents-heading", children: "My Documents" }), _jsxs("div", { className: "draft-actions", children: [_jsx("button", { type: "button", className: "island-icon-button", "aria-label": "Refresh my documents", "data-tooltip": "Refresh", disabled: busy, onClick: () => void state.refresh(), children: _jsx(Icon, { name: "refresh", size: 16 }) }), _jsx("input", { ref: fileInput, className: "knowledge-hidden-file-input", type: "file", accept: ".pdf,application/pdf", tabIndex: -1, "aria-label": "Choose PDF to upload", disabled: busy, onChange: event => {
                                    const file = event.target.files?.[0];
                                    if (file)
                                        choose(file);
                                    event.target.value = "";
                                } }), _jsxs("button", { type: "button", className: "primary-button", disabled: busy, onClick: () => fileInput.current?.click(), children: [_jsx(Icon, { name: "plus", size: 16 }), "Upload PDF"] })] })] }), !action && !preview && error && _jsx("p", { className: "field-error", role: "alert", children: error }), state.loading ? _jsx("div", { className: "island island-empty", role: "status", children: "Loading PDFs\u2026" })
                : state.error ? _jsxs("div", { className: "island island-empty", children: [_jsx("p", { role: "alert", children: "Couldn\u2019t load your PDFs." }), _jsx("button", { type: "button", className: "secondary-button", onClick: () => void state.refresh(), children: "Retry" })] })
                    : visible.length ? _jsx(IslandTable, { label: "My Documents", className: "release-document-register", minWidth: 460, columns: "minmax(160px, 1fr) 104px 124px 32px", headers: ["NAME", "SIZE", "Uploaded At", _jsx("span", { className: "sr-only", children: "Actions" })], children: visible.map(file => _jsxs(IslandRow, { className: "library-row", children: [_jsx(IslandCell, { className: "island-row-cell is-name", children: _jsxs("button", { type: "button", className: "island-row-name library-row-name", disabled: busy, onClick: () => open(file), "aria-label": `Open ${file.name}`, "data-tooltip": file.name, children: [_jsx("span", { className: "library-row-icon", "aria-hidden": "true", children: _jsx(Icon, { name: "pdf", size: 16 }) }), _jsx("strong", { className: "library-row-title", children: file.name })] }) }), _jsx(IslandCell, { className: "island-row-cell library-row-secondary", children: file.sizeBytes === null ? "—" : pdfBytesLabel(file.sizeBytes) }), _jsx(IslandCell, { className: "island-row-cell library-row-date", children: _jsx("time", { dateTime: file.createdAt, children: libraryDateLabel(file.createdAt) }) }), _jsx(IslandCell, { className: "island-row-cell release-document-actions", children: _jsx(UploadedPdfActions, { name: file.name, disabled: busy, onAction: kind => {
                                            if (kind === "download") {
                                                open(file, true);
                                                return;
                                            }
                                            setError("");
                                            if (kind === "rename")
                                                setName(file.name);
                                            setAction({ kind, file });
                                        } }) })] }, file.id)) }) : _jsx("div", { className: "island island-empty", children: _jsx("h3", { children: state.data?.length ? "No matching PDFs" : "No PDFs yet" }) }), (action?.kind === "upload" || action?.kind === "rename") && _jsx(KnowledgeDialog, { compact: true, dismissible: !busy, onClose: close, title: action.kind === "upload" ? "Upload PDF" : "Rename PDF", children: _jsxs("form", { onSubmit: event => { event.preventDefault(); saveName(); }, children: [_jsxs("div", { className: "reason-dialog-body", children: [_jsxs("label", { className: "island-field", children: ["Name", _jsx("input", { value: name, maxLength: 160, onChange: event => setName(event.target.value), disabled: busy })] }), error && _jsx("p", { className: "field-error", role: "alert", children: error })] }), _jsxs("div", { className: "reason-dialog-footer", children: [_jsx("button", { type: "button", className: "secondary-button", disabled: busy, onClick: close, children: "Cancel" }), _jsx("button", { type: "submit", className: "primary-button", disabled: busy, children: action.kind === "upload" ? "Upload" : "Save name" })] })] }) }), action?.kind === "share" && _jsx(KnowledgeDialog, { compact: true, title: "Share PDF", subtitle: action.file.name, onClose: close, children: _jsx(SharePeoplePanel, { platform: platform, organizationId: organizationId, item: { id: action.file.id, title: action.file.name }, scope: "uploaded-pdfs", authorEmail: authorEmail, onBack: close }) }), action?.kind === "delete" && _jsxs(KnowledgeDialog, { compact: true, confirmation: true, tone: "danger", title: "Delete original PDF?", dismissible: !busy, onClose: close, children: [_jsxs("div", { className: "reason-dialog-body", children: [_jsxs("p", { children: [_jsx("strong", { children: action.file.name }), " will be removed and its direct shares will end. Drafts and submitted or published versions are kept."] }), error && _jsx("p", { className: "field-error", role: "alert", children: error })] }), _jsxs("div", { className: "reason-dialog-footer", children: [_jsx("button", { type: "button", className: "secondary-button", "data-autofocus": true, disabled: busy, onClick: close, children: "Keep PDF" }), _jsx("button", { type: "button", className: "secondary-button contribution-withdraw-confirm", disabled: busy, onClick: () => remove(action.file), children: busy ? "Deleting…" : "Delete PDF" })] })] }), preview && _jsx(KnowledgeDialog, { className: "uploaded-pdf-preview", title: preview.name, onClose: close, children: _jsx(PdfReader, { base64: preview.pdfBase64, title: preview.name, unavailableMessage: "Couldn\u2019t preview this PDF." }) })] });
}
