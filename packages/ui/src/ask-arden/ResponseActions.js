import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useState } from "react";
import { Icon } from "../shared/Icon";
import { ApiError } from "../shared/api-client";
import { copyableAnswer } from "./askArdenModel";
function Thumb({ down }) {
    return _jsx("svg", { width: "16", height: "16", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.65", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", focusable: "false", children: _jsxs("g", { transform: down ? "rotate(180 12 12)" : undefined, children: [_jsx("rect", { x: "2.75", y: "9.5", width: "4.25", height: "11", rx: "1.25" }), _jsx("path", { d: "M7 10.5l4.6-7a1.7 1.7 0 0 1 3.1 1l-.6 4.8h5a2 2 0 0 1 2 2.4l-1.4 7a2 2 0 0 1-2 1.6H7" })] }) });
}
export function ResponseActions({ message, onRate, onOpenSources, sourcesId, sourcesOpen }) {
    const [status, setStatus] = useState("");
    const [copied, setCopied] = useState(false);
    const [saving, setSaving] = useState(false);
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(copyableAnswer(message.body, message.citations ?? []));
            setCopied(true);
            setStatus("Answer copied.");
        }
        catch {
            setCopied(false);
            setStatus("Could not copy the answer.");
        }
    };
    const rate = async (choice) => {
        if (saving || !onRate)
            return;
        const feedback = message.feedback === choice ? null : choice;
        setSaving(true);
        setStatus("");
        try {
            await onRate(feedback);
            setStatus(feedback === null ? "Feedback removed." : "Feedback saved.");
        }
        catch (error) {
            setStatus(error instanceof ApiError && error.code === "PRIVATE_FEEDBACK_UNAVAILABLE"
                ? error.message : "Could not save feedback. Try again.");
        }
        finally {
            setSaving(false);
        }
    };
    return _jsxs("div", { className: "ask-response-actions", role: "group", "aria-label": "Answer actions", children: [_jsx("button", { type: "button", className: "ask-response-action", "aria-label": "Copy answer", "data-tooltip": "Copy answer", onClick: () => void copy(), children: _jsx(Icon, { name: copied ? "check" : "copy", size: 16 }) }), onRate && _jsxs(_Fragment, { children: [_jsx("button", { type: "button", className: "ask-response-action", "aria-label": "Good response", "data-tooltip": message.privateFeedbackToken ? "Good response · Only the rating is recorded" : "Good response", "aria-pressed": message.feedback === "GOOD", "aria-disabled": saving || undefined, onClick: () => void rate("GOOD"), children: _jsx(Thumb, { down: false }) }), _jsx("button", { type: "button", className: "ask-response-action", "aria-label": "Bad response", "data-tooltip": message.privateFeedbackToken ? "Bad response · Only the rating is recorded" : "Bad response", "aria-pressed": message.feedback === "BAD", "aria-disabled": saving || undefined, onClick: () => void rate("BAD"), children: _jsx(Thumb, { down: true }) })] }), onOpenSources && _jsxs("button", { type: "button", className: "ask-response-action ask-response-sources", "aria-expanded": sourcesOpen, "aria-controls": sourcesOpen ? sourcesId : undefined, onClick: (event) => onOpenSources(event.currentTarget), children: [_jsx(Icon, { name: "book-open", size: 16 }), " View sources"] }), _jsx("span", { className: "ask-response-status", role: "status", children: status })] });
}
