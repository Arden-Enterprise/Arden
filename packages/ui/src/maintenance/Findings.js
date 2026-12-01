import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Icon } from "../shared/Icon";
const runChip = {
    queued: { label: "Queued", tone: "tone-info" },
    running: { label: "Running", tone: "tone-accent" },
    succeeded: { label: "Ready", tone: "tone-success" },
    failed: { label: "Failed", tone: "tone-danger" },
    cancelled: { label: "Cancelled", tone: "tone-strong" },
};
function runMessage(run) {
    if (!run)
        return "No analysis has been started.";
    if (run.state === "queued")
        return "Waiting for the analysis to start.";
    if (run.state === "running")
        return "Comparing the selected versions.";
    if (run.state === "cancelled")
        return "The run was cancelled. Earlier findings were not kept.";
    if (run.state === "failed")
        return "Analysis failed. You can continue manually.";
    return run.findings.length ? null : "No findings for these versions.";
}
export function Findings({ run, onOpenCitation, action, scope }) {
    const active = run?.state === "queued" || run?.state === "running";
    const message = runMessage(run);
    return _jsxs("section", { className: "maintenance-card maintenance-findings", "aria-labelledby": "findings-title", "aria-busy": active || undefined, children: [_jsxs("header", { className: "maintenance-card-header", children: [_jsx("h3", { id: "findings-title", children: "Findings" }), run && _jsx("span", { className: `island-chip has-dot ${runChip[run.state].tone}`, children: runChip[run.state].label }), action && _jsx("div", { className: "maintenance-card-actions", children: action })] }), active && _jsx("div", { className: "maintenance-progress", "aria-hidden": "true", children: _jsx("span", {}) }), _jsx("div", { role: "status", children: message && _jsx("p", { className: "maintenance-card-note", children: message }) }), run?.state === "succeeded" && run.findings.length > 0 && _jsx("ul", { className: "maintenance-findings-list", children: run.findings.map((item, index) => _jsxs("li", { children: [_jsx("p", { children: item.summary }), onOpenCitation && _jsxs("button", { type: "button", className: "maintenance-cite", onClick: () => onOpenCitation(item.versionId), children: [_jsx(Icon, { name: "document", size: 12 }), "Open citation"] })] }, `${item.versionId}-${index}`)) }), scope && _jsx("p", { className: "maintenance-card-foot", children: scope })] });
}
