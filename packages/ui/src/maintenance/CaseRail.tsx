import { useId, useState } from "react";
import { Icon } from "../shared/Icon";
import type { EligibleReviewer, LinkableCase, MaintenanceCase, MaintenanceHistory, MaintenancePublicationRequest, RelatedCase, SuggestedCase } from "./maintenance-client";
import { CaseDecision } from "./CaseDecision";
import { CaseHistory } from "./CaseHistory";
import { NoteField } from "./CaseFields";
import { Expand } from "./Expand";
import { MaintenanceStatus } from "./MaintenanceStatus";

const uuidInput = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type CaseRailProps = {
  item: MaintenanceCase;
  history: MaintenanceHistory | null;
  busy: boolean;
  reviewers: EligibleReviewer[];
  relatedCases: RelatedCase[];
  suggestedCases?: SuggestedCase[];
  linkableCases?: LinkableCase[];
  publicationRequests?: readonly MaintenancePublicationRequest[];
  /** Why the last action failed; shown inline so the case and any typed notes stay. */
  actionError?: string;
  onClaim: () => void;
  onResolve: (explanation: string, rationale: string) => void;
  onReassign: (membershipId: string, reason: string) => void;
  onMoreHistory: () => void;
  onRetry: () => void;
  onAsk?: (message: string) => void | Promise<void>;
  onHandoffToOwnerDepartment?: (note: string) => void | Promise<void>;
  onConfirmPublication?: (explanation: string, rationale: string) => void;
  onLinkPublication?: () => void;
  onLinkPublicationRequest?: (submissionId: string) => void;
  onOpenRelated?: (caseId: string) => void;
  onLinkRelated?: (relatedCaseId: string) => void;
  onConfirmRelatedLink?: (relatedCaseId: string) => void;
  onDismissRelatedLink?: (relatedCaseId: string) => void;
};

function Conversation({ label, placeholder, actionLabel, busy, onSend }: {
  label: string; placeholder: string; actionLabel: string; busy: boolean; onSend: (message: string) => void | Promise<void>;
}) {
  const [text, setText] = useState("");
  const send = () => {
    const message = text.trim();
    void Promise.resolve(onSend(message)).then(() => setText((current) => current.trim() === message ? "" : current)).catch(() => undefined);
  };
  return <section className="maintenance-rail-section maintenance-conversation">
    <NoteField label={label} placeholder={placeholder} value={text} onChange={setText} maxLength={2000} />
    <button type="button" className="secondary-button" disabled={busy || !text.trim()} onClick={send}>{actionLabel}</button>
  </section>;
}

function Reassign({ reviewers, busy, onReassign }: Pick<CaseRailProps, "reviewers" | "busy" | "onReassign">) {
  const headingId = useId();
  const pickerId = useId();
  const pickerHelpId = useId();
  const [membershipId, setMembershipId] = useState("");
  const [reason, setReason] = useState("");
  const ready = reviewers.some((reviewer) => reviewer.membershipId === membershipId) && Boolean(reason.trim());
  return <section className="maintenance-rail-section" aria-labelledby={headingId}>
    <h3 id={headingId}>Reassign</h3>
    <div className="maintenance-field">
      <label className="island-field" htmlFor={pickerId}>
        <span>Reviewer</span>
        <select id={pickerId} value={membershipId} aria-describedby={reviewers.length ? undefined : pickerHelpId} onChange={(event) => setMembershipId(event.target.value)}>
          <option value="">Choose a reviewer</option>
          {reviewers.map((reviewer) => <option key={reviewer.membershipId} value={reviewer.membershipId}>{reviewer.displayName}</option>)}
        </select>
      </label>
      {!reviewers.length && <small id={pickerHelpId}>No eligible reviewer.</small>}
    </div>
    <NoteField label="Reason for reassignment" placeholder="Why this case needs a new reviewer" value={reason} onChange={setReason} maxLength={500} required />
    <button type="button" className="secondary-button" disabled={busy || !ready}
      onClick={() => onReassign(membershipId.trim(), reason.trim())}>Reassign</button>
  </section>;
}

