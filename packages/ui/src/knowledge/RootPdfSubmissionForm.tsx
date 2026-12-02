import { useEffect, useId, useRef, useState } from "react";
import { emptyKnowledgeMetadata, expirationDateError } from "@arden/domain";
import { ApiError, createPdfKnowledgeDraft, loadUploadedPdf, saveKnowledgeDraft, uploadPdf,
  submitKnowledgeDraft, type KnowledgeDraftRecord, type KnowledgeOptions, type KnowledgeSubmission, type TargetReaders, type UploadedPdf, type UploadedPdfContent } from "../shared/api-client";
import { Icon } from "../shared/Icon";
import { SearchField } from "../shared/SearchField";
import { KnowledgeLoading } from "./KnowledgeLoading";
import type { Platform } from "../shared/types";
import { todayIso } from "./KnowledgeLibraryBrowse";
import { DraftAuthorFields, DraftReviewer, KnowledgeMetadataFields } from "./KnowledgeMetadataFields";
import { ResponsibleDepartmentPicker } from "./ResponsibleDepartmentPicker";
import { pdfBytesLabel } from "./PdfDocument";
import { PdfReader } from "./PdfReader";
import { validatePdfFile } from "./knowledgeStatus";
import { readerSelectionError } from "./TargetReadersField";

const pdfTitle = (name: string) => name.replace(/\.pdf$/i, "").slice(0, 160);
const initialMetadata = { ...emptyKnowledgeMetadata(), version: "1.0" };
type Source = { kind: "upload"; file: File } | { kind: "library"; file: UploadedPdfContent };
type CreateAttempt = { title: string; uploadKey: string; draftKey: string; uploadedPdfId?: string };
type SavedDraft = { record: KnowledgeDraftRecord; details: string };
type SubmitAttempt = { key: string; version: number };

