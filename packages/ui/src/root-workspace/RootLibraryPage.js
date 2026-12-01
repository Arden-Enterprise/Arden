import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { DocumentRegister, readersLabel } from "../knowledge/KnowledgeLibraryBrowse";
import { RenewPublicationDialog } from "../knowledge/RenewPublicationDialog";
import { listPublicationRenewals, listPublishedKnowledge, loadKnowledgeOptions } from "../shared/api-client";
import { RootDocumentReader } from "./RootDocumentReader";
function isTyping(target) {
    return target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
}
/** RW-AC3: every current publication of the organization, with the B4 notice before Root opens one. */
export function RootLibraryPage({ platform, organization }) {
    const [items, setItems] = useState(null);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [department, setDepartment] = useState("");
    const [readers, setReaders] = useState("");
    const [query, setQuery] = useState("");
    const [selectedId, setSelectedId] = useState(null);
    const [openId, setOpenId] = useState(null);
    const [renewals, setRenewals] = useState([]);
    const [renewing, setRenewing] = useState(null);
    const [renewalsAttempt, setRenewalsAttempt] = useState(0);
    const [renewalsFailed, setRenewalsFailed] = useState(false);
    const [status, setStatus] = useState("");
    const [directory, setDirectory] = useState(new Map());
    const search = useRef(null);
    useEffect(() => {
        let current = true;
        setFailed(false);
        // No reader scope: Root reads every current publication (decision 0041).
        listPublishedKnowledge(platform, organization.id)
            .then((result) => { if (current)
            setItems(result); })
            .catch(() => { if (current) {
            setItems(null);
            setFailed(true);
        } });
        return () => { current = false; };
    }, [platform, organization.id, attempt]);
    // RW-AC10: expired publications leave the published list; their renewal state still names them.
    useEffect(() => {
        let current = true;
        setRenewalsFailed(false);
        listPublicationRenewals(platform, organization.id)
            .then((result) => { if (current)
            setRenewals(result); })
            .catch(() => { if (current)
            setRenewalsFailed(true); });
        return () => { current = false; };
    }, [platform, organization.id, renewalsAttempt]);
    // Department names come from the organization's directory (Root sees every active department), not from publications.
    useEffect(() => {
        let current = true;
        loadKnowledgeOptions(platform, organization.id)
            .then((options) => { if (current)
            setDirectory(new Map(options.departments.map((item) => [item.id, item.name]))); })
            .catch(() => { });
        return () => { current = false; };
    }, [platform, organization.id]);
    useEffect(() => {
        const onKeyDown = (event) => {
            if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target))
                return;
            event.preventDefault();
            search.current?.focus();
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, []);
    const departments = useMemo(() => {
        const counts = new Map();
        for (const item of items ?? []) {
            const entry = counts.get(item.responsibleDepartmentId)
                ?? { name: item.responsibleDepartmentName?.trim() || "Unknown department", count: 0 };
            entry.count += 1;
            counts.set(item.responsibleDepartmentId, entry);
        }
        return [...counts.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name));
    }, [items]);
    const visible = useMemo(() => {
        const needle = query.trim().toLowerCase();
        return (items ?? []).filter((item) => (!department || item.responsibleDepartmentId === department)
            && (!readers || item.targetReaders?.mode === readers)
            && (!needle || [item.title, item.authorName, item.responsibleDepartmentName]
                .some((value) => value?.toLowerCase().includes(needle))));
    }, [items, department, readers, query]);
    const selected = visible.find((item) => item.id === selectedId) ?? null;
    const today = new Date().toLocaleDateString("en-CA");
    const departmentNames = new Map([...departments.map(([id, entry]) => [id, entry.name]), ...directory]);
    const departmentName = (id) => (id && departmentNames.get(id)) || "Unknown department";
    const needle = query.trim().toLowerCase();
    // RW-AC3: department, search and status filters apply to expired publications as well.
    const expired = renewals.filter((item) => item.expirationDate !== null && item.expirationDate < today
        && (!department || item.responsibleDepartmentId === department)
        && (!needle || [item.title, item.authorName, departmentName(item.responsibleDepartmentId)]
            .some((value) => value?.toLowerCase().includes(needle))));
    if (failed)
        return _jsxs("div", { role: "alert", className: "system-console-error", children: ["Couldn\u2019t load the Library.", _jsx("button", { type: "button", className: "system-console-link", onClick: () => setAttempt((value) => value + 1), children: "Try again" })] });
    if (!items)
        return _jsx("p", { role: "status", className: "system-console-loading", children: "Loading the Library\u2026" });
    if (openId)
        return _jsx(RootDocumentReader, { platform: platform, organization: organization, publicationId: openId, onBack: () => { setSelectedId(openId); setOpenId(null); } });
    return _jsxs("section", { className: "root-library", "aria-label": "Library", children: [_jsxs("p", { className: "root-lead", children: ["All ", items.length, " current publications in ", organization.name, ". Browsing the list is audited; authors are not notified."] }), _jsxs("div", { className: "root-library-tools", children: [_jsx("input", { ref: search, type: "search", "aria-label": "Search the Library", placeholder: "Search titles, departments, authors\u2026", value: query, onChange: (event) => setQuery(event.target.value) }), _jsxs("label", { children: ["Status", _jsxs("select", { value: status, onChange: (event) => setStatus(event.target.value), children: [_jsx("option", { value: "", children: "Current and expired" }), _jsx("option", { value: "CURRENT", children: "Current" }), _jsx("option", { value: "EXPIRED", children: "Expired" })] })] }), _jsxs("label", { children: ["Readers", _jsxs("select", { value: readers, onChange: (event) => setReaders(event.target.value), children: [_jsx("option", { value: "", children: "Any readers" }), _jsx("option", { value: "ORGANIZATION", children: "Whole organization" }), _jsx("option", { value: "DEPARTMENT", children: "Department readers" }), _jsx("option", { value: "SELECTED_MEMBERS", children: "Selected readers" })] })] })] }), _jsxs("div", { className: "root-filter-chips", "aria-label": "Filter by department", children: [_jsxs("button", { type: "button", "aria-pressed": department === "", className: department === "" ? "is-active" : "", onClick: () => setDepartment(""), children: ["All departments ", _jsx("span", { children: items.length })] }), departments.map(([id, entry]) => _jsxs("button", { type: "button", "aria-pressed": department === id, className: department === id ? "is-active" : "", onClick: () => setDepartment(id), children: [entry.name, " ", _jsx("span", { children: entry.count })] }, id))] }), status === "EXPIRED" ? null : items.length === 0 ? _jsxs("p", { className: "system-console-empty", children: ["No current publications in ", organization.name, " yet."] })
                : _jsxs("div", { className: `root-library-split${selected ? " has-island" : ""}`, children: [visible.length === 0 ? _jsx("p", { className: "system-console-empty", children: "No publications match these filters." })
                            : _jsx(DocumentRegister, { items: visible, onOpen: setSelectedId, showReaders: true, label: "Library", resetKey: `${department}|${readers}|${query}` }), selected && _jsx(DocumentIsland, { item: selected, onOpen: () => setOpenId(selected.id) })] }), renewalsFailed && status !== "CURRENT" && _jsxs("p", { role: "alert", className: "system-console-error", children: ["Couldn\u2019t load expired publications, so the Library may be incomplete.", _jsx("button", { type: "button", className: "system-console-link", onClick: () => setRenewalsAttempt((value) => value + 1), children: "Try again" })] }), status !== "CURRENT" && expired.length > 0 && _jsxs("section", { className: "root-expired", "aria-label": "Expired publications", children: [_jsx("h2", { children: "Expired publications" }), _jsx("ul", { children: expired.map((item) => _jsx(ExpiredRow, { item: item, department: departmentName(item.responsibleDepartmentId), onRenew: () => setRenewing(item) }, item.documentId)) })] }), renewing && _jsx(RenewPublicationDialog, { target: renewing, platform: platform, organizationId: organization.id, departmentName: departmentName, onClose: () => setRenewing(null), onSent: () => { setRenewing(null); setRenewalsAttempt((value) => value + 1); } })] });
}
function expiredLabel(date) {
    const parsed = new Date(`${date}T00:00:00`);
    return Number.isNaN(parsed.getTime()) ? `Expired ${date}`
        : `Expired ${new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "numeric" }).format(parsed)}`;
}
function ExpiredRow({ item, department, onRenew }) {
    const titleId = useId();
    return _jsxs("li", { "aria-labelledby": titleId, className: "root-expired-row", children: [_jsx("strong", { id: titleId, children: item.title }), _jsx("span", { children: department }), _jsx("span", { className: "root-status-tag tone-danger", children: expiredLabel(item.expirationDate) }), item.renewalPending ? _jsx("span", { className: "root-expired-note", children: "Renewal waiting for review." })
                : item.canRenew ? _jsx("button", { type: "button", className: "system-console-link", onClick: onRenew, children: "Request renewal" })
                    : !item.isAuthor && _jsx("span", { className: "root-expired-note", children: "An IAM admin with Document governance renews this." })] });
}
function DocumentIsland({ item, onOpen }) {
    const mode = item.targetReaders?.mode;
    const author = item.authorName?.trim() || "The author";
    return _jsxs("aside", { className: "root-document-island", "aria-label": item.title, children: [_jsx("p", { className: "root-eyebrow", children: item.responsibleDepartmentName ?? "Unknown department" }), _jsx("h2", { children: item.title }), _jsxs("dl", { className: "root-facts", children: [_jsxs("div", { children: [_jsx("dt", { children: "Author" }), _jsx("dd", { children: item.authorName || "—" })] }), _jsxs("div", { children: [_jsx("dt", { children: "Readers" }), _jsx("dd", { children: readersLabel(mode) })] }), _jsxs("div", { children: [_jsx("dt", { children: "Root access" }), _jsx("dd", { children: mode === "ORGANIZATION" ? "Everyone in the organization can read it."
                                    : "Outside the chosen readers. Root reads every publication." })] })] }), _jsxs("p", { className: "root-notice-info", children: [_jsxs("strong", { children: [author, " will be told you opened this."] }), " Opening the full text, or an earlier version, sends another author one notice per document per UTC day, and the open is audited. Your own documents send no notice."] }), _jsx("button", { type: "button", className: "root-primary", onClick: onOpen, children: "Open document" })] });
}
