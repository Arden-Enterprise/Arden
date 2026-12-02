import { useState, type ReactNode } from "react";
import { Icon } from "../shared/Icon";
import { IslandCell, IslandRow, IslandTable } from "../shared/IslandTable";
import { IslandPagination } from "../shared/IslandPagination";
import { useListPage } from "../shared/useListPage";
import type { KnowledgeSubmission } from "../shared/api-client";
import type { Platform } from "../shared/types";
import { ReviewReadAccessValue } from "./ReviewReadAccessValue";
import { targetReadersLabel } from "./KnowledgeMetadataFields";
import { chipTone, submissionStatus } from "./knowledgeStatus";
import { libraryDateLabel } from "./libraryDisplay";
import { reviewRequestPresentation } from "./reviewRequest";

const contributionColumns = "minmax(196px, 3fr) minmax(104px, 1fr) minmax(104px, .85fr) minmax(168px, 1.2fr)";
export const releaseDocumentTableMin = 650;

export function SubmissionRegister({ items, query, selected, busy, departmentName, onSelect, onOpenVersion, onWithdraw, onRetryPublication, documentActions, platform, organizationId }: {
  platform: Platform;
  organizationId: string;
  items: KnowledgeSubmission[];
  documentActions?: ReactNode;
  query: string;
  selected: KnowledgeSubmission | undefined;
  busy: boolean;
  departmentName: (id: string | null) => string;
  onSelect: (id: string | null) => void;
  onOpenVersion: (draftId: string, versionId: string, label: string) => void;
  onWithdraw: (id: string) => void;
  onRetryPublication: (id: string) => void;
}) {
  const [statusFilter, setStatusFilter] = useState("");
  const statuses = [...new Set(items.map(item => submissionStatus(item).label))].sort();
  const status = statuses.includes(statusFilter) ? statusFilter : "";
  const rows = items.filter(item => item.title.toLocaleLowerCase().includes(query)
    && (!status || submissionStatus(item).label === status));
  const { visible, pager, transitionKey } = useListPage(rows, JSON.stringify([query, status]));
  const filter = statuses.length > 1 && <label className="publishing-status-filter">
    <span className="sr-only">Submission status</span>
    <select value={status} onChange={event => setStatusFilter(event.target.value)}>
      <option value="">All statuses</option>
      {statuses.map(label => <option key={label} value={label}>{label}</option>)}
    </select>
  </label>;

  return <>
    {filter}
    {!rows.length ? <div className="island island-empty list-results-enter" key={transitionKey}>
      <h3>{items.length ? "No matching submissions" : "No submissions yet"}</h3>
    </div> : <div className="island-split release-document-split knowledge-flow-enter">
      <div className="island-main"><IslandTable label="Submissions" className="release-document-register"
        minWidth={releaseDocumentTableMin} columns={contributionColumns} transitionKey={transitionKey}
        headers={["DOCUMENT", "DEPARTMENT", "SUBMITTED", "STATUS"]}
        footer={pager.total > pager.pageSize && <IslandPagination label="Submissions" noun="submissions" {...pager} />}>
        {visible.map(item => {
          const status = submissionStatus(item);
          const version = item.management?.version;
          return <IslandRow key={item.id} className="library-row" selected={selected?.id === item.id}>
            <IslandCell className="island-row-cell is-name">
              <button type="button" className="island-row-name library-row-name" onClick={() => onSelect(item.id)}
                aria-label={`Open details for ${item.title}`}>
                <span className="library-row-icon" aria-hidden="true"><Icon name="document" size={16} /></span>
                <span className="library-row-copy">
                  <span className="library-row-heading"><strong className="library-row-title">{item.title}</strong>
                    {version && <span className="library-row-version">{version}</span>}
                  </span>
                  <span className="library-row-meta">{reviewRequestPresentation(item.requestType).label}</span>
                </span>
              </button>
            </IslandCell>
            <IslandCell className="island-row-cell library-row-secondary">{departmentName(item.responsibleDepartmentId)}</IslandCell>
            <IslandCell className="island-row-cell library-row-date"><time dateTime={item.submittedAt}>{libraryDateLabel(item.submittedAt)}</time></IslandCell>
            <IslandCell><span className={`island-chip contribution-status has-dot ${chipTone(status.tone)}`}>{status.label}</span></IslandCell>
          </IslandRow>;
        })}
      </IslandTable></div>
      {selected && <ContributionDetails key={selected.id} item={selected} busy={busy} departmentName={departmentName}
        platform={platform} organizationId={organizationId}
        onClose={() => onSelect(null)} onOpenVersion={onOpenVersion} onWithdraw={onWithdraw} onRetryPublication={onRetryPublication}
        documentActions={documentActions} />}
    </div>}
  </>;
}

