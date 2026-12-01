import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { findKnowledgeReaders } from "../shared/api-client";
import { Icon } from "../shared/Icon";
import { KnowledgeDialog } from "./KnowledgeDialog";
import { targetReadersComplete } from "./TargetReadersField";
export function ReviewReadAccessValue({ label, readers, platform, organizationId, listLabel, onApply, disabled = false }) {
    const [open, setOpen] = useState(false);
    if (readers?.mode !== "SELECTED_MEMBERS" || !readers.memberIds.length)
        return _jsx("strong", { children: label });
    return _jsxs(_Fragment, { children: [_jsx("button", { type: "button", className: "review-member-disclosure", "aria-haspopup": "dialog", "aria-expanded": open, disabled: disabled, onClick: () => setOpen(true), children: label }), open && _jsx(ReviewMemberDialog, { memberIds: readers.memberIds, platform: platform, organizationId: organizationId, title: listLabel, onClose: () => setOpen(false), onApply: onApply })] });
}
function ReviewMemberDialog({ memberIds, platform, organizationId, title, onClose, onApply }) {
    const [draftIds, setDraftIds] = useState(memberIds);
    const [lookup, setLookup] = useState({ status: "loading" });
    useEffect(() => {
        let active = true;
        void findKnowledgeReaders(platform, organizationId, "", memberIds).then(members => {
            if (active)
                setLookup({ status: "ready", members });
        }, () => {
            if (active)
                setLookup({ status: "failed" });
        });
        return () => { active = false; };
    }, [memberIds, organizationId, platform]);
    const members = lookup.status === "ready" ? new Map(lookup.members.map(member => [member.id, member])) : null;
    const selection = { mode: "SELECTED_MEMBERS", departmentId: null, memberIds: draftIds };
    const canRemove = draftIds.length > 2;
    // Leave Escape to the native modal instead of also closing the confirmation behind it.
    return _jsx("div", { onKeyDown: event => { if (event.key === "Escape")
            event.stopPropagation(); }, children: _jsxs(KnowledgeDialog, { title: title, subtitle: `${draftIds.length} selected members`, className: "review-member-dialog", compact: true, onClose: onClose, children: [_jsxs("div", { className: "review-member-dialog-body", children: [members ? _jsx("ul", { className: "review-member-tags", "aria-label": title, children: draftIds.map(id => {
                                const member = members.get(id);
                                const name = member?.name ?? "Member unavailable";
                                return _jsxs("li", { className: "review-member-tag", children: [_jsx("span", { tabIndex: member?.email ? 0 : undefined, "data-tooltip": member?.email, children: name }), onApply && _jsx("button", { type: "button", className: "review-member-remove", "aria-label": `Remove ${name}`, disabled: !canRemove, onClick: () => setDraftIds(current => current.length > 2 ? current.filter(memberId => memberId !== id) : current), children: _jsx(Icon, { name: "close", size: 12 }) })] }, id);
                            }) }) : _jsx("p", { className: "review-member-status", role: "status", children: lookup.status === "failed" ? "Couldn’t load members. Close the list and try again." : "Loading members…" }), onApply && members && !canRemove && _jsx("p", { className: "review-member-status", role: "status", children: "Keep at least 2 readers." })] }), onApply && _jsxs("div", { className: "reason-dialog-footer", children: [_jsx("button", { type: "button", className: "secondary-button", onClick: onClose, children: "Cancel" }), _jsx("button", { type: "button", className: "primary-button", disabled: !members || draftIds.length === memberIds.length || !targetReadersComplete(selection), onClick: () => { onApply(selection); onClose(); }, children: "Apply" })] })] }) });
}
