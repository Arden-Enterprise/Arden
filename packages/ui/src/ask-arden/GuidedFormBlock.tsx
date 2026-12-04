import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { guidedFormFieldApplies, isValidGuidedFormValue } from "@arden/domain";
import type { GuidedFormField, GuidedFormFile, GuidedFormPreparation, GuidedFormReview, GuidedFormTarget, GuidedFormValues } from "@arden/domain";
import { downloadPdf } from "../knowledge/PdfDocument";
import { apiRequest } from "../shared/api-client";
import { Icon } from "../shared/Icon";
import type { Platform } from "../shared/types";
import { parseFormChatInput } from "./formChatInput";
import type { FormChatInputBridge, FormChatInputResult } from "./useFormChatInput";

function displayValue(field: GuidedFormField, value: string): string {
  return field.kind === "date" ? value.split("-").reverse().join("/") : value;
}

export function GuidedFormBlock({ platform, organizationId, target, title, attachChatInput, onClose }: {
  platform: Platform;
  organizationId: string;
  target: GuidedFormTarget;
  title: string;
  attachChatInput?: FormChatInputBridge["attach"];
  onClose: () => void;
}) {
  const titleId = useId();
  const statusHeading = useRef<HTMLHeadingElement>(null);
  const inFlight = useRef<AbortController | null>(null);
  const [form, setForm] = useState<GuidedFormPreparation | null>(null);
  const [values, setValues] = useState<GuidedFormValues>({});
  const [found, setFound] = useState<GuidedFormValues>({});
  const [editingAll, setEditingAll] = useState(false);
  const [review, setReview] = useState<GuidedFormReview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [file, setFile] = useState<GuidedFormFile | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const endpoint = `/api/v1/organizations/${organizationId}/ai/forms`;

  async function perform<T>(step: "prepare" | "review" | "generate", body: object, apply: (result: T) => void) {
    if (inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setBusy(true);
    setError(null);
    try {
      const result = await apiRequest<T>(platform, `${endpoint}/${step}`,
        { method: "POST", signal: controller.signal, body: JSON.stringify({ ...target, ...body }) });
      if (!controller.signal.aborted) apply(result);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "The form could not be loaded.");
    } finally {
      if (inFlight.current === controller) {
        inFlight.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  }

  function prepare() {
    return perform<GuidedFormPreparation>("prepare", {}, (result) => {
      setForm(result);
      setValues(result.values);
      setFound(result.values);
    });
  }

  useEffect(() => {
    // The parent keys this block to an immutable organization, conversation and result version.
    void prepare();
    return () => { inFlight.current?.abort(); inFlight.current = null; };
  }, []);

  useEffect(() => {
    if (form || error) statusHeading.current?.focus();
    // Only move focus when the visible stage or a failure changes.
  }, [form, review, file, error]);

  const visibleFields = form?.fields.filter(field => guidedFormFieldApplies(field, values)) ?? [];
  const neededFields = visibleFields.filter((field) => field.required && !isValidGuidedFormValue(field, values[field.id] ?? ""));
  const foundFields = visibleFields.filter((field) => Object.hasOwn(found, field.id));
  const inputFields = editingAll ? visibleFields : visibleFields.filter((field) => !Object.hasOwn(found, field.id));
  const chatInput = useRef<(text: string) => FormChatInputResult>(() => ({ kind: "question" }));
  useLayoutEffect(() => {
    chatInput.current = (text) => {
      const intake = parseFormChatInput(text, form?.fields ?? [], values);
      if (intake.kind === "question") return { kind: "question" };
      if (!form || inFlight.current) return { kind: "handled", clearDraft: false, notice: "Wait for the form to finish loading or checking." };
      if (intake.kind === "mixed") return { kind: "handled", clearDraft: false,
        notice: "Send your form details and policy question as separate messages." };
      if (intake.kind !== "details") return { kind: "handled", clearDraft: false, offerQuestion: true,
        notice: "Use a field name and value, or choose Ask as question." };
      const updated = Object.keys(intake.values);
      if (updated.length) {
        setValues(previous => ({ ...previous, ...intake.values }));
        if (!editingAll) setFound(previous => ({ ...previous, ...intake.values }));
        setReview(null);
        setConfirmed(false);
        setFile(null);
        setError(null);
      }
      const summary = updated.length ? "Updated " + updated.length + (updated.length === 1 ? " field in " : " fields in ") + form.title + "." : "";
      const check = intake.check.length ? " Check " + intake.check.join(", ") + "." : "";
      return { kind: "handled", notice: (summary + check).trim(), clearDraft: updated.length > 0 && !intake.check.length };
    };
  });
  useLayoutEffect(() => attachChatInput?.({ conversationId: target.conversationId, title,
    focus: () => statusHeading.current?.focus(), input: text => chatInput.current(text) }),
    [attachChatInput, target.conversationId, title]);
  function handleReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void perform<GuidedFormReview>("review", { values }, (result) => { setConfirmed(false); setReview(result); });
  }
  function edit() {
    setReview(null);
    setEditingAll(true);
    setConfirmed(false);
    setError(null);
  }

  return <section className="ask-guided-form" aria-labelledby={titleId} aria-busy={busy}>
    <header>
      <div>
        {form && <span className="ask-guided-form-source">{form.title}</span>}
        <h3 id={titleId} tabIndex={-1} ref={statusHeading}>
          {file ? "Your PDF is ready" : review ? "Confirm form details" : form ? "Fill in the form" : busy ? "Loading form…" : "Couldn’t open form"}
        </h3>
      </div>
      <button type="button" className="secondary-button ask-guided-form-close" aria-label="Close form" data-tooltip="Close form"
        onClick={onClose}><Icon name="close" size={16} /></button>
    </header>
    {error && <p role="alert" className="ask-guided-form-error">{error}</p>}
    {!form && !busy && <button type="button" className="secondary-button" onClick={() => void prepare()}>Retry</button>}
    {form && !review && <form onSubmit={handleReview}>
      <p className="ask-guided-form-needed" role="status">{neededFields.length
        ? <><strong>Still needed</strong> {neededFields.map(field => field.label).join(", ")}</>
        : "All required fields are ready to review."}</p>
      {!editingAll && foundFields.length > 0 && <div className="ask-guided-form-prefill">
        <dl>{foundFields.map((field) => <div key={field.id}><dt>{field.label}</dt><dd>{displayValue(field, values[field.id]!)}</dd></div>)}</dl>
        <button type="button" className="island-link-button" onClick={() => setEditingAll(true)}>Edit prefilled details</button>
      </div>}
      <div className="ask-guided-form-grid">{inputFields.map((field) => {
        const label = field.label + (field.required ? "" : " (optional)");
        const fieldId = titleId + "-" + field.id;
        const value = values[field.id] ?? "";
        const change = (updated: string) => setValues((previous) => ({ ...previous, [field.id]: updated }));
        return <div key={field.id}>
          <label htmlFor={fieldId}>{label}</label>
          {field.kind === "select"
            ? <select id={fieldId} required={field.required} disabled={busy} value={value} onChange={(event) => change(event.target.value)}>
              <option value="">Select leave type</option>
              {field.options?.map((option) => <option key={option}>{option}</option>)}
            </select>
            : <input id={fieldId} required={field.required} disabled={busy} maxLength={field.maxLength}
              type={field.kind === "phone" ? "tel" : field.kind}
              min={field.kind === "number" ? 0.5 : field.id === "endDate" ? values.startDate : undefined}
              max={field.kind === "number" ? 366 : undefined} step={field.kind === "number" ? 0.5 : undefined}
              value={value} onChange={(event) => change(event.target.value)} />}
        </div>;
      })}</div>
      <footer><button type="submit" className="primary-button" disabled={busy}>{busy ? "Checking…" : "Review details"}</button></footer>
    </form>}
    {form && review && !file && <>
      <dl className="ask-guided-form-review">{form.fields.filter((field) => Object.hasOwn(review.values, field.id)).map((field) =>
        <div key={field.id}><dt>{field.label}</dt><dd>{displayValue(field, review.values[field.id]!)}</dd></div>)}</dl>
      <label className="ask-guided-form-confirm">
        <input type="checkbox" checked={confirmed} disabled={busy} onChange={(event) => setConfirmed(event.target.checked)} />
        I confirm these details are correct.
      </label>
      <footer>
        <button type="button" className="secondary-button" disabled={busy} onClick={edit}>Edit details</button>
        <button type="button" className="primary-button" disabled={!confirmed || busy}
          onClick={() => void perform<GuidedFormFile>("generate", review, (result) => setFile(result))}>
          {busy ? "Creating PDF…" : "Create file"}
        </button>
      </footer>
    </>}
    {file && <footer className="ask-guided-form-download">
      <span>{file.filename}</span>
      <button type="button" className="primary-button" onClick={() => downloadPdf(file.pdfBase64, file.filename)}>
        <Icon name="download" size={15} /> Download PDF
      </button>
    </footer>}
  </section>;
}
