import { useId, useRef, useState } from "react";
import type { DiscussionAnchor, MaintenanceCase } from "./maintenance-client";
import type { Platform } from "../shared/types";
import { CaseActivity, type CaseActivityView, type DiscussionRequest } from "./CaseActivity";
import { Icon } from "../shared/Icon";
import { CaseJourney } from "./CaseJourney";
import { CaseRail, type CaseRailProps } from "./CaseRail";
import { Findings } from "./Findings";
import { VersionChanges, type MaintenanceOriginalView, type VersionOriginalOpener, type VersionRow } from "./VersionChanges";
export type { MaintenanceOriginalView };
import { MaintenanceStatus } from "./MaintenanceStatus";
import type { VersionPair } from "./version-pair";

type AnalysisRun = { state: "queued" | "running" | "succeeded" | "failed" | "cancelled"; findings: Array<{ versionId: string; summary: string; quote?: string }> };

export type MaintenanceCaseScreenProps = Omit<CaseRailProps, "item" | "reviewers" | "relatedCases"> & {
  item: MaintenanceCase | null;
  platform?: Platform;
  organizationId?: string;
  onOpenDiscussionAnchor?: (anchor: DiscussionAnchor) => void;
  onDiscussionStale?: () => void;
  loading: boolean;
  error: string;
  onBack: () => void;
  comparison?: { unavailable: true; reason?: "NO_TEXT" | "TOO_LARGE" } | { unavailable: false; rows: VersionRow[] } | null;
  versionPair?: VersionPair | null;
  onVersionPair?: (action: "previous" | "next" | "current") => void;
  original?: MaintenanceOriginalView;
  onOpenOriginal?: VersionOriginalOpener;
  onOpenReported?: () => void;
  onOpenResolvedVersion?: (publishedVersionId: string) => void;
  relatedCases?: CaseRailProps["relatedCases"];
  reviewers?: CaseRailProps["reviewers"];
  onStartAnalysis?: () => void;
  onCancelAnalysis?: () => void;
  onOpenCitation?: (versionId: string, quote?: string) => void;
  analysis?: AnalysisRun | null;
};

function analysisScope(pair: VersionPair | null) {
  const reported = pair?.reportedLabel ?? "the reported version";
  return pair ? `Next analysis uses ${reported} and ${pair.earlierLabel} to ${pair.laterLabel}.` : "Next analysis uses the reported version.";
}

function BackButton({ onBack }: { onBack: () => void }) {
  return <button type="button" className="case-back" onClick={onBack}><span aria-hidden="true">←</span> Back</button>;
}

function AnalysisAction({ run, busy, onStart, onCancel }: { run: AnalysisRun | null; busy: boolean; onStart?: () => void; onCancel?: () => void }) {
  const active = run?.state === "queued" || run?.state === "running";
  return active
    ? <button type="button" className="secondary-button" disabled={busy} onClick={() => onCancel?.()}>Cancel analysis</button>
    : <button type="button" className="secondary-button" disabled={busy} onClick={() => onStart?.()}>{run ? "Retry analysis" : "Start analysis"}</button>;
}

