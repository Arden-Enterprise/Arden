import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
export const pageSizeOptions = [10, 20];
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => from + index);
/**
 * Page numbers to show in seven stable slots: the first and last page, the current page and its
 * neighbours, with a gap wherever pages are skipped (1 2 3 4 5 … 167, 1 … 49 50 51 … 167).
 */
export function paginationRange(page, pageCount) {
    if (pageCount <= 7)
        return range(1, Math.max(0, pageCount));
    if (page <= 4)
        return [...range(1, 5), "gap", pageCount];
    if (page >= pageCount - 3)
        return [1, "gap", ...range(pageCount - 4, pageCount)];
    return [1, "gap", page - 1, page, page + 1, "gap", pageCount];
}
export function pageCountFor(total, pageSize) {
    return Math.max(1, Math.ceil(total / pageSize));
}
/** A numbered pager for island tables: page size, position summary and first/previous/next/last navigation. */
export function IslandPagination({ label, noun, page, pageSize, total, onPage, onPageSize }) {
    const pageCount = pageCountFor(total, pageSize);
    const first = total ? (page - 1) * pageSize + 1 : 0;
    const last = Math.min(total, page * pageSize);
    const count = (value) => value.toLocaleString("en-US");
    const go = (target) => { if (target !== page && target >= 1 && target <= pageCount)
        onPage(target); };
    return _jsxs("nav", { className: "island-pagination", "aria-label": `${label} pages`, children: [_jsxs("label", { className: "island-pagination-size", children: ["Show", _jsx("select", { value: pageSize, "aria-label": `${noun[0].toUpperCase()}${noun.slice(1)} per page`, onChange: event => onPageSize(Number(event.target.value)), children: pageSizeOptions.map(option => _jsx("option", { value: option, children: option }, option)) }), "per page"] }), _jsxs("span", { className: "island-pagination-summary", role: "status", children: ["Showing ", count(first), "\u2013", count(last), " of ", count(total), " ", noun] }), pageCount > 1 && _jsxs("div", { className: "island-pagination-pages", children: [_jsx("button", { type: "button", className: "is-edge", "aria-label": "First page", disabled: page === 1, onClick: () => go(1), children: "\u00AB" }), _jsx("button", { type: "button", "aria-label": "Previous page", disabled: page === 1, onClick: () => go(page - 1), children: "\u2039" }), paginationRange(page, pageCount).map((slot, index) => slot === "gap"
                        ? _jsx("span", { className: "island-pagination-gap", "aria-hidden": "true", children: "\u2026" }, `gap-${index}`)
                        : _jsx("button", { type: "button", "aria-label": `Page ${slot}`, "aria-current": slot === page ? "page" : undefined, onClick: () => go(slot), children: slot }, slot)), _jsx("button", { type: "button", "aria-label": "Next page", disabled: page === pageCount, onClick: () => go(page + 1), children: "\u203A" }), _jsx("button", { type: "button", className: "is-edge", "aria-label": "Last page", disabled: page === pageCount, onClick: () => go(pageCount), children: "\u00BB" })] })] });
}