export function RootPdfSubmissionForm({ platform, organizationId, authorName, authorEmail, options, optionsError, onRetryOptions,
  busy, onBusy, onDirty, onCancel, onSaved, onOpenSaved, uploads, chooseDepartment = false, departmentMemberCounts,
  onOpenAdministration }: {
  /** Root workspace (RW-AC6): Root names the responsible department instead of deriving it. */
  chooseDepartment?: boolean;
  departmentMemberCounts?: Readonly<Record<string, number>>;
  onOpenAdministration?: () => void;
  platform: Platform; organizationId: string; authorName: string; authorEmail: string; options?: KnowledgeOptions;
  optionsError: boolean; onRetryOptions: () => void;
  busy: boolean; onBusy: (busy: boolean) => void; onDirty: (dirty: boolean) => void;
  onCancel: () => void; onSaved: (draft: KnowledgeDraftRecord, submission?: KnowledgeSubmission) => void;
  onOpenSaved: (id: string) => void;
  uploads: { data?: UploadedPdf[]; loading: boolean; error: unknown; refresh: () => Promise<void> };
}) {
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [title, setTitle] = useState("");
  const [source, setSource] = useState<Source | null>(null);
  const [choosing, setChoosing] = useState(true);
  const [showLibrary, setShowLibrary] = useState(false);
  const [libraryQuery, setLibraryQuery] = useState("");
  const [sourceLoading, setSourceLoading] = useState(false);
  const [writeStage, setWriteStage] = useState<"upload" | "create" | "save" | "submit" | null>(null);
  const [fileError, setFileError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [metadata, setMetadata] = useState(initialMetadata);
  const [readers, setReaders] = useState<TargetReaders | null>(null);
  const [attempted, setAttempted] = useState<"draft" | "review" | null>(null);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const creating = useRef<CreateAttempt | null>(null);
  const saved = useRef<SavedDraft | null>(null);
  const submitting = useRef<SubmitAttempt | null>(null);
  const working = useRef(false);
  const mounted = useRef(true);
  const id = useId();
  const [chosenDepartment, setChosenDepartment] = useState<string | null>(null);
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
  useEffect(() => { if (!choosing) previewHeading.current?.focus(); }, [choosing]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (working.current) onBusy(false);
      onDirty(false);
    };
  }, [onBusy, onDirty]);

  function useSource(next: Source) {
    setTitle(previous => !source || !previous.trim() || previous === pdfTitle(source.file.name)
      ? pdfTitle(next.file.name) : previous);
    setSource(next); setChoosing(false); setDetailsOpen(true); setAttempted(null);
    setFileError(""); setError("");
  }

  function selectFile(next: File | null) {
    if (locked || sourceLoading || !next) return;
    const validation = validatePdfFile(next);
    if (validation) setFileError(validation);
    else useSource({ kind: "upload", file: next });
  }

  async function selectExisting(file: UploadedPdf) {
    if (locked || sourceLoading) return;
    setSourceLoading(true); setFileError("");
    try {
      const content = await loadUploadedPdf(platform, organizationId, file.id);
      if (mounted.current) useSource({ kind: "library", file: content });
    } catch (cause) {
      if (mounted.current) setFileError(cause instanceof ApiError && cause.status === 404
        ? "This PDF is no longer available. Choose another PDF." : "Couldn’t load this PDF. Try again.");
      if (mounted.current && cause instanceof ApiError && cause.status === 404) void uploads.refresh();
    } finally { if (mounted.current) setSourceLoading(false); }
  }

  async function write(intent: "draft" | "review") {
    if (working.current || busy || conflict || (intent === "draft" && submitting.current)) return;
    setAttempted(intent);
    setError("");
    if (choosing || !source || (!submitting.current && (!title.trim() || expirationDateError(metadata, todayIso())
      || ((selection || intent === "review") && readerSelectionError(selection))
      || (intent === "review" && (!departmentId || !metadata.type))))) {
      setDetailsOpen(true);
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    working.current = true;
    onBusy(true);
    setWriteStage("create");
    let stage: "upload" | "create" | "save" | "submit" = "create";
    try {
      const documentTitle = title.trim();
      if (!saved.current) {
        const attempt = creating.current ??= {
          title: documentTitle, uploadKey: crypto.randomUUID(), draftKey: crypto.randomUUID(),
        };
        if (source.kind === "upload" && !attempt.uploadedPdfId) {
          stage = "upload";
          setWriteStage(stage);
          const name = pdfTitle(source.file.name).trim() || "Untitled PDF";
          attempt.uploadedPdfId = (await uploadPdf(platform, organizationId, source.file, name, attempt.uploadKey)).id;
        }
        if (!mounted.current) return;
        stage = "create";
        setWriteStage(stage);
        const uploadedPdfId = source.kind === "library" ? source.file.id : attempt.uploadedPdfId!;
        const record = await createPdfKnowledgeDraft(platform, organizationId, { title: attempt.title, uploadedPdfId }, attempt.draftKey);
        saved.current = { record, details: "" };
        if (!mounted.current) return;
      }
      if (!submitting.current) {
        stage = "save";
        setWriteStage(stage);
        const previous = saved.current;
        const details = JSON.stringify([metadata, selection, departmentId]);
        if (details !== previous.details || documentTitle !== previous.record.title) {
          const patch = { title: documentTitle, management: metadata, ...(selection ? { targetReaders: selection } : {}),
            ...(chooseDepartment && departmentId ? { responsibleDepartmentId: departmentId } : {}) };
          const { id: draftId, currentVersion: { version } } = previous.record;
          const record = await saveKnowledgeDraft(platform, organizationId, draftId, version, patch);
          saved.current = { record, details };
          if (!mounted.current) return;
        }
      }
      const { record } = saved.current;
      if (intent === "draft") { onSaved(record); return; }
      stage = "submit";
      setWriteStage(stage);
      const attempt = submitting.current ??= { key: crypto.randomUUID(), version: record.currentVersion.version };
      const submission = await submitKnowledgeDraft(platform, organizationId, record.id, attempt.version, attempt.key);
      if (mounted.current) onSaved({ ...record, hasPendingSubmission: submission.status === "PENDING_REVIEW" }, submission);
    } catch (cause) {
      if (!mounted.current) return;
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
      if (stage === "submit" && (status === 400 || invalidDraft)) submitting.current = null;
      if (stage === "save" && cause instanceof ApiError && cause.code === "INVALID_TARGET_READERS") {
        setError("Check who can read this document. One or more selections are unavailable.");
      } else if (!invalidDraft && [401, 403, 404, 409, 412].includes(status)) {
        setConflict(true);
        setError(status === 401 ? "Sign in again to continue."
          : status === 403 || status === 404 ? "This draft is unavailable."
            : "This draft changed. Open the saved draft to continue.");
      } else if (stage === "submit") {
        setError(submitting.current ? "Draft saved. Couldn’t confirm submission. Try again." : "Draft saved. Check the details and try again.");
      } else {
        setError(stage === "upload" ? "Couldn’t upload the PDF. Try again."
          : stage === "create" ? "Couldn’t create the draft. Try again." : "Couldn’t save the document details. Try again.");
      }
    } finally {
      working.current = false;
      if (mounted.current) { setWriteStage(null); onBusy(false); }
    }
  }

  const progressLabel = writeStage === "upload" ? "Uploading PDF…" : writeStage === "create" ? "Creating draft…"
    : writeStage === "save" ? "Saving draft…" : "Submitting for review…";
  return <form ref={form} className="new-submission" noValidate onSubmit={event => { event.preventDefault(); void write("review"); }}>
    <header className="draft-details-header new-submission-header">
      <div className="draft-details-heading"><h1>New submission</h1></div>
      <div className="draft-actions">
        {!choosing && <button type="button" className="secondary-button" aria-controls={detailsId} aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen(open => !open)}><Icon name="sidebar" size={15} />{detailsOpen ? "Hide details" : "Show details"}</button>}
        {choosing && source && <button type="button" className="secondary-button" disabled={sourceLoading}
          onClick={() => setChoosing(false)}>Back to details</button>}
        <button type="button" className="secondary-button" onClick={onCancel} disabled={busy}>Cancel</button>
        {!choosing && <button type="button" className="secondary-button" disabled={locked} onClick={() => void write("draft")}>Save draft</button>}
        {!choosing && <button type="submit" className="primary-button" disabled={busy || conflict || !options || !departmentId}>
          {retrySubmission ? "Retry submission" : "Submit for review"}
        </button>}
      </div>
    </header>
    {writeStage && <KnowledgeLoading label={progressLabel} className="new-submission-state knowledge-loading-notice" />}
    {error && <p className="new-submission-state field-error" role="alert">{error} {conflict && saved.current &&
      <button type="button" className="island-link-button" onClick={() => onOpenSaved(saved.current!.record.id)}>Open saved draft</button>}</p>}
    {!choosing && optionsError && <p className="new-submission-state" role="alert">Couldn’t load document options.{" "}
      <button type="button" className="island-link-button" onClick={onRetryOptions}>Retry options</button></p>}
    {choosing ? <section className="island draft-document submission-source knowledge-flow-enter" aria-labelledby={`${id}-source`}>
      <header className="draft-document-toolbar"><h2 id={`${id}-source`}>Choose a PDF</h2></header>
      <div className={`knowledge-pdf-choose${dragging ? " is-drag-active" : ""}`}
        onDragOver={event => { event.preventDefault(); if (!locked) setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={event => { event.preventDefault(); setDragging(false); selectFile(event.dataTransfer.files[0] ?? null); }}>
        <span className="new-submission-upload-icon"><Icon name="pdf" size={24} /></span>
        <div className="draft-actions">
          <input ref={fileInput} className="knowledge-hidden-file-input" tabIndex={-1} type="file" accept=".pdf,application/pdf"
            disabled={locked || sourceLoading} aria-label="Choose PDF file"
            onChange={event => { selectFile(event.target.files?.[0] ?? null); event.target.value = ""; }} />
          <button type="button" className="secondary-button" disabled={locked || sourceLoading}
            onClick={() => fileInput.current?.click()}>Upload PDF</button>
          <button type="button" className="secondary-button" disabled={locked || sourceLoading} aria-expanded={showLibrary}
            onClick={() => setShowLibrary(visible => !visible)}>Use existing PDF</button>
        </div>
        <span>PDF · Max 5 MB</span>
        {fileError && <small className="field-error" role="alert">{fileError}</small>}
      </div>
      {showLibrary && <div className="submission-pdf-library knowledge-flow-enter">
        <h3>My Documents</h3>
        {sourceLoading && <KnowledgeLoading label="Opening PDF…" />}
        {uploads.loading ? <KnowledgeLoading label="Loading PDFs…" />
          : uploads.error ? <p role="alert">Couldn’t load your PDFs.{" "}
            <button type="button" className="island-link-button" onClick={() => void uploads.refresh()}>Retry</button></p>
          : uploads.data?.length ? <>
            <SearchField value={libraryQuery} placeholder="Find a PDF…" onChange={setLibraryQuery} shortcutHint="" />
            {libraryFiles.length ? <ul>{libraryFiles.map(file => <li key={file.id}>
              <button type="button" className="island-row-name submission-pdf-option" disabled={sourceLoading} onClick={() => void selectExisting(file)}>
                <Icon name="pdf" size={16} />{file.name}
              </button>
            </li>)}</ul> : <p>No matching PDFs.</p>}
          </> : <p>No PDFs yet.</p>}
      </div>}
    </section> : source && <div className="draft-workspace knowledge-flow-enter" data-details-open={detailsOpen}>
      <section className="island draft-document new-submission-content" aria-label="PDF">
        <header className="draft-document-toolbar">
          <h2 ref={previewHeading} tabIndex={-1} data-tooltip={fileName}>{fileName}</h2>
          {fileSize != null && <span className="island-meta">{pdfBytesLabel(fileSize)}</span>}
          <button type="button" className="secondary-button" disabled={locked || Boolean(creating.current)}
            onClick={() => setChoosing(true)}>Change PDF</button>
        </header>
        <div className="draft-document-body draft-pdf-preview">
          {source.kind === "upload"
            ? <PdfReader file={source.file} title={fileName} unavailableMessage="Couldn’t preview this PDF." />
            : <PdfReader base64={source.file.pdfBase64} title={fileName} unavailableMessage="Couldn’t preview this PDF." />}
        </div>
      </section>
      <section className="island island-panel draft-details" id={detailsId} hidden={!detailsOpen}
        aria-labelledby={`${detailsId}-title`}>
        <header className="draft-details-header"><div className="draft-details-heading">
          <h2 id={`${detailsId}-title`}>Document details</h2>
        </div></header>
        <DraftAuthorFields name={authorName} email={authorEmail} department={department?.name} loading={!options && !optionsError} />
        {chooseDepartment && options && <ResponsibleDepartmentPicker departments={options.departments} value={departmentId}
          memberCounts={departmentMemberCounts} disabled={locked} onChange={setChosenDepartment}
          onOpenAdministration={() => onOpenAdministration?.()} />}
        <KnowledgeMetadataFields value={metadata} readers={selection} departments={options?.departments ?? []} busy={locked} isUpdate={false}
          platform={platform} organizationId={organizationId} readerDepartment={department} onChange={setMetadata} onReaders={setReaders}
          errors={{ type: typeError, readers: readerError }}
          documentFields={<label className="island-field">Title *<input aria-label="Title" maxLength={160} disabled={locked}
            value={title} onChange={event => setTitle(event.target.value)} aria-invalid={Boolean(titleError) || undefined}
            aria-describedby={titleError ? `${id}-title` : undefined} />
            {titleError && <small id={`${id}-title`} className="field-error" role="alert">{titleError}</small>}</label>}
          readersNote={<DraftReviewer readers={selection} department={department?.name} organizationReviewerAvailable={options?.organizationReviewerAvailable} />} />
      </section>
    </div>}
  </form>;
}
