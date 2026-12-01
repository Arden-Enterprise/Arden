import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useId, useState } from "react";
import { accountPasswordMaximumLength, checkAccountPassword } from "@arden/domain";
export const accountPasswordRequirementMessage = "Password needs at least 8 characters, one uppercase letter, one lowercase letter, and one special character.";
/** Shows the account-creation checks beside the password entry. */
export function NewPasswordField({ label = "Password", placeholder = "Create a secure password", value, onChange, }) {
    const id = useId();
    const [visible, setVisible] = useState(false);
    const hasValue = value.length > 0;
    const checks = checkAccountPassword(value);
    const metCount = Object.values(checks).filter(Boolean).length;
    const requirements = [
        { label: "At least 8 characters", met: checks.minimumLength },
        { label: "At least 1 uppercase letter", met: checks.uppercaseLetter },
        { label: "At least 1 lowercase letter", met: checks.lowercaseLetter },
        { label: "At least 1 special character", met: checks.specialCharacter },
    ];
    return (_jsxs("div", { className: "auth-password-field", children: [_jsx("label", { htmlFor: `${id}-input`, children: label }), _jsx("input", { id: `${id}-input`, type: visible ? "text" : "password", value: value, onChange: (event) => onChange(event.target.value), autoComplete: "new-password", placeholder: placeholder, minLength: 8, maxLength: accountPasswordMaximumLength, "aria-invalid": hasValue && metCount < requirements.length, "aria-describedby": `${id}-requirements`, required: true }), _jsx("button", { type: "button", className: "auth-password-visibility", "aria-label": `${visible ? "Hide" : "Show"} password`, "aria-pressed": visible, onClick: () => setVisible((current) => !current), children: visible ? "Hide" : "Show" }), _jsxs("div", { id: `${id}-requirements`, className: "auth-password-guidance", children: [_jsx("p", { children: "Password requirements" }), _jsx("span", { className: "sr-only", role: "status", "aria-live": "polite", children: hasValue ? `${metCount} of ${requirements.length} password requirements met.` : "No password entered." }), _jsx("ul", { children: requirements.map((requirement) => {
                            const state = !hasValue ? "pending" : requirement.met ? "met" : "unmet";
                            return (_jsxs("li", { className: `is-${state}`, children: [_jsx("span", { className: "auth-password-check-icon", "aria-hidden": "true", children: state === "met" ? "✓" : state === "unmet" ? "×" : "·" }), _jsx("span", { className: "sr-only", children: state === "met" ? "Met: " : state === "unmet" ? "Not met: " : "Pending: " }), _jsx("span", { children: requirement.label })] }, requirement.label));
                        }) })] })] }));
}