export function MaintenanceCaseScreen({ item, platform, organizationId, onOpenDiscussionAnchor, onDiscussionStale, loading, error, onBack, comparison = null, versionPair = null, onVersionPair, original = null,
  onOpenOriginal, onOpenReported, onOpenResolvedVersion, relatedCases = [], reviewers = [], onStartAnalysis, onCancelAnalysis, onOpenCitation, analysis = null, ...rail }: MaintenanceCaseScreenProps) {
  const [discussionRequest, setDiscussionRequest] = useState<DiscussionRequest | null>(null);
  const [activityView, setActivityView] = useState<CaseActivityView>("discussion");
  const [previewAnchor, setPreviewAnchor] = useState<DiscussionAnchor>();
  const [handoffAnchor, setHandoffAnchor] = useState<DiscussionAnchor>();
  const activityRef = useRef<HTMLElement>(null);
  const activityId = useId();
  if (loading) return <div className="case-state" role="status" aria-busy="true"><span className="case-state-spinner" aria-hidden="true" />Loading case…</div>;
  if (error || !item) return <div className="case-state" role="alert">
    <h2>That case is unavailable</h2>
    <p className="field-error">{error || "It may have moved, or you may no longer be allowed to open it."}</p>
    <div className="maintenance-empty-actions">
      <button type="button" className="secondary-button" onClick={onBack}>Back</button>
      <button type="button" className="secondary-button" onClick={rail.onRetry}>Retry</button>
    </div>
  </div>;
  if (item.kind === "minimal") return <div className="case-state case-minimal">
    <span className="case-minimal-mark" aria-hidden="true"><Icon name="lock" size={18} /></span>
    <h2>Report status</h2>
    <MaintenanceStatus status={item.reporterStatus} />
    <p className="maintenance-id">{item.caseId}</p>
    <p>You no longer have access to the document.</p>
    <BackButton onBack={onBack} />
  </div>;
  const open = item.reporterStatus !== "Resolved";
  const canAnalyze = Boolean(open && item.canDecide && item.analysisAvailable !== false && onStartAnalysis);
  const hasReporterChat = item.kind === "reporter" || item.hasReporter === true;
  const activity = item.activityAvailable && platform && organizationId ? <CaseActivity
    key={`${organizationId}:${item.caseId}:${item.kind}:${Boolean(item.discussionAvailable)}`} item={item} platform={platform} organizationId={organizationId}
    request={discussionRequest} selected={activityView} onSelect={setActivityView} sectionRef={activityRef} sectionId={activityId}
    onOpenAnchor={onOpenDiscussionAnchor ? (anchor) => {
      setHandoffAnchor(anchor.page ? anchor : undefined);
      onOpenDiscussionAnchor(anchor);
    } : undefined} onPreviewAnchor={setPreviewAnchor} onStale={onDiscussionStale} /> : undefined;
  const canAnnotate = Boolean(activity && item.discussionAvailable && item.canDecide && open);
  const resolutionVersion = item.resolution?.version;
  const outcomeLabel = item.resolution?.outcome === "UPDATED"
    ? (resolutionVersion ? `Updated in v${resolutionVersion.label}` : "Updated")
    : item.resolution?.outcome === "WITHDRAWN" ? "Publication withdrawn"
      : item.resolution?.outcome === "NO_CHANGE_NEEDED" ? "No change needed" : "Outcome";
  return <div className="case-view" data-discussion={Boolean(activity && item.discussionAvailable)}>
    <article className="case-main" aria-labelledby="maintenance-case-title">
      <header className="case-header">
        <BackButton onBack={onBack} />
        <h2 id="maintenance-case-title" className="case-title">{item.title || "Maintenance case"}</h2>
        <p className="case-meta">
          {versionPair?.reportedLabel && <span>Reported on {versionPair.reportedLabel}</span>}
          <span className="maintenance-id">{item.caseId}</span>
        </p>
        <CaseJourney status={item.reporterStatus} />
      </header>
      {item.pinnedVersionExpired && open && <p className="island-note is-warning" role="status">
        <Icon name="warning" size={14} />Original version expired. Renew the document, link an unexpired replacement, or confirm withdrawal to resolve this case.
      </p>}
      {(item.reporterExplanation || item.resolution) && <section className="case-outcome" aria-label="Outcome">
        <span className="case-outcome-mark" aria-hidden="true"><Icon name="check" size={16} /></span>
        <div>
          <p className="case-outcome-title">{outcomeLabel}</p>
          {item.reporterExplanation && <p className="case-outcome-text">{item.reporterExplanation}</p>}
          {resolutionVersion && onOpenResolvedVersion && <button type="button" className="island-link-button"
            onClick={() => onOpenResolvedVersion(resolutionVersion.publishedVersionId)}>Open corrected version</button>}
          {activity && item.reviewerRationale && item.reviewerRationale !== item.reporterExplanation && <details className="maintenance-decision-rationale">
            <summary>Reviewer rationale</summary>
            <p>{item.reviewerRationale}</p>
          </details>}
        </div>
      </section>}
      {item.description && <figure className="case-quote">
        <blockquote>{item.description}</blockquote>
        {(item.anchorPage !== null && item.anchorPage !== undefined || item.anchorPassage) && <p className="case-anchor">
          {item.anchorPage !== null && item.anchorPage !== undefined && <span>Page {item.anchorPage}</span>}
          {item.anchorPage !== null && item.anchorPage !== undefined && item.anchorPassage && <span> · </span>}
          {item.anchorPassage && <span>“{item.anchorPassage}”</span>}
        </p>}
        <figcaption>{item.kind === "reporter" ? "Your report" : item.hasReporter === false ? "Maintenance review" : "Reader report"}</figcaption>
      </figure>}
      <VersionChanges comparison={comparison} original={original} documentTitle={item.title}
        onOpenOriginal={onOpenOriginal && ((which, quote) => {
          setPreviewAnchor(undefined);
          onOpenOriginal(which, quote);
        })} pair={versionPair} onVersionPair={onVersionPair}
        onOpenReported={item.kind === "reporter" ? undefined : onOpenReported} pinnedVersionId={item.publishedVersionId}
        previewAnchor={previewAnchor} activityId={activity && item.discussionAvailable ? activityId : undefined}
        activityLabel={hasReporterChat ? "View discussion" : "View review notes"}
        onShowActivity={() => {
          setActivityView("discussion");
          const section = activityRef.current;
          section?.scrollIntoView?.({ block: "nearest" });
          section?.focus({ preventScroll: true });
        }}
        onComment={canAnnotate ? (anchor) => {
          setHandoffAnchor(anchor.page ? anchor : undefined);
          setDiscussionRequest({ audience: "REVIEWER", anchor });
        } : undefined} />
      {item.kind === "assigned" && <Findings run={analysis} onOpenCitation={onOpenCitation}
        action={canAnalyze && <AnalysisAction run={analysis} busy={rail.busy} onStart={onStartAnalysis} onCancel={onCancelAnalysis} />}
        scope={canAnalyze ? analysisScope(versionPair) : undefined} />}
    </article>
    <CaseRail item={item} reviewers={reviewers} relatedCases={relatedCases} {...rail} activity={activity} handoffAnchor={handoffAnchor}
      onAsk={activity ? undefined : rail.onAsk} />
  </div>;
}
