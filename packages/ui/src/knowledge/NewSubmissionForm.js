import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useId, useRef, useState } from "react";
import { emptyKnowledgeMetadata, expirationDateError } from "@arden/domain";
import { ApiError, createPdfKnowledgeDraft, loadUploadedPdf, saveKnowledgeDraft, uploadPdf, submitKnowledgeDraft } from "../shared/api-client";
import { Icon } from "../shared/Icon";
import { SearchField } from "../shared/SearchField";
import { todayIso } from "./KnowledgeLibraryBrowse";
import { DraftAuthorFields, DraftReviewer, KnowledgeMetadataFields } from "./KnowledgeMetadataFields";
import { ResponsibleDepartmentPicker } from "./ResponsibleDepartmentPicker";
import { pdfBytesLabel } from "./PdfDocument";
import { PdfReader } from "./PdfReader";
import { validatePdfFile } from "./knowledgeStatus";
import { readerSelectionError } from "./TargetReadersField";
const pdfTitle = (name) => name.replace(/\.pdf$/i, "").slice(0, 160);
const initialMetadata = { ...emptyKnowledgeMetadata(), version: "1.0" };
export function NewSubmissionForm({ platform, organizationId, authorName, authorEmail, options, optionsError, onRetryOptions, busy, onBusy, onDirty, onCancel, onSaved, onOpenSaved, uploads, chooseDepartment = false, departmentMemberCounts, onOpenAdministration }) {
    const [detailsOpen, setDetailsOpen] = useState(true);
    const [title, setTitle] = useState("");
    const [source, setSource] = useState(null);
    const [choosing, setChoosing] = useState(true);
    const [showLibrary, setShowLibrary] = useState(false);
    const [libraryQuery, setLibraryQuery] = useState("");
    const [sourceLoading, setSourceLoading] = useState(false);
    const [fileError, setFileError] = useState("");
    const [dragging, setDragging] = useState(false);
    const [metadata, setMetadata] = useState(initialMetadata);
    const [readers, setReaders] = useState(null);
    const [attempted, setAttempted] = useState(null);
    const [error, setError] = useState("");
    const [conflict, setConflict] = useState(false);
    const form = useRef(null);
    const fileInput = useRef(null);
    const previewHeading = useRef(null);
    const creating = useRef(null);
    const saved = useRef(null);
    const submitting = useRef(null);
    const working = useRef(false);
    const mounted = useRef(true);
    const id = useId();
    const [chosenDepartment, setChosenDepartment] = useState(null);
    const departmentId = chooseDepartment ? chosenDepartment : options?.primaryDepartmentId ?? null;
    const department = departmentId ? { id: departmentId,
        name: options?.departments.find(item => item.id === departmentId)?.name ?? "Unassigned" } : null;
    const selection = readers?.mode === "DEPARTMENT" ? { ...readers, departmentId } : readers;
    const retrySubmission = Boolean(submitting.current);
    const locked = busy || retrySubmission || conflict;
    const titleError = attempted && !title.trim() ? "Enter a title." : "";
    const libraryFiles = uploads.data?.filter(file => file.name.toLocaleLowerCase().includes(libraryQuery.trim().toLocaleLowerCase())) ?? [];
    const fileName = source?.file.name ?? "";
    const fileSize = source?.kind === "upload" ? source.file.size : source?.file.sizeBytes;
    const detailsId = `${id}-details`;
    const typeError = attempted === "review" && !metadata.type ? "Choose a type." : "";
    const readerError = attempted === "review" || (attempted && selection) ? readerSelectionError(selection) : "";
    const dirty = Boolean(source || readers || metadata !== initialMetadata);
    useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
    useEffect(() => { if (!choosing)
        previewHeading.current?.focus(); }, [choosing]);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            if (working.current)
                onBusy(false);
            onDirty(false);
        };
    }, [onBusy, onDirty]);
    function useSource(next) {
        setTitle(previous => !source || !previous.trim() || previous === pdfTitle(source.file.name)
            ? pdfTitle(next.file.name) : previous);
        setSource(next);
        setChoosing(false);
        setDetailsOpen(true);
        setAttempted(null);
        setFileError("");
        setError("");
    }
    function selectFile(next) {
        if (locked || sourceLoading || !next)
            return;
        const validation = validatePdfFile(next);
        if (validation)
            setFileError(validation);
        else
            useSource({ kind: "upload", file: next });
    }
    async function selectExisting(file) {
        if (locked || sourceLoading)
            return;
        setSourceLoading(true);
        setFileError("");
        try {
            const content = await loadUploadedPdf(platform, organizationId, file.id);
            if (mounted.current)
                useSource({ kind: "library", file: content });
        }
        catch (cause) {
            if (mounted.current)
                setFileError(cause instanceof ApiError && cause.status === 404
                    ? "This PDF is no longer available. Choose another PDF." : "Couldn’t load this PDF. Try again.");
            if (mounted.current && cause instanceof ApiError && cause.status === 404)
                void uploads.refresh();
        }
        finally {
            if (mounted.current)
                setSourceLoading(false);
        }
    }
    async function write(intent) {
        if (working.current || busy || conflict || (intent === "draft" && submitting.current))
            return;
        setAttempted(intent);
        setError("");
        if (choosing || !source || (!submitting.current && (!title.trim() || expirationDateError(metadata, todayIso())
            || ((selection || intent === "review") && readerSelectionError(selection))
            || (intent === "review" && (!departmentId || !metadata.type))))) {
            setDetailsOpen(true);
            requestAnimationFrame(() => form.current?.querySelector('[aria-invalid="true"]')?.focus());
            return;
        }
        working.current = true;
        onBusy(true);
        let stage = "create";
        try {
            const documentTitle = title.trim();
            if (!saved.current) {
                const attempt = creating.current ??= {
                    title: documentTitle, uploadKey: crypto.randomUUID(), draftKey: crypto.randomUUID(),
                };
                if (source.kind === "upload" && !attempt.uploadedPdfId) {
                    stage = "upload";
                    const name = pdfTitle(source.file.name).trim() || "Untitled PDF";
                    attempt.uploadedPdfId = (await uploadPdf(platform, organizationId, source.file, name, attempt.uploadKey)).id;
                }
                if (!mounted.current)
                    return;
                stage = "create";
                const uploadedPdfId = source.kind === "library" ? source.file.id : attempt.uploadedPdfId;
                const record = await createPdfKnowledgeDraft(platform, organizationId, { title: attempt.title, uploadedPdfId }, attempt.draftKey);
                saved.current = { record, details: "" };
                if (!mounted.current)
                    return;
            }
            if (!submitting.current) {
                stage = "save";
                const previous = saved.current;
                const details = JSON.stringify([metadata, selection, departmentId]);
                if (details !== previous.details || documentTitle !== previous.record.title) {
                    const patch = { title: documentTitle, management: metadata, ...(selection ? { targetReaders: selection } : {}),
                        ...(chooseDepartment && departmentId ? { responsibleDepartmentId: departmentId } : {}) };
                    const { id: draftId, currentVersion: { version } } = previous.record;
                    const record = await saveKnowledgeDraft(platform, organizationId, draftId, version, patch);
                    saved.current = { record, details };
                    if (!mounted.current)
                        return;
                }
            }
            const { record } = saved.current;
            if (intent === "draft") {
                onSaved(record);
                return;
            }
            stage = "submit";
            const attempt = submitting.current ??= { key: crypto.randomUUID(), version: record.currentVersion.version };
            const submission = await submitKnowledgeDraft(platform, organizationId, record.id, attempt.version, attempt.key);
            if (mounted.current)
                onSaved({ ...record, hasPendingSubmission: submission.status === "PENDING_REVIEW" }, submission);
        }
        catch (cause) {
            if (!mounted.current)
                return;
            const status = cause instanceof ApiError ? cause.status : 0;
            const invalidDraft = cause instanceof ApiError && cause.code === "DRAFT_NOT_READY";
            if (stage === "upload" && [400, 413, 415, 422].includes(status)) {
                creating.current = null;
                setSource(null);
                setChoosing(true);
                setFileError(cause instanceof ApiError ? cause.message : "Choose a valid PDF.");
                return;
            }
            if (stage === "create" && status === 404 && source.kind === "library") {
                creating.current = null;
                setSource(null);
                setChoosing(true);
                setFileError("This PDF is no longer available. Choose another PDF.");
                void uploads.refresh();
                return;
            }
            // An HTTP validation refusal is safe to edit. For an uncertain submission, replay the frozen request.
            if (stage === "submit" && (status === 400 || invalidDraft))
                submitting.current = null;
            if (stage === "save" && cause instanceof ApiError && cause.code === "INVALID_TARGET_READERS") {
                setError("Check who can read this document. One or more selections are unavailable.");
            }
            else if (!invalidDraft && [401, 403, 404, 409, 412].includes(status)) {
                setConflict(true);
                setError(status === 401 ? "Sign in again to continue."
                    : status === 403 || status === 404 ? "This draft is unavailable."
                        : "This draft changed. Open the saved draft to continue.");
            }
            else if (stage === "submit") {
                setError(submitting.current ? "Draft saved. Couldn’t confirm submission. Try again." : "Draft saved. Check the details and try again.");
            }
            else {
                setError(stage === "upload" ? "Couldn’t upload the PDF. Try again."
                    : stage === "create" ? "Couldn’t create the draft. Try again." : "Couldn’t save the document details. Try again.");
            }
        }
        finally {
            working.current = false;
            if (mounted.current)
                onBusy(false);
        }
    }
    return _jsxs("form", { ref: form, className: "new-submission", noValidate: true, onSubmit: event => { event.preventDefault(); void write("review"); }, children: [_jsxs("header", { className: "draft-details-header new-submission-header", children: [_jsx("div", { className: "draft-details-heading", children: _jsx("h1", { children: "New submission" }) }), _jsxs("div", { className: "draft-actions", children: [!choosing && _jsxs("button", { type: "button", className: "secondary-button", "aria-controls": detailsId, "aria-expanded": detailsOpen, onClick: () => setDetailsOpen(open => !open), children: [_jsx(Icon, { name: "sidebar", size: 15 }), detailsOpen ? "Hide details" : "Show details"] }), choosing && source && _jsx("button", { type: "button", className: "secondary-button", disabled: sourceLoading, onClick: () => setChoosing(false), children: "Back to details" }), _jsx("button", { type: "button", className: "secondary-button", onClick: onCancel, disabled: busy, children: "Cancel" }), !choosing && _jsx("button", { type: "button", className: "secondary-button", disabled: locked, onClick: () => void write("draft"), children: "Save draft" }), !choosing && _jsx("button", { type: "submit", className: "primary-button", disabled: busy || conflict || !options || !departmentId, children: retrySubmission ? "Retry submission" : "Submit for review" })] })] }), busy && _jsx("p", { className: "new-submission-state", role: "status", children: attempted === "review" ? "Submitting…" : "Saving draft…" }), error && _jsxs("p", { className: "new-submission-state field-error", role: "alert", children: [error, " ", conflict && saved.current &&
                        _jsx("button", { type: "button", className: "island-link-button", onClick: () => onOpenSaved(saved.current.record.id), children: "Open saved draft" })] }), !choosing && optionsError && _jsxs("p", { className: "new-submission-state", role: "alert", children: ["Couldn\u2019t load document options.", " ", _jsx("button", { type: "button", className: "island-link-button", onClick: onRetryOptions, children: "Retry options" })] }), choosing ? _jsxs("section", { className: "island draft-document submission-source", "aria-labelledby": `${id}-source`, children: [_jsx("header", { className: "draft-document-toolbar", children: _jsx("h2", { id: `${id}-source`, children: "Choose a PDF" }) }), _jsxs("div", { className: `knowledge-pdf-choose${dragging ? " is-drag-active" : ""}`, onDragOver: event => { event.preventDefault(); if (!locked)
                            setDragging(true); }, onDragLeave: () => setDragging(false), onDrop: event => { event.preventDefault(); setDragging(false); selectFile(event.dataTransfer.files[0] ?? null); }, children: [_jsx("span", { className: "new-submission-upload-icon", children: _jsx(Icon, { name: "pdf", size: 24 }) }), _jsxs("div", { className: "draft-actions", children: [_jsx("input", { ref: fileInput, className: "knowledge-hidden-file-input", tabIndex: -1, type: "file", accept: ".pdf,application/pdf", disabled: locked || sourceLoading, "aria-label": "Choose PDF file", onChange: event => { selectFile(event.target.files?.[0] ?? null); event.target.value = ""; } }), _jsx("button", { type: "button", className: "secondary-button", disabled: locked || sourceLoading, onClick: () => fileInput.current?.click(), children: "Upload PDF" }), _jsx("button", { type: "button", className: "secondary-button", disabled: locked || sourceLoading, "aria-expanded": showLibrary, onClick: () => setShowLibrary(visible => !visible), children: "Use existing PDF" })] }), _jsx("span", { children: "PDF \u00B7 Max 5 MB" }), fileError && _jsx("small", { className: "field-error", role: "alert", children: fileError })] }), showLibrary && _jsxs("div", { className: "submission-pdf-library", children: [_jsx("h3", { children: "My Documents" }), sourceLoading ? _jsx("p", { role: "status", children: "Opening PDF\u2026" }) : uploads.loading ? _jsx("p", { role: "status", children: "Loading PDFs\u2026" })
                                : uploads.error ? _jsxs("p", { role: "alert", children: ["Couldn\u2019t load your PDFs.", " ", _jsx("button", { type: "button", className: "island-link-button", onClick: () => void uploads.refresh(), children: "Retry" })] })
                                    : uploads.data?.length ? _jsxs(_Fragment, { children: [_jsx(SearchField, { value: libraryQuery, placeholder: "Find a PDF\u2026", onChange: setLibraryQuery, shortcutHint: "" }), libraryFiles.length ? _jsx("ul", { children: libraryFiles.map(file => _jsx("li", { children: _jsxs("button", { type: "button", className: "island-row-name submission-pdf-option", onClick: () => void selectExisting(file), children: [_jsx(Icon, { name: "pdf", size: 16 }), file.name] }) }, file.id)) }) : _jsx("p", { children: "No matching PDFs." })] }) : _jsx("p", { children: "No PDFs yet." })] })] }) : source && _jsxs("div", { className: "draft-workspace", "data-details-open": detailsOpen, children: [_jsxs("section", { className: "island draft-document new-submission-content", "aria-label": "PDF", children: [_jsxs("header", { className: "draft-document-toolbar", children: [_jsx("h2", { ref: previewHeading, tabIndex: -1, "data-tooltip": fileName, children: fileName }), fileSize != null && _jsx("span", { className: "island-meta", children: pdfBytesLabel(fileSize) }), _jsx("button", { type: "button", className: "secondary-button", disabled: locked || Boolean(creating.current), onClick: () => setChoosing(true), children: "Change PDF" })] }), _jsx("div", { className: "draft-document-body draft-pdf-preview", children: source.kind === "upload"
                                    ? _jsx(PdfReader, { file: source.file, title: fileName, unavailableMessage: "Couldn\u2019t preview this PDF." })
                                    : _jsx(PdfReader, { base64: source.file.pdfBase64, title: fileName, unavailableMessage: "Couldn\u2019t preview this PDF." }) })] }), _jsxs("section", { className: "island island-panel draft-details", id: detailsId, hidden: !detailsOpen, "aria-labelledby": `${detailsId}-title`, children: [_jsx("header", { className: "draft-details-header", children: _jsx("div", { className: "draft-details-heading", children: _jsx("h2", { id: `${detailsId}-title`, children: "Document details" }) }) }), _jsx(DraftAuthorFields, { name: authorName, email: authorEmail, department: department?.name, loading: !options && !optionsError }), chooseDepartment && options && _jsx(ResponsibleDepartmentPicker, { departments: options.departments, value: departmentId, memberCounts: departmentMemberCounts, disabled: locked, onChange: setChosenDepartment, onOpenAdministration: () => onOpenAdministration?.() }), _jsx(KnowledgeMetadataFields, { value: metadata, readers: selection, departments: options?.departments ?? [], busy: locked, isUpdate: false, platform: platform, organizationId: organizationId, readerDepartment: department, onChange: setMetadata, onReaders: setReaders, errors: { type: typeError, readers: readerError }, documentFields: _jsxs("label", { className: "island-field", children: ["Title *", _jsx("input", { "aria-label": "Title", maxLength: 160, disabled: locked, value: title, onChange: event => setTitle(event.target.value), "aria-invalid": Boolean(titleError) || undefined, "aria-describedby": titleError ? `${id}-title` : undefined }), titleError && _jsx("small", { id: `${id}-title`, className: "field-error", role: "alert", children: titleError })] }), readersNote: _jsx(DraftReviewer, { readers: selection, department: department?.name, organizationReviewerAvailable: options?.organizationReviewerAvailable }) })] })] })] });
}
