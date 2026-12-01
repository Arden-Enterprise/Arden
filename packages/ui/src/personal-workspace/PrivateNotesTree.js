import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../shared/Icon";
import { ItemActionsMenu } from "./ItemActionsMenu";
import { childrenOf, favoriteItems, moveDestinations, notesIn, ROOT_LABEL } from "./privateNotesModel";
import { getNoteDraft } from "./noteDraftModel";
function dropHalf(event) {
    const box = event.currentTarget.getBoundingClientRect();
    return event.clientY < box.top + box.height / 2 ? "before" : "after";
}
/** Builds the shared `···` actions for a tree item; `onRename` lets the caller choose where renaming happens. */
/** Decision 0034: a PDF item shows the PDF icon. */
export function itemIcon(item) {
    return item.kind === "collection" ? "folder" : item.note.kind === "pdf" ? "pdf" : "document";
}
export function itemActions(controller, item, onRename, onPdfImported) {
    const ref = { kind: item.kind, id: item.id };
    const siblings = item.kind === "note" ? notesIn(controller.collections, controller.state.notes, item.parentId) : [];
    const index = siblings.findIndex((note) => note.id === item.id);
    return {
        kind: item.kind,
        title: item.title,
        favorite: Boolean(item.favoritedAt),
        saved: item.kind === "collection" || !controller.isPending(item.note),
        destinations: moveDestinations(controller.collections, { ...ref, parentId: item.parentId }),
        onToggleFavorite: () => void controller.toggleFavorite(ref),
        onDuplicate: () => void controller.duplicate(ref),
        onRename,
        onMove: (collectionId) => void controller.moveTo(ref, collectionId),
        onTrash: () => void controller.requestTrash(ref),
        ...(item.kind === "note" ? {
            // A PDF item keeps its file; Import PDF adds text to a text note only.
            ...(item.note.kind === "pdf" ? {} : { onImportPdf: () => void controller.pickPdf(item.id).then(imported => {
                    if (imported)
                        onPdfImported?.();
                }) }),
            order: {
                canMoveUp: index > 0, canMoveDown: index >= 0 && index < siblings.length - 1,
                onMoveUp: () => void controller.shiftNote(item.id, -1), onMoveDown: () => void controller.shiftNote(item.id, 1),
            },
            archive: { available: controller.canArchive(item.note), onArchive: () => void controller.archiveNote(item.id) },
        } : {}),
    };
}
export function focusNoteTitle() {
    requestAnimationFrame(() => document.querySelector(".editor-title-label textarea")?.focus());
}
function RenameInput({ title, onCommit, onCancel }) {
    const input = useRef(null);
    const settled = useRef(false);
    useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
    return _jsx("input", { ref: input, className: "pn-rename", "aria-label": `Rename ${title}`, defaultValue: title, maxLength: 200, onKeyDown: (event) => {
            if (event.key === "Enter") {
                event.preventDefault();
                settled.current = true;
                onCommit(event.currentTarget.value);
            }
            else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                settled.current = true;
                onCancel();
            }
        }, onBlur: (event) => { if (!settled.current) {
            settled.current = true;
            onCommit(event.currentTarget.value);
        } } });
}
/**
 * Private Notes inside the main navigation (ADR 0029): Favorites first, then collections (nestable) and notes.
 * Hover or focus reveals `···`, and `+` on collections; the header row offers New collection and New note.
 */
