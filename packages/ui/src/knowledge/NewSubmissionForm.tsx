import { useEffect, useId, useRef, useState } from "react";
import { emptyKnowledgeMetadata, expirationDateError } from "@arden/domain";
import { ApiError, createPdfKnowledgeDraft, replaceKnowledgePdf, saveKnowledgeDraft,
  submitKnowledgeDraft, type KnowledgeDraftRecord, type KnowledgeOptions, type KnowledgeSubmission, type TargetReaders } from "../shared/api-client";
import { Icon } from "../shared/Icon";
import type { Platform } from "../shared/types";
import { todayIso } from "./KnowledgeLibraryBrowse";
import { DraftAuthorFields, DraftReviewer, KnowledgeMetadataFields } from "./KnowledgeMetadataFields";
import { pdfBytesLabel } from "./PdfDocument";
import { PdfReader } from "./PdfReader";
import { validatePdfFile } from "./knowledgeStatus";
import { readerSelectionError } from "./TargetReadersField";

const initialMetadata = { ...emptyKnowledgeMetadata(), version: "1.0" };
type Content = { title: string; file: File };
type CreateAttempt = Content & { key: string };
type SavedDraft = { record: KnowledgeDraftRecord; content: Content; details: string };
type SubmitAttempt = { key: string; version: number };

