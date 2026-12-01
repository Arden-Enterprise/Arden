import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../shared/api-client";
import { listSharedWithMe, loadSharedItem, loadSharedPdf } from "../shared/direct-share-api";
import { Icon } from "../shared/Icon";
import { PrivatePdfView } from "../personal-workspace/PrivatePdfView";
const shortDate = (value) => new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const failure = (cause, fallback) => cause instanceof ApiError && cause.status === 404
    ? "You no longer have access to this item." : cause instanceof Error && cause.message ? cause.message : fallback;
/**
 * Decision 0034 (spec F03-SHR): items colleagues shared with this member directly. They are listed apart from
 * approved publications and always labelled as not reviewed. Nothing shows while there are none.
 */
export function DirectSharesSection({ platform, organizationId, refreshKey, onOpen }) {
    const [items, setItems] = useState(null);
    const [error, setError] = useState("");
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        let present = true;
        setError("");
        void listSharedWithMe(platform, organizationId).then((loaded) => { if (present)
            setItems(loaded); })
            .catch((cause) => { if (present)
            setError(failure(cause, "Items shared with you couldn’t be loaded.")); });
        return () => { present = false; };
    }, [platform, organizationId, refreshKey, attempt]);
    if (error)
        return _jsxs("p", { className: "admin-feedback is-error", role: "alert", children: [error, " ", _jsx("button", { type: "button", className: "pn-link-button", onClick: () => setAttempt((value) => value + 1), children: "Try again" })] });
    if (!items?.length)
        return null;
    return _jsxs("section", { className: "direct-shares", "aria-labelledby": "direct-shares-title", children: [_jsx("div", { className: "direct-shares-heading", children: _jsx("h2", { id: "direct-shares-title", children: "Shared directly \u2014 not reviewed" }) }), _jsx("ul", { className: "direct-share-list", children: items.map((item) => _jsx("li", { children: _jsxs("button", { type: "button", className: "direct-share-row", onClick: () => onOpen(item.id), children: [_jsx(Icon, { name: item.kind === "pdf" ? "pdf" : "document", size: 16 }), _jsxs("span", { className: "direct-share-copy", children: [_jsx("strong", { children: item.title }), _jsxs("span", { children: ["Shared by ", item.ownerName, " \u00B7 ", shortDate(item.sharedAt)] })] }), _jsx("span", { className: "island-chip", children: "Not reviewed" })] }) }, item.id)) })] });
}
/**
 * A directly shared item, read only: the owner's current saved text, or their PDF without a Download action.
 * Hiding Download is a display rule; it does not stop someone saving what their browser shows.
 */
export function SharedItemReader({ platform, organizationId, itemId, renderText, onBack, onLost }) {
    const [item, setItem] = useState(null);
    const [error, setError] = useState("");
    useEffect(() => {
        let present = true;
        setItem(null);
        setError("");
        void loadSharedItem(platform, organizationId, itemId).then((loaded) => { if (present)
            setItem(loaded); })
            .catch((cause) => {
            if (!present)
                return;
            setError(failure(cause, "This item couldn’t be opened."));
            if (cause instanceof ApiError && cause.status === 404)
                onLost();
        });
        return () => { present = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only for another item
    }, [platform, organizationId, itemId]);
    const loadPdf = useCallback((id) => loadSharedPdf(platform, organizationId, id), [platform, organizationId]);
    const label = item ? _jsxs("p", { className: "shared-item-label", role: "note", children: [_jsx(Icon, { name: "people", size: 13 }), "Shared by ", item.ownerName, " \u2014 not reviewed \u00B7 view only"] }) : null;
    const back = _jsx("button", { type: "button", className: "secondary-button", onClick: onBack, children: "Back to Home" });
    if (error)
        return _jsxs("section", { className: "shared-item-reader", children: [_jsx("div", { className: "pn-page-toolbar", children: back }), _jsx("p", { className: "admin-feedback is-error", role: "alert", children: error })] });
    if (!item)
        return _jsx("section", { className: "shared-item-reader", children: _jsx("p", { className: "island-meta", role: "status", children: "Opening the shared item\u2026" }) });
    if (item.kind === "pdf") {
        return _jsx(PrivatePdfView, { itemId: item.id, title: item.title, revision: item.version, loadPdf: loadPdf, allowDownload: false, heading: _jsxs(_Fragment, { children: [_jsx("span", { className: "pn-page-icon", "aria-hidden": "true", children: _jsx(Icon, { name: "pdf", size: 22 }) }), _jsx("h2", { children: item.title })] }), notice: label, toolbar: _jsxs(_Fragment, { children: [_jsx("span", { className: "note-toolbar-spacer" }), back] }) });
    }
    return _jsxs("section", { className: "pn-page shared-item-reader", "aria-label": item.title, children: [_jsxs("div", { className: "pn-page-toolbar", children: [_jsx("span", { className: "note-toolbar-spacer" }), back] }), _jsxs("div", { className: "pn-page-body", children: [_jsxs("div", { className: "pn-page-heading", children: [_jsx("span", { className: "pn-page-icon", "aria-hidden": "true", children: _jsx(Icon, { name: "document", size: 22 }) }), _jsx("h2", { children: item.title })] }), label, _jsxs("p", { className: "pn-page-meta", children: ["Updated ", shortDate(item.updatedAt)] }), renderText(item)] })] });
}
