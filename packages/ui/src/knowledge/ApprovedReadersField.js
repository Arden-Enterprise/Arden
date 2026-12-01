import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useId, useRef, useState } from "react";
import { targetReadersLabel } from "./KnowledgeMetadataFields";
import { TargetReadersField, targetReadersComplete } from "./TargetReadersField";
/**
 * T2.1/T2.2: a reviewer approves the proposed readers as they are, or keeps fewer of them. Narrowing only:
 * Everyone → one department or selected members; a department → selected members of that department;
 * selected members → a subset of at least two. `null` means "as proposed". The server re-checks every rule.
 */
export function ApprovedReadersField({ review, value, departments, departmentName, busy, platform, organizationId, editing, onEditing, onChange }) {
    const pickerId = useId();
    const editButton = useRef(null);
    const applyButton = useRef(null);
    const editor = useRef(null);
    const [draft, setDraft] = useState(null);
    const proposed = review.proposedTargetReaders;
    if (review.requestType === "WITHDRAWAL")
        return null;
    const label = reviewReadAccessLabel(review, value ?? proposed, departmentName);
    if (!proposed)
        return _jsxs("section", { className: "review-approved-readers", "aria-label": "Read access", children: [_jsx("h3", { className: "review-section-label", children: "Read access" }), _jsx("p", { className: "review-read-access-value", children: label })] });
    const names = proposedMemberNames(review);
    const proposedLabel = reviewReadAccessLabel(review, proposed, departmentName);
    const canLimit = proposed.mode !== "SELECTED_MEMBERS" || proposed.memberIds.length > 2;
    const narrowStart = () => proposed.mode === "SELECTED_MEMBERS"
        ? { mode: "SELECTED_MEMBERS", departmentId: null, memberIds: [...proposed.memberIds] }
        : proposed.mode === "DEPARTMENT" ? { mode: "SELECTED_MEMBERS", departmentId: null, memberIds: [] }
            : { mode: "DEPARTMENT", departmentId: null, memberIds: [] };
    function openEditor() {
        setDraft(value ?? narrowStart());
        onEditing(true);
        requestAnimationFrame(() => editor.current?.querySelector("input, select, button")?.focus());
    }
    function closeEditor() {
        onEditing(false);
        requestAnimationFrame(() => editButton.current?.focus());
    }
    function applyDraft() {
        const sameMembers = draft?.mode === "SELECTED_MEMBERS" && proposed?.mode === "SELECTED_MEMBERS"
            && draft.memberIds.length === proposed.memberIds.length;
        onChange(sameMembers ? null : draft);
        closeEditor();
    }
    return _jsxs("section", { className: "review-approved-readers", "aria-label": "Read access", children: [_jsx("h3", { className: "review-section-label", children: "Read access" }), _jsxs("div", { className: "review-read-access-summary", children: [_jsx("p", { className: "review-read-access-value", children: label }), canLimit && !editing && _jsx("button", { ref: editButton, type: "button", className: "secondary-button review-access-action", disabled: busy, "aria-expanded": false, "aria-controls": pickerId, onClick: openEditor, children: "Edit" })] }), canLimit && _jsxs("fieldset", { ref: editor, id: pickerId, className: "review-read-access-editor", hidden: !editing, disabled: busy, onKeyDown: event => {
                    if (event.key === "Escape" && !busy) {
                        event.stopPropagation();
                        closeEditor();
                    }
                }, children: [_jsx("legend", { className: "sr-only", children: "Edit read access" }), editing && _jsxs(_Fragment, { children: [draft && proposed.mode === "SELECTED_MEMBERS" && _jsxs(_Fragment, { children: [_jsx("ul", { className: "review-approved-members", "aria-label": "Approved readers", children: proposed.memberIds.map(id => _jsx("li", { children: _jsxs("label", { children: [_jsx("input", { type: "checkbox", checked: draft.memberIds.includes(id), onChange: event => setDraft({ ...draft, memberIds: event.target.checked
                                                                ? proposed.memberIds.filter(member => member === id || draft.memberIds.includes(member))
                                                                : draft.memberIds.filter(member => member !== id) }) }), _jsx("span", { children: names.get(id) ?? "Member unavailable" })] }) }, id)) }), _jsx("small", { role: "status", children: draft.memberIds.length < 2 ? "Keep at least 2 readers."
                                            : `${draft.memberIds.length} of ${proposed.memberIds.length} kept` })] }), draft && proposed.mode !== "SELECTED_MEMBERS" && _jsx(TargetReadersField, { readers: draft, departments: departments, busy: busy, platform: platform, organizationId: organizationId, onReaders: setDraft, modes: proposed.mode === "DEPARTMENT" ? ["SELECTED_MEMBERS"] : ["DEPARTMENT", "SELECTED_MEMBERS"], legend: proposed.mode === "DEPARTMENT" ? `Members of ${proposedLabel}` : "Narrow to", memberReviewId: proposed.mode === "DEPARTMENT" ? review.id : undefined }), draft === null && _jsxs("p", { className: "review-read-access-value", role: "status", children: ["Proposed readers \u00B7 ", proposedLabel] }), _jsxs("div", { className: "review-access-edit-actions", children: [value && draft && _jsx("button", { type: "button", className: "secondary-button review-access-action review-access-reset", "aria-label": "Reset to proposed readers", onClick: () => {
                                            setDraft(null);
                                            requestAnimationFrame(() => applyButton.current?.focus());
                                        }, children: "Reset" }), _jsx("button", { type: "button", className: "secondary-button review-access-action", onClick: closeEditor, children: "Cancel" }), _jsx("button", { ref: applyButton, type: "button", className: "primary-button review-access-action", onClick: applyDraft, disabled: draft !== null && !targetReadersComplete(draft), children: "Apply" })] })] })] })] });
}
function proposedMemberNames(review) {
    return new Map((review.proposedReaders?.members ?? []).map(member => [member.membershipId, member.displayName]));
}
export function reviewReadAccessLabel(review, readers, departmentName) {
    if (!readers)
        return review.requestType === "RENEWAL" ? "Existing readers" : "Unavailable";
    if (readers.mode === "DEPARTMENT" && review.proposedReaders?.department?.id === readers.departmentId) {
        return review.proposedReaders.department.name;
    }
    if (readers.mode === "SELECTED_MEMBERS" && readers.memberIds.length <= 3) {
        const names = proposedMemberNames(review);
        const selected = readers.memberIds.map(id => names.get(id));
        if (selected.length > 0 && selected.every(Boolean))
            return selected.join(", ");
    }
    return targetReadersLabel(readers, departmentName);
}
