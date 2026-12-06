import { useId, type ReactNode, type RefObject } from "react";
import { MAX_DOCUMENT_SUMMARY_LENGTH, expirationDateError, formatVersionTenths, knowledgeTypeDescriptions, knowledgeTypeLabels, knowledgeTypes, maximumVersionTenths, parseVersionTenths,
  type KnowledgeMetadata } from "@arden/domain";
import { todayIso } from "./KnowledgeLibraryBrowse";
import type { TargetReaders } from "../shared/api-client";
import type { Platform } from "../shared/types";
import { TargetReadersField } from "./TargetReadersField";
import { Icon } from "../shared/Icon";

export function editableKnowledgeMetadata(value: KnowledgeMetadata): KnowledgeMetadata {
  // The response may carry server-owned snapshot labels; never send them as inputs.
  // Historical Topic/Effective Date JSON stays frozen; current inputs omit it.
  return { type: value.type, version: value.version,
    expirationDate: value.expirationDate, changeNote: value.changeNote,
    summary: value.summary ?? "" };
}

export function targetReadersLabel(readers: TargetReaders | null | undefined, departmentName: (id: string | null) => string): string {
  if (!readers) return "Not selected";
  if (readers.mode === "ORGANIZATION") return "Everyone in organization";
  if (readers.mode === "DEPARTMENT") return departmentName(readers.departmentId);
  return `${readers.memberIds.length} selected members`;
}

export { minimumVersion, parseVersionTenths } from "@arden/domain";
const firstVersionTenths = 10;

/** The draft's version when it is a valid step at or above the minimum; otherwise the minimum. */
export function effectiveVersion(version: string, minimum: string): string {
  const floor = parseVersionTenths(minimum) ?? firstVersionTenths;
  const current = parseVersionTenths(version);
  return formatVersionTenths(current !== null && current >= floor ? current : floor);
}

export function DraftAuthorFields({ name, email, department, loading = false }: {
  name: string; email: string; department?: string; loading?: boolean;
}) {
  return <section className="km-form-section" aria-label="Author">
    <h3>Author</h3>
    <dl className="km-form-grid km-readonly-fields">
      <div><dt>Author</dt><dd>{name || "—"}{email && <small>{email}</small>}</dd></div>
      <div><dt>Department</dt><dd className={!department && !loading ? "is-missing" : undefined}>
        {loading ? "Loading…" : department ?? <><Icon name="warning" size={14} />Ask an admin to assign your department.</>}
      </dd></div>
    </dl>
  </section>;
}

export function DraftReviewer({ readers, department, organizationReviewerAvailable }: {
  readers: TargetReaders | null; department?: string; organizationReviewerAvailable?: boolean;
}) {
  const organization = readers?.mode === "ORGANIZATION";
  return <>
    <dl className="km-readonly-fields"><div><dt>Reviewer</dt><dd>{!readers ? "—" : organization
      ? "Organization reviewer" : department ? `${department} reviewer` : "Department reviewer"}</dd></div></dl>
    {organization && organizationReviewerAvailable === false && <p className="island-note is-warning" role="note">
      <Icon name="warning" size={14} /><span>No organization reviewer assigned.</span></p>}
  </>;
}