function RelatedCases({
  relatedCases, suggestedCases = [], linkableCases = [], busy,
  onOpenRelated, onLinkRelated, onConfirmRelatedLink, onDismissRelatedLink,
}: Pick<CaseRailProps, "relatedCases" | "suggestedCases" | "linkableCases" | "busy" | "onOpenRelated" | "onLinkRelated" | "onConfirmRelatedLink" | "onDismissRelatedLink">) {
  const headingId = useId();
  const panelId = useId();
  const searchId = useId();
  const [linking, setLinking] = useState(false);
  const [query, setQuery] = useState("");
  if (!relatedCases.length && !suggestedCases.length && !onLinkRelated) return null;
  const trimmed = query.trim();
  const lowered = trimmed.toLowerCase();
  const filteredLinkable = linkableCases.filter((candidate) => !lowered
    || (candidate.title ?? "").toLowerCase().includes(lowered)
    || candidate.caseId.toLowerCase().includes(lowered)).slice(0, 8);
  const directUuid = uuidInput.test(trimmed) ? trimmed : null;
  return <section className="maintenance-rail-section" aria-labelledby={headingId}>
    <div className="maintenance-rail-heading">
      <h3 id={headingId}>Related cases</h3>
      {onLinkRelated && <button type="button" className="maintenance-text-button" aria-expanded={linking} aria-controls={panelId}
        onClick={() => setLinking((open) => !open)}>Link a case</button>}
    </div>
    {relatedCases.length > 0 && <ul className="maintenance-related">
      {relatedCases.map((related) => <li key={related.caseId} className="maintenance-related-item">
        <button type="button" className="maintenance-related-row" aria-label={`Open ${related.title || "related case"}, ${related.reporterStatus}`}
          onClick={() => onOpenRelated?.(related.caseId)}>
          <span data-tooltip={related.title || undefined}>{related.title || "Related case"}</span>
          <MaintenanceStatus status={related.reporterStatus} />
        </button>
        {related.linkOrigin === "SYSTEM_SUGGESTED" ? <div className="maintenance-related-meta">
          <span className="island-chip has-dot tone-info">System-suggested</span>
          {onConfirmRelatedLink && <button type="button" className="maintenance-text-button" disabled={busy}
            onClick={() => onConfirmRelatedLink(related.caseId)}>Confirm</button>}
          {onDismissRelatedLink && <button type="button" className="maintenance-text-button" disabled={busy}
            onClick={() => onDismissRelatedLink(related.caseId)}>Dismiss</button>}
        </div> : onDismissRelatedLink && <div className="maintenance-related-meta">
          <button type="button" className="maintenance-text-button" disabled={busy}
            aria-label={`Unlink ${related.title || "related case"}`}
            onClick={() => onDismissRelatedLink(related.caseId)}>Unlink</button>
        </div>}
      </li>)}
    </ul>}
    {suggestedCases.length > 0 && <div className="maintenance-suggestions" aria-label="Suggested similar cases">
      <p className="maintenance-suggestions-title">Suggested similar cases</p>
      <ul className="maintenance-related">
        {suggestedCases.map((suggestion) => <li key={suggestion.caseId} className="maintenance-suggestion-row">
          <button type="button" className="maintenance-related-row" aria-label={`Open suggested case ${suggestion.title || suggestion.caseId}`}
            onClick={() => onOpenRelated?.(suggestion.caseId)}>
            <span>{suggestion.title || "Related case"}</span>
            <MaintenanceStatus status={suggestion.reporterStatus} />
          </button>
          <p className="maintenance-suggestion-reason">{suggestion.reason}</p>
          <div className="maintenance-related-meta">
            {!suggestion.sameDocument && <span className="island-chip">Other document</span>}
            {onLinkRelated && <button type="button" className="maintenance-text-button" disabled={busy}
              onClick={() => onLinkRelated(suggestion.caseId)}>Link</button>}
            {onDismissRelatedLink && <button type="button" className="maintenance-text-button" disabled={busy}
              onClick={() => onDismissRelatedLink(suggestion.caseId)}>Dismiss</button>}
          </div>
        </li>)}
      </ul>
    </div>}
    {onLinkRelated && <Expand id={panelId} open={linking}>
      <div className="maintenance-field">
        <label className="island-field" htmlFor={searchId}>
          <span>Find a case</span>
          <input id={searchId} value={query} placeholder="Search by title or paste a case ID"
            autoComplete="off" spellCheck={false} onChange={(event) => setQuery(event.target.value)} />
        </label>
        {filteredLinkable.length > 0 && <ul className="maintenance-picker-list" aria-label="Available cases to link">
          {filteredLinkable.map((candidate) => <li key={candidate.caseId}>
            <button type="button" className="maintenance-picker-item" disabled={busy}
              onClick={() => { onLinkRelated(candidate.caseId); setQuery(""); setLinking(false); }}>
              <span>{candidate.title || candidate.caseId}</span>
              <MaintenanceStatus status={candidate.reporterStatus} />
            </button>
          </li>)}
        </ul>}
        {directUuid && <button type="button" className="secondary-button" disabled={busy}
          onClick={() => { onLinkRelated(directUuid); setQuery(""); setLinking(false); }}>Link case</button>}
      </div>
    </Expand>}
  </section>;
}