export function NewSubmissionForm({ platform, organizationId, authorName, authorEmail, options, optionsError, onRetryOptions,
  busy, onBusy, onDirty, onCancel, onSaved, onOpenSaved }: {
  platform: Platform; organizationId: string; authorName: string; authorEmail: string; options?: KnowledgeOptions;
  optionsError: boolean; onRetryOptions: () => void;
  busy: boolean; onBusy: (busy: boolean) => void; onDirty: (dirty: boolean) => void;
  onCancel: () => void; onSaved: (draft: KnowledgeDraftRecord, submission?: KnowledgeSubmission) => void;
  onOpenSaved: (id: string) => void;
}) {
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [metadata, setMetadata] = useState(initialMetadata);
  const [readers, setReaders] = useState<TargetReaders | null>(null);
  const [attempted, setAttempted] = useState<"draft" | "review" | null>(null);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const creating = useRef<CreateAttempt | null>(null);
  const saved = useRef<SavedDraft | null>(null);
  const submitting = useRef<SubmitAttempt | null>(null);
  const working = useRef(false);
  const mounted = useRef(true);
  const id = useId();
  const departmentId = options?.primaryDepartmentId ?? null;
  const department = departmentId ? { id: departmentId,
    name: options?.departments.find(item => item.id === departmentId)?.name ?? "Unassigned" } : null;
  const selection = readers?.mode === "DEPARTMENT" ? { ...readers, departmentId } : readers;
  const retrySubmission = Boolean(submitting.current);
  const locked = busy || retrySubmission || conflict;
  const titleError = attempted && !title.trim() ? "Enter a title." : "";
  const pdfError = fileError || (attempted ? validatePdfFile(file) : "");
  const previewFile = fileError ? null : file;
  const detailsId = `${id}-details`;
  const typeError = attempted === "review" && !metadata.type ? "Choose a type." : "";
  const readerError = attempted === "review" || (attempted && selection) ? readerSelectionError(selection) : "";
  const dirty = Boolean(title || file || readers || metadata !== initialMetadata);
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (working.current) onBusy(false);
      onDirty(false);
    };
  }, [onBusy, onDirty]);

  function selectFile(next: File | null) {
    if (locked) return;
    setFile(next);
    const validation = next ? validatePdfFile(next) : "";
    setFileError(validation);
    if (next && !validation) setTitle(previous => previous.trim() ? previous : next.name.replace(/\.pdf$/i, "").slice(0, 160));
  }

  async function write(intent: "draft" | "review") {
    if (working.current || busy || conflict || (intent === "draft" && submitting.current)) return;
    setAttempted(intent);
    setError("");
    if (!file || (!submitting.current && (!title.trim() || validatePdfFile(file) || expirationDateError(metadata, todayIso())
      || ((selection || intent === "review") && readerSelectionError(selection))
      || (intent === "review" && (!departmentId || !metadata.type))))) {
      setDetailsOpen(true);
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    working.current = true;
    onBusy(true);
    let stage: "create" | "save" | "submit" = "create";
    try {
      const content = { title: title.trim(), file };
      if (!saved.current) {
        // An uncertain create must replay the same file, title and key before applying subsequent edits.
        const attempt = creating.current ??= { ...content, key: crypto.randomUUID() };
        const record = await createPdfKnowledgeDraft(platform, organizationId, { title: attempt.title, file: attempt.file }, attempt.key);
        saved.current = { record, content: attempt, details: "" };
        if (!mounted.current) return;
      }
      if (!submitting.current) {
        stage = "save";
        const previous = saved.current;
        const details = JSON.stringify([metadata, selection]);
        const changedFile = content.file !== previous.content.file;
        if (details !== previous.details || content.title !== previous.content.title || changedFile) {
          const patch = { title: content.title, management: metadata, ...(selection ? { targetReaders: selection } : {}) };
          const { id: draftId, currentVersion: { version } } = previous.record;
          const record = changedFile
            ? await replaceKnowledgePdf(platform, organizationId, draftId, version, content.file, patch)
            : await saveKnowledgeDraft(platform, organizationId, draftId, version, patch);
          saved.current = { record, content, details };
          if (!mounted.current) return;
        }
      }
      const { record } = saved.current;
      if (intent === "draft") { onSaved(record); return; }
      stage = "submit";
      const attempt = submitting.current ??= { key: crypto.randomUUID(), version: record.currentVersion.version };
      const submission = await submitKnowledgeDraft(platform, organizationId, record.id, attempt.version, attempt.key);
      if (mounted.current) onSaved({ ...record, hasPendingSubmission: submission.status === "PENDING_REVIEW" }, submission);
    } catch (cause) {
      if (!mounted.current) return;
      const status = cause instanceof ApiError ? cause.status : 0;
      const invalidDraft = cause instanceof ApiError && cause.code === "DRAFT_NOT_READY";
      if (stage === "create" && [400, 413, 415, 422].includes(status)) creating.current = null;
      // An HTTP validation refusal is safe to edit. For an uncertain submission, replay the frozen request.
      if (stage === "submit" && (status === 400 || invalidDraft)) submitting.current = null;
      if (stage === "create" && cause instanceof ApiError && cause.code === "INVALID_PDF") {
        setFileError(cause.message);
      } else if (stage === "save" && cause instanceof ApiError && cause.code === "INVALID_TARGET_READERS") {
        setError("Check who can read this document. One or more selections are unavailable.");
      } else if (!invalidDraft && [401, 403, 404, 409, 412].includes(status)) {
        setConflict(true);
        setError(status === 401 ? "Sign in again to continue."
          : status === 403 || status === 404 ? "This draft is unavailable."
            : "This draft changed. Open the saved draft to continue.");
      } else if (stage === "submit") {
        setError(submitting.current ? "Draft saved. Couldn’t confirm submission. Try again." : "Draft saved. Check the details and try again.");
      } else {
        setError(stage === "create" ? "Couldn’t create the draft. Try again." : "Couldn’t save the document details. Try again.");
      }
    } finally {
      working.current = false;
      if (mounted.current) onBusy(false);
    }
  }

  return <form ref={form} className="new-submission" noValidate onSubmit={event => { event.preventDefault(); void write("review"); }}>
    <header className="draft-details-header new-submission-header">
      <div className="draft-details-heading"><h1>New submission</h1></div>
      <div className="draft-actions">
        <button type="button" className="secondary-button" aria-controls={detailsId} aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen(open => !open)}><Icon name="sidebar" size={15} />{detailsOpen ? "Hide details" : "Show details"}</button>
        <button type="button" className="secondary-button" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className="secondary-button" disabled={locked} onClick={() => void write("draft")}>Save draft</button>
        <button type="submit" className="primary-button" disabled={busy || conflict || !options || !departmentId}>
          {retrySubmission ? "Retry submission" : "Submit for review"}
        </button>
      </div>
    </header>
    {busy && <p className="new-submission-state" role="status">{attempted === "review" ? "Submitting…" : "Saving draft…"}</p>}
    {error && <p className="new-submission-state field-error" role="alert">{error} {conflict && saved.current &&
      <button type="button" className="island-link-button" onClick={() => onOpenSaved(saved.current!.record.id)}>Open saved draft</button>}</p>}
    {optionsError && <p className="new-submission-state" role="alert">Couldn’t load document options.{" "}
      <button type="button" className="island-link-button" onClick={onRetryOptions}>Retry options</button></p>}
    <div className="draft-workspace" data-details-open={detailsOpen}>
      <section className="island draft-document new-submission-content" aria-label="PDF">
        <header className="draft-document-toolbar"><h2>PDF</h2></header>
        <div className={`knowledge-pdf-choose${previewFile ? " is-file-selected" : ""}${dragging ? " is-drag-active" : ""}`}
          onDragOver={event => { event.preventDefault(); if (!locked) setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={event => { event.preventDefault(); setDragging(false); selectFile(event.dataTransfer.files[0] ?? null); }}>
          {!file && <span className="new-submission-upload-icon"><Icon name="pdf" size={24} /></span>}
          {!file && <span>PDF · Max 5 MB</span>}
          <input ref={fileInput} className="knowledge-hidden-file-input" tabIndex={-1} type="file" accept=".pdf,application/pdf" disabled={locked}
            aria-label="Choose PDF file" onChange={event => { selectFile(event.target.files?.[0] ?? null); event.target.value = ""; }} />
          <button type="button" className="secondary-button" disabled={locked} aria-invalid={Boolean(pdfError) || undefined}
            aria-describedby={pdfError ? `${id}-pdf` : undefined} onClick={() => fileInput.current?.click()}>{file ? "Replace PDF" : "Choose file"}</button>
          {pdfError && <small id={`${id}-pdf`} className="field-error" role="alert">{pdfError}</small>}
          {file && <div className="knowledge-selected-pdf"><strong>{file.name}</strong><span>{pdfBytesLabel(file.size)}</span>
            <button type="button" disabled={locked} onClick={() => selectFile(null)}>Remove</button></div>}
        </div>
        {previewFile && <div className="draft-document-body draft-pdf-preview">
          <PdfReader file={previewFile} title={previewFile.name} unavailableMessage="Couldn’t preview this PDF." />
        </div>}
      </section>
      <section className="island island-panel draft-details" id={detailsId} hidden={!detailsOpen}
        aria-labelledby={`${detailsId}-title`}>
        <header className="draft-details-header"><div className="draft-details-heading">
          <h2 id={`${detailsId}-title`}>Document details</h2>
        </div></header>
        <DraftAuthorFields name={authorName} email={authorEmail} department={department?.name} loading={!options && !optionsError} />
        <KnowledgeMetadataFields value={metadata} readers={selection} departments={options?.departments ?? []} busy={locked} isUpdate={false}
          platform={platform} organizationId={organizationId} readerDepartment={department} onChange={setMetadata} onReaders={setReaders}
          errors={{ type: typeError, readers: readerError }}
          documentFields={<label className="island-field">Title *<input aria-label="Title" maxLength={160} disabled={locked}
            value={title} onChange={event => setTitle(event.target.value)} aria-invalid={Boolean(titleError) || undefined}
            aria-describedby={titleError ? `${id}-title` : undefined} />
            {titleError && <small id={`${id}-title`} className="field-error" role="alert">{titleError}</small>}</label>}
          readersNote={<DraftReviewer readers={selection} department={department?.name} organizationReviewerAvailable={options?.organizationReviewerAvailable} />} />
      </section>
    </div>
  </form>;
}
