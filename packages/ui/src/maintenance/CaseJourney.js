import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Icon } from "../shared/Icon";
const steps = ["Submitted", "In Progress", "Resolved"];
export function CaseJourney({ status }) {
    const current = steps.indexOf(status);
    const resolved = status === "Resolved";
    return _jsx("ol", { className: `case-journey${resolved ? " is-resolved" : ""}`, "aria-label": `Status: ${status}`, style: { "--journey-progress": current / (steps.length - 1) }, children: steps.map((step, index) => _jsxs("li", { "data-state": index < current || resolved ? "done" : index === current ? "current" : "next", "aria-current": index === current ? "step" : undefined, children: [_jsx("span", { className: "case-journey-node", "aria-hidden": "true", children: resolved && index === current && _jsx(Icon, { name: "check", size: 10 }) }), _jsx("span", { className: "case-journey-label", children: step })] }, step)) });
}
