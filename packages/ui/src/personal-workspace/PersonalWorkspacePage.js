import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../shared/Icon";
import { ActionToast } from "../shared/ActionToast";
import { DiscardChangesDialog } from "../shared/DiscardChangesDialog";
import { PrivateNoteEditor } from "./PrivateNoteEditor";
import { WorkspaceTopbar } from "../shared/WorkspaceTopbar";
import { WorkspacePageContent, WorkspacePageHeader } from "../shared/WorkspacePageContent";
import { ContributePrivateNoteDialog } from "./ContributePrivateNoteDialog";
import { SharePrivateItemPanel } from "./SharePrivateItemPanel";
import { SharePeoplePanel } from "./SharePeoplePanel";
import { loadDirectSharing } from "../shared/direct-share-api";
import { ItemActionsMenu } from "./ItemActionsMenu";
import { focusNoteTitle, itemActions, itemIcon } from "./PrivateNotesTree";
import { PrivatePdfView } from "./PrivatePdfView";
import { PrivateNotesTrash } from "./PrivateNotesTrash";
import { PrivateNotesArchive } from "./PrivateNotesArchive";
import { ancestorsOf, childrenOf, collectionItem, noteItem, ROOT_LABEL } from "./privateNotesModel";
function FavoriteToggle({ item, controller, disabled }) {
    const favorite = Boolean(item.favoritedAt);
    return _jsx("button", { type: "button", className: `pn-icon-button pn-header-button pn-star${favorite ? " is-on" : ""}`, "aria-label": favorite ? "Remove from favorites" : "Add to favorites", "data-tooltip": favorite ? "Remove from favorites" : "Add to favorites", disabled: disabled, onClick: () => void controller.toggleFavorite({ kind: item.kind, id: item.id }), children: _jsx(Icon, { name: "star", size: 16 }) });
}
/**
 * In-place title editing on a collection page (spec F03-ARR): Enter or leaving the field saves, Escape cancels.
 * An empty title is not saved: Enter keeps the field open with an error, leaving it restores the old title.
 */
