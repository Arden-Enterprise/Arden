import { useId, useState } from "react";
import type { MaintenanceCase, MaintenancePublicationRequest } from "./maintenance-client";
import { NoteField } from "./CaseFields";

const uuidInput = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Proof = NonNullable<MaintenanceCase["publicationProof"]>;

const proofChip: Record<Proof["state"], { label: string; tone: string }> = {
  pending: { label: "Pending", tone: "tone-warning" },
  upcoming: { label: "Scheduled", tone: "tone-info" },
  rejected: { label: "Rejected", tone: "tone-danger" },
  applicable: { label: "In effect", tone: "tone-success" },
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
  const publicationLabels: Record<string, string> = {
    ACTIVE: "Published", PREPARING: "Preparing", FAILED: "Failed to publish", SUPERSEDED: "Superseded", WITHDRAWN: "Withdrawn",
  };
  const status = request.status === "PENDING_REVIEW" ? "Pending review"
    : request.status === "APPROVED" ? (publicationLabels[request.publicationState] ?? "Approved") : "Rejected";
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
      <p id={titleId}>Replacement or withdrawal</p>
      {proof && <span className={`island-chip has-dot ${proofChip[proof.state].tone}`}>{proofChip[proof.state].label}</span>}
    </div>
    {proof && <p className="maintenance-rail-copy" role="status">{proofMessage(proof)}</p>}
    {item.publicationLinkSubmissionId && <p className="island-note" role="status">Publishing request linked.</p>}
    {onLinkPublicationRequest && <div className="maintenance-field">
      <label className="island-field" htmlFor={pickerId}>
        <span>Find a request from Publishing</span>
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
      {!matchingRequests.length && !directUuid && <p className="maintenance-rail-copy">
        {trimmed ? "No matching requests." : "No requests to link yet."}
      </p>}
      {directUuid && !matchingRequests.some((request) => request.submissionId === directUuid) && (
        <button type="button" className="secondary-button" disabled={busy}
          onClick={() => { onLinkPublicationRequest(directUuid); setQuery(""); }}>Link request</button>
      )}
    </div>}
    {onLinkPublication && applicableVersion && item.publicationLinkVersionId !== applicableVersion && <button type="button" className="secondary-button"
      disabled={busy} onClick={onLinkPublication}>{proof?.outcome === "WITHDRAWN" ? "Use the applied withdrawal" : "Use the published update"}</button>}
    {item.publicationLinkVersionId && <p className="island-note is-success" role="status">Publication linked.</p>}
  </div>;
}

export type CaseDecisionAction = "publication" | "no-change" | "confirm";

export function CaseDecision({ action, item, publicationRequests, busy, onResolve, onConfirmPublication, onLinkPublication, onLinkPublicationRequest }: {
  action: CaseDecisionAction | null;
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
  if (action === null) return null;
  if (action === "publication") return <div className="maintenance-rail-section">
    <PublicationChange item={item} publicationRequests={publicationRequests} busy={busy}
      onLinkPublication={onLinkPublication} onLinkPublicationRequest={onLinkPublicationRequest} />
  </div>;

  const internal = item.hasReporter === false;
  const notesReady = Boolean(rationale.trim() && (internal || explanation.trim()));
  const proof = item.publicationProof;
  const expiredPin = Boolean(item.pinnedVersionExpired || proof?.pinnedExpired);
  const confirming = action === "confirm";
  const linked = Boolean(proof?.state === "applicable" && proof.publishedVersionId && item.publicationReady);
  const canRecord = confirming ? linked && Boolean(onConfirmPublication) : !expiredPin && item.canCloseWithoutChanges !== false;
  const help = confirming && !linked ? "Link the applicable publication, or an approved request that produced it, before recording the outcome."
    : !confirming && expiredPin ? "The original version has expired. Renew it, link an unexpired replacement, or confirm withdrawal."
      : !confirming && item.canCloseWithoutChanges === false ? "The correction must be resolved or withdrawn first."
      : !notesReady ? (internal ? "Add a resolution note." : `Add both notes before recording ${confirming ? "the outcome" : "no change"}.`)
        : "This closes the case.";
  const record = confirming ? onConfirmPublication : onResolve;
  return <section className="maintenance-rail-section" aria-labelledby={headingId}>
    <h3 id={headingId}>{confirming ? (item.correction ? "Confirm fix" : "Confirm resolution") : "Close without changes"}</h3>
    {!internal && <NoteField label="Reporter explanation" placeholder="What the reporter will read" help="Visible to the reporter."
      value={explanation} onChange={setExplanation} maxLength={2000} required />}
    <NoteField label={internal ? "Resolution note" : "Reviewer rationale"} placeholder="Evidence and reasoning for reviewers"
      help="Only reviewers see this." value={rationale} onChange={setRationale} maxLength={2000} required />
    <div className="maintenance-decision-actions">
      <button type="button" className="primary-button" disabled={busy || !notesReady || !canRecord} aria-describedby={helpId}
        onClick={() => record?.(internal ? rationale.trim() : explanation.trim(), rationale.trim())}>{confirming ? "Record published outcome" : "No change needed"}</button>
      <small id={helpId}>{help}</small>
    </div>
  </section>;
}
