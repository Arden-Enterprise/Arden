import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { KnowledgeDocumentDetail } from "../knowledge/KnowledgeDocumentDetail";
import { validityStatus } from "@arden/domain";
import { readersLabel } from "../knowledge/KnowledgeLibraryBrowse";
import { PdfReader } from "../knowledge/PdfReader";
import { ApiError, listPublishedVersions, loadPublishedKnowledge } from "../shared/api-client";
const ArdenDocumentView = lazy(() => import("../knowledge/ArdenRichTextEditor")
    .then((module) => ({ default: module.ArdenDocumentView })));
function failureMessage(cause) {
    // RW-AC4: without the Root view record (B4) Core returns 5xx and shows nothing; say so plainly.
    if (cause instanceof ApiError && cause.status === 410 && cause.message)
        return cause.message;
    if (cause instanceof ApiError && cause.status === 404)
        return "This document is no longer available.";
    return "Couldn’t open the document.";
}
function validity(item) {
    const { status, daysLeft } = validityStatus(item.management, new Date().toLocaleDateString("en-CA"));
    if (status === "Expiring soon")
        return { status: "EXPIRING", expiresInDays: daysLeft ?? 0 };
    return { status: status === "Current" ? "EFFECTIVE" : "EXPIRED" };
}
/** RW-AC4: Root opens a publication, and its earlier versions view only, through the forwarded detail route. */
export function RootDocumentReader({ platform, organization, publicationId, onBack }) {
    const [versionId, setVersionId] = useState(publicationId);
    const [state, setState] = useState({ kind: "loading" });
    const [versions, setVersions] = useState([]);
    const [versionsFailed, setVersionsFailed] = useState(false);
    const [versionsAttempt, setVersionsAttempt] = useState(0);
    const request = useRef(0);
    const draftId = state.kind === "ready" ? state.document.draftId : null;
    useEffect(() => {
        const ticket = ++request.current;
        setState((previous) => previous.kind === "ready" ? previous : { kind: "loading" });
        loadPublishedKnowledge(platform, organization.id, versionId)
            .then((document) => { if (ticket === request.current)
            setState({ kind: "ready", document }); })
            .catch((cause) => { if (ticket === request.current)
            setState({ kind: "failed", message: failureMessage(cause) }); });
    }, [platform, organization.id, versionId]);
    useEffect(() => {
        if (!draftId)
            return;
        let current = true;
        setVersionsFailed(false);
        listPublishedVersions(platform, organization.id, draftId)
            .then((result) => { if (current)
            setVersions(result.items); })
            .catch(() => { if (current)
            setVersionsFailed(true); });
        return () => { current = false; };
    }, [platform, organization.id, draftId, versionsAttempt]);
    if (state.kind === "loading")
        return _jsx("p", { role: "status", className: "system-console-loading", children: "Opening the document\u2026" });
    if (state.kind === "failed")
        return _jsxs("div", { className: "root-reader-failed", children: [_jsx("button", { type: "button", className: "system-console-link", onClick: onBack, children: "\u2190 Library" }), _jsx("p", { role: "alert", className: "system-console-error", children: state.message })] });
    const document = state.document;
    return _jsxs("div", { className: "root-reader", children: [_jsx("p", { className: "root-notice-info", children: "Root opened this document, so its author is told once per document per UTC day (never for your own documents). Earlier versions are view only." }), _jsx(KnowledgeDocumentDetail, { backLabel: "Library", onBack: onBack, onVersionChange: setVersionId, versionError: versionsFailed, onRetryVersions: () => setVersionsAttempt((value) => value + 1), metadata: {
                    title: document.title,
                    ownerDepartment: document.responsibleDepartmentName?.trim() || "Unknown department",
                    summary: document.summary ?? "",
                    type: document.management?.type ?? undefined,
                    publishedDate: document.publishedAt,
                    expirationDate: document.management?.expirationDate ?? undefined,
                    readers: readersLabel(document.targetReaders?.mode),
                    earlier: document.earlier,
                    currentPublishedVersionId: document.currentPublishedVersionId,
                    activeVersionId: document.id,
                    versions: versions.length ? versions.map((version) => ({ id: version.publishedVersionId, label: version.label || "",
                        publishedAt: version.publishedAt, ...(version.publishedVersionId === document.id && !document.earlier
                            ? validity(document) : { status: version.current ? "PUBLISHED" : "EARLIER" }) }))
                        : [{ id: document.id, label: document.management?.version || document.versionLabel || "",
                                publishedAt: document.publishedAt, ...(document.earlier ? { status: "EARLIER" } : validity(document)) }],
                }, content: document.mimeType === "application/pdf" && document.pdfBase64
                    ? _jsx(PdfReader, { base64: document.pdfBase64, title: document.title, focus: null })
                    : _jsx(Suspense, { fallback: _jsx("div", { className: "arden-document-loading", role: "status", children: "Loading document\u2026" }), children: _jsx(ArdenDocumentView, { body: document.body ?? "", instanceKey: `root:${document.id}:${document.contentHash}` }, `root:${document.id}:${document.contentHash}`) }) }, document.id)] });
}
