import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useId } from "react";
import { Icon } from "../shared/Icon";
export const REASON_LIMIT = 1000;
/** A required reason with its character count inside the field and the error below it. */
export function ReasonField({ label, value, placeholder, busy, showMissing, onChange, initialFocus = true }) {
    const id = useId();
    return _jsxs("div", { className: "reason-field", children: [_jsx("label", { htmlFor: `${id}-input`, children: label }), _jsxs("div", { className: showMissing ? "reason-field-box is-invalid" : "reason-field-box", children: [_jsx("textarea", { id: `${id}-input`, rows: 5, maxLength: REASON_LIMIT, value: value, disabled: busy, "data-autofocus": initialFocus || undefined, "aria-required": "true", "aria-invalid": showMissing, "aria-describedby": `${id}-count${showMissing ? ` ${id}-error` : ""}`, placeholder: placeholder, onChange: (event) => onChange(event.target.value) }), _jsxs("small", { id: `${id}-count`, className: "reason-field-count", children: [value.length, " / ", REASON_LIMIT] })] }), showMissing && _jsx("small", { id: `${id}-error`, className: "field-error", role: "alert", children: "Enter a reason." })] });
}
/** The consequence or audience of the decision, stated beside the field. */
export function ReasonNotice({ icon, tone = "default", children }) {
    return _jsxs("div", { className: tone === "danger" ? "reason-notice is-danger" : "reason-notice", children: [_jsx(Icon, { name: icon, size: 16 }), _jsx("div", { children: children })] });
}
