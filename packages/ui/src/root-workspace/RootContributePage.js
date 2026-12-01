import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useMemo, useState } from "react";
import { ServerKnowledgeFeaturePage } from "../knowledge/ServerKnowledgeFeaturePage";
import { ApiError, createNewKnowledgeDraft, loadOrganizationAdministration } from "../shared/api-client";
import { moveBetweenTabs, useRootUnsavedChanges } from "./rootUnsaved";
/**
 * RW-AC6 and RW-AC11: Root writes a rich-text document or uploads a PDF under a responsible department it chooses,
 * and manages its own drafts, submissions and publications. Both reuse the member contribution screens through
 * Root's forward.
 */
export function RootContributePage({ platform, organization, tab, onTab, onOpenAdministration }) {
    const unsaved = useRootUnsavedChanges();
    const [contextOpen, setContextOpen] = useState(false);
    const [memberCounts, setMemberCounts] = useState(undefined);
    const [mode, setMode] = useState({ kind: "choose" });
    const [title, setTitle] = useState("");
    const [creating, setCreating] = useState(false);
    const [error, setError] = useState(null);
    useEffect(() => {
        let current = true;
        loadOrganizationAdministration(platform, organization.id).then((administration) => {
            if (!current)
                return;
            const counts = {};
            for (const member of administration.members) {
                if (member.status === "ACTIVE" && member.departmentId)
                    counts[member.departmentId] = (counts[member.departmentId] ?? 0) + 1;
            }
            setMemberCounts(counts);
        }).catch(() => { });
        return () => { current = false; };
    }, [platform, organization.id]);
    useEffect(() => { if (tab === "new")
        setMode({ kind: "choose" }); }, [tab]);
    const routeRequest = useMemo(() => {
        const location = tab === "mine" ? { kind: "my-contributions" }
            : mode.kind === "pdf" ? { kind: "create" }
                : mode.kind === "draft" ? { kind: "draft", id: mode.draftId } : null;
        return location ? { location, navigationId: `root-contribute:${tab}:${mode.kind}:${Date.now()}` } : null;
    }, [tab, mode]);
    const write = async (event) => {
        event.preventDefault();
        const trimmed = title.trim();
        if (!trimmed) {
            setError("Enter a title for the document.");
            return;
        }
        setCreating(true);
        setError(null);
        try {
            const draft = await createNewKnowledgeDraft(platform, organization.id, { title: trimmed, body: "" }, crypto.randomUUID());
            setTitle("");
            setMode({ kind: "draft", draftId: draft.id });
        }
        catch (cause) {
            setError(cause instanceof ApiError && cause.message ? cause.message : "Couldn’t create the draft.");
        }
        finally {
            setCreating(false);
        }
    };
    return _jsxs("section", { className: "root-contribute", "aria-label": "Contribute", children: [_jsx("div", { role: "tablist", "aria-label": "Contribute", className: "system-console-report-tabs", onKeyDown: moveBetweenTabs, children: [["new", "New contribution"], ["mine", "My contributions"]].map(([id, label]) => _jsx("button", { type: "button", role: "tab", "aria-selected": tab === id, className: tab === id ? "is-active" : "", onClick: () => onTab(id), children: label }, id)) }), tab === "new" && mode.kind === "choose" ? _jsxs("div", { className: "root-contribute-choices", children: [_jsxs("form", { className: "root-contribute-choice", onSubmit: (event) => void write(event), "aria-label": "Write a document", children: [_jsx("h2", { children: "Write a document" }), _jsx("p", { children: "Start a rich-text draft. You choose its responsible department in the draft details." }), _jsxs("label", { className: "island-field", children: ["Title", _jsx("input", { value: title, maxLength: 160, disabled: creating, onChange: (event) => setTitle(event.target.value) })] }), error && _jsx("p", { role: "alert", className: "system-console-error", children: error }), _jsx("button", { type: "submit", className: "root-primary", disabled: creating, children: creating ? "Creating…" : "Start writing" })] }), _jsxs("div", { className: "root-contribute-choice", children: [_jsx("h2", { children: "Upload a PDF" }), _jsx("p", { children: "Submit an existing PDF for review under a responsible department you choose." }), _jsx("button", { type: "button", className: "root-primary", onClick: () => setMode({ kind: "pdf" }), children: "Upload a PDF" })] })] }) : routeRequest && _jsx(ServerKnowledgeFeaturePage, { platform: platform, organizationId: organization.id, organizationName: organization.name, view: "knowledge", active: true, createdDraftId: null, authorName: "Root", isAdmin: true, embedded: true, routeRequest: routeRequest, chooseResponsibleDepartment: true, departmentMemberCounts: memberCounts, onOpenAdministration: onOpenAdministration, contextOpen: contextOpen, onToggleContext: () => setContextOpen((open) => !open), onDirtyChange: (dirty) => unsaved.setDirty("contribute", dirty) })] });
}
