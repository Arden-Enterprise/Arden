import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useId, useState } from "react";
import { Icon } from "../shared/Icon";
export function ChatComposer({ chat, placement, composerRef, basket }) {
    const promptId = useId();
    const [expandedBranchIds, setExpandedBranchIds] = useState(() => new Set());
    const submit = (event) => { event?.preventDefault(); void chat.submit(); };
    const toggleBranch = (entryId) => {
        setExpandedBranchIds((current) => {
            const next = new Set(current);
            if (next.has(entryId))
                next.delete(entryId);
            else
                next.add(entryId);
            return next;
        });
    };
    const expandedBranches = basket
        ? basket.entries.filter((entry) => entry.branchLabel && expandedBranchIds.has(entry.id))
        : [];
    return _jsxs("form", { className: `ask-composer is-${placement}`, onSubmit: submit, children: [basket && basket.documentIds.size > 0 && (_jsxs("div", { className: "ask-context-basket", role: "region", "aria-label": "Scoped context", children: [_jsxs("div", { className: "ask-context-header", children: [_jsxs("span", { className: "ask-context-summary", children: [_jsx(Icon, { name: "layers", size: 12 }), _jsxs("span", { children: ["Scoped to ", basket.documentIds.size, " ", basket.documentIds.size === 1 ? "document" : "documents"] })] }), _jsx("button", { type: "button", className: "ask-context-clear", onClick: basket.clear, children: "Clear scope" })] }), _jsx("div", { className: "ask-context-chips", role: "list", "aria-label": "Pinned context", children: basket.entries.map((entry) => entry.branchLabel ? (() => {
                            const expanded = expandedBranchIds.has(entry.id);
                            const panelId = `${promptId}-branch-${entry.id}`;
                            const countLabel = `${entry.documents.length} ${entry.documents.length === 1 ? "doc" : "docs"}`;
                            return (_jsxs("div", { role: "listitem", className: `ask-context-chip is-branch${expanded ? " is-expanded" : ""}`, children: [_jsxs("button", { type: "button", className: "ask-context-chip-toggle", "aria-expanded": expanded, "aria-controls": panelId, "data-tooltip": `${entry.branchLabel} · ${countLabel}`, onClick: () => toggleBranch(entry.id), children: [_jsx(Icon, { name: "chevron", size: 10 }), _jsx("span", { className: "ask-context-chip-label", children: entry.branchLabel }), _jsxs("span", { className: "ask-context-chip-count", children: ["\u00B7 ", countLabel] })] }), _jsx("button", { type: "button", className: "ask-context-chip-remove", "aria-label": `Remove ${entry.branchLabel}`, "data-tooltip": `Remove ${entry.branchLabel}`, onClick: () => basket.removeEntry(entry.id), children: _jsx(Icon, { name: "close", size: 11 }) })] }, entry.id));
                        })() : entry.documents.map((doc) => (_jsxs("div", { role: "listitem", className: "ask-context-chip", children: [_jsx("span", { className: "ask-context-chip-label", "data-tooltip": `${doc.title} · ${doc.ownerDepartmentName}`, children: doc.title }), _jsx("button", { type: "button", className: "ask-context-chip-remove", "aria-label": `Remove ${doc.title}`, "data-tooltip": `Remove ${doc.title}`, onClick: () => basket.removeDocument(doc.documentId), children: _jsx(Icon, { name: "close", size: 11 }) })] }, `${entry.id}:${doc.documentId}`)))) }), expandedBranches.map((entry) => {
                        const panelId = `${promptId}-branch-${entry.id}`;
                        return (_jsxs("div", { id: panelId, className: "ask-context-branch-list", role: "region", "aria-label": `${entry.branchLabel} documents`, children: [_jsxs("div", { className: "ask-context-branch-head", children: [_jsxs("span", { children: [entry.branchLabel, " \u00B7 ", entry.documents.length, " ", entry.documents.length === 1 ? "doc" : "docs"] }), _jsx("button", { type: "button", className: "ask-context-clear", onClick: () => basket.removeEntry(entry.id), children: "Remove all" })] }), _jsx("ul", { children: entry.documents.map((doc) => (_jsxs("li", { children: [_jsxs("span", { className: "ask-context-branch-doc", "data-tooltip": `${doc.title} · ${doc.ownerDepartmentName}`, children: [_jsx("strong", { children: doc.title }), _jsx("small", { children: doc.ownerDepartmentName })] }), _jsx("button", { type: "button", className: "ask-context-chip-remove", "aria-label": `Remove ${doc.title}`, "data-tooltip": `Remove ${doc.title}`, onClick: () => basket.removeDocument(doc.documentId), children: _jsx(Icon, { name: "close", size: 11 }) })] }, doc.documentId))) })] }, entry.id));
                    })] })), basket?.notice && (_jsxs("div", { className: "ask-context-notice", role: "status", children: [_jsx("span", { children: basket.notice }), _jsx("button", { type: "button", className: "ask-context-chip-remove", "aria-label": "Dismiss notice", "data-tooltip": "Dismiss notice", onClick: basket.dismissNotice, children: _jsx(Icon, { name: "close", size: 11 }) })] })), _jsx("label", { className: "sr-only", htmlFor: promptId, children: "Ask Arden" }), _jsx("textarea", { id: promptId, ref: composerRef, rows: 2, value: chat.draft, onChange: (event) => chat.setDraft(event.target.value), onKeyDown: (event) => {
                    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing)
                        submit();
                }, placeholder: "Ask Arden\u2026" }), _jsx("div", { className: "ask-composer-tools", children: _jsxs("div", { className: "ask-composer-actions", children: [chat.pending ? _jsx("button", { type: "button", className: "island-link-button", onClick: () => { chat.stopWaiting(); composerRef.current?.focus(); }, children: "Stop waiting" })
                            : chat.draft && _jsx("button", { type: "button", className: "island-link-button", onClick: () => { chat.setDraft(""); composerRef.current?.focus(); }, children: "Clear" }), _jsx("button", { type: "submit", className: "ask-send", disabled: !chat.draft.trim() || chat.pending || !chat.canAsk, "aria-label": "Send message", children: _jsx(Icon, { name: "arrow", size: 15 }) })] }) })] });
}