function ContributionDetails({ item, busy, departmentName, onClose, onOpenVersion, onWithdraw, onRetryPublication, documentActions, platform, organizationId }: {
  platform: Platform;
  organizationId: string;
  item: KnowledgeSubmission;
  documentActions?: ReactNode;
  busy: boolean;
  departmentName: (id: string | null) => string;
  onClose: () => void;
  onOpenVersion: (draftId: string, versionId: string, label: string) => void;
  onWithdraw: (id: string) => void;
  onRetryPublication: (id: string) => void;
}) {
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const content = !item.requestType || item.requestType === "CONTENT";
  const pending = item.status === "PENDING_REVIEW";
  const status = submissionStatus(item);
  const version = item.management?.version;
  const failure = item.status === "APPROVED" && item.publicationState === "FAILED" ? item.publicationFailure ?? "SYSTEM" : null;
  return <aside className="island island-panel island-side contribution-side knowledge-flow-enter" aria-labelledby="submission-detail-title">
    <div className="island-side-header">
      <div><span className={`island-chip contribution-status has-dot ${chipTone(status.tone)}`}>{status.label}</span>
        <h2 id="submission-detail-title">{item.title}</h2></div>
      <button type="button" className="island-icon-button" onClick={onClose} aria-label="Close contribution details">
        <Icon name="close" size={14} />
      </button>
    </div>
    <dl className="island-kv">
      <dt>Request</dt><dd>{reviewRequestPresentation(item.requestType).label}</dd>
      <dt>Submitted</dt><dd><time dateTime={item.submittedAt}>{libraryDateLabel(item.submittedAt)}</time></dd>
      {version && <><dt>Version</dt><dd>{version}</dd></>}
      <dt>Department</dt><dd>{departmentName(item.responsibleDepartmentId)}</dd>
      {item.proposedTargetReaders && <><dt>Submitted readers</dt><dd><ReviewReadAccessValue
        label={targetReadersLabel(item.proposedTargetReaders, departmentName)} readers={item.proposedTargetReaders}
        platform={platform} organizationId={organizationId} listLabel="Submitted readers" /></dd></>}
      {item.status === "APPROVED" && item.approvedTargetReaders && <>
        <dt>Approved readers</dt><dd><ReviewReadAccessValue
          label={targetReadersLabel(item.approvedTargetReaders, departmentName)} readers={item.approvedTargetReaders}
          platform={platform} organizationId={organizationId} listLabel="Approved readers" /></dd>
      </>}
    </dl>
    {item.requestReason && <blockquote className="island-box contribution-reason"><strong>Request note</strong><p>{item.requestReason}</p></blockquote>}
    {item.decisionComment && <blockquote className="island-box contribution-reason"><strong>Reviewer note</strong><p>{item.decisionComment}</p></blockquote>}
    {item.withdrawal && <blockquote className="island-box contribution-reason">
      <strong>{item.withdrawal.by === "REVIEWER" ? "Withdrawn by a reviewer" : "Withdrawn by an administrator"}</strong>
      <p>{item.withdrawal.reason}</p>
    </blockquote>}
    {failure && <div className="island-box publication-failure" role="status">
      <p>{publicationFailureCopy[failure]}</p>
      {failure === "TEMPORARY" && <button type="button" className="secondary-button" disabled={busy}
        onClick={() => onRetryPublication(item.id)}>{busy ? "Trying again…" : "Try again"}</button>}
    </div>}
    {pending && confirmWithdraw && <div className="island-box contribution-withdraw knowledge-flow-enter" role="alertdialog" aria-labelledby="withdraw-title" aria-describedby="withdraw-body">
      <strong id="withdraw-title">Withdraw this review request?</strong>
      <p id="withdraw-body">{content ? "Your draft stays, and you can submit it again." : "The published document stays as it is."}</p>
      <div className="contribution-withdraw-actions">
        <button type="button" className="secondary-button" disabled={busy} onClick={() => setConfirmWithdraw(false)}>Keep request</button>
        <button type="button" className="secondary-button contribution-withdraw-confirm" disabled={busy}
          onClick={() => onWithdraw(item.id)}>{busy ? "Withdrawing…" : "Withdraw request"}</button>
      </div>
    </div>}
    {((content && item.snapshotVersionId) || (pending && !confirmWithdraw) || documentActions) && <div className="island-side-footer contribution-actions">
      {content && item.snapshotVersionId && <button type="button" className="primary-button" disabled={busy}
        onClick={() => onOpenVersion(item.draftId, item.snapshotVersionId, version || "Submission")}>View submitted version</button>}
      {pending && !confirmWithdraw && <button type="button" className="secondary-button" disabled={busy}
        onClick={() => setConfirmWithdraw(true)}>Withdraw request</button>}
      {documentActions}
    </div>}
  </aside>;
}

const publicationFailureCopy = {
  TEMPORARY: "Publication was interrupted. Try again to publish this approved version.",
  CONTENT: "Arden couldn’t read the file. Replace it in the draft and submit again.",
  SYSTEM: "Publication failed. Contact your administrator.",
} as const;
