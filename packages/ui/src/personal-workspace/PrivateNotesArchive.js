import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
import { Icon } from "../shared/Icon";
import { arrangeArchived, UNTITLED_NOTE } from "./privateNotesModel";
const SORT_LABELS = {
    archived: "Recently archived",
    updated: "Last edited",
    title: "Title A–Z",
};
export function archivedWhen(isoDate) {
    const time = Date.parse(isoDate);
    return Number.isFinite(time)
        ? `Archived ${new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}` : "Archived";
}
/**
 * Archived private notes (spec F03-ARR), reached from the account menu. Search and sort run over the
 * loaded list; notes are grouped by the collection Unarchive returns them to. Delete is the regular
 * Move to trash, so the note stays restorable from Trash for 30 days.
 */
export function PrivateNotesArchive({ controller }) {
    const { archive, archiveHasMore, archiveLoading, archiveError, busyAction } = controller;
    const [query, setQuery] = useState("");
    const [sort, setSort] = useState("archived");
    const groups = arrangeArchived(archive, query, sort);
    const busy = busyAction === "unarchive" || busyAction === "trash";
    const shown = groups.reduce((total, group) => total + group.items.length, 0);
    return _jsxs("section", { className: "pn-page pn-archive", "aria-labelledby": "private-archive-title", children: [_jsxs("div", { className: "pn-page-heading", children: [_jsx("span", { className: "pn-page-icon", "aria-hidden": "true", children: _jsx(Icon, { name: "archive", size: 22 }) }), _jsx("h2", { id: "private-archive-title", children: "Archived notes" })] }), _jsxs("div", { className: "pn-archive-controls", children: [_jsxs("label", { className: "pn-archive-search", children: [_jsx(Icon, { name: "search", size: 15 }), _jsx("span", { className: "sr-only", children: "Search archived notes" }), _jsx("input", { type: "search", placeholder: "Search archived notes", value: query, onChange: (event) => setQuery(event.currentTarget.value) })] }), _jsxs("label", { className: "pn-archive-sort", children: [_jsx(Icon, { name: "sliders", size: 14 }), _jsx("span", { className: "sr-only", children: "Sort archived notes" }), _jsx("select", { value: sort, onChange: (event) => setSort(event.currentTarget.value), children: Object.keys(SORT_LABELS).map((key) => _jsx("option", { value: key, children: SORT_LABELS[key] }, key)) })] })] }), archiveLoading && !archive.length && _jsx("p", { className: "pn-page-meta", role: "status", children: "Loading archived notes\u2026" }), archiveError && _jsxs("p", { className: "admin-feedback is-error", role: "alert", children: [archiveError, " ", _jsx("button", { type: "button", className: "pn-link-button", onClick: () => void controller.loadArchive(), children: "Retry" })] }), !archiveLoading && !archiveError && !archive.length && _jsx("p", { className: "pn-empty-page", children: "No archived notes. Choose Archive in a note\u2019s \u00B7\u00B7\u00B7 menu to hide it from your notes without deleting it." }), archive.length > 0 && !shown && _jsxs("p", { className: "pn-empty-page", children: ["No archived notes match \u201C", query.trim(), "\u201D."] }), _jsx("span", { className: "sr-only", role: "status", "aria-live": "polite", children: query.trim() ? `${shown} ${shown === 1 ? "note" : "notes"} found` : "" }), groups.map((group) => _jsxs("section", { className: "pn-archive-group", "aria-label": `From ${group.title}`, children: [_jsxs("div", { className: "pn-archive-group-head", children: [_jsx(Icon, { name: group.collectionId ? "folder" : "lock", size: 15 }), _jsx("strong", { className: "pn-ellipsis", children: group.title }), _jsx("span", { children: group.items.length === 1 ? "1 note" : `${group.items.length} notes` })] }), _jsx("ul", { className: "pn-trash-list", children: group.items.map((item) => {
                            const title = item.title || UNTITLED_NOTE;
                            return _jsxs("li", { className: "pn-trash-row", children: [_jsx("span", { className: "pn-row-icon", "aria-hidden": "true", children: _jsx(Icon, { name: "document", size: 17 }) }), _jsxs("span", { className: "pn-trash-copy", children: [_jsx("strong", { children: title }), _jsx("span", { children: archivedWhen(item.archivedAt) })] }), _jsxs("span", { className: "pn-trash-actions", children: [_jsxs("button", { type: "button", className: "secondary-button", disabled: busy, "aria-label": `Unarchive ${title}`, onClick: () => void controller.unarchiveNote(item.id), children: [_jsx(Icon, { name: "unarchive", size: 14 }), "Unarchive"] }), _jsxs("button", { type: "button", className: "secondary-button pn-danger-button", disabled: busy, "aria-label": `Delete ${title}: move it to trash`, "data-tooltip": "Moves the note to Trash, where it stays for 30 days", onClick: () => void controller.trashArchived(item.id), children: [_jsx(Icon, { name: "trash", size: 14 }), "Delete"] })] })] }, item.id);
                        }) })] }, group.key)), archiveHasMore && _jsx("p", { className: "pn-page-meta", children: "Showing the 1,000 most recently archived notes." })] });
}
