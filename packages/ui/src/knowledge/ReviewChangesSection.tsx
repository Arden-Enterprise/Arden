import { lazy, Suspense, useEffect, useState } from "react";
import { loadReviewChanges, type ReviewChanges, type ReviewOriginal } from "../shared/api-client";
import type { Platform } from "../shared/types";
import { VersionChanges } from "../maintenance/VersionChanges";
import { PdfReader } from "./PdfReader";
import { KnowledgeLoading } from "./KnowledgeLoading";

const ArdenDocumentView = lazy(() => import("./ArdenRichTextEditor").then(module => ({ default: module.ArdenDocumentView })));

function Original({ original, label, title }: { original: Partial<ReviewOriginal>; label: string; title: string }) {
  return <article className="review-change-original" aria-label={`${label} original`}>
    <h3>{label}</h3>
    {original.mimeType === "application/pdf" && original.pdfBase64
      ? <PdfReader base64={original.pdfBase64} title={`${title} — ${label}`} />
      : original.body ? <Suspense fallback={<KnowledgeLoading label="Loading original…" />}><ArdenDocumentView body={original.body} instanceKey={`${label}:${title}`} /></Suspense>
      : <p>This original has no readable text.</p>}
  </article>;
}

export function ReviewChangesContent({ changes, title }: { changes: ReviewChanges; title: string }) {
  if (changes.status === "FIRST_PUBLICATION") return <p className="island-note" role="status">First publication. There is no earlier published version to compare.</p>;
  if (changes.status === "NOT_RECORDED") return <p className="island-note" role="status">Comparison not available. No earlier version was recorded for this submission.</p>;
  // The discriminant has two literal values on the legacy branch, so explicitly narrow content states.
  if (changes.status !== "AVAILABLE" && changes.status !== "UNAVAILABLE") return null;
  return <>
    {changes.status === "AVAILABLE" ? <VersionChanges comparison={{ unavailable: false, rows: changes.rows }} />
      : <p className="island-note is-warning" role="status">Comparison not available. {changes.reason === "TOO_LARGE"
        ? "These versions are too large to compare." : "Comparable text is unavailable."} Review both originals; this does not mean there are no changes.</p>}
    {changes.proposed && <div className="review-change-originals">
      <Original original={changes.base} label={`Earlier version · ${changes.base.label || "Not recorded"}`} title={title} />
      <Original original={changes.proposed} label="Submitted version" title={title} />
    </div>}
  </>;
}

export function ReviewChangesSection({ platform, organizationId, submissionId, title }: {
  platform: Platform; organizationId: string; submissionId: string; title: string;
}) {
  const [result, setResult] = useState<ReviewChanges | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let present = true;
    setResult(null); setError(false);
    void loadReviewChanges(platform, organizationId, submissionId).then(value => { if (present) setResult(value); },
      () => { if (present) setError(true); });
    return () => { present = false; };
  }, [platform, organizationId, submissionId, attempt]);
  return <section className="review-changes-section" aria-label="Changes">
    {error ? <div role="alert"><p>Couldn’t load changes. Comparison is unavailable.</p>
      <button type="button" className="secondary-button" onClick={() => setAttempt(value => value + 1)}>Try again</button></div>
      : result ? <div className="knowledge-flow-enter"><ReviewChangesContent changes={result} title={title} /></div>
        : <KnowledgeLoading label="Loading changes…" className="knowledge-loading-surface" />}
  </section>;
}
