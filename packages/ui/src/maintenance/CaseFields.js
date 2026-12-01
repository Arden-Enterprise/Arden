import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useId } from "react";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isFullId = (value) => uuidPattern.test(value.trim());
export function NoteField({ label, help, placeholder, value, onChange, maxLength, required = false }) {
    const fieldId = useId();
    const helpId = useId();
    return _jsxs("div", { className: "maintenance-field", children: [_jsxs("label", { className: "island-field", htmlFor: fieldId, children: [_jsx("span", { children: label }), _jsx("textarea", { id: fieldId, value: value, placeholder: placeholder, maxLength: maxLength, required: required, "aria-required": required || undefined, "aria-describedby": help ? helpId : undefined, onChange: (event) => onChange(event.target.value) })] }), help && _jsx("small", { id: helpId, children: help })] });
}
export function IdField({ label, help, value, onChange, actionLabel, busy, onAction }) {
    const fieldId = useId();
    const helpId = useId();
    const valid = isFullId(value);
    const invalid = value.trim() !== "" && !valid;
    return _jsxs("div", { className: "maintenance-field maintenance-id-field", children: [_jsxs("label", { className: "island-field", htmlFor: fieldId, children: [_jsx("span", { children: label }), _jsx("input", { id: fieldId, value: value, placeholder: "00000000-0000-0000-0000-000000000000", spellCheck: false, autoComplete: "off", "aria-invalid": invalid || undefined, "aria-describedby": helpId, onChange: (event) => onChange(event.target.value) })] }), _jsx("small", { id: helpId, className: invalid ? "is-error" : undefined, children: invalid ? "Enter the full 36-character ID." : help }), _jsx("button", { type: "button", className: "secondary-button", disabled: busy || !valid, onClick: () => onAction(value.trim()), children: actionLabel })] });
}
