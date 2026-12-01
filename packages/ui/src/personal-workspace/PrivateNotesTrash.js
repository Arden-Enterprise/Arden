import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
import { Icon } from "../shared/Icon";
import { IslandConfirm } from "../shared/IslandConfirm";
import { daysUntil, ROOT_LABEL } from "./privateNotesModel";
export function trashMeta(entry, now = Date.now()) {
    const days = daysUntil(entry.purgeAfter, now);
    const deletes = days <= 0 ? "Deletes within a day" : `Deletes in ${days} ${days === 1 ? "day" : "days"}`;
    const contents = entry.kind === "collection" && entry.itemCount > 1 ? ` · ${entry.itemCount} items` : "";
    return `From ${entry.fromCollectionTitle || ROOT_LABEL}${contents} · ${deletes}`;
}
/** Private Notes trash (ADR 0029): batches stay 30 days, then the server erases their content. */
export function PrivateNotesTrash({ controller }) {
    const { trash, trashLoading, trashError, busyAction } = controller;
    const [requested, setConfirming] = useState(null);
    // A batch that left the list (deleted, restored or purged elsewhere) closes its confirmation.
    const confirming = requested && trash.some((entry) => entry.batchId === requested.batchId) ? requested : null;
    const [confirmError, setConfirmError] = useState("");
    const busy = busyAction === "restore" || busyAction === "purge";
    return _jsxs("section", { className: "pn-page pn-trash", "aria-labelledby": "private-trash-title", children: [_jsxs("div", { className: "pn-page-heading", children: [_jsx("span", { className: "pn-page-icon", "aria-hidden": "true", children: _jsx(Icon, { name: "trash", size: 22 }) }), _jsx("h2", { id: "private-trash-title", children: "Trash" })] }), _jsx("p", { className: "pn-page-meta", children: "Trash is permanently deleted after 30 days." }), trashLoading && !trash.length && _jsx("p", { className: "pn-page-meta", role: "status", children: "Loading trash\u2026" }), trashError && _jsxs("p", { className: "admin-feedback is-error", role: "alert", children: [trashError, " ", _jsx("button", { type: "button", className: "pn-link-button", onClick: () => void controller.loadTrash(), children: "Retry" })] }), !trashLoading && !trashError && !trash.length && _jsx("p", { className: "pn-empty-page", children: "Trash is empty." }), trash.length > 0 && _jsx("ul", { className: "pn-trash-list", "aria-label": "Items in trash", children: trash.map((entry) => _jsxs("li", { className: "pn-trash-row", children: [_jsx("span", { className: "pn-row-icon", "aria-hidden": "true", children: _jsx(Icon, { name: entry.kind === "collection" ? "folder" : "document", size: 17 }) }), _jsxs("span", { className: "pn-trash-copy", children: [_jsx("strong", { children: entry.title }), _jsx("span", { children: trashMeta(entry) })] }), _jsxs("span", { className: "pn-trash-actions", children: [_jsxs("button", { type: "button", className: "secondary-button", disabled: busy, onClick: () => void controller.restore(entry.batchId), children: [_jsx(Icon, { name: "restore", size: 14 }), "Restore"] }), _jsx("button", { type: "button", className: "secondary-button pn-danger-button", disabled: busy, onClick: () => { setConfirmError(""); setConfirming(entry); }, children: "Delete permanently" })] })] }, entry.batchId)) }), confirming && _jsx(IslandConfirm, { title: `Delete “${confirming.title}” permanently?`, description: confirming.kind === "collection" ? "Its notes and collections are erased now. This can’t be undone." : "Its content is erased now. This can’t be undone.", actionLabel: "Delete permanently", busy: busyAction === "purge", error: confirmError, onCancel: () => setConfirming(null), onConfirm: () => {
                    const entry = confirming;
                    void controller.purge(entry.batchId).then((done) => {
                        if (done)
                            setConfirming(null);
                        else
                            setConfirmError("This couldn’t be deleted. Try again.");
                    });
                } })] });
}
