import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { KnowledgeDocumentDetail } from "../knowledge/KnowledgeDocumentDetail";
import { validityStatus } from "@arden/domain";
import { readersLabel } from "../knowledge/KnowledgeLibraryBrowse";
import { PdfReader } from "../knowledge/PdfReader";
import { ApiError, listPublishedVersions, loadPublishedKnowledge, type PublishedKnowledge,
  type PublishedVersionChoice, type RootOrganization } from "../shared/api-client";
import type { Platform } from "../shared/types";

const ArdenDocumentView = lazy(() => import("../knowledge/ArdenRichTextEditor")
  .then((module) => ({ default: module.ArdenDocumentView })));

type Props = { platform: Platform; organization: RootOrganization; publicationId: string; onBack: () => void };
type LoadState = { kind: "loading" } | { kind: "ready"; document: PublishedKnowledge } | { kind: "failed"; message: string };

function failureMessage(cause: unknown): string {
  // RW-AC4: without the Root view record (B4) Core returns 5xx and shows nothing; say so plainly.
  if (cause instanceof ApiError && cause.status === 410 && cause.message) return cause.message;
  if (cause instanceof ApiError && cause.status === 404) return "This document is no longer available.";
  return "Couldn’t open the document.";
}

function validity(item: PublishedKnowledge): { status: "EFFECTIVE" | "EXPIRING" | "EXPIRED"; expiresInDays?: number } {
  const { status, daysLeft } = validityStatus(item.management, new Date().toLocaleDateString("en-CA"));
  if (status === "Expiring soon") return { status: "EXPIRING", expiresInDays: daysLeft ?? 0 };
  return { status: status === "Current" ? "EFFECTIVE" : "EXPIRED" };
}

/** RW-AC4: Root opens a publication, and its earlier versions view only, through the forwarded detail route. */
export function RootDocumentReader({ platform, organization, publicationId, onBack }: Props) {
  const [versionId, setVersionId] = useState(publicationId);
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [versions, setVersions] = useState<PublishedVersionChoice[]>([]);
  const [versionsFailed, setVersionsFailed] = useState(false);
  const [versionsAttempt, setVersionsAttempt] = useState(0);
  const request = useRef(0);
  const draftId = state.kind === "ready" ? state.document.draftId : null;

  useEffect(() => {
    const ticket = ++request.current;
    setState((previous) => previous.kind === "ready" ? previous : { kind: "loading" });
    loadPublishedKnowledge(platform, organization.id, versionId)
      .then((document) => { if (ticket === request.current) setState({ kind: "ready", document }); })
      .catch((cause) => { if (ticket === request.current) setState({ kind: "failed", message: failureMessage(cause) }); });
  }, [platform, organization.id, versionId]);

  useEffect(() => {
    if (!draftId) return;
    let current = true;
    setVersionsFailed(false);
    listPublishedVersions(platform, organization.id, draftId)
      .then((result) => { if (current) setVersions(result.items); })
      .catch(() => { if (current) setVersionsFailed(true); });
    return () => { current = false; };
  }, [platform, organization.id, draftId, versionsAttempt]);

  if (state.kind === "loading") return <p role="status" className="system-console-loading">Opening the document…</p>;
  if (state.kind === "failed") return <div className="root-reader-failed">
    <button type="button" className="system-console-link" onClick={onBack}>← Library</button>
    <p role="alert" className="system-console-error">{state.message}</p>
  </div>;

  const document = state.document;
  return <div className="root-reader">
    <p className="root-notice-info">Root opened this document, so its author is told once per document per UTC day
      (never for your own documents). Earlier versions are view only.</p>
    <KnowledgeDocumentDetail
      key={document.id}
      backLabel="Library"
      onBack={onBack}
      onVersionChange={setVersionId}
      versionError={versionsFailed}
      onRetryVersions={() => setVersionsAttempt((value) => value + 1)}
      metadata={{
        title: document.title,
        ownerDepartment: document.responsibleDepartmentName?.trim() || "Unknown department",
        summary: document.management?.summary ?? document.summary ?? "",
        type: document.management?.type ?? undefined,
        publishedDate: document.publishedAt,
        expirationDate: document.management?.expirationDate ?? undefined,
        readers: readersLabel(document.targetReaders?.mode),
        showProvenance: true,
        originalAuthorDisplayName: document.originalAuthorDisplayName !== undefined
          ? document.originalAuthorDisplayName
          : (document.authorName ?? null),
        contributors: document.contributors,
        activeEditor: document.activeEditor,
        earlier: document.earlier,
        currentPublishedVersionId: document.currentPublishedVersionId,
        activeVersionId: document.id,
        versions: versions.length ? versions.map((version) => ({ id: version.publishedVersionId, label: version.label || "",
          publishedAt: version.publishedAt, authorDisplayName: version.authorDisplayName,
          ...(version.publishedVersionId === document.id && !document.earlier
            ? validity(document) : { status: version.current ? "PUBLISHED" as const : "EARLIER" as const }) }))
          : [{ id: document.id, label: document.management?.version || document.versionLabel || "",
            publishedAt: document.publishedAt, authorDisplayName: document.authorName ?? null,
            ...(document.earlier ? { status: "EARLIER" as const } : validity(document)) }],
      }}
      content={document.mimeType === "application/pdf" && document.pdfBase64
        ? <PdfReader base64={document.pdfBase64} title={document.title} focus={null} />
        : <Suspense fallback={<div className="arden-document-loading" role="status">Loading document…</div>}>
          <ArdenDocumentView key={`root:${document.id}:${document.contentHash}`} body={document.body ?? ""}
            instanceKey={`root:${document.id}:${document.contentHash}`} /></Suspense>}
    />
  </div>;
}