export function KnowledgeMetadataFields({ value, readers, departments, busy, isUpdate, platform, organizationId, onChange, onReaders,
  documentFields, readersNote, versionFloor = formatVersionTenths(firstVersionTenths), publishedVersion = null, readerDepartment, errors,
  onSummarize, summarizing = false, summaryError, summaryInputRef }: {
  value: KnowledgeMetadata; readers: TargetReaders | null;
  departments: Array<{ id: string; name: string }>; busy: boolean; isUpdate: boolean; platform: Platform; organizationId: string;
  onChange: (value: KnowledgeMetadata) => void; onReaders: (value: TargetReaders) => void;
  /** Fields shown first in the Document section, such as the title. */
  documentFields?: ReactNode;
  /** Shown beside Read access, such as who reviews the submission. */
  readersNote?: ReactNode;
  /** Lowest version the author may choose. */
  versionFloor?: string;
  /** Label of the current publication, shown beside an update's version. */
  publishedVersion?: string | null;
  /** The author's department: Department readers are always this department. */
  readerDepartment?: { id: string; name: string } | null;
  errors?: Partial<Record<"type" | "version" | "changeNote" | "readers" | "summary", string>>;
  /** Optional 1-click authoring-time AI summary generator (ADR 0046). */
  onSummarize?: () => void;
  summarizing?: boolean;
  summaryError?: string;
  summaryInputRef?: RefObject<HTMLTextAreaElement | null>;
}) {
  const versionLabelId = useId();
  const errorId = (field: string) => `${versionLabelId}-${field}-error`;
  const today = todayIso();
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const expirationError = expirationDateError(value, today);
  const version = effectiveVersion(value.version, versionFloor);
  const tenths = parseVersionTenths(version) ?? firstVersionTenths;
  const floor = parseVersionTenths(versionFloor) ?? firstVersionTenths;
  const step = (delta: number) => onChange({ ...value, version: formatVersionTenths(tenths + delta) });
  const summaryValue = value.summary ?? "";
  const summaryLength = [...summaryValue].length;
  const summaryValidationError = errors?.summary
    ?? (summaryLength > MAX_DOCUMENT_SUMMARY_LENGTH ? `Keep summary within ${MAX_DOCUMENT_SUMMARY_LENGTH} characters.` : undefined);
  const visibleSummaryError = summaryValidationError || summaryError;
  return <div className="km-metadata-fields">
    <section className="km-form-section" aria-label="Document">
      <h3>Document</h3>
      <div className="km-form-grid">
        {documentFields}
        <label className="island-field">Type *<select disabled={busy} aria-label="Type *"
          aria-invalid={Boolean(errors?.type) || undefined} aria-describedby={errors?.type || value.type ? errorId("type") : undefined} value={value.type ?? ""} onChange={event => onChange({ ...value, type: knowledgeTypes.find(type => type === event.target.value) ?? null })}>
          <option value="">Choose type</option>{knowledgeTypes.map(type => <option key={type} value={type}>{knowledgeTypeLabels[type]}</option>)}</select>
          {errors?.type ? <small id={errorId("type")} className="field-error" role="alert">{errors.type}</small>
            : value.type && <small id={errorId("type")}>{knowledgeTypeDescriptions[value.type]}</small>}</label>
        <div className="island-field km-form-wide">
          <div className="km-summary-header">
            <label htmlFor={`${versionLabelId}-summary`}>Summary</label>
            {onSummarize && <button type="button" className="secondary-button" disabled={busy || summarizing}
              onClick={onSummarize}>
              {summarizing ? "Summarizing…" : "Summarize with AI"}
            </button>}
          </div>
          <textarea
            id={`${versionLabelId}-summary`}
            ref={summaryInputRef}
            rows={3}
            disabled={busy || summarizing}
            aria-label="Summary"
            aria-invalid={Boolean(summaryValidationError) || undefined}
            aria-describedby={visibleSummaryError ? errorId("summary") : `${versionLabelId}-summary-count`}
            placeholder="Short plain-text summary shown to readers (optional)"
            value={summaryValue}
            onChange={event => {
              const chars = [...event.target.value];
              const next = chars.length > MAX_DOCUMENT_SUMMARY_LENGTH
                ? chars.slice(0, MAX_DOCUMENT_SUMMARY_LENGTH).join("")
                : event.target.value;
              onChange({ ...value, summary: next });
            }}
          />
          <small id={`${versionLabelId}-summary-count`} className="island-meta">
            {summaryLength} / {MAX_DOCUMENT_SUMMARY_LENGTH}
          </small>
          {visibleSummaryError && <small id={errorId("summary")} className="field-error" role="alert">{visibleSummaryError}</small>}
        </div>
      </div>
    </section>
    <section className="km-form-section" aria-label="Version">
      <h3>Version</h3>
      <div className="km-form-grid">
        <div className="island-field km-version-field">
          <span id={versionLabelId}>Version *</span>
          <div className="km-version-stepper" role="group" aria-labelledby={versionLabelId}
            tabIndex={errors?.version ? -1 : undefined} aria-invalid={Boolean(errors?.version) || undefined}
            aria-describedby={errors?.version ? errorId("version") : undefined}>
            <button type="button" className="secondary-button" aria-label="Decrease version" disabled={busy || tenths <= floor}
              onClick={() => step(-1)}>−</button>
            <output aria-live="polite" aria-labelledby={versionLabelId}>{version}</output>
            <button type="button" className="secondary-button" aria-label="Increase version" disabled={busy || tenths >= maximumVersionTenths}
              onClick={() => step(1)}>+</button>
          </div>
          {errors?.version && <small id={errorId("version")} className="field-error" role="alert">{errors.version}</small>}
          {publishedVersion && <small>Current published version: {publishedVersion}</small>}
        </div>
        <label className="island-field">Expiration Date<input disabled={busy} type="date" min={tomorrow} value={value.expirationDate ?? ""}
          aria-label="Expiration Date" aria-invalid={Boolean(expirationError) || undefined} aria-describedby={expirationError ? errorId("date") : undefined} onChange={event => onChange({ ...value, expirationDate: event.target.value || null })} />
          {expirationError && <small id={errorId("date")} className="field-error" role="alert">{expirationError}</small>}</label>
        {isUpdate && <label className="island-field km-form-wide">Change Note *<textarea disabled={busy} rows={3} maxLength={1000}
          aria-label="Change Note *" aria-invalid={Boolean(errors?.changeNote) || undefined}
          aria-describedby={errors?.changeNote ? errorId("change-note") : undefined} value={value.changeNote}
          onChange={event => onChange({ ...value, changeNote: event.target.value })} />
          {errors?.changeNote && <small id={errorId("change-note")} className="field-error" role="alert">{errors.changeNote}</small>}</label>}
      </div>
    </section>
    <section className="km-form-section" aria-label="Readers and review">
      <h3>Readers and review</h3>
      <div className="km-form-grid">
        <TargetReadersField legend="Read access *" readers={readers} departments={departments} busy={busy} platform={platform}
          organizationId={organizationId} onReaders={onReaders} fixedDepartment={readerDepartment} validationError={errors?.readers} />
        {readersNote && <div className="km-readers-note">{readersNote}</div>}
      </div>
    </section>
  </div>;
}
