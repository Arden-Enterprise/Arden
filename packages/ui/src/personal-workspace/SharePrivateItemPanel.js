import { Fragment as _Fragment, jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "../shared/Icon";
/**
 * Decision 0034 (spec F03-SHR): one Share button for a private item. The panel names the consequence of each
 * choice before the member picks one: sharing with people is unreviewed and view only, contributing makes a copy
 * that becomes official only after review. Shown inside the status island like the contribution form.
 */
export function SharePrivateItemPanel({ title, people, contribute, initialStep = "choices", onClose }) {
    const [step, setStep] = useState(initialStep);
    const heading = useRef(null);
    const titleId = useId();
    useEffect(() => {
        const opener = document.activeElement;
        return () => { if (opener instanceof HTMLElement && opener.isConnected)
            opener.focus(); };
    }, []);
    useEffect(() => { if (step === "choices")
        heading.current?.focus(); }, [step]);
    const back = () => setStep("choices");
    if (step === "people" && people && !people.unavailableReason)
        return _jsx(_Fragment, { children: people.render(back, setStep) });
    if (step === "contribute" && !contribute.unavailableReason)
        return _jsx(_Fragment, { children: contribute.render(back, setStep) });
    return _jsxs("div", { className: "contribute-island share-island", role: "dialog", "aria-labelledby": titleId, onKeyDown: (event) => { if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
        } }, children: [_jsxs("div", { children: [_jsx("h2", { id: titleId, ref: heading, tabIndex: -1, children: "Share" }), _jsx("p", { className: "island-meta share-island-title", children: title })] }), _jsxs("ul", { className: "share-choices", children: [people && _jsx(ShareChoiceButton, { icon: "people", label: "Share with people", choice: people, onSelect: () => setStep("people"), consequence: "View only \u00B7 Not reviewed" }), _jsx(ShareChoiceButton, { icon: "layers", label: "Contribute to a department or the organization", choice: contribute, onSelect: () => setStep("contribute"), consequence: "Creates a separate draft for review" })] }), _jsx("div", { className: "dialog-actions", children: _jsx("button", { type: "button", className: "secondary-button", onClick: onClose, children: "Close" }) })] });
}
function ShareChoiceButton({ icon, label, consequence, choice, onSelect }) {
    const reasonId = useId();
    const unavailable = Boolean(choice.unavailableReason);
    return _jsx("li", { children: _jsxs("button", { type: "button", className: "share-choice", disabled: unavailable, onClick: onSelect, "aria-describedby": unavailable ? reasonId : undefined, children: [_jsx("span", { className: "share-choice-icon", "aria-hidden": "true", children: _jsx(Icon, { name: icon, size: 16 }) }), _jsxs("span", { className: "share-choice-copy", children: [_jsx("strong", { children: label }), _jsx("span", { children: consequence }), unavailable && _jsx("span", { id: reasonId, className: "share-choice-reason", children: choice.unavailableReason })] }), _jsx("span", { className: "share-choice-arrow", "aria-hidden": "true", children: _jsx(Icon, { name: "chevron", size: 14 }) })] }) });
}
