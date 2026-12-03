import { lazy, Suspense, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ApiError, listClosedPublicationReports, listGovernancePublications, loadGovernanceInspection,
  listPublicationRenewals, type PublicationRenewalState,
  openGovernanceInspection, transferDocumentOwnerDepartment, withdrawPublication,
  type GovernanceDocument, type GovernanceInspection, type GovernancePublication, type GovernanceReaderMode,
  type PublicationReport } from "../shared/api-client";
import type { Platform } from "../shared/types";
import { IslandCell, IslandRow, IslandTable } from "../shared/IslandTable";
import type { IconName } from "../shared/Icon";
import { KnowledgeDialog } from "./KnowledgeDialog";
import { libraryDateLabel } from "./libraryDisplay";
import { ReasonField, ReasonNotice } from "./ReasonField";
import { PdfDocument } from "./PdfDocument";
import { RenewPublicationDialog, renewalStatus } from "./RenewPublicationDialog";

export type GovernanceValidityFilter = "" | "EXPIRING" | "EXPIRED";
/** Decision 0032: Administration → Documents filters on the effective Valid until. */
export function matchesValidityFilter(state: PublicationRenewalState | undefined, filter: GovernanceValidityFilter): boolean {
  if (!filter) return true;
  if (!state) return false;
  const label = renewalStatus({ expirationDate: state.expirationDate, renewalPending: false }).label;
  return filter === "EXPIRED" ? label === "Expired" : label.startsWith("Expires");
}

const ArdenDocumentView = lazy(() => import("./ArdenRichTextEditor").then((module) => ({ default: module.ArdenDocumentView })));

const failure = (cause: unknown, fallback: string) => cause instanceof ApiError ? cause.message : fallback;

export function governanceReadersLabel(mode: GovernanceReaderMode, departmentId: string | null,
  departmentName: (id: string | null) => string): string {
  if (mode === "ORGANIZATION") return "Everyone in organization";
  if (mode === "DEPARTMENT") return departmentName(departmentId);
  return "Selected members";
}

