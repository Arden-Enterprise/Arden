import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Icon } from "../shared/Icon";
import type { CorrectionStatus, DiscussionAnchor, EligibleReviewer, LinkableCase, MaintenanceCase, MaintenanceHistory, MaintenancePublicationRequest, RelatedCase, SuggestedCase } from "./maintenance-client";
import { CaseDecision, type CaseDecisionAction } from "./CaseDecision";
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
  activity?: ReactNode;
  onHandoffToOwnerDepartment?: (note: string, anchor?: DiscussionAnchor) => void | Promise<void>;
  onWithdrawCorrection?: (reason: string) => void | Promise<void>;
  handoffAnchor?: DiscussionAnchor;
  onConfirmPublication?: (explanation: string, rationale: string) => void;
  onLinkPublication?: () => void;
  onLinkPublicationRequest?: (submissionId: string) => void;
  onOpenRelated?: (caseId: string) => void;
  onLinkRelated?: (relatedCaseId: string) => void;
  onConfirmRelatedLink?: (relatedCaseId: string) => void;
  onDismissRelatedLink?: (relatedCaseId: string) => void;
};

function CaseDisclosure({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  return <div className="maintenance-disclosure">
    <button type="button" className="maintenance-disclosure-toggle" aria-expanded={expanded} aria-controls={id}
      onClick={() => setExpanded(open => !open)}>
      {label}<Icon name="chevron" size={12} />
    </button>
    <Expand id={id} open={expanded}>{children}</Expand>
  </div>;
}

function Conversation({ label, placeholder, help, actionLabel, busy, onSend, anchor }: {
  label: string; placeholder: string; help?: string; actionLabel: string; busy: boolean;
  onSend: (message: string, anchor?: DiscussionAnchor) => void | Promise<void>; anchor?: DiscussionAnchor;
}) {
  const [text, setText] = useState("");
  const [attached, setAttached] = useState<DiscussionAnchor>();
  const send = () => {
    const message = text.trim();
    const sent = attached && attached === anchor ? onSend(message, attached) : onSend(message);
    void Promise.resolve(sent).then(() => {
      setText((current) => current.trim() === message ? "" : current);
      setAttached(undefined);
    }).catch(() => undefined);
  };
  return <section className="maintenance-rail-section maintenance-conversation">
    <NoteField label={label} placeholder={placeholder} help={help} value={text} onChange={setText} maxLength={2000} />
    {anchor?.page && <label className="maintenance-handoff-selection">
      <input type="checkbox" checked={attached === anchor} disabled={busy}
        onChange={event => setAttached(event.target.checked ? anchor : undefined)} />
      <span>Include {anchor.passage ? "selected passage on" : ""} page {anchor.page}
        {anchor.passage && <small>{anchor.passage}</small>}
      </span>
    </label>}
    <button type="button" className="secondary-button" disabled={busy || !text.trim()} onClick={send}>{actionLabel}</button>
  </section>;
}

type ReviewerAction = CaseDecisionAction | "ask" | "handoff" | "withdraw-correction";

const correctionLabels: Record<CorrectionStatus, string> = {
  WAITING_FOR_OWNER: "Waiting for an Owner Department maintainer",
  NO_ELIGIBLE_MAINTAINER: "No eligible Owner Department maintainer",
  EDITING: "Correction in progress",
  IN_REVIEW: "Replacement in review",
  PREPARING: "Preparing the approved replacement",
  FAILED: "The approved replacement could not go live",
  REJECTED: "Replacement rejected in Publishing",
  SUBMISSION_WITHDRAWN: "Replacement withdrawn in Publishing",
  PUBLISHED: "Ready to verify",
  SUPERSEDED: "A newer version superseded the correction. Compare the current version.",
  NEEDS_ELIGIBLE_REVIEWER: "Needs an eligible reviewer",
};

function ReviewerActions({ item, busy, publicationRequests, onAsk, onHandoffToOwnerDepartment, onWithdrawCorrection, handoffAnchor, onResolve,
  onConfirmPublication, onLinkPublication, onLinkPublicationRequest }: Pick<CaseRailProps,
    "item" | "busy" | "publicationRequests" | "onAsk" | "onHandoffToOwnerDepartment" | "handoffAnchor" | "onResolve"
  | "onConfirmPublication" | "onLinkPublication" | "onLinkPublicationRequest" | "onWithdrawCorrection">) {
  const optionsId = useId();
  const actionId = useId();
  const optionsTrigger = useRef<HTMLButtonElement>(null);
  const primaryTrigger = useRef<HTMLButtonElement>(null);
  const actionPanel = useRef<HTMLDivElement>(null);
  const [choosing, setChoosing] = useState(false);
  const [action, setAction] = useState<ReviewerAction | null>(null);
  const canConfirm = Boolean(onConfirmPublication && item.publicationReady
    && item.publicationProof?.state === "applicable" && item.publicationProof.publishedVersionId);
  const correction = item.correction;
  const canRequestCorrection = Boolean(onHandoffToOwnerDepartment && (!correction || correction.canRequestAgain));
  const handoffLabel = correction ? "Needs more work" : "Request a correction";
  const canLinkEffectiveChange = Boolean(!item.publicationNeedsReviewer && (!correction || correction.status === "SUPERSEDED"
    || item.publicationProof?.outcome === "WITHDRAWN") && onLinkPublication && item.publicationProof?.state === "applicable"
    && item.publicationProof.publishedVersionId);
  const linkedRequest = publicationRequests?.find(request => request.submissionId === item.publicationLinkSubmissionId);
  const waitingMessage = correction ? correctionLabels[correction.status]
    : item.publicationNeedsReviewer ? "Needs an eligible reviewer" : linkedRequest?.status === "PENDING_REVIEW"
    ? linkedRequest.requestType === "WITHDRAWAL" ? "Withdrawal in review" : "Replacement in review"
    : linkedRequest?.status === "APPROVED" && linkedRequest.publicationState === "PREPARING"
      ? "Waiting for the update to go live" : linkedRequest?.publicationState === "FAILED" ? correctionLabels.FAILED
        : linkedRequest?.publicationState === "SUPERSEDED" ? correctionLabels.SUPERSEDED
          : linkedRequest?.status === "REJECTED" ? correctionLabels.REJECTED : null;
  const primaryAction = canConfirm ? { action: "confirm", label: correction ? "Confirm fix" : "Confirm resolution" } as const
    : canLinkEffectiveChange ? { action: "publication", label: item.publicationProof?.outcome === "WITHDRAWN"
      ? "Link the withdrawal" : "Link the published update" } as const
      : canRequestCorrection && (!waitingMessage || correction?.canRequestAgain) ? { action: "handoff", label: handoffLabel } as const
        : null;
  const showAction = !choosing && action !== null;

  useEffect(() => {
    if (showAction) actionPanel.current?.focus();
  }, [showAction, action]);

  function select(next: ReviewerAction) {
    setAction(next);
    setChoosing(false);
  }

  function closeAction() {
    const trigger = action === primaryAction?.action ? primaryTrigger.current : optionsTrigger.current;
    trigger?.focus();
    setAction(null);
  }

  return <>
    <div className="maintenance-next-actions">
      {primaryAction && <button ref={primaryTrigger} type="button" className="primary-button" aria-controls={actionId}
        aria-expanded={showAction && action === primaryAction.action} onClick={() => select(primaryAction.action)}>{primaryAction.label}</button>}
      {waitingMessage && (correction || !primaryAction) && <p className="maintenance-rail-copy" role="status">
        {waitingMessage}{correction?.ownerName && <> · {correction.ownerName}</>}
      </p>}
      <button ref={optionsTrigger} type="button" className="maintenance-text-button maintenance-more-actions"
        aria-expanded={choosing} aria-controls={optionsId} onClick={() => setChoosing(!choosing)}>
        More actions<Icon name="chevron" size={12} />
      </button>
    </div>
    <div id={optionsId} hidden={!choosing}>
      <div className="maintenance-step-options" role="group" aria-label="Available case actions">
        {onAsk && <button type="button" className="secondary-button" onClick={() => select("ask")}>Ask reporter</button>}
        {canRequestCorrection && primaryAction?.action !== "handoff"
          && <button type="button" className="secondary-button" onClick={() => select("handoff")}>{handoffLabel}</button>}
        {!item.publicationNeedsReviewer && (!correction || canLinkEffectiveChange)
          && primaryAction?.action !== "publication" && (onLinkPublication || onLinkPublicationRequest || item.publicationProof)
          && <button type="button" className="secondary-button" onClick={() => select("publication")}>Link a replacement or withdrawal</button>}
        {correction?.canWithdraw && onWithdrawCorrection &&
          <button type="button" className="secondary-button" onClick={() => select("withdraw-correction")}>Withdraw correction request</button>}
        {correction?.status === "IN_REVIEW" && <p className="maintenance-rail-copy">Withdraw the submission in Publishing before withdrawing the correction.</p>}
        {item.canCloseWithoutChanges !== false &&
          <button type="button" className="secondary-button" onClick={() => select("no-change")}>Close without changes</button>}
      </div>
    </div>
    <div id={actionId} ref={actionPanel} hidden={!showAction} tabIndex={-1} role="region" aria-label="Selected case action">
      {onAsk && <div hidden={action !== "ask"}>
        <Conversation label="Question for the reporter" placeholder="Ask for a page, a photo or more detail…"
          help="The reporter receives the question in My reports." actionLabel="Ask" busy={busy} onSend={onAsk} />
      </div>}
      {onHandoffToOwnerDepartment && <div hidden={action !== "handoff"}>
        <Conversation label="What needs to change?" placeholder="Describe the correction…"
          help="Eligible Owner Department maintainers receive this request." actionLabel="Send correction request"
          busy={busy} onSend={onHandoffToOwnerDepartment} anchor={handoffAnchor} />
      </div>}
      {action === "withdraw-correction" && correction?.canWithdraw && onWithdrawCorrection &&
        <Conversation label="Reason for withdrawing" placeholder="Why is the correction no longer needed?"
          actionLabel="Withdraw correction request" busy={busy} onSend={onWithdrawCorrection} />}
      <CaseDecision action={action === "ask" || action === "handoff" || action === "withdraw-correction" ? null : action}
        item={item} publicationRequests={publicationRequests} busy={busy} onResolve={onResolve}
        onConfirmPublication={onConfirmPublication} onLinkPublication={onLinkPublication} onLinkPublicationRequest={onLinkPublicationRequest} />
      <button type="button" className="maintenance-text-button maintenance-action-close" onClick={closeAction}>Close action</button>
    </div>
  </>;
}

function Reassign({ reviewers, busy, onReassign }: Pick<CaseRailProps, "reviewers" | "busy" | "onReassign">) {
  const pickerId = useId();
  const pickerHelpId = useId();
  const [membershipId, setMembershipId] = useState("");
  const [reason, setReason] = useState("");
  const ready = reviewers.some((reviewer) => reviewer.membershipId === membershipId) && Boolean(reason.trim());
  return <div className="maintenance-rail-section">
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
  </div>;
}

function RelatedCaseLabel({ title, status, icon }: { title: string; status: RelatedCase["reporterStatus"]; icon: "chevron" | "plus" }) {
  return <>
    <span className="maintenance-related-title">{title}</span>
    <MaintenanceStatus status={status} />
    <span className="maintenance-related-indicator" aria-hidden="true"><Icon name={icon} size={12} /></span>
  </>;
}

function RelatedCases({
  relatedCases, suggestedCases = [], linkableCases = [], busy,
  onOpenRelated, onLinkRelated, onConfirmRelatedLink, onDismissRelatedLink,
}: Pick<CaseRailProps, "relatedCases" | "suggestedCases" | "linkableCases" | "busy" | "onOpenRelated" | "onLinkRelated" | "onConfirmRelatedLink" | "onDismissRelatedLink">) {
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
  return <CaseDisclosure label="Related cases"><div className="maintenance-rail-section maintenance-related-section">
    {onLinkRelated && <div className="maintenance-related-search">
      <button type="button" className="secondary-button maintenance-related-add" aria-expanded={linking} aria-controls={panelId}
        onClick={() => setLinking((open) => !open)}><Icon name="plus" size={13} />Link a case</button>
      <Expand id={panelId} open={linking}>
        <div className="maintenance-field maintenance-related-picker">
          <label className="island-field" htmlFor={searchId}>
            <span>Find a case</span>
            <input id={searchId} value={query} placeholder="Search by title or paste a case ID"
              autoComplete="off" spellCheck={false} onChange={(event) => setQuery(event.target.value)} />
          </label>
          {filteredLinkable.length > 0 && <ul className="maintenance-picker-list" aria-label="Available cases to link">
            {filteredLinkable.map((candidate) => <li key={candidate.caseId}>
              <button type="button" className="maintenance-related-row maintenance-picker-item" disabled={busy}
                onClick={() => { onLinkRelated(candidate.caseId); setQuery(""); setLinking(false); }}>
                <RelatedCaseLabel title={candidate.title || candidate.caseId} status={candidate.reporterStatus} icon="plus" />
              </button>
            </li>)}
          </ul>}
          {directUuid && <button type="button" className="secondary-button" disabled={busy}
            onClick={() => { onLinkRelated(directUuid); setQuery(""); setLinking(false); }}>Link case</button>}
          {trimmed && !filteredLinkable.length && !directUuid && <p className="maintenance-rail-copy">No matching cases.</p>}
        </div>
      </Expand>
    </div>}
    {relatedCases.length > 0 && <ul className="maintenance-related" aria-label="Linked cases">
      {relatedCases.map((related) => <li key={related.caseId} className="maintenance-related-card">
        <button type="button" className="maintenance-related-row" aria-label={`Open ${related.title || "related case"}, ${related.reporterStatus}`}
          onClick={() => onOpenRelated?.(related.caseId)}>
          <RelatedCaseLabel title={related.title || "Related case"} status={related.reporterStatus} icon="chevron" />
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
    {suggestedCases.length > 0 && <section className="maintenance-suggestions" aria-label="Suggested similar cases">
      <p className="maintenance-suggestions-title">Suggested similar cases</p>
      <ul className="maintenance-related">
        {suggestedCases.map((suggestion) => <li key={suggestion.caseId} className="maintenance-related-card">
          <button type="button" className="maintenance-related-row" aria-label={`Open suggested case ${suggestion.title || suggestion.caseId}, ${suggestion.reporterStatus}`}
            onClick={() => onOpenRelated?.(suggestion.caseId)}>
            <RelatedCaseLabel title={suggestion.title || "Related case"} status={suggestion.reporterStatus} icon="chevron" />
          </button>
          <p className="maintenance-suggestion-reason">{suggestion.reason}</p>
          <div className="maintenance-related-meta">
            {!suggestion.sameDocument && <span className="island-chip">Other document</span>}
            {onLinkRelated && <button type="button" className="maintenance-text-button" disabled={busy}
              onClick={() => onLinkRelated(suggestion.caseId)}><Icon name="plus" size={12} />Link</button>}
            {onDismissRelatedLink && <button type="button" className="maintenance-text-button" disabled={busy}
              onClick={() => onDismissRelatedLink(suggestion.caseId)}>Dismiss</button>}
          </div>
        </li>)}
      </ul>
    </section>}
  </div></CaseDisclosure>;
}

export function CaseRail({ item, history, busy, reviewers, relatedCases, suggestedCases, linkableCases, publicationRequests, actionError, onClaim, onResolve, onReassign, onMoreHistory, onRetry, onAsk, activity,
  onHandoffToOwnerDepartment, onWithdrawCorrection, handoffAnchor, onConfirmPublication, onLinkPublication, onLinkPublicationRequest, onOpenRelated, onLinkRelated, onConfirmRelatedLink, onDismissRelatedLink }: CaseRailProps) {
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
    {open && item.canDecide && <ReviewerActions item={item} busy={busy} publicationRequests={publicationRequests}
      onAsk={onAsk} onHandoffToOwnerDepartment={onHandoffToOwnerDepartment} handoffAnchor={handoffAnchor} onResolve={onResolve} onConfirmPublication={onConfirmPublication}
      onLinkPublication={onLinkPublication} onLinkPublicationRequest={onLinkPublicationRequest} onWithdrawCorrection={onWithdrawCorrection} />}
    {open && onAsk && item.kind === "reporter" && <Conversation label="Reply" placeholder="Write a reply to the reviewer…" actionLabel="Send reply" busy={busy} onSend={onAsk} />}
    {open && item.canReassign && <CaseDisclosure label="Reassign reviewer">
      <Reassign reviewers={reviewers} busy={busy} onReassign={onReassign} />
    </CaseDisclosure>}
    {activity}
    {reviewerView && <RelatedCases relatedCases={relatedCases} suggestedCases={item.needsReassignment ? [] : suggestedCases} linkableCases={item.needsReassignment ? [] : linkableCases} busy={busy}
      onOpenRelated={onOpenRelated}
      onLinkRelated={item.needsReassignment ? undefined : onLinkRelated}
      onConfirmRelatedLink={item.needsReassignment ? undefined : onConfirmRelatedLink}
      onDismissRelatedLink={item.needsReassignment ? undefined : onDismissRelatedLink} />}
    {!activity && (reviewerView ? <CaseDisclosure label="Audit history">
      <CaseHistory history={history} loading={false} error="" onMore={onMoreHistory} onRetry={onRetry} showHeading={false} />
    </CaseDisclosure> : <CaseHistory history={history} loading={false} error="" onMore={onMoreHistory} onRetry={onRetry} />)}
  </aside>;
}
