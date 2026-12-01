import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { lazy, Suspense, useEffect, useState } from "react";
import { loadReviewChanges } from "../shared/api-client";
import { VersionChanges } from "../maintenance/VersionChanges";
import { PdfReader } from "./PdfReader";
const ArdenDocumentView = lazy(() => import("./ArdenRichTextEditor").then(module => ({ default: module.ArdenDocumentView })));
function Original({ original, label, title }) {
    return _jsxs("article", { className: "review-change-original", "aria-label": `${label} original`, children: [_jsx("h3", { children: label }), original.mimeType === "application/pdf" && original.pdfBase64
                ? _jsx(PdfReader, { base64: original.pdfBase64, title: `${title} — ${label}` })
                : original.body ? _jsx(Suspense, { fallback: _jsx("p", { role: "status", children: "Loading original\u2026" }), children: _jsx(ArdenDocumentView, { body: original.body, instanceKey: `${label}:${title}` }) })
                    : _jsx("p", { children: "This original has no readable text." })] });
}
export function ReviewChangesContent({ changes, title }) {
    if (changes.status === "FIRST_PUBLICATION")
        return _jsx("p", { className: "island-note", role: "status", children: "First publication. There is no earlier published version to compare." });
    if (changes.status === "NOT_RECORDED")
        return _jsx("p", { className: "island-note", role: "status", children: "Comparison not available. No earlier version was recorded for this submission." });
    // The discriminant has two literal values on the legacy branch, so explicitly narrow content states.
    if (changes.status !== "AVAILABLE" && changes.status !== "UNAVAILABLE")
        return null;
    return _jsxs(_Fragment, { children: [changes.status === "AVAILABLE" ? _jsx(VersionChanges, { comparison: { unavailable: false, rows: changes.rows } })
                : _jsxs("p", { className: "island-note is-warning", role: "status", children: ["Comparison not available. ", changes.reason === "TOO_LARGE"
                            ? "These versions are too large to compare." : "Comparable text is unavailable.", " Review both originals; this does not mean there are no changes."] }), changes.proposed && _jsxs("div", { className: "review-change-originals", children: [_jsx(Original, { original: changes.base, label: `Earlier version · ${changes.base.label || "Not recorded"}`, title: title }), _jsx(Original, { original: changes.proposed, label: "Submitted version", title: title })] })] });
}
export function ReviewChangesSection({ platform, organizationId, submissionId, title }) {
    const [result, setResult] = useState(null);
    const [error, setError] = useState(false);
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        let present = true;
        setResult(null);
        setError(false);
        void loadReviewChanges(platform, organizationId, submissionId).then(value => { if (present)
            setResult(value); }, () => { if (present)
            setError(true); });
        return () => { present = false; };
    }, [platform, organizationId, submissionId, attempt]);
    return _jsx("section", { className: "review-changes-section", "aria-label": "Changes", children: error ? _jsxs("div", { role: "alert", children: [_jsx("p", { children: "Couldn\u2019t load changes. Comparison is unavailable." }), _jsx("button", { type: "button", className: "secondary-button", onClick: () => setAttempt(value => value + 1), children: "Try again" })] })
            : result ? _jsx(ReviewChangesContent, { changes: result, title: title }) : _jsx("p", { role: "status", children: "Loading changes\u2026" }) });
}
