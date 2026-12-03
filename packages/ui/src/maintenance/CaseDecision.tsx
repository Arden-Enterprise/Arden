import { useId, useState } from "react";
import type { MaintenanceCase, MaintenancePublicationRequest } from "./maintenance-client";
import { NoteField } from "./CaseFields";

const uuidInput = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Proof = NonNullable<MaintenanceCase["publicationProof"]>;

const proofChip: Record<Proof["state"], { label: string; tone: string }> = {
  pending: { label: "Pending", tone: "tone-warning" },
  upcoming: { label: "Upcoming", tone: "tone-info" },
  rejected: { label: "Rejected", tone: "tone-danger" },
  applicable: { label: "Applicable", tone: "tone-success" },
};

function proofMessage(proof: Proof) {
  if (proof.state === "applicable") {
    return proof.outcome === "WITHDRAWN" ? "The withdrawal has applied and can close this case." : "A newer version is in effect and can close this case.";
  }
  if (proof.state === "upcoming") return "A newer version is published but not in effect yet. Confirm it once it applies.";
  if (proof.state === "rejected") return "The latest publication request was rejected. It can't close this case.";
  return "No applicable change yet. The case stays open until a correction or withdrawal applies.";
}

function requestSummaryLabel(request: MaintenancePublicationRequest): string {
  const kind = request.requestType === "WITHDRAWAL" ? "Withdrawal" : request.versionLabel ? `v${request.versionLabel}` : "Update";
  const status = request.status === "PENDING_REVIEW" ? "Pending review"
    : request.status === "APPROVED" ? (request.publicationState === "ACTIVE" ? "Published" : "Approved") : "Rejected";
  return `${kind} · ${status}`;
}

function PublicationChange({ item, publicationRequests = [], busy, onLinkPublication, onLinkPublicationRequest }: {
  item: MaintenanceCase;
  publicationRequests?: readonly MaintenancePublicationRequest[];
  busy: boolean;
  onLinkPublication?: () => void;
  onLinkPublicationRequest?: (submissionId: string) => void;
}) {
  const titleId = useId();
  const pickerId = useId();
  const [query, setQuery] = useState("");
  const proof = item.publicationProof;
  const applicableVersion = proof?.state === "applicable" ? proof.publishedVersionId : null;
  const trimmed = query.trim();
  const lowered = trimmed.toLowerCase();
  const matchingRequests = publicationRequests.filter((request) => !lowered
    || request.title.toLowerCase().includes(lowered)
    || (request.versionLabel ?? "").toLowerCase().includes(lowered)
    || request.requestType.toLowerCase().includes(lowered)
    || request.status.toLowerCase().includes(lowered)
    || request.submissionId.toLowerCase().includes(lowered)).slice(0, 6);
  const directUuid = uuidInput.test(trimmed) ? trimmed : null;
  return <div className="maintenance-subcard" role="group" aria-labelledby={titleId}>
    <div className="maintenance-subcard-head">
      <p id={titleId}>Publication change</p>
      {proof && <span className={`island-chip has-dot ${proofChip[proof.state].tone}`}>{proofChip[proof.state].label}</span>}
    </div>
    {proof && <p className="maintenance-rail-copy" role="status">{proofMessage(proof)}</p>}
    {item.publicationLinkSubmissionId && <p className="island-note" role="status">Request linked. The case stays open until it takes effect.</p>}
    {onLinkPublicationRequest && <div className="maintenance-field">
      <label className="island-field" htmlFor={pickerId}>
        <span>Link replacement or withdrawal request</span>
        <input id={pickerId} value={query} autoComplete="off" spellCheck={false}
          placeholder="Search requests or paste request ID…"
          onChange={(event) => setQuery(event.target.value)} />
      </label>
      {matchingRequests.length > 0 && <ul className="maintenance-picker-list" aria-label="Matching publication requests">
        {matchingRequests.map((request) => <li key={request.submissionId}>
          <button type="button" className="maintenance-picker-item" disabled={busy || item.publicationLinkSubmissionId === request.submissionId}
            onClick={() => { onLinkPublicationRequest(request.submissionId); setQuery(""); }}>
            <span>{request.title}</span>
            <small>{requestSummaryLabel(request)}</small>
          </button>
        </li>)}
      </ul>}
      {directUuid && !matchingRequests.some((request) => request.submissionId === directUuid) && (
        <button type="button" className="secondary-button" disabled={busy}
          onClick={() => { onLinkPublicationRequest(directUuid); setQuery(""); }}>Link request</button>
      )}
    </div>}
    {applicableVersion && item.publicationLinkVersionId !== applicableVersion && <button type="button" className="secondary-button"
      disabled={busy} onClick={() => onLinkPublication?.()}>Link current publication</button>}
    {item.publicationLinkVersionId && <p className="island-note is-success" role="status">Publication linked.</p>}
  </div>;
}

export function CaseDecision({ item, publicationRequests, busy, onResolve, onConfirmPublication, onLinkPublication, onLinkPublicationRequest }: {
  item: MaintenanceCase;
  publicationRequests?: readonly MaintenancePublicationRequest[];
  busy: boolean;
  onResolve: (explanation: string, rationale: string) => void;
  onConfirmPublication?: (explanation: string, rationale: string) => void;
  onLinkPublication?: () => void;
  onLinkPublicationRequest?: (submissionId: string) => void;
}) {
  const headingId = useId();
  const helpId = useId();
  const [explanation, setExplanation] = useState("");
  const [rationale, setRationale] = useState("");
  const notesReady = Boolean(explanation.trim() && rationale.trim());
  const proof = item.publicationProof;
  const expiredPin = Boolean(item.pinnedVersionExpired || proof?.pinnedExpired);
  const applicable = proof?.state === "applicable" && Boolean(proof.publishedVersionId);
  const linked = applicable && Boolean(item.publicationReady);
  const help = !notesReady ? `Add both notes before recording ${applicable ? "the outcome" : "no change"}.`
    : applicable && !linked ? "Link the applicable publication, or an approved request that produced it, before recording the outcome."
    : !applicable && expiredPin ? "The original version has expired. Renew it, link an unexpired replacement, or confirm withdrawal."
      : "This closes the case.";
  const noChange = <button type="button" className={applicable ? "secondary-button" : "primary-button"}
    disabled={busy || !notesReady || expiredPin}
    aria-describedby={helpId} onClick={() => onResolve(explanation.trim(), rationale.trim())}>No change needed</button>;
  return <section className="maintenance-rail-section" aria-labelledby={headingId}>
    <h3 id={headingId}>Decision</h3>
    <NoteField label="Reporter explanation" placeholder="What the reporter will read" help="Visible to the reporter."
      value={explanation} onChange={setExplanation} maxLength={2000} required />
    <NoteField label="Reviewer rationale" placeholder="Evidence and reasoning for reviewers" help="Only reviewers see this." value={rationale} onChange={setRationale} maxLength={2000} required />
    <PublicationChange item={item} publicationRequests={publicationRequests} busy={busy} onLinkPublication={onLinkPublication} onLinkPublicationRequest={onLinkPublicationRequest} />
    <div className="maintenance-decision-actions">
      {applicable && <button type="button" className="primary-button" disabled={busy || !notesReady || !linked} aria-describedby={helpId}
        onClick={() => onConfirmPublication?.(explanation.trim(), rationale.trim())}>Record published outcome</button>}
      {noChange}
      <small id={helpId}>{help}</small>
    </div>
  </section>;
}
