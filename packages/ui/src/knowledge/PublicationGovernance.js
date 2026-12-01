import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import { ApiError, listClosedPublicationReports, listGovernancePublications, loadGovernanceInspection, listPublicationRenewals, openGovernanceInspection, withdrawPublication } from "../shared/api-client";
import { IslandCell, IslandRow, IslandTable } from "../shared/IslandTable";
import { KnowledgeDialog } from "./KnowledgeDialog";
import { libraryDateLabel } from "./libraryDisplay";
import { ReasonField, ReasonNotice } from "./ReasonField";
import { PdfDocument } from "./PdfDocument";
import { RenewPublicationDialog, renewalStatus } from "./RenewPublicationDialog";
/** Decision 0032: Administration → Documents filters on the effective Valid until. */
export function matchesValidityFilter(state, filter) {
    if (!filter)
        return true;
    if (!state)
        return false;
    const label = renewalStatus({ expirationDate: state.expirationDate, renewalPending: false }).label;
    return filter === "EXPIRED" ? label === "Expired" : label.startsWith("Expires");
}
const ArdenDocumentView = lazy(() => import("./ArdenRichTextEditor").then((module) => ({ default: module.ArdenDocumentView })));
const failure = (cause, fallback) => cause instanceof ApiError ? cause.message : fallback;
export function governanceReadersLabel(mode, departmentId, departmentName) {
    if (mode === "ORGANIZATION")
        return "Everyone in organization";
    if (mode === "DEPARTMENT")
        return departmentName(departmentId);
    return "Selected members";
}
/** One required reason (1-1000 characters) before an action that is recorded with it, in the compact dialog island. */
export function ReasonDialog({ title, subtitle, icon, notice, noticeIcon, label, placeholder, submitLabel, danger = false, onSubmit, onClose }) {
    const [reason, setReason] = useState("");
    const [attempted, setAttempted] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const missing = !reason.trim();
    const submit = async () => {
        setAttempted(true);
        if (missing)
            return;
        setBusy(true);
        setError("");
        try {
            await onSubmit(reason.trim());
        }
        catch (cause) {
            setError(failure(cause, "Couldn’t complete this action."));
            setBusy(false);
        }
    };
    const tone = danger ? "danger" : "default";
    const noticeBlock = _jsx(ReasonNotice, { icon: noticeIcon, tone: tone, children: notice });
    return _jsx(KnowledgeDialog, { title: title, subtitle: subtitle, icon: icon, tone: tone, compact: true, dismissible: !busy, onClose: onClose, children: _jsxs("form", { className: "reason-dialog-form", onSubmit: (event) => { event.preventDefault(); void submit(); }, children: [_jsxs("div", { className: "reason-dialog-body", children: [danger && noticeBlock, _jsx(ReasonField, { label: label, value: reason, placeholder: placeholder, busy: busy, showMissing: attempted && missing, onChange: setReason }), !danger && noticeBlock, error && _jsx("p", { role: "alert", className: "knowledge-live-error", children: error })] }), _jsxs("div", { className: "reason-dialog-footer", children: [_jsx("button", { type: "button", className: "secondary-button", disabled: busy, onClick: onClose, children: "Cancel" }), _jsx("button", { type: "submit", className: danger ? "primary-button governance-danger" : "primary-button", disabled: busy, children: busy ? "Working…" : submitLabel })] })] }) });
}
/** Read-only content of an inspection or a responsible view. It is never a Library or Ask Arden source. */
export function GovernanceContentDialog({ document, heading, onClose }) {
    return _jsx(KnowledgeDialog, { title: document.title, onClose: onClose, children: _jsxs("div", { className: "governance-view", children: [_jsx("div", { className: "governance-view-meta", children: heading }), _jsx("div", { className: "knowledge-version-preview", children: document.mimeType === "application/pdf" && document.pdfBase64
                        ? _jsx(PdfDocument, { base64: document.pdfBase64, title: document.title, showToolbar: false })
                        : _jsx(Suspense, { fallback: _jsx("p", { role: "status", children: "Loading document\u2026" }), children: _jsx(ArdenDocumentView, { body: document.body, instanceKey: `governance:${document.publishedVersionId}` }, `governance:${document.publishedVersionId}`) }) })] }) });
}
function WithdrawPublicationDialog({ target, platform, organizationId, onDone, onClose }) {
    return _jsx(ReasonDialog, { title: "Withdraw publication", subtitle: target.title, icon: "warning", noticeIcon: "warning", danger: true, label: "Reason", submitLabel: "Withdraw", placeholder: "Why must this document stop being used?", notice: _jsx("p", { children: "The document leaves Home, search and Ask Arden. History and downloaded copies remain. The author can see your reason. Republishing requires review." }), onClose: onClose, onSubmit: async (reason) => { await withdrawPublication(platform, organizationId, target.documentId, reason); onDone(); } });
}
// ADR 0028: retained dispositions are read-only and loaded on demand.
export function ClosedPublicationReportsPanel({ platform, organizationId, refreshSignal = 0 }) {
    const heading = useId();
    const content = useId();
    const [expanded, setExpanded] = useState(false);
    const [page, setPage] = useState(null);
    const [loadingMore, setLoadingMore] = useState(false);
    const [error, setError] = useState("");
    const [retry, setRetry] = useState(0);
    const request = useRef(0);
    useEffect(() => {
        if (!expanded)
            return;
        const current = ++request.current;
        setPage(null);
        setError("");
        setLoadingMore(false);
        void listClosedPublicationReports(platform, organizationId).then((result) => {
            if (request.current === current)
                setPage(result);
        }).catch((cause) => {
            if (request.current === current)
                setError(failure(cause, "Couldn’t load closed reports."));
        });
        return () => { request.current += 1; };
    }, [expanded, organizationId, platform, refreshSignal, retry]);
    async function loadMore() {
        if (!page?.nextCursor || loadingMore)
            return;
        const current = ++request.current;
        setLoadingMore(true);
        setError("");
        try {
            const result = await listClosedPublicationReports(platform, organizationId, page.nextCursor);
            if (request.current !== current)
                return;
            // An empty continuation can mean the current viewer lost access to the records.
            if (!result.items.length) {
                setPage(null);
                setRetry((value) => value + 1);
                return;
            }
            setPage({ items: [...page.items, ...result.items], nextCursor: result.nextCursor });
        }
        catch (cause) {
            if (request.current !== current)
                return;
            if (cause instanceof ApiError && [401, 403, 404].includes(cause.status))
                setPage(null);
            setError(failure(cause, "Couldn’t load more closed reports."));
        }
        finally {
            if (request.current === current)
                setLoadingMore(false);
        }
    }
    return _jsxs("section", { className: "island governance-reports", "aria-labelledby": heading, children: [_jsxs("div", { className: "governance-section-head", children: [_jsx("h2", { id: heading, children: "Reported problems" }), _jsx("button", { type: "button", className: "secondary-button", "aria-expanded": expanded, "aria-controls": content, onClick: () => {
                            if (expanded) {
                                request.current += 1;
                                setPage(null);
                                setError("");
                                setLoadingMore(false);
                            }
                            setExpanded(!expanded);
                        }, children: "Closed" })] }), _jsx("div", { id: content, hidden: !expanded, children: expanded && _jsxs(_Fragment, { children: [error && _jsx("p", { role: "alert", className: "knowledge-live-error", children: error }), page === null && (error
                            ? _jsx("button", { type: "button", className: "secondary-button", onClick: () => setRetry((value) => value + 1), children: "Retry" })
                            : _jsx("p", { role: "status", className: "island-meta", children: "Loading closed reports\u2026" })), page?.items.length === 0 && _jsx("p", { className: "island-meta", children: "No closed reports." }), page && page.items.length > 0 && _jsx("ul", { className: "governance-report-list", children: page.items.map((report) => _jsxs("li", { className: "governance-report", children: [_jsxs("div", { className: "governance-report-copy", children: [_jsx("strong", { children: report.title }), _jsx("p", { children: report.message }), _jsxs("small", { children: [report.reporterName, " \u00B7 ", libraryDateLabel(report.createdAt), !report.stillCurrent && " · A newer version is published"] })] }), report.resolution && _jsx("span", { className: "island-chip has-dot tone-strong", children: report.resolution === "DISMISSED" ? "Dismissed" : "Withdrawn" })] }, report.id)) }), page?.nextCursor && _jsx("button", { type: "button", className: "secondary-button", disabled: loadingMore, onClick: () => void loadMore(), children: loadingMore ? "Loading…" : "Load more closed reports" })] }) })] });
}
/** Decision 0023: Administration → Documents. Metadata only until the Admin opens an audited inspection. */
export function GovernanceDocumentsPanel({ platform, organizationId, departmentName, requestedInspection, onInspectionRequestHandled }) {
    const [items, setItems] = useState(null);
    const [error, setError] = useState("");
    const [message, setMessage] = useState("");
    const [query, setQuery] = useState("");
    const [inspectTarget, setInspectTarget] = useState(null);
    const [inspection, setInspection] = useState(null);
    const [withdrawing, setWithdrawing] = useState(null);
    const [refresh, setRefresh] = useState(0);
    const [validity, setValidity] = useState(() => new Map());
    const [validityFilter, setValidityFilter] = useState("");
    const [renewing, setRenewing] = useState(null);
    useEffect(() => {
        let present = true;
        setError("");
        listGovernancePublications(platform, organizationId).then((loaded) => { if (present)
            setItems(loaded); })
            .catch((cause) => { if (present) {
            setItems([]);
            setError(failure(cause, "Couldn’t load documents."));
        } });
        listPublicationRenewals(platform, organizationId)
            .then((loaded) => { if (present)
            setValidity(new Map(loaded.map((item) => [item.documentId, item]))); })
            .catch(() => { if (present)
            setValidity(new Map()); });
        return () => { present = false; };
    }, [platform, organizationId, refresh]);
    useEffect(() => {
        if (!requestedInspection || items === null)
            return;
        const item = items.find((candidate) => candidate.documentId === requestedInspection.documentId);
        setInspectTarget({
            documentId: requestedInspection.documentId,
            title: item?.title ?? requestedInspection.title,
        });
        onInspectionRequestHandled?.();
    }, [items, requestedInspection, onInspectionRequestHandled]);
    const shown = (items ?? []).filter((item) => item.title.toLowerCase().includes(query.trim().toLowerCase())
        && matchesValidityFilter(validity.get(item.documentId), validityFilter));
    const reload = () => setRefresh((value) => value + 1);
    return _jsxs("div", { className: "admin-tabpanel governance-documents", children: [_jsx("p", { className: "island-note", children: "You see what is published and who it is shared with, not its content. Opening a document you can\u2019t read requires a reason, is recorded, and lasts until 15 minutes of inactivity or 2 hours." }), error && _jsx("p", { role: "alert", className: "knowledge-live-error", children: error }), message && _jsx("p", { role: "status", className: "island-meta", children: message }), _jsx(ClosedPublicationReportsPanel, { platform: platform, organizationId: organizationId, refreshSignal: refresh }, organizationId), _jsxs("label", { className: "island-field governance-search", children: ["Search documents", _jsx("input", { type: "search", value: query, onChange: (event) => setQuery(event.target.value), placeholder: "Title" })] }), _jsxs("label", { className: "island-field governance-search", children: ["Validity", _jsxs("select", { value: validityFilter, onChange: (event) => setValidityFilter(event.target.value), children: [_jsx("option", { value: "", children: "All documents" }), _jsx("option", { value: "EXPIRING", children: "Expiring soon" }), _jsx("option", { value: "EXPIRED", children: "Expired" })] })] }), items === null ? _jsx("div", { className: "island island-empty", role: "status", children: "Loading documents\u2026" })
                : shown.length ? _jsx(IslandTable, { label: "Published documents", minWidth: 760, columns: "minmax(220px, 2fr) minmax(120px, 1fr) minmax(150px, 1.1fr) 80px 110px minmax(130px, auto) minmax(190px, auto)", headers: ["DOCUMENT", "DEPARTMENT", "SHARED WITH", "VERSION", "PUBLISHED", "STATUS", _jsx("span", { className: "sr-only", children: "Actions" })], children: shown.map((item) => {
                        const state = validity.get(item.documentId);
                        const status = state ? renewalStatus(state) : null;
                        return _jsxs(IslandRow, { children: [_jsxs(IslandCell, { className: "island-row-cell is-name", children: [_jsx("strong", { children: item.title }), item.openReports > 0 && _jsxs("span", { className: "island-chip is-danger", children: [item.openReports, " reported"] })] }), _jsx(IslandCell, { className: "island-row-cell", children: departmentName(item.responsibleDepartmentId) }), _jsx(IslandCell, { className: "island-row-cell", children: governanceReadersLabel(item.readerMode, item.readerDepartmentId, departmentName) }), _jsx(IslandCell, { className: "island-row-cell", children: item.versionLabel ?? (item.snapshotVersionNo ? `v${item.snapshotVersionNo}` : "—") }), _jsx(IslandCell, { className: "island-row-cell", children: libraryDateLabel(item.publishedAt) }), _jsx(IslandCell, { className: "island-row-cell", children: status ? _jsx("span", { className: `island-chip has-dot ${status.tone === "is-danger" ? "tone-danger"
                                            : status.tone === "is-attention" ? "tone-warning" : status.tone === "is-info" ? "tone-info" : ""}`, children: status.label }) : "—" }), _jsxs(IslandCell, { className: "island-row-cell governance-row-actions", children: [state?.canRenew && _jsx("button", { type: "button", className: "secondary-button", onClick: () => setRenewing(state), children: "Renew" }), item.readable ? _jsx("span", { className: "island-meta", children: "Readable from Home" })
                                            : _jsx("button", { type: "button", className: "secondary-button", onClick: () => setInspectTarget({ documentId: item.documentId, title: item.title }), children: "Inspect" }), _jsx("button", { type: "button", className: "secondary-button governance-danger-text", onClick: () => setWithdrawing({ documentId: item.documentId, title: item.title }), children: "Withdraw" })] })] }, item.documentId);
                    }) }) : _jsx("div", { className: "island island-empty", children: _jsx("h3", { children: items.length ? "No matching documents" : "No published documents" }) }), inspectTarget && _jsx(ReasonDialog, { title: "Inspect document", subtitle: inspectTarget.title, icon: "shield", noticeIcon: "shield", label: "Reason", submitLabel: "Open", placeholder: "Why do you need to open this document?", notice: _jsx("p", { children: "Your reason is recorded. Inspection opens this document here only." }), onClose: () => setInspectTarget(null), onSubmit: async (reason) => {
                    const id = await openGovernanceInspection(platform, organizationId, inspectTarget.documentId, reason);
                    setInspection(await loadGovernanceInspection(platform, organizationId, id));
                    setInspectTarget(null);
                } }), inspection && _jsx(GovernanceContentDialog, { document: inspection, onClose: () => setInspection(null), heading: _jsxs("dl", { className: "island-kv", children: [_jsx("dt", { children: "Reason" }), _jsx("dd", { children: inspection.reason }), _jsx("dt", { children: "Shared with" }), _jsx("dd", { children: inspection.readers.names?.length
                                ? inspection.readers.names.join(", ")
                                : governanceReadersLabel(inspection.readers.mode, inspection.readers.departmentId, departmentName) }), _jsx("dt", { children: "Open until" }), _jsxs("dd", { children: [new Date(inspection.expiresAt).toLocaleTimeString(), " if idle"] })] }) }), withdrawing && _jsx(WithdrawPublicationDialog, { target: withdrawing, platform: platform, organizationId: organizationId, onClose: () => setWithdrawing(null), onDone: () => { setWithdrawing(null); setMessage("Publication withdrawn"); reload(); } }), renewing && _jsx(RenewPublicationDialog, { target: renewing, platform: platform, organizationId: organizationId, departmentName: departmentName, onClose: () => setRenewing(null), onSent: () => { setRenewing(null); setMessage("Renewal sent for review"); reload(); } })] });
}