/** One required reason (1-1000 characters) before an action that is recorded with it, in the compact dialog island. */
export function ReasonDialog({ title, subtitle, icon, notice, noticeIcon, label, placeholder, submitLabel, danger = false, onSubmit, onClose }: {
  title: string; subtitle: string; icon: IconName; notice: ReactNode; noticeIcon: IconName; label: string; placeholder: string;
  submitLabel: string; danger?: boolean; onSubmit: (reason: string) => Promise<void>; onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const missing = !reason.trim();
  const submit = async () => {
    setAttempted(true);
    if (missing) return;
    setBusy(true); setError("");
    try { await onSubmit(reason.trim()); } catch (cause) { setError(failure(cause, "Couldn’t complete this action.")); setBusy(false); }
  };
  const tone = danger ? "danger" : "default";
  const noticeBlock = <ReasonNotice icon={noticeIcon} tone={tone}>{notice}</ReasonNotice>;
  return <KnowledgeDialog title={title} subtitle={subtitle} icon={icon} tone={tone} compact dismissible={!busy} onClose={onClose}>
    <form className="reason-dialog-form" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <div className="reason-dialog-body">
        {danger && noticeBlock}
        <ReasonField label={label} value={reason} placeholder={placeholder} busy={busy} showMissing={attempted && missing}
          onChange={setReason} />
        {!danger && noticeBlock}
        {error && <p role="alert" className="knowledge-live-error">{error}</p>}
      </div>
      <div className="reason-dialog-footer">
        <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className={danger ? "primary-button governance-danger" : "primary-button"} disabled={busy}>
          {busy ? "Working…" : submitLabel}</button>
      </div>
    </form>
  </KnowledgeDialog>;
}

/** Read-only content of an inspection or a responsible view. It is never a Library or Ask Arden source. */
export function GovernanceContentDialog({ document, heading, onClose }: { document: GovernanceDocument; heading: ReactNode; onClose: () => void }) {
  return <KnowledgeDialog title={document.title} onClose={onClose}>
    <div className="governance-view">
      <div className="governance-view-meta">{heading}</div>
      <div className="knowledge-version-preview">
        {document.mimeType === "application/pdf" && document.pdfBase64
          ? <PdfDocument base64={document.pdfBase64} title={document.title} showToolbar={false} />
          : <Suspense fallback={<p role="status">Loading document…</p>}><ArdenDocumentView
            key={`governance:${document.publishedVersionId}`} body={document.body}
            instanceKey={`governance:${document.publishedVersionId}`} /></Suspense>}
      </div>
    </div>
  </KnowledgeDialog>;
}

type WithdrawTarget = { documentId: string; title: string };
type TransferTarget = { documentId: string; title: string; currentDepartmentId: string | null };

function TransferDepartmentDialog({ target, departments, platform, organizationId, onDone, onClose }: {
  target: TransferTarget;
  departments: ReadonlyArray<{ id: string; name: string }>;
  platform: Platform;
  organizationId: string;
  onDone: () => void;
  onClose: () => void;
}) {
  const choices = departments.filter((dept) => dept.id !== target.currentDepartmentId);
  const [targetDepartmentId, setTargetDepartmentId] = useState(choices[0]?.id ?? "");
  const [reason, setReason] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const missing = !reason.trim() || !targetDepartmentId;
  const submit = async () => {
    setAttempted(true);
    if (missing) return;
    setBusy(true); setError("");
    try {
      await transferDocumentOwnerDepartment(platform, organizationId, target.documentId, targetDepartmentId, reason.trim());
      onDone();
    } catch (cause) {
      setError(failure(cause, "Couldn’t transfer the owner department."));
      setBusy(false);
    }
  };
  return <KnowledgeDialog title="Transfer owner department" subtitle={target.title} icon="building" compact dismissible={!busy} onClose={onClose}>
    <form className="reason-dialog-form" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <div className="reason-dialog-body">
        <label className="island-field">New owner department
          <select value={targetDepartmentId} disabled={busy || choices.length === 0}
            onChange={(event) => setTargetDepartmentId(event.target.value)}>
            {choices.length === 0
              ? <option value="">No other active departments</option>
              : choices.map((dept) => <option key={dept.id} value={dept.id}>{dept.name}</option>)}
          </select>
        </label>
        <ReasonField label="Reason" value={reason} placeholder="Why is ownership transferring to this department?"
          busy={busy} showMissing={attempted && !reason.trim()} onChange={setReason} />
        <ReasonNotice icon="building" tone="default">
          <p>Future maintenance and department reviews will route to the new Owner Department. Transfers are blocked while a submission is pending review.</p>
        </ReasonNotice>
        {error && <p role="alert" className="knowledge-live-error">{error}</p>}
      </div>
      <div className="reason-dialog-footer">
        <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className="primary-button" disabled={busy || choices.length === 0}>
          {busy ? "Transferring…" : "Transfer department"}
        </button>
      </div>
    </form>
  </KnowledgeDialog>;
}

function WithdrawPublicationDialog({ target, platform, organizationId, onDone, onClose }: {
  target: WithdrawTarget; platform: Platform; organizationId: string; onDone: () => void; onClose: () => void;
}) {
  return <ReasonDialog title="Withdraw publication" subtitle={target.title} icon="warning" noticeIcon="warning" danger
    label="Reason" submitLabel="Withdraw" placeholder="Why must this document stop being used?"
    notice={<p>The document leaves Home, search and Ask Arden. History and downloaded copies remain. The author can see your reason. Republishing requires review.</p>}
    onClose={onClose}
    onSubmit={async (reason) => { await withdrawPublication(platform, organizationId, target.documentId, reason); onDone(); }} />;
}

// ADR 0028: retained dispositions are read-only and loaded on demand.
export function ClosedPublicationReportsPanel({ platform, organizationId, refreshSignal = 0 }: {
  platform: Platform; organizationId: string; refreshSignal?: number;
}) {
  const heading = useId();
  const content = useId();
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState<{ items: PublicationReport[]; nextCursor: string | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const request = useRef(0);

  useEffect(() => {
    if (!expanded) return;
    const current = ++request.current;
    setPage(null);
    setError("");
    setLoadingMore(false);
    void listClosedPublicationReports(platform, organizationId).then((result) => {
      if (request.current === current) setPage(result);
    }).catch((cause: unknown) => {
      if (request.current === current) setError(failure(cause, "Couldn’t load closed reports."));
    });
    return () => { request.current += 1; };
  }, [expanded, organizationId, platform, refreshSignal, retry]);

  async function loadMore() {
    if (!page?.nextCursor || loadingMore) return;
    const current = ++request.current;
    setLoadingMore(true);
    setError("");
    try {
      const result = await listClosedPublicationReports(platform, organizationId, page.nextCursor);
      if (request.current !== current) return;
      // An empty continuation can mean the current viewer lost access to the records.
      if (!result.items.length) {
        setPage(null);
        setRetry((value) => value + 1);
        return;
      }
      setPage({ items: [...page.items, ...result.items], nextCursor: result.nextCursor });
    } catch (cause) {
      if (request.current !== current) return;
      if (cause instanceof ApiError && [401, 403, 404].includes(cause.status)) setPage(null);
      setError(failure(cause, "Couldn’t load more closed reports."));
    } finally {
      if (request.current === current) setLoadingMore(false);
    }
  }

  return <section className="island governance-reports" aria-labelledby={heading}>
    <div className="governance-section-head">
      <h2 id={heading}>Reported problems</h2>
      <button type="button" className="secondary-button" aria-expanded={expanded} aria-controls={content}
        onClick={() => {
          if (expanded) {
            request.current += 1;
            setPage(null);
            setError("");
            setLoadingMore(false);
          }
          setExpanded(!expanded);
        }}>Closed</button>
    </div>
    <div id={content} hidden={!expanded}>
      {expanded && <>
        {error && <p role="alert" className="knowledge-live-error">{error}</p>}
        {page === null && (error
          ? <button type="button" className="secondary-button" onClick={() => setRetry((value) => value + 1)}>Retry</button>
          : <p role="status" className="island-meta">Loading closed reports…</p>)}
        {page?.items.length === 0 && <p className="island-meta">No closed reports.</p>}
        {page && page.items.length > 0 && <ul className="governance-report-list">
          {page.items.map((report) => <li key={report.id} className="governance-report">
            <div className="governance-report-copy">
              <strong>{report.title}</strong>
              <p>{report.message}</p>
              <small>{report.reporterName} · {libraryDateLabel(report.createdAt)}
                {!report.stillCurrent && " · A newer version is published"}</small>
            </div>
            {report.resolution && <span className="island-chip has-dot tone-strong">
              {report.resolution === "DISMISSED" ? "Dismissed" : "Withdrawn"}
            </span>}
          </li>)}
        </ul>}
        {page?.nextCursor && <button type="button" className="secondary-button" disabled={loadingMore}
          onClick={() => void loadMore()}>{loadingMore ? "Loading…" : "Load more closed reports"}</button>}
      </>}
    </div>
  </section>;
}

/** Decision 0023: Administration → Documents. Metadata only until the Admin opens an audited inspection. */
export function GovernanceDocumentsPanel({ platform, organizationId, departmentName, departments = [], requestedInspection, onInspectionRequestHandled }: {
  platform: Platform; organizationId: string; departmentName: (id: string | null) => string;
  departments?: ReadonlyArray<{ id: string; name: string }>;
  requestedInspection?: { documentId: string; title: string } | null;
  onInspectionRequestHandled?: () => void;
}) {
  const [items, setItems] = useState<GovernancePublication[] | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [query, setQuery] = useState("");
  const [inspectTarget, setInspectTarget] = useState<WithdrawTarget | null>(null);
  const [inspection, setInspection] = useState<GovernanceInspection | null>(null);
  const [withdrawing, setWithdrawing] = useState<WithdrawTarget | null>(null);
  const [transferring, setTransferring] = useState<TransferTarget | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [validity, setValidity] = useState<Map<string, PublicationRenewalState>>(() => new Map());
  const [validityFilter, setValidityFilter] = useState<GovernanceValidityFilter>("");
  const [renewing, setRenewing] = useState<PublicationRenewalState | null>(null);
  useEffect(() => {
    let present = true;
    setError("");
    listGovernancePublications(platform, organizationId).then((loaded) => { if (present) setItems(loaded); })
      .catch((cause: unknown) => { if (present) { setItems([]); setError(failure(cause, "Couldn’t load documents.")); } });
    listPublicationRenewals(platform, organizationId)
      .then((loaded) => { if (present) setValidity(new Map(loaded.map((item) => [item.documentId, item]))); })
      .catch(() => { if (present) setValidity(new Map()); });
    return () => { present = false; };
  }, [platform, organizationId, refresh]);
  useEffect(() => {
    if (!requestedInspection || items === null) return;
    const item = items.find((candidate) => candidate.documentId === requestedInspection.documentId);
    setInspectTarget({
      documentId: requestedInspection.documentId,
      title: item?.title ?? requestedInspection.title,
    });
    onInspectionRequestHandled?.();
  }, [items, requestedInspection, onInspectionRequestHandled]);
  const shown = (items ?? []).filter((item) => item.title.toLowerCase().includes(query.trim().toLowerCase())
    && matchesValidityFilter(validity.get(item.documentId), validityFilter));
  const reload = () => setRefresh((value) => value + 1);

  return <div className="admin-tabpanel governance-documents">
    <p className="island-note">You see what is published and who it is shared with, not its content. Opening a document
      you can’t read requires a reason, is recorded, and lasts until 15 minutes of inactivity or 2 hours.</p>
    {error && <p role="alert" className="knowledge-live-error">{error}</p>}
    {message && <p role="status" className="island-meta">{message}</p>}
    <ClosedPublicationReportsPanel key={organizationId} platform={platform} organizationId={organizationId} refreshSignal={refresh} />
    <label className="island-field governance-search">Search documents
      <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Title" /></label>
    <label className="island-field governance-search">Validity
      <select value={validityFilter} onChange={(event) => setValidityFilter(event.target.value as GovernanceValidityFilter)}>
        <option value="">All documents</option><option value="EXPIRING">Expiring soon</option><option value="EXPIRED">Expired</option>
      </select></label>
    {items === null ? <div className="island island-empty" role="status">Loading documents…</div>
      : shown.length ? <IslandTable label="Published documents" minWidth={760}
        columns="minmax(220px, 2fr) minmax(120px, 1fr) minmax(150px, 1.1fr) 80px 110px minmax(130px, auto) minmax(190px, auto)"
        headers={["DOCUMENT", "DEPARTMENT", "SHARED WITH", "VERSION", "PUBLISHED", "STATUS", <span className="sr-only">Actions</span>]}>
        {shown.map((item) => { const state = validity.get(item.documentId); const status = state ? renewalStatus(state) : null;
          return <IslandRow key={item.documentId}>
          <IslandCell className="island-row-cell is-name"><strong>{item.title}</strong>
            {item.openReports > 0 && <span className="island-chip is-danger">{item.openReports} reported</span>}</IslandCell>
          <IslandCell className="island-row-cell">{departmentName(item.responsibleDepartmentId)}</IslandCell>
          <IslandCell className="island-row-cell">{governanceReadersLabel(item.readerMode, item.readerDepartmentId, departmentName)}</IslandCell>
          <IslandCell className="island-row-cell">{item.versionLabel ?? (item.snapshotVersionNo ? `v${item.snapshotVersionNo}` : "—")}</IslandCell>
          <IslandCell className="island-row-cell">{libraryDateLabel(item.publishedAt)}</IslandCell>
          <IslandCell className="island-row-cell">{status ? <span className={`island-chip has-dot ${status.tone === "is-danger" ? "tone-danger"
            : status.tone === "is-attention" ? "tone-warning" : status.tone === "is-info" ? "tone-info" : ""}`}>{status.label}</span> : "—"}</IslandCell>
          <IslandCell className="island-row-cell governance-row-actions">
            {state?.canRenew && <button type="button" className="secondary-button" onClick={() => setRenewing(state)}>Renew</button>}
            {departments.length > 1 && <button type="button" className="secondary-button"
              onClick={() => setTransferring({ documentId: item.documentId, title: item.title, currentDepartmentId: item.responsibleDepartmentId })}>
              Transfer department</button>}
            {item.readable ? <span className="island-meta">Readable from Home</span>
              : <button type="button" className="secondary-button" onClick={() => setInspectTarget({ documentId: item.documentId, title: item.title })}>Inspect</button>}
            <button type="button" className="secondary-button governance-danger-text"
              onClick={() => setWithdrawing({ documentId: item.documentId, title: item.title })}>Withdraw</button>
          </IslandCell>
        </IslandRow>; })}
      </IslandTable> : <div className="island island-empty"><h3>{items.length ? "No matching documents" : "No published documents"}</h3></div>}
    {inspectTarget && <ReasonDialog title="Inspect document" subtitle={inspectTarget.title} icon="shield" noticeIcon="shield"
      label="Reason" submitLabel="Open" placeholder="Why do you need to open this document?"
      notice={<p>Your reason is recorded. Inspection opens this document here only.</p>}
      onClose={() => setInspectTarget(null)}
      onSubmit={async (reason) => {
        const id = await openGovernanceInspection(platform, organizationId, inspectTarget.documentId, reason);
        setInspection(await loadGovernanceInspection(platform, organizationId, id));
        setInspectTarget(null);
      }} />}
    {inspection && <GovernanceContentDialog document={inspection} onClose={() => setInspection(null)}
      heading={<dl className="island-kv">
        <dt>Reason</dt><dd>{inspection.reason}</dd>
        <dt>Shared with</dt><dd>{inspection.readers.names?.length
          ? inspection.readers.names.join(", ")
          : governanceReadersLabel(inspection.readers.mode, inspection.readers.departmentId, departmentName)}</dd>
        <dt>Open until</dt><dd>{new Date(inspection.expiresAt).toLocaleTimeString()} if idle</dd>
      </dl>} />}
    {transferring && <TransferDepartmentDialog target={transferring} departments={departments} platform={platform} organizationId={organizationId}
      onClose={() => setTransferring(null)} onDone={() => { setTransferring(null); setMessage("Owner department transferred"); reload(); }} />}
    {withdrawing && <WithdrawPublicationDialog target={withdrawing} platform={platform} organizationId={organizationId}
      onClose={() => setWithdrawing(null)} onDone={() => { setWithdrawing(null); setMessage("Publication withdrawn"); reload(); }} />}
    {renewing && <RenewPublicationDialog target={renewing} platform={platform} organizationId={organizationId}
      departmentName={departmentName}
      onClose={() => setRenewing(null)} onSent={() => { setRenewing(null); setMessage("Renewal sent for review"); reload(); }} />}
  </div>;
}
