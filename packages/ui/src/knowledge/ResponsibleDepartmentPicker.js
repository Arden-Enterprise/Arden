import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useId } from "react";
/**
 * Decision 0041: Root has no department, so a Root draft names its responsible department explicitly (RW-AC6).
 * Without any department the organization cannot take a document yet (G5).
 */
export function ResponsibleDepartmentPicker({ departments, value, memberCounts, onChange, onOpenAdministration, disabled = false }) {
    const hintId = useId();
    if (departments.length === 0)
        return _jsxs("div", { className: "responsible-department is-empty", children: [_jsx("p", { children: "This organization has no departments yet. A document needs a responsible department." }), _jsx("button", { type: "button", className: "secondary-button", onClick: onOpenAdministration, children: "Go to Administration" })] });
    const count = (id) => {
        const members = memberCounts?.[id];
        return members === undefined ? "" : ` · ${members} ${members === 1 ? "member" : "members"}`;
    };
    return _jsxs("div", { className: "responsible-department", children: [_jsxs("label", { className: "island-field", children: ["Responsible department *", _jsxs("select", { value: value ?? "", disabled: disabled, "aria-describedby": hintId, onChange: (event) => { if (event.target.value)
                            onChange(event.target.value); }, children: [_jsx("option", { value: "", children: "Choose a department" }), departments.map((department) => _jsxs("option", { value: department.id, children: [department.name, count(department.id)] }, department.id))] })] }), _jsx("p", { id: hintId, className: "island-field-hint", children: "Root has no department of its own. The department you choose owns this document, and its reviewers decide it." }), _jsx("p", { className: "responsible-department-notice", children: "You can\u2019t approve your own submission. A reviewer with a matching grant decides it." })] });
}
