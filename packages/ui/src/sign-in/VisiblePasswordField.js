import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useId, useState } from "react";
import { accountPasswordMaximumLength } from "@arden/domain";
/** Password entry with an explicit visibility control and no account-creation rules. */
export function VisiblePasswordField({ label, value, onChange, autoComplete, placeholder, minLength, maxLength = accountPasswordMaximumLength }) {
    const id = useId();
    const [visible, setVisible] = useState(false);
    return (_jsxs("div", { className: "auth-password-field", children: [_jsx("label", { htmlFor: id, children: label }), _jsx("input", { id: id, type: visible ? "text" : "password", value: value, onChange: (event) => onChange(event.target.value), autoComplete: autoComplete, placeholder: placeholder, minLength: minLength, maxLength: maxLength, required: true }), _jsx("button", { type: "button", className: "auth-password-visibility", "aria-label": `${visible ? "Hide" : "Show"} ${label.toLowerCase()}`, "aria-pressed": visible, onClick: () => setVisible((current) => !current), children: visible ? "Hide" : "Show" })] }));
}
