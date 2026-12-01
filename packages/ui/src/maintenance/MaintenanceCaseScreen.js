import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Icon } from "../shared/Icon";
import { CaseJourney } from "./CaseJourney";
import { CaseRail } from "./CaseRail";
import { Findings } from "./Findings";
import { VersionChanges } from "./VersionChanges";
import { MaintenanceStatus } from "./MaintenanceStatus";
function analysisScope(pair) {
    const reported = pair?.reportedLabel ?? "the reported version";
    return pair ? `Next analysis uses ${reported} and ${pair.earlierLabel} to ${pair.laterLabel}.` : "Next analysis uses the reported version.";
}
function BackButton({ onBack }) {
    return _jsxs("button", { type: "button", className: "case-back", onClick: onBack, children: [_jsx("span", { "aria-hidden": "true", children: "\u2190" }), " Back"] });
}
function AnalysisAction({ run, busy, onStart, onCancel }) {
    const active = run?.state === "queued" || run?.state === "running";
    return active
        ? _jsx("button", { type: "button", className: "secondary-button", disabled: busy, onClick: () => onCancel?.(), children: "Cancel analysis" })
        : _jsx("button", { type: "button", className: "secondary-button", disabled: busy, onClick: () => onStart?.(), children: run ? "Retry analysis" : "Start analysis" });
}
export function MaintenanceCaseScreen({ item, loading, error, onBack, comparison = null, versionPair = null, onVersionPair, original = null, onOpenOriginal, onOpenReported, relatedCases = [], reviewers = [], onStartAnalysis, onCancelAnalysis, onOpenCitation, analysis = null, ...rail }) {
    if (loading)
        return _jsxs("div", { className: "case-state", role: "status", "aria-busy": "true", children: [_jsx("span", { className: "case-state-spinner", "aria-hidden": "true" }), "Loading case\u2026"] });
    if (error || !item)
        return _jsxs("div", { className: "case-state", role: "alert", children: [_jsx("h2", { children: "That case is unavailable" }), _jsx("p", { className: "field-error", children: error || "It may have moved, or you may no longer be allowed to open it." }), _jsxs("div", { className: "maintenance-empty-actions", children: [_jsx("button", { type: "button", className: "secondary-button", onClick: onBack, children: "Back" }), _jsx("button", { type: "button", className: "secondary-button", onClick: rail.onRetry, children: "Retry" })] })] });
    if (item.kind === "minimal")
        return _jsxs("div", { className: "case-state case-minimal", children: [_jsx("span", { className: "case-minimal-mark", "aria-hidden": "true", children: _jsx(Icon, { name: "lock", size: 18 }) }), _jsx("h2", { children: "Report status" }), _jsx(MaintenanceStatus, { status: item.reporterStatus }), _jsx("p", { className: "maintenance-id", children: item.caseId }), _jsx("p", { children: "You no longer have access to the document." }), _jsx(BackButton, { onBack: onBack })] });
    const open = item.reporterStatus !== "Resolved";
    const canAnalyze = Boolean(open && item.canDecide && item.analysisAvailable !== false && onStartAnalysis);
    return _jsxs("div", { className: "case-view", children: [_jsxs("article", { className: "case-main", "aria-labelledby": "maintenance-case-title", children: [_jsxs("header", { className: "case-header", children: [_jsx(BackButton, { onBack: onBack }), _jsx("h2", { id: "maintenance-case-title", className: "case-title", children: item.title || "Maintenance case" }), _jsxs("p", { className: "case-meta", children: [versionPair?.reportedLabel && _jsxs("span", { children: ["Reported on ", versionPair.reportedLabel] }), _jsx("span", { className: "maintenance-id", children: item.caseId })] }), _jsx(CaseJourney, { status: item.reporterStatus })] }), item.reporterExplanation && _jsxs("section", { className: "case-outcome", "aria-label": "Outcome", children: [_jsx("span", { className: "case-outcome-mark", "aria-hidden": "true", children: _jsx(Icon, { name: "check", size: 16 }) }), _jsxs("div", { children: [_jsx("p", { className: "case-outcome-title", children: "Outcome" }), _jsx("p", { className: "case-outcome-text", children: item.reporterExplanation })] })] }), item.description && _jsxs("figure", { className: "case-quote", children: [_jsx("blockquote", { children: item.description }), _jsx("figcaption", { children: item.kind === "reporter" ? "Your report" : "Reader report" })] }), _jsx(VersionChanges, { comparison: comparison, original: original, documentTitle: item.title, onOpenOriginal: onOpenOriginal, pair: versionPair, onVersionPair: onVersionPair, onOpenReported: item.kind === "reporter" ? undefined : onOpenReported }), item.kind === "assigned" && _jsx(Findings, { run: analysis, onOpenCitation: onOpenCitation, action: canAnalyze && _jsx(AnalysisAction, { run: analysis, busy: rail.busy, onStart: onStartAnalysis, onCancel: onCancelAnalysis }), scope: canAnalyze ? analysisScope(versionPair) : undefined })] }), _jsx(CaseRail, { item: item, reviewers: reviewers, relatedCases: relatedCases, ...rail })] });
}
