import { jsx as _jsx } from "react/jsx-runtime";
const tones = {
    Submitted: "tone-info",
    "In Progress": "tone-warning",
    Resolved: "tone-success",
};
/** Status is text plus a tone. Color is not the only signal. */
export function MaintenanceStatus({ status }) {
    return _jsx("span", { className: `island-chip has-dot ${tones[status]}`, children: status });
}