export function PrivateNotesNavSection({ controller, navItem, pageVisible, collapsed, onOpen }) {
    const { state, collections, treeOpen, expanded, renaming, loading, error, actionError } = controller;
    const [menuFor, setMenuFor] = useState(null);
    const latestOnOpen = useRef(onOpen);
    latestOnOpen.current = onOpen;
    const [dragging, setDragging] = useState(null);
    const [dropTarget, setDropTarget] = useState(null);
    const expandTimer = useRef(null);
    const clearExpandTimer = () => {
        if (expandTimer.current)
            window.clearTimeout(expandTimer.current.timer);
        expandTimer.current = null;
    };
    useEffect(() => clearExpandTimer, []);
    const endDrag = () => { setDragging(null); setDropTarget(null); clearExpandTimer(); };
    /** Drag and drop of notes (spec F03-ARR); Move up/down and Move to in `···` are the keyboard alternative. */
    const dropProps = (target, resolve) => dragging ? {
        onDragOver: (event) => {
            const next = resolve(event);
            if (!next)
                return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            if (dropTarget?.key !== next.key || dropTarget.mode !== next.mode)
                setDropTarget(next);
            // Hovering a closed collection opens it so the note can be dropped between its notes.
            if (next.mode === "into" && next.collectionId && !expanded.has(next.collectionId) && expandTimer.current?.id !== next.collectionId) {
                clearExpandTimer();
                const id = next.collectionId;
                expandTimer.current = { id, timer: window.setTimeout(() => controller.expandCollection(id), 650) };
            }
        },
        onDragLeave: (event) => {
            if (!event.currentTarget.contains(event.relatedTarget) && dropTarget?.key === target)
                setDropTarget(null);
        },
        onDrop: (event) => {
            event.preventDefault();
            const next = resolve(event);
            const noteId = dragging;
            endDrag();
            if (!next || !noteId)
                return;
            if (next.mode === "into") {
                void controller.placeNoteAt(noteId, next.collectionId, null, `Moved to ${next.title}`);
                return;
            }
            const siblings = notesIn(collections, state.notes, next.collectionId).filter((note) => note.id !== noteId);
            const anchor = siblings.findIndex((note) => note.id === next.noteId);
            if (anchor < 0)
                return;
            void controller.placeNoteAt(noteId, next.collectionId, anchor + (next.mode === "after" ? 1 : 0), "Note moved");
        },
    } : {};
    const titleOf = (note) => {
        const draft = state.drafts[note.id];
        return draft ? getNoteDraft(state, note).title : note.title;
    };
    const favorites = favoriteItems(collections, state.notes, titleOf);
    const focus = controller.focus;
    const selectedKey = focus.kind === "note" && state.selectedId ? `note:${state.selectedId}` : focus.kind === "collection" ? `collection:${focus.id}` : "";
    const treeId = "private-notes-tree";
    const open = (item) => {
        if (item.kind === "note")
            controller.openNote(item.id);
        else
            controller.openCollection(item.id);
        onOpen();
    };
    const row = (item, section, depth) => {
        const key = `${section}:${item.kind}:${item.id}`;
        const isCollection = item.kind === "collection";
        const isOpen = isCollection && expanded.has(item.id);
        const showChevron = isCollection && section === "tree";
        const isRenaming = section === "tree" && renaming?.where === "tree" && renaming.kind === item.kind && renaming.id === item.id;
        const unsaved = item.kind === "note" && (controller.isPending(item.note) || Boolean(state.drafts[item.id]
            && (state.drafts[item.id].title !== item.note.title || state.drafts[item.id].body !== item.note.body)));
        const inTree = section === "tree";
        const draggable = inTree && item.kind === "note" && !isRenaming && !loading;
        const dropKey = `${item.kind}:${item.id}`;
        const drop = inTree && dragging && dragging !== item.id ? dropProps(dropKey, (event) => isCollection
            ? { key: dropKey, mode: "into", collectionId: item.id, title: item.title }
            : { key: dropKey, mode: dropHalf(event), collectionId: item.parentId, noteId: item.id, title: "" }) : {};
        const dropClass = dropTarget?.key === dropKey && inTree ? ` is-drop-${dropTarget.mode}` : "";
        const rows = [
            _jsxs("div", { className: `pn-row${selectedKey === `${item.kind}:${item.id}` ? " is-selected" : ""}${menuFor === key ? " has-menu" : ""}${dragging === item.id && inTree ? " is-dragging" : ""}${dropClass}`, style: { paddingLeft: 2 + depth * 14 }, draggable: draggable || undefined, onDragStart: draggable ? (event) => {
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", item.title);
                    setDragging(item.id);
                } : undefined, onDragEnd: draggable ? endDrag : undefined, ...drop, children: [showChevron ? _jsx("button", { type: "button", className: `pn-icon-button pn-chevron${isOpen ? " is-open" : ""}`, "aria-label": `${isOpen ? "Collapse" : "Expand"} ${item.title}`, "aria-expanded": isOpen, onClick: () => controller.toggleExpanded(item.id), children: _jsx(Icon, { name: "chevron", size: 13 }) })
                        : _jsx("span", { className: "pn-chevron-space", "aria-hidden": "true" }), isRenaming ? _jsxs(_Fragment, { children: [_jsx("span", { className: "pn-row-icon", "aria-hidden": "true", children: _jsx(Icon, { name: itemIcon(item), size: 15 }) }), _jsx(RenameInput, { title: item.title, onCommit: (value) => void controller.commitRename(item, value), onCancel: () => {
                                    controller.cancelRename();
                                    requestAnimationFrame(() => document.querySelector(`[data-pn-row="${item.kind}:${item.id}"]`)?.focus());
                                } })] }) : _jsxs(_Fragment, { children: [_jsxs("button", { type: "button", className: "pn-row-main", "data-pn-row": section === "tree" ? `${item.kind}:${item.id}` : undefined, "aria-current": selectedKey === `${item.kind}:${item.id}` ? "page" : undefined, onClick: () => open(item), children: [_jsx(Icon, { name: itemIcon(item), size: 15 }), _jsx("span", { className: "pn-ellipsis", children: item.title }), unsaved && _jsx("span", { className: "pn-unsaved", "data-tooltip": "Unsaved changes", children: _jsx("span", { className: "sr-only", children: ", unsaved changes" }) })] }), _jsxs("span", { className: "pn-row-actions", children: [_jsx(ItemActionsMenu, { label: `More actions for ${item.title}`, actions: itemActions(controller, item, () => controller.startRename(item), () => latestOnOpen.current()), onOpenChange: (isMenuOpen) => setMenuFor(isMenuOpen ? key : null) }), isCollection && _jsx("button", { type: "button", className: "pn-icon-button", "aria-label": `Add a note to ${item.title}`, "data-tooltip": "New note inside", onClick: () => { void controller.addNote(item.id); onOpen(); }, children: _jsx(Icon, { name: "plus", size: 14 }) })] })] })] }, key),
        ];
        if (isOpen) {
            const children = childrenOf(collections, state.notes, item.id, titleOf);
            if (!children.length) {
                const emptyKey = `empty:${item.id}`;
                rows.push(_jsx("div", { className: `pn-empty${dropTarget?.key === emptyKey ? " is-drop-into" : ""}`, style: { paddingLeft: 2 + (depth + 1) * 14 + 26 }, ...dropProps(emptyKey, () => ({ key: emptyKey, mode: "into", collectionId: item.id, title: item.title })), children: "No notes inside" }, `${key}:empty`));
            }
            for (const child of children)
                rows.push(...row(child, "tree", depth + 1));
        }
        return rows;
    };
    const rootItems = childrenOf(collections, state.notes, null, titleOf);
    const showTree = treeOpen && !collapsed;
    const rootKey = "root";
    return _jsxs("div", { className: "pn-nav-section", children: [_jsxs("div", { className: `pn-nav-row${dropTarget?.key === rootKey ? " is-drop-into" : ""}`, ...dropProps(rootKey, () => ({ key: rootKey, mode: "into", collectionId: null, title: ROOT_LABEL })), children: [navItem, !collapsed && _jsxs("span", { className: "pn-row-actions pn-nav-actions", children: [_jsx("button", { type: "button", className: "pn-icon-button", "aria-label": "New collection", "data-tooltip": "New collection", disabled: loading, onClick: () => { void controller.createCollection(null); onOpen(); }, children: _jsx(Icon, { name: "folder-add", size: 15 }) }), _jsx("button", { type: "button", className: "pn-icon-button", "aria-label": "New note", "data-tooltip": "New note", disabled: loading, onClick: () => { void controller.addNote(null); onOpen(); }, children: _jsx(Icon, { name: "plus", size: 15 }) })] }), !collapsed && _jsx("button", { type: "button", className: `pn-icon-button pn-chevron${treeOpen ? " is-open" : ""}`, "aria-label": "Show or hide private items", "aria-expanded": treeOpen, "aria-controls": treeId, onClick: () => controller.setTreeOpen(!treeOpen), children: _jsx(Icon, { name: "chevron", size: 13 }) })] }), showTree && _jsxs("div", { className: "pn-tree", id: treeId, role: "group", "aria-label": "Private items", children: [loading && _jsx("div", { className: "pn-empty", role: "status", children: "Loading\u2026" }), !loading && error && !state.notes.length && _jsxs("div", { className: "pn-feedback", role: "alert", children: [_jsx("span", { children: "Couldn\u2019t load notes." }), _jsx("button", { type: "button", className: "pn-link-button", onClick: () => void controller.refresh(), children: "Retry" })] }), !pageVisible && actionError && _jsxs("div", { className: "pn-feedback", role: "alert", children: [_jsx("span", { children: actionError }), _jsx("button", { type: "button", className: "pn-link-button", onClick: controller.dismissActionError, children: "Dismiss" })] }), !loading && favorites.length > 0 && _jsxs(_Fragment, { children: [_jsxs("div", { className: "pn-favorites", role: "group", "aria-label": "Favorites", children: [_jsx("div", { className: "pn-section-label", "aria-hidden": "true", children: "Favorites" }), favorites.flatMap((item) => row(item, "favorites", 0))] }), _jsx("div", { className: "pn-section-label", children: collections.length ? "Collections & notes" : "Notes" })] }), !loading && rootItems.flatMap((item) => row(item, "tree", 0))] }), _jsx("span", { className: "sr-only", role: "status", "aria-live": "polite", children: pageVisible ? "" : controller.notice?.message ?? "" })] });
}
