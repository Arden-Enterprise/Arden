import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
/**
 * A data table drawn as an island of grid rows. ARIA table roles keep row/cell
 * semantics that CSS grid display would otherwise remove from a native table.
 */
export function IslandTable({ label, columns, minWidth, headers, children, footer, sort, className = "" }) {
    const style = { "--island-columns": columns, "--island-list-min": `${minWidth}px` };
    return _jsxs("section", { className: `island island-list${className ? ` ${className}` : ""}`, style: style, "aria-label": label, children: [_jsxs("div", { className: "island-list-inner", role: "table", "aria-label": label, children: [_jsx("div", { role: "rowgroup", children: _jsx("div", { className: "island-row is-head", role: "row", children: headers.map((header, index) => _jsx("span", { role: "columnheader", "aria-sort": sort ? sort.index === index ? sort.direction : "none" : undefined, children: header }, index)) }) }), _jsx("div", { role: "rowgroup", children: children })] }), footer && _jsx("div", { className: "island-list-footer", children: footer })] });
}
export function IslandRow({ selected = false, children, className = "", onClick }) {
    return _jsx("div", { role: "row", className: `island-row${selected ? " is-selected" : ""}${className ? ` ${className}` : ""}`, onClick: onClick, children: children });
}
export function IslandCell({ children, className = "island-row-cell" }) {
    return _jsx("div", { role: "cell", className: className, children: children });
}