export function CollectionTitleInput({ title, onDone, emptyMessage = "A collection needs a title." }) {
    const input = useRef(null);
    const settled = useRef(false);
    const [empty, setEmpty] = useState(false);
    useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
    const finish = (value) => { if (settled.current)
        return; settled.current = true; onDone(value); };
    return _jsxs("span", { className: "pn-title-field", children: [_jsx("input", { ref: input, className: "pn-title-input", "aria-label": `Rename ${title}`, defaultValue: title, maxLength: 200, "aria-invalid": empty || undefined, "aria-describedby": empty ? "pn-title-error" : undefined, onChange: (event) => { if (empty && event.currentTarget.value.trim())
                    setEmpty(false); }, onKeyDown: (event) => {
                    if (event.key === "Enter") {
                        event.preventDefault();
                        if (!event.currentTarget.value.trim()) {
                            setEmpty(true);
                            return;
                        }
                        finish(event.currentTarget.value);
                    }
                    else if (event.key === "Escape") {
                        event.preventDefault();
                        event.stopPropagation();
                        finish(null);
                    }
                }, onBlur: (event) => finish(event.currentTarget.value.trim() ? event.currentTarget.value : null) }), empty && _jsx("span", { id: "pn-title-error", className: "pn-title-error", role: "alert", children: emptyMessage })] });
}
/** Lists a collection's (or the root's) children, collections first. */
function ItemListing({ items, onOpen }) {
    return _jsx("ul", { className: "pn-card-list", children: items.map((item) => _jsx("li", { children: _jsxs("button", { type: "button", className: "pn-card", onClick: () => onOpen(item), children: [_jsx(Icon, { name: itemIcon(item), size: 17 }), _jsxs("span", { className: "pn-card-copy", children: [_jsx("strong", { children: item.title }), _jsx("span", { children: item.kind === "collection" ? "Collection"
                                    : item.note.kind === "pdf" ? "PDF" : "Note" })] })] }) }, `${item.kind}:${item.id}`)) });
}
export function PersonalWorkspacePage({ controller, platform, organizationId, contributionAttempt, onContributionAttemptChange, onKnowledgeDraftCreated, contextOpen, onToggleContext }) {
    const [shareOpen, setShareOpen] = useState(false);
    const selectedId = controller.selectedNote?.id;
    // The Share panel belongs to one item; opening another item closes it.
    useEffect(() => { setShareOpen(false); }, [selectedId]);
    // Decision 0034: Share with people is offered only while the organization allows direct sharing.
    const [directSharing, setDirectSharing] = useState(null);
    useEffect(() => {
        if (!shareOpen || !controller.serverBacked || !organizationId)
            return;
        let present = true;
        void loadDirectSharing(platform, organizationId).then((settings) => { if (present)
            setDirectSharing(settings); })
            .catch(() => { if (present)
            setDirectSharing({ enabled: false, recipientLimit: 0 }); });
        return () => { present = false; };
    }, [shareOpen, controller.serverBacked, platform, organizationId]);
    const [discardingId, setDiscardingId] = useState(null);
    const [dismissedNotice, setDismissedNotice] = useState(0);
    const { state, selectedNote, draft, isDirty, serverBacked, loading, saving, error, saveMessage, focus, collections, actionError, busyAction } = controller;
    const canDiscard = Boolean(error && isDirty && !saving);
    useEffect(() => {
        if (discardingId && (discardingId !== selectedId || !canDiscard)) {
            setDiscardingId(null);
            focusNoteTitle();
        }
    }, [discardingId, selectedId, canDiscard]);
    const sourceVersionId = selectedNote?.sourceVersionId;
    const matchingAttempt = contributionAttempt?.sourceVersionId === sourceVersionId ? contributionAttempt : null;
    const collection = focus.kind === "collection" ? collections.find((entry) => entry.id === focus.id) ?? null : null;
    const view = focus.kind === "trash" ? "trash" : focus.kind === "archive" ? "archive"
        : collection ? "collection" : focus.kind === "note" && selectedNote ? "note" : "root";
    const titleOf = (note) => state.drafts[note.id]?.title ?? note.title;
    const current = view === "note" && selectedNote ? noteItem(selectedNote, collections, draft.title)
        : view === "collection" && collection ? collectionItem(collection) : null;
    const ancestors = current ? ancestorsOf(collections, current.parentId) : [];
    const pageLabel = view === "trash" ? "Trash" : view === "archive" ? "Archived" : null;
    const breadcrumb = ["Arden", pageLabel ?? ROOT_LABEL, ...ancestors.map((entry) => entry.title), ...(current ? [current.title] : [])].join(" / ");
    // Like Notion: the trail starts at the outermost collection; only items at the top level show the Private root.
    const crumbs = pageLabel ? [{ label: pageLabel }] : [
        ...(ancestors.length ? [] : [{ label: ROOT_LABEL, onSelect: controller.openRoot }]),
        ...ancestors.map((entry) => ({ label: entry.title, onSelect: () => controller.openCollection(entry.id) })),
        ...(current ? [{ label: current.title || "Untitled" }] : []),
    ];
    const pending = selectedNote ? controller.isPending(selectedNote) : false;
    const notice = controller.notice && controller.notice.id !== dismissedNotice ? controller.notice : null;
    const open = (item) => { if (item.kind === "note")
        controller.openNote(item.id);
    else
        controller.openCollection(item.id); };
    // Decision 0034: one Share button. Its panel opens inside this page's status island rather than a modal dialog;
    // contributing a copy is one of its choices.
    const sharePanel = shareOpen && serverBacked && selectedNote ? _jsx(SharePrivateItemPanel, { title: selectedNote.title, onClose: () => setShareOpen(false), people: directSharing?.enabled && sourceVersionId ? {
            render: (back, show) => _jsx(SharePeoplePanel, { platform: platform, organizationId: organizationId, item: { id: selectedNote.id, title: selectedNote.title }, onBack: back, onContribute: () => show("contribute") }),
        } : undefined, contribute: {
            unavailableReason: !sourceVersionId || isDirty ? "Save your changes before contributing a copy." : undefined,
            render: (back) => _jsx(ContributePrivateNoteDialog, { platform: platform, organizationId: organizationId, source: { title: selectedNote.title, body: selectedNote.body, versionId: sourceVersionId ?? "", isPdf: selectedNote.kind === "pdf",
                    hasText: selectedNote.kind === "pdf" ? Boolean(selectedNote.textAvailable) : undefined }, attempt: matchingAttempt, onAttemptChange: onContributionAttemptChange, onClose: back, onCreated: (created) => { onContributionAttemptChange(null); setShareOpen(false); onKnowledgeDraftCreated(created); } }, sourceVersionId),
        } }, selectedNote.id) : undefined;
    const headerMenu = (item) => _jsx(ItemActionsMenu, { placement: "below", triggerClassName: "pn-icon-button pn-header-button", label: `More actions for ${item.title}`, actions: itemActions(controller, item, item.kind === "note" && item.note.kind !== "pdf"
            ? () => focusNoteTitle()
            : () => controller.startRename(item, "page")) });
    const shareButton = serverBacked && _jsxs("button", { type: "button", className: "secondary-button", disabled: pending || saving, "aria-haspopup": "dialog", "aria-expanded": shareOpen, onClick: () => setShareOpen(true), children: [_jsx(Icon, { name: "people", size: 14 }), "Share"] });
    const renamingPage = (id) => controller.renaming?.where === "page" && controller.renaming.id === id;
    const uploadPdfButton = (collectionId) => _jsxs("button", { type: "button", className: "secondary-button", disabled: loading || busyAction === "upload-pdf", onClick: () => void controller.uploadPdf(collectionId), children: [_jsx(Icon, { name: "pdf", size: 14 }), busyAction === "upload-pdf" ? "Adding PDF…" : "Upload PDF"] });
    return (_jsxs("main", { id: "arden-main", className: "workspace-page", "aria-labelledby": "personal-workspace-title", tabIndex: -1, children: [_jsx(WorkspaceTopbar, { breadcrumb: breadcrumb, crumbs: crumbs, contextOpen: contextOpen, onToggleContext: onToggleContext, panel: sharePanel }), _jsxs(WorkspacePageContent, { className: "personal-content is-single is-editing-note", header: view !== "root" && _jsx(WorkspacePageHeader, { className: "personal-title-row", title: ROOT_LABEL, titleId: "personal-workspace-title" }), children: [loading && _jsx("p", { className: "island-meta pn-page-status", role: "status", children: "Loading private items\u2026" }), busyAction === "import-pdf" && _jsx("p", { className: "island-meta pn-page-status", role: "status", children: "Reading the PDF\u2026" }), error && _jsx("p", { className: "admin-feedback is-error personal-feedback pn-page-status", role: "alert", children: error }), actionError && _jsxs("p", { className: "admin-feedback is-error personal-feedback pn-page-status", role: "alert", children: [actionError, " ", _jsx("button", { type: "button", className: "pn-link-button", onClick: controller.dismissActionError, children: "Dismiss" })] }), notice && _jsx(ActionToast, { message: notice.message, onDismiss: () => setDismissedNotice(notice.id) }, notice.id), _jsxs("div", { className: "personal-grid", children: [view === "note" && current && selectedNote?.kind === "pdf" && _jsx(PrivatePdfView, { itemId: current.id, title: current.title, revision: controller.pdfRevision, loadPdf: controller.loadPdf, heading: _jsxs(_Fragment, { children: [_jsx("span", { className: "pn-page-icon", "aria-hidden": "true", children: _jsx(Icon, { name: "pdf", size: 22 }) }), renamingPage(current.id)
                                            ? _jsx(CollectionTitleInput, { title: current.title, emptyMessage: "A PDF needs a title.", onDone: (value) => {
                                                    if (value === null)
                                                        controller.cancelRename();
                                                    else
                                                        void controller.commitRename({ kind: "note", id: current.id }, value);
                                                } })
                                            : _jsx("h2", { children: _jsx("button", { type: "button", className: "pn-title-button", "data-tooltip": "Click to rename", onClick: () => controller.startRename({ kind: "note", id: current.id }, "page"), children: current.title }) })] }), notice: selectedNote.textAvailable ? undefined
                                    : _jsx("p", { className: "pn-page-meta", children: "AI needs selectable text in this PDF." }), toolbar: _jsxs(_Fragment, { children: [_jsx(FavoriteToggle, { item: current, controller: controller, disabled: busyAction === "favorite" }), _jsx("span", { className: "note-toolbar-spacer" }), _jsx("button", { type: "button", className: "secondary-button", disabled: busyAction === "replace-pdf", onClick: () => void controller.replacePdf(current.id), children: busyAction === "replace-pdf" ? "Replacing…" : "Replace file" }), shareButton, headerMenu(current)] }) }, current.id), view === "note" && current && selectedNote?.kind !== "pdf" && _jsx(PrivateNoteEditor, { selectedNote: selectedNote, draftTitle: draft.title, draftBody: draft.body, isDirty: isDirty, savedMessage: saveMessage || state.savedMessage, toolbar: _jsxs(_Fragment, { children: [_jsx(FavoriteToggle, { item: current, controller: controller, disabled: pending || busyAction === "favorite" }), _jsx("span", { className: "private-state", "aria-live": "polite", children: controller.autosaving ? "Saving…" : isDirty ? "Unsaved changes" : "Saved" }), _jsx("span", { className: "note-toolbar-spacer" }), canDiscard && _jsx("button", { type: "button", className: "secondary-button", onClick: () => setDiscardingId(current.id), children: "Discard changes" }), shareButton, headerMenu(current), error && isDirty && _jsx("button", { type: "button", className: "secondary-button", disabled: saving, onClick: () => void controller.save(platform, organizationId), children: saving ? "Saving…" : "Try again" })] }), platform: platform, organizationId: organizationId, assistantEnabled: serverBacked, onTitleChange: controller.editTitle, onBodyChange: controller.editBody }, current.id), view === "collection" && collection && current && _jsxs("section", { className: "pn-page", "aria-labelledby": "private-collection-title", children: [_jsxs("div", { className: "pn-page-toolbar", children: [_jsx("span", { className: "note-toolbar-spacer" }), _jsx(FavoriteToggle, { item: current, controller: controller, disabled: busyAction === "favorite" }), _jsxs("span", { className: "island-chip", children: [_jsx(Icon, { name: "lock", size: 12 }), "Only you"] }), headerMenu(current)] }), _jsxs("div", { className: "pn-page-body", children: [_jsxs("div", { className: "pn-page-heading", children: [_jsx("span", { className: "pn-page-icon", "aria-hidden": "true", children: _jsx(Icon, { name: "folder", size: 22 }) }), controller.renaming?.where === "page" && controller.renaming.kind === "collection" && controller.renaming.id === collection.id
                                                        ? _jsx(CollectionTitleInput, { title: current.title, onDone: (value) => {
                                                                if (value === null)
                                                                    controller.cancelRename();
                                                                else
                                                                    void controller.commitRename({ kind: "collection", id: collection.id }, value);
                                                                requestAnimationFrame(() => document.querySelector(".pn-title-button")?.focus());
                                                            } })
                                                        : _jsxs(_Fragment, { children: [_jsx("h2", { id: "private-collection-title", children: _jsx("button", { type: "button", className: "pn-title-button", "aria-describedby": "pn-title-hint", "data-tooltip": "Click to rename", onClick: () => controller.startRename({ kind: "collection", id: collection.id }, "page"), children: current.title }) }), _jsx("span", { id: "pn-title-hint", className: "sr-only", children: "Select to rename this collection" })] })] }), (() => {
                                                const children = childrenOf(collections, state.notes, collection.id, titleOf);
                                                return _jsxs(_Fragment, { children: [_jsx("p", { className: "pn-page-meta", children: children.length === 1 ? "1 item" : `${children.length} items` }), children.length ? _jsx(ItemListing, { items: children, onOpen: open }) : _jsx("p", { className: "pn-empty-page", children: "This collection is empty." })] });
                                            })(), _jsxs("div", { className: "pn-page-actions", children: [_jsxs("button", { type: "button", className: "secondary-button", disabled: busyAction === "create-note", onClick: () => void controller.addNote(collection.id, "page").then(focusNoteTitle), children: [_jsx(Icon, { name: "plus", size: 14 }), "New note in this collection"] }), serverBacked && uploadPdfButton(collection.id)] })] })] }), view === "root" && _jsx("div", { className: "pn-page", children: _jsxs("div", { className: "pn-page-body", children: [_jsxs("div", { className: "pn-page-heading", children: [_jsx("span", { className: "pn-page-icon", "aria-hidden": "true", children: _jsx(Icon, { name: "lock", size: 22 }) }), _jsx("h1", { id: "personal-workspace-title", children: ROOT_LABEL })] }), (() => {
                                            const children = childrenOf(collections, state.notes, null, titleOf);
                                            return children.length ? _jsx(ItemListing, { items: children, onOpen: open })
                                                : !loading && _jsx("p", { className: "pn-empty-page", children: "No private items yet." });
                                        })(), _jsxs("div", { className: "pn-page-actions", children: [_jsxs("button", { type: "button", className: "primary-button pn-root-new-note", disabled: loading || busyAction === "create-note", onClick: () => void controller.addNote(null, "page").then(focusNoteTitle), children: [_jsx(Icon, { name: "plus", size: 14 }), "New note"] }), _jsxs("button", { type: "button", className: "secondary-button", disabled: loading || busyAction === "create-collection", onClick: () => void controller.createCollection(null, "page"), children: [_jsx(Icon, { name: "folder-add", size: 14 }), "New collection"] }), serverBacked && uploadPdfButton(null)] })] }) }), view === "trash" && _jsx(PrivateNotesTrash, { controller: controller }), view === "archive" && _jsx(PrivateNotesArchive, { controller: controller })] })] }), discardingId === selectedId && canDiscard && _jsx(DiscardChangesDialog, { exiting: false, onCancel: () => setDiscardingId(null), onDiscard: () => {
                    const wasNew = selectedNote ? controller.isPending(selectedNote) : false;
                    controller.discardSelected();
                    setDiscardingId(null);
                    if (wasNew) {
                        controller.openRoot();
                        requestAnimationFrame(() => document.querySelector(".pn-root-new-note")?.focus());
                    }
                    else
                        focusNoteTitle();
                } })] }));
}
