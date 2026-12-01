import { jsx as _jsx } from "react/jsx-runtime";
export function Expand({ id, open, children }) {
    return _jsx("div", { id: id, className: "maintenance-expand", "data-open": open || undefined, inert: !open, children: _jsx("div", { className: "maintenance-expand-inner", children: children }) });
}
