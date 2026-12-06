import { useEffect, useId, useRef, useState } from "react";
import { emptyKnowledgeMetadata, expirationDateError } from "@arden/domain";
import { ApiError, createPdfKnowledgeDraft, deleteKnowledgeDraft, deleteUploadedPdf, generateDraftSummary, loadUploadedPdf, replaceKnowledgePdf, saveKnowledgeDraft, uploadPdf,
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
type CreateAttempt = { title: string; uploadKey: string; draftKey: string; uploadedPdfId?: string; createAttempted?: boolean };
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
  const [writeStage, setWriteStage] = useState<"upload" | "create" | "save" | "submit" | "summarize" | "discard" | null>(null);
  const [fileError, setFileError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [metadata, setMetadata] = useState(initialMetadata);
  const [readers, setReaders] = useState<TargetReaders | null>(null);
  const [attempted, setAttempted] = useState<"draft" | "review" | null>(null);
  const [error, setError] = useState("");
  const [summaryError, setSummaryError] = useState("");
  const [summarizing, setSummarizing] = useState(false);
  const [cancelConfirm, setCancelConfirm] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [retryCreate, setRetryCreate] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const creating = useRef<CreateAttempt | null>(null);
  const saved = useRef<SavedDraft | null>(null);
  const sourceDirty = useRef(false);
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
    if (saved.current) {
      sourceDirty.current = true;
    } else {
      creating.current = null;
      setRetryCreate(false);
    }
    setSource(next); setChoosing(false); setDetailsOpen(true); setAttempted(null);
    setFileError(""); setError(""); setSummaryError(""); setCancelConfirm(false);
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

  async function persistCurrentPdfDraft(documentTitle: string, currentSource: Source, setStage: (next: "upload" | "create" | "save") => void): Promise<KnowledgeDraftRecord | null> {
    if (!saved.current) {
      const attempt = creating.current ??= {
        title: documentTitle, uploadKey: crypto.randomUUID(), draftKey: crypto.randomUUID(),
      };
      if (currentSource.kind === "upload" && !attempt.uploadedPdfId) {
        setStage("upload");
        const name = pdfTitle(currentSource.file.name).trim() || "Untitled PDF";
        attempt.uploadedPdfId = (await uploadPdf(platform, organizationId, currentSource.file, name, attempt.uploadKey)).id;
      }
      if (!mounted.current) return null;
      setStage("create");
      attempt.createAttempted = true;
      const uploadedPdfId = currentSource.kind === "library" ? currentSource.file.id : attempt.uploadedPdfId!;
      const record = await createPdfKnowledgeDraft(platform, organizationId, { title: attempt.title, uploadedPdfId }, attempt.draftKey);
      saved.current = { record, details: "" };
      sourceDirty.current = false;
      setRetryCreate(false);
      if (!mounted.current) return null;
    }
    if (!submitting.current) {
      setStage("save");
      const previous = saved.current;
      const details = JSON.stringify([metadata, selection, departmentId]);
      if (sourceDirty.current || details !== previous.details || documentTitle !== previous.record.title) {
        const patch = {
          title: documentTitle,
          management: metadata,
          ...(selection ? { targetReaders: selection } : {}),
          ...(chooseDepartment && departmentId ? { responsibleDepartmentId: departmentId } : {}),
        };
        const { id: draftId, currentVersion: { version } } = previous.record;
        const record = sourceDirty.current
          ? currentSource.kind === "upload"
            ? await replaceKnowledgePdf(platform, organizationId, draftId, version, currentSource.file, patch)
            : await saveKnowledgeDraft(platform, organizationId, draftId, version, { ...patch, pdfBase64: currentSource.file.pdfBase64 })
          : await saveKnowledgeDraft(platform, organizationId, draftId, version, patch);
        saved.current = { record, details };
        sourceDirty.current = false;
        if (!mounted.current) return null;
      }
    }
    return saved.current.record;
  }

  async function handleSummarize() {
    if (working.current || busy || summarizing || conflict || !source || submitting.current) return;
    const documentTitle = title.trim() || pdfTitle(source.file.name).trim() || "Untitled PDF";
    if (!title.trim()) setTitle(documentTitle);
    setSummaryError("");
    setError("");
    setCancelConfirm(false);
    working.current = true;
    setSummarizing(true);
    onBusy(true);
    const stageRef = { current: "create" as "upload" | "create" | "save" | "summarize" };
    setWriteStage("create");
    try {
      const record = await persistCurrentPdfDraft(documentTitle, source, (next) => {
        stageRef.current = next;
        setWriteStage(next);
      });
      if (!record || !mounted.current) return;
      stageRef.current = "summarize";
      setWriteStage("summarize");
      const result = await generateDraftSummary(platform, organizationId, record.id);
      if (!mounted.current) return;
      setMetadata((previous) => ({ ...previous, summary: result.summary }));
    } catch (cause) {
      if (!mounted.current) return;
      if (stageRef.current === "create" && !saved.current && creating.current?.createAttempted) {
        const createStatus = cause instanceof ApiError ? cause.status : 0;
        if (createStatus >= 400 && createStatus < 500) {
          creating.current.createAttempted = false;
          setRetryCreate(false);
        } else {
          setRetryCreate(true);
        }
      }
      if (cause instanceof ApiError && cause.code === "NO_TEXT") {
        setSummaryError("This PDF has no extractable text for AI summary. You can enter a summary manually.");
      } else if (cause instanceof ApiError && cause.code === "TOO_LARGE") {
        setSummaryError("This PDF is too large for AI summary. You can enter a summary manually.");
      } else if (cause instanceof ApiError && cause.code === "DRAFT_SUMMARY_AI_DISABLED") {
        setSummaryError("AI summary is not enabled for this organization. You can still type a summary manually.");
      } else if (cause instanceof ApiError && cause.code === "DRAFT_SUMMARY_BUSY") {
        setSummaryError("Please wait a moment before generating another summary.");
      } else if (stageRef.current !== "summarize" && cause instanceof ApiError && [401, 403, 404, 409, 412].includes(cause.status)) {
        setConflict(true);
        setError(cause.status === 401 ? "Sign in again to continue."
          : cause.status === 403 || cause.status === 404 ? "This draft is unavailable."
            : "This draft changed. Open the saved draft to continue.");
      } else {
        setSummaryError("AI summary is temporarily unavailable. You can still type a summary manually.");
      }
    } finally {
      working.current = false;
      if (mounted.current) {
        setSummarizing(false);
        setWriteStage(null);
        onBusy(false);
      }
    }
  }

  function handleCancelClick() {
    if (busy || working.current) return;
    if (saved.current && !submitting.current) {
      setCancelConfirm(true);
      return;
    }
    onCancel();
  }

  async function discardSavedDraft() {
    if (working.current || busy || !saved.current || submitting.current) {
      onCancel();
      return;
    }
    working.current = true;
    onBusy(true);
    setWriteStage("discard");
    setError("");
    try {
      const { id: draftId, currentVersion: { version } } = saved.current.record;
      await deleteKnowledgeDraft(platform, organizationId, draftId, version);
      const uploadedPdfId = creating.current?.uploadedPdfId;
      if (uploadedPdfId) {
        await deleteUploadedPdf(platform, organizationId, uploadedPdfId).catch(() => undefined);
      }
      saved.current = null;
      creating.current = null;
      sourceDirty.current = false;
      setRetryCreate(false);
      if (mounted.current) {
        setCancelConfirm(false);
        void uploads.refresh();
        onCancel();
      }
    } catch {
      if (mounted.current) setError("Couldn’t discard the saved draft. Open it from Publishing → Drafts or try again.");
    } finally {
      working.current = false;
      if (mounted.current) { setWriteStage(null); onBusy(false); }
    }
  }

  async function write(intent: "draft" | "review") {
    if (working.current || busy || conflict || (intent === "draft" && submitting.current)) return;
    setCancelConfirm(false);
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
    const stageRef = { current: "create" as "upload" | "create" | "save" | "submit" };
    try {
      const documentTitle = title.trim();
      const record = await persistCurrentPdfDraft(documentTitle, source, (next) => {
        stageRef.current = next;
        setWriteStage(next);
      });
      if (!record || !mounted.current) return;
      if (intent === "draft") { onSaved(record); return; }
      stageRef.current = "submit";
      setWriteStage("submit");
      const attempt = submitting.current ??= { key: crypto.randomUUID(), version: record.currentVersion.version };
      const submission = await submitKnowledgeDraft(platform, organizationId, record.id, attempt.version, attempt.key);
      if (mounted.current) onSaved({ ...record, hasPendingSubmission: submission.status === "PENDING_REVIEW" }, submission);
    } catch (cause) {
      if (!mounted.current) return;
      const stage = stageRef.current;
      const status = cause instanceof ApiError ? cause.status : 0;
      const invalidDraft = cause instanceof ApiError && cause.code === "DRAFT_NOT_READY";
      if (stage === "upload" && [400, 413, 415, 422].includes(status)) {
        creating.current = null;
        setRetryCreate(false);
        setSource(null);
        setChoosing(true);
        setFileError(cause instanceof ApiError ? cause.message : "Choose a valid PDF.");
        return;
      }
      if (stage === "create" && status === 404 && source.kind === "library") {
        creating.current = null;
        setRetryCreate(false);
        setSource(null);
        setChoosing(true);
        setFileError("This PDF is no longer available. Choose another PDF.");
        void uploads.refresh();
        return;
      }
      if (stage === "create" && !saved.current && creating.current?.createAttempted) {
        if (status >= 400 && status < 500) {
          creating.current.createAttempted = false;
          setRetryCreate(false);
        } else {
          setRetryCreate(true);
        }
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
    : writeStage === "save" ? "Saving draft…" : writeStage === "summarize" ? "Generating AI summary…"
      : writeStage === "discard" ? "Discarding draft…" : "Submitting for review…";
  return <form ref={form} className="new-submission" noValidate onSubmit={event => { event.preventDefault(); void write("review"); }}>
    <header className="draft-details-header new-submission-header">
      <div className="draft-details-heading"><h1>New submission</h1></div>
      <div className="draft-actions">
        {!choosing && <button type="button" className="secondary-button" aria-controls={detailsId} aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen(open => !open)}><Icon name="sidebar" size={15} />{detailsOpen ? "Hide details" : "Show details"}</button>}
        {choosing && source && <button type="button" className="secondary-button" disabled={sourceLoading}
          onClick={() => setChoosing(false)}>Back to details</button>}
        <button type="button" className="secondary-button" onClick={handleCancelClick} disabled={busy || summarizing}>Cancel</button>
        {!choosing && <button type="button" className="secondary-button" disabled={locked || summarizing} onClick={() => void write("draft")}>Save draft</button>}
        {!choosing && <button type="submit" className="primary-button" disabled={busy || summarizing || conflict || !options || !departmentId}>
          {retrySubmission ? "Retry submission" : "Submit for review"}
        </button>}
      </div>
    </header>
    {cancelConfirm && <div className="island-note is-warning new-submission-state" role="alertdialog" aria-label="Cancel new PDF submission">
      <span>A draft was already created for this PDF. Keep it as a draft or discard it?</span>
      <div className="draft-actions">
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void write("draft")}>Save draft</button>
        <button type="button" className="danger-button" disabled={busy} onClick={() => void discardSavedDraft()}>Discard</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => setCancelConfirm(false)}>Keep editing</button>
      </div>
    </div>}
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
          <button type="button" className="secondary-button" disabled={locked || summarizing || retryCreate}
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
          onSummarize={() => void handleSummarize()} summarizing={summarizing} summaryError={summaryError}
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