export function CaseRail({ item, history, busy, reviewers, relatedCases, suggestedCases, linkableCases, publicationRequests, actionError, onClaim, onResolve, onReassign, onMoreHistory, onRetry, onAsk,
  onHandoffToOwnerDepartment, onConfirmPublication, onLinkPublication, onLinkPublicationRequest, onOpenRelated, onLinkRelated, onConfirmRelatedLink, onDismissRelatedLink }: CaseRailProps) {
  const open = item.reporterStatus !== "Resolved";
  const reviewerView = item.kind === "assigned" || item.kind === "queue";
  return <aside className="case-aside" aria-label="Case actions">
    {actionError && <p className="island-note is-warning" role="alert"><Icon name="warning" size={14} />{actionError}</p>}
    {item.needsReassignment && <p className="island-note is-warning" role="status">
      <Icon name="warning" size={14} />Needs reassignment. You can no longer decide this case.</p>}
    {open && !item.needsReassignment && (item.kind === "queue" || item.canClaim) && <div className="maintenance-claim">
      <p className="maintenance-rail-copy">{item.kind === "queue" ? "Read-only until you claim it." : "Claim this case to review and resolve it."}</p>
      <button type="button" className="primary-button" disabled={busy} aria-busy={busy || undefined} onClick={onClaim}>
        {busy ? "Claiming…" : "Claim"}
      </button>
    </div>}
    {open && onAsk && item.canDecide && <Conversation label="Question for the reporter" placeholder="Ask for a page, a photo or more detail…" actionLabel="Ask" busy={busy} onSend={onAsk} />}
    {open && onAsk && item.kind === "reporter" && <Conversation label="Reply" placeholder="Write a reply to the reviewer…" actionLabel="Send reply" busy={busy} onSend={onAsk} />}
    {open && onHandoffToOwnerDepartment && item.canDecide && (
      <Conversation label="Request Owner Department update" placeholder="Describe what the Owner Department should update…"
        actionLabel="Notify Owner Department" busy={busy} onSend={onHandoffToOwnerDepartment} />
    )}
    {open && item.canDecide && <CaseDecision item={item} publicationRequests={publicationRequests} busy={busy} onResolve={onResolve} onConfirmPublication={onConfirmPublication}
      onLinkPublication={onLinkPublication} onLinkPublicationRequest={onLinkPublicationRequest} />}
    {open && item.canReassign && <Reassign reviewers={reviewers} busy={busy} onReassign={onReassign} />}
    {reviewerView && <RelatedCases relatedCases={relatedCases} suggestedCases={item.needsReassignment ? [] : suggestedCases} linkableCases={item.needsReassignment ? [] : linkableCases} busy={busy}
      onOpenRelated={onOpenRelated}
      onLinkRelated={item.needsReassignment ? undefined : onLinkRelated}
      onConfirmRelatedLink={item.needsReassignment ? undefined : onConfirmRelatedLink}
      onDismissRelatedLink={item.needsReassignment ? undefined : onDismissRelatedLink} />}
    <CaseHistory history={history} loading={false} error="" onMore={onMoreHistory} onRetry={onRetry} />
  </aside>;
}
