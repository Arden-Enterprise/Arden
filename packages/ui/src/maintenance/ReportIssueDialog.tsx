import { useEffect, useId, useRef, useState } from "react";
import { KnowledgeDialog } from "../knowledge/KnowledgeDialog";
import { Icon } from "../shared/Icon";
import { ApiError } from "../shared/api-client";

const versionChip = (label: string) => /^\d/.test(label) ? `v${label}` : label;

type ReportField = "description" | "page" | "passage";

/**
 * Report dialog for one published version.
 * Accessibility: labeled required field, error linked with aria-describedby, focus restored by KnowledgeDialog.
 * Baseline and UI engineering: existing dialog, one primary action, helper text beside the field.
 * Save.design had no saved references for this surface.
 */
export function ReportIssueDialog({ title, versionLabel, busy, purpose = "report", canStartReview = false, onClose, onSubmit, onSubmitReview, onViewReports, onOpenMaintenance }: {
  title: string;
  versionLabel: string;
  busy: boolean;
  purpose?: "report" | "review";
  /** ADR 0045/0046: scoped reviewers see an in-dialog mode toggle instead of a separate Start review button. */
  canStartReview?: boolean;
  onClose: () => void;
  onSubmit: (description: string, requestKey: string, anchor?: { page?: number; passage?: string }) => Promise<string>;
  onSubmitReview?: (description: string, requestKey: string, anchor?: { page?: number; passage?: string }) => Promise<string>;
  onViewReports: (caseId: string) => void;
  onOpenMaintenance?: (caseId: string) => void;
}) {
  const descriptionId = useId();
  const pageId = useId();
  const passageId = useId();
  const errorId = useId();
  const descriptionErrorId = useId();
  const pageErrorId = useId();
  const passageErrorId = useId();
  const descriptionInput = useRef<HTMLTextAreaElement>(null);
  const pageInput = useRef<HTMLInputElement>(null);
  const passageInput = useRef<HTMLInputElement>(null);
  const requestKeys = useRef<Record<"report" | "review", { payload: string; key: string } | null>>({
    report: null,
    review: null,
  });
  const [mode, setMode] = useState<"report" | "review">(purpose);
  const [description, setDescription] = useState("");
  const [page, setPage] = useState("");
  const [passage, setPassage] = useState("");
  const [validation, setValidation] = useState<{ field: ReportField; message: string } | null>(null);
  const [failure, setFailure] = useState<{ message: string; recovery: "retry" | "edit" | "blocked" } | null>(null);
  const [caseId, setCaseId] = useState<string | null>(null);
  const reviewing = mode === "review";
  const showModeToggle = canStartReview && Boolean(onSubmitReview);
  const descriptionInvalid = validation?.field === "description";
  const pageInvalid = validation?.field === "page";
  const passageInvalid = validation?.field === "passage";
  useEffect(() => {
    if (!busy && validation) {
      const inputs = { description: descriptionInput, page: pageInput, passage: passageInput };
      inputs[validation.field].current?.focus();
    }
  }, [busy, validation]);
  const editField = (field: ReportField) => {
    if (validation?.field === field || (field === "page" && passageInvalid)) setValidation(null);
    if (failure?.recovery !== "blocked") setFailure(null);
  };
  const submit = async () => {
    const text = description.trim();
    if (text.length < 1) {
      setValidation({ field: "description", message: "Describe the issue." });
      return;
    }
    const parsedPage = page.trim() === "" ? undefined : Number(page);
    if (parsedPage !== undefined && (!Number.isInteger(parsedPage) || parsedPage < 1 || parsedPage > 10000)) {
      setValidation({ field: "page", message: "Enter a page from 1 to 10,000." });
      return;
    }
    // Keep independent idempotency keys per mode so an intervening review attempt never replaces a pending report's key.
    const payload = JSON.stringify([text, parsedPage ?? null, passage.trim()]);
    const existing = requestKeys.current[mode];
    const current = existing?.payload === payload ? existing : { payload, key: crypto.randomUUID() };
    requestKeys.current[mode] = current;
    setValidation(null);
    setFailure(null);
    try {
      const submitHandler = reviewing && onSubmitReview ? onSubmitReview : onSubmit;
      setCaseId(await submitHandler(text, current.key, {
        page: parsedPage,
        passage: passage.trim() || undefined,
      }));
    } catch (cause) {
      const status = cause instanceof ApiError ? cause.status : 0;
      if (cause instanceof ApiError && status === 400) {
        const field = cause.code?.startsWith("REPORT_PAGE_") ? "page"
          : cause.code?.startsWith("REPORT_PASSAGE_") ? "passage" : null;
        if (field) {
          setValidation({ field, message: cause.message });
          return;
        }
      }
      const blocked = status === 401 || status === 403 || status === 404;
      const retryable = status === 0 || status === 408 || status === 429 || status >= 500;
      const message = status === 401 ? "Sign in again to continue."
        : status === 403 || status === 404 ? (reviewing ? "An assigned reviewer who didn’t author this document can start the review." : "This version is unavailable.")
        : reviewing ? "Couldn’t start the review." : "Couldn’t send the report.";
      setFailure({ message, recovery: blocked ? "blocked" : retryable ? "retry" : "edit" });
    }
  };
  return <KnowledgeDialog title={reviewing && !showModeToggle ? "Start review" : "Report an issue"} onClose={onClose} dismissible={!busy}>
    {caseId ? <div className="maintenance-report-sent maintenance-enter">
      <span className="maintenance-sent-mark" aria-hidden="true"><Icon name="check" size={18} /></span>
      <div className="maintenance-sent-copy" role="status">
        <strong>{reviewing ? "Review started" : "Report sent"}</strong>
        <p>{title} · {versionChip(versionLabel)}</p>
        <p className="maintenance-id">Case {caseId}</p>
      </div>
      <div className="dialog-actions">
        <button type="button" className="secondary-button" onClick={onClose}>Done</button>
        <button type="button" className="primary-button" onClick={() => (reviewing && onOpenMaintenance ? onOpenMaintenance(caseId) : onViewReports(caseId))}>
          {reviewing ? "Open in Maintenance" : "View in My reports"}</button>
      </div>
    </div> : <div className="maintenance-dialog-form">
      <p className="maintenance-dialog-context">
        <Icon name="document" size={14} /><span>{title}</span><span className="maintenance-version-chip">{versionChip(versionLabel)}</span>
      </p>
      {showModeToggle && <div className="island-seg" role="group" aria-label="Issue intake mode">
        <button type="button" aria-pressed={mode === "report"} disabled={busy}
          onClick={() => { setMode("report"); setFailure(null); }}>Reader report</button>
        <button type="button" aria-pressed={mode === "review"} disabled={busy}
          onClick={() => { setMode("review"); setFailure(null); }}>Reviewer intake</button>
      </div>}
      <div className="maintenance-field">
        <label className="island-field" htmlFor={descriptionId}>
          <span>{reviewing ? "Review objective" : "What needs attention?"}</span>
          <textarea id={descriptionId} ref={descriptionInput} required aria-invalid={descriptionInvalid || undefined}
            aria-describedby={descriptionInvalid ? descriptionErrorId : undefined}
            maxLength={4000} value={description} disabled={busy}
            onChange={(event) => { setDescription(event.target.value); editField("description"); }} />
        </label>
        {descriptionInvalid && <small id={descriptionErrorId} className="field-error" role="alert">
          {reviewing ? "Enter a review objective." : "Describe the issue."}
        </small>}
      </div>
      <fieldset className="maintenance-location">
        <legend>Location <span>(optional)</span></legend>
        <div className="maintenance-location-page">
          <label className="island-field" htmlFor={pageId}>
            <span>Page</span>
            <input id={pageId} ref={pageInput} inputMode="numeric" value={page} disabled={busy} maxLength={5}
              aria-invalid={pageInvalid || undefined} aria-describedby={pageInvalid ? pageErrorId : undefined}
              onChange={(event) => { setPage(event.target.value); editField("page"); }} />
          </label>
          {pageInvalid && <small id={pageErrorId} className="field-error" role="alert">{validation.message}</small>}
        </div>
        <label className="island-field" htmlFor={passageId}>
          <span>Passage</span>
          <input id={passageId} ref={passageInput} value={passage} disabled={busy} maxLength={500}
            aria-invalid={passageInvalid || undefined} aria-describedby={passageInvalid ? passageErrorId : undefined}
            onChange={(event) => { setPassage(event.target.value); editField("passage"); }} />
          {passageInvalid && <small id={passageErrorId} className="field-error" role="alert">{validation.message}</small>}
        </label>
      </fieldset>
      {failure && <p id={errorId} className="field-error" role="alert">{failure.message}</p>}
      <div className="dialog-actions">
        <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className="primary-button" disabled={busy || failure?.recovery === "blocked"} aria-busy={busy || undefined}
          aria-describedby={failure ? errorId : undefined} onClick={() => void submit()}>
          {busy ? "Submitting…" : failure?.recovery === "retry" ? "Retry" : reviewing ? "Start review" : "Submit report"}
        </button>
      </div>
    </div>}
  </KnowledgeDialog>;
}
