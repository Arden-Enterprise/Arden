import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "../shared/Icon";
import { ActionToast } from "../shared/ActionToast";
import { DiscardChangesDialog } from "../shared/DiscardChangesDialog";
import { PrivateNoteEditor } from "./PrivateNoteEditor";
import { WorkspaceTopbar, type ContextControlProps, type TopbarCrumb } from "../shared/WorkspaceTopbar";
import { WorkspacePageContent, WorkspacePageHeader } from "../shared/WorkspacePageContent";
import { SharePeoplePanel } from "./SharePeoplePanel";
import { KnowledgeDialog } from "../knowledge/KnowledgeDialog";
import { workspaceDraftSourceKey } from "../knowledge/PublishingDraftPicker";
import { libraryDateLabel } from "../knowledge/libraryDisplay";
import { IslandFilterMenu } from "../shared/IslandFilterMenu";
import { IslandPagination } from "../shared/IslandPagination";
import { SearchField } from "../shared/SearchField";
import { useListPage } from "../shared/useListPage";
import { WorkspacePdfUpload } from "./WorkspacePdfUpload";
import type { PrivateNotesController } from "./usePrivateNotes";
import type { Platform } from "../shared/types";
import { ItemActionsMenu } from "./ItemActionsMenu";
import { focusNoteTitle, itemActions, itemIcon } from "./PrivateNotesTree";
import { PrivatePdfView } from "./PrivatePdfView";
import { PrivateNotesTrash } from "./PrivateNotesTrash";
import { PrivateNotesArchive } from "./PrivateNotesArchive";
import { ancestorsOf, childrenOf, collectionItem, noteItem, ROOT_LABEL, type TreeItem } from "./privateNotesModel";

function FavoriteToggle({ item, controller, disabled }: { item: TreeItem; controller: PrivateNotesController; disabled: boolean }) {
  const favorite = Boolean(item.favoritedAt);
  return <button type="button" className={`pn-icon-button pn-header-button pn-star${favorite ? " is-on" : ""}`} aria-label={favorite ? "Remove from favorites" : "Add to favorites"}
    data-tooltip={favorite ? "Remove from favorites" : "Add to favorites"} disabled={disabled}
    onClick={() => void controller.toggleFavorite({ kind: item.kind, id: item.id })}><Icon name="star" size={16} /></button>;
}

/**
 * In-place title editing on a collection page (spec F03-ARR): Enter or leaving the field saves, Escape cancels.
 * An empty title is not saved: Enter keeps the field open with an error, leaving it restores the old title.
 */
export function CollectionTitleInput({ title, onDone, emptyMessage = "A collection needs a title." }: {
  title: string; onDone: (value: string | null) => void; emptyMessage?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const settled = useRef(false);
  const [empty, setEmpty] = useState(false);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  const finish = (value: string | null) => { if (settled.current) return; settled.current = true; onDone(value); };
  return <span className="pn-title-field">
    <input ref={input} className="pn-title-input" aria-label={`Rename ${title}`} defaultValue={title} maxLength={200}
      aria-invalid={empty || undefined} aria-describedby={empty ? "pn-title-error" : undefined}
      onChange={(event) => { if (empty && event.currentTarget.value.trim()) setEmpty(false); }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          if (!event.currentTarget.value.trim()) { setEmpty(true); return; }
          finish(event.currentTarget.value);
        } else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(null); }
      }}
      onBlur={(event) => finish(event.currentTarget.value.trim() ? event.currentTarget.value : null)} />
    {empty && <span id="pn-title-error" className="pn-title-error" role="alert">{emptyMessage}</span>}
  </span>;
}

/** Lists a collection's (or the root's) children, collections first. */
function ItemListing({ items, onOpen, noteLocation, label, searchPlaceholder, actions, pdfOnly = false, hidden = false }: {
  items: TreeItem[]; onOpen: (item: TreeItem) => void; noteLocation?: (item: TreeItem) => string;
  label: string; searchPlaceholder: string;
  actions: (item: TreeItem) => ReactNode;
  pdfOnly?: boolean;
  hidden?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [chosenFormat, setFormat] = useState<string | null>(null);
  const format = chosenFormat ?? (pdfOnly ? "pdf" : "all");
  const needle = query.trim().toLocaleLowerCase();
  const matching = items.filter(item =>
    (format === "all" || (item.kind === "note" && (item.note.kind === "pdf" ? "pdf" : "note") === format))
    && (needle || !noteLocation?.(item) || format !== "all")
    && [item.title, noteLocation?.(item) ?? ""].some(value => value.toLocaleLowerCase().includes(needle)));
  const { visible, transitionKey, pager } = useListPage(matching, `${needle}:${format}`);
  return <div className="workspace-item-list" hidden={hidden}>
    <div className="workspace-list-controls">
      <SearchField value={query} onChange={setQuery} placeholder={searchPlaceholder} shortcutHint="" />
      <IslandFilterMenu label="Format" value={format} onChange={setFormat}
        options={[{ value: "all", label: "All formats" }, { value: "note", label: "Note" }, { value: "pdf", label: "PDF" }]} />
    </div>
    {visible.length ? <ul className="pn-card-list list-results-enter" key={transitionKey} aria-label={label}>
      {visible.map((item) => <li className="workspace-item-row" key={`${item.kind}:${item.id}`}>
        <button type="button" className="pn-card" onClick={() => onOpen(item)}
          aria-label={item.kind === "note" ? `${item.title} ${item.note.kind === "pdf" ? "PDF" : "Note"}` : undefined}>
          <Icon name={itemIcon(item)} size={17} />
          <span className="pn-card-copy"><strong>{item.title}</strong>
            <span className="workspace-item-meta">
              {item.kind === "note" && <span className="workspace-format-tag">{item.note.kind === "pdf" ? "PDF" : "Note"}</span>}
              {noteLocation?.(item) && <span>{noteLocation(item)}</span>}
            </span>
          </span>
        </button>
        {item.kind === "note" && item.note.kind === "pdf" && item.note.createdAt && <time className="workspace-list-date"
          dateTime={item.note.createdAt}><span className="sr-only">Uploaded </span>{libraryDateLabel(item.note.createdAt)}</time>}
        {actions(item)}
      </li>)}
    </ul> : <p className="pn-empty-page" role="status">{query || format !== "all" ? "No matching items." : "No items yet."}</p>}
    {pager.total > pager.pageSize && <IslandPagination label={label} noun="items" {...pager} />}
  </div>;
}

export function PersonalWorkspacePage({ controller, platform, organizationId, authorEmail, onCreateReviewDraft, onOpenShared,
  contextOpen, onToggleContext }: {
  controller: PrivateNotesController;
  platform: Platform;
  organizationId: string;
  authorEmail: string;
  onCreateReviewDraft: (sourceKey: string) => void;
  onOpenShared?: () => void;
} & ContextControlProps) {
  const [shareOpen, setShareOpen] = useState(false);
  const [upload, setUpload] = useState<{ folderId: string | null } | null>(null);
  const selectedId = controller.selectedNote?.id;
  // The Share panel belongs to one item; opening another item closes it.
  useEffect(() => { setShareOpen(false); }, [selectedId]);
  const [discardingId, setDiscardingId] = useState<string | null>(null);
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
  const collection = focus.kind === "collection" ? collections.find((entry) => entry.id === focus.id) ?? null : null;
  const view = focus.kind === "pdfs" ? "pdfs" : focus.kind === "trash" ? "trash" : focus.kind === "archive" ? "archive"
    : collection ? "collection" : focus.kind === "note" && selectedNote ? "note" : "root";
  const overview = view === "root" || view === "pdfs";
  const titleOf = (note: (typeof state.notes)[number]) => state.drafts[note.id]?.title ?? note.title;
  const current: TreeItem | null = view === "note" && selectedNote ? noteItem(selectedNote, collections, draft.title)
    : view === "collection" && collection ? collectionItem(collection) : null;
  const ancestors = current ? ancestorsOf(collections, current.parentId) : [];
  const pageLabel = view === "trash" ? "Trash" : view === "archive" ? "Archived" : null;
  const breadcrumb = ["Arden", pageLabel ?? ROOT_LABEL, ...ancestors.map((entry) => entry.title), ...(current ? [current.title] : [])].join(" / ");
  const crumbs: TopbarCrumb[] = pageLabel ? [{ label: pageLabel }] : [
    { label: ROOT_LABEL, onSelect: controller.openRoot },
    ...(overview ? [{ label: "Private" }] : []),
    ...ancestors.map((entry) => ({ label: entry.title, onSelect: () => controller.openCollection(entry.id) })),
    ...(current ? [{ label: current.title || "Untitled" }] : []),
  ];
  const pending = selectedNote ? controller.isPending(selectedNote) : false;
  const notice = controller.notice && controller.notice.id !== dismissedNotice ? controller.notice : null;

  const open = (item: TreeItem) => { if (item.kind === "note") controller.openNote(item.id); else controller.openCollection(item.id); };
  const listingActions = (item: TreeItem) => <ItemActionsMenu placement="below"
    triggerClassName="pn-icon-button" label={`Actions for ${item.title}`}
    actions={itemActions(controller, item, () => {
      open(item);
      if (item.kind === "note" && item.note.kind !== "pdf") requestAnimationFrame(focusNoteTitle);
      else controller.startRename(item, "page");
    })} />;

  const headerMenu = (item: TreeItem) => <ItemActionsMenu placement="below" triggerClassName="pn-icon-button pn-header-button"
    label={`More actions for ${item.title}`}
    actions={itemActions(controller, item, item.kind === "note" && item.note.kind !== "pdf"
      ? () => focusNoteTitle()
      : () => controller.startRename(item, "page"))} />;
  const createReviewDraft = sourceVersionId && !isDirty && !saving ? () => {
    setShareOpen(false);
    onCreateReviewDraft(workspaceDraftSourceKey(sourceVersionId));
  } : undefined;
  const sharingActions = serverBacked && <>
    <button type="button" className="secondary-button" disabled={pending || saving || !sourceVersionId} aria-haspopup="dialog"
      onClick={() => setShareOpen(true)}><Icon name="people" size={14} />Share with people</button>
    <button type="button" className="secondary-button" disabled={!createReviewDraft} onClick={createReviewDraft}
      data-tooltip={!createReviewDraft ? "Save your changes before creating a draft" : undefined}>Create review draft</button>
  </>;
  const renamingPage = (id: string) => controller.renaming?.where === "page" && controller.renaming.id === id;
  const openUpload = (folderId: string | null) => {
    controller.dismissActionError();
    setUpload({ folderId });
  };
  const createNote = async (folderId: string | null) => {
    if (await controller.addNote(folderId, "page")) requestAnimationFrame(focusNoteTitle);
  };
  const newMenu = (folderId: string | null) => <details className="workspace-new-menu"
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
    onKeyDown={event => {
      if (event.key !== "Escape" || !event.currentTarget.open) return;
      event.currentTarget.open = false;
      event.currentTarget.querySelector("summary")?.focus();
    }}
    onClick={event => { if ((event.target as HTMLElement).closest("button")) event.currentTarget.open = false; }}>
    <summary className="primary-button pn-root-new-note"><Icon name="plus" size={15} />New<Icon name="chevron" size={11} /></summary>
    <div className="workspace-new-options">
      <button type="button" disabled={loading || busyAction === "create-note"} onClick={() => void createNote(folderId)}>
        <Icon name="document" size={15} />New note
      </button>
      {serverBacked && <button type="button" disabled={loading || busyAction === "upload-pdf"} onClick={() => openUpload(folderId)}>
        <Icon name="pdf" size={15} />Upload PDF
      </button>}
      <button type="button" disabled={loading || busyAction === "create-collection"}
        onClick={() => void controller.createCollection(folderId, "page")}><Icon name="folder-add" size={15} />New folder</button>
    </div>
  </details>;
  const rootItems = overview ? childrenOf(collections, state.notes, null, titleOf) : [];
  if (overview) {
    const rootItemIds = new Set(rootItems.filter(item => item.kind === "note").map(item => item.id));
    for (const note of state.notes) {
      if (!rootItemIds.has(note.id)) rootItems.push(noteItem(note, collections, titleOf(note)));
    }
  }

  return (
    <main id="arden-main" className="workspace-page" aria-labelledby="personal-workspace-title" tabIndex={-1}>
      <WorkspaceTopbar breadcrumb={breadcrumb} crumbs={crumbs} contextOpen={contextOpen} onToggleContext={onToggleContext} />
      <WorkspacePageContent className="personal-content is-single is-editing-note" header={!overview && <WorkspacePageHeader className="personal-title-row"
        title={ROOT_LABEL}
        titleId="personal-workspace-title"
      />}>
        {loading && <p className="island-meta pn-page-status" role="status">Loading Workspace…</p>}
        {busyAction === "import-pdf" && <p className="island-meta pn-page-status" role="status">Reading the PDF…</p>}
        {error && <p className="admin-feedback is-error personal-feedback pn-page-status" role="alert">{error}</p>}
        {actionError && <p className="admin-feedback is-error personal-feedback pn-page-status" role="alert">{actionError}
          {" "}<button type="button" className="pn-link-button" onClick={controller.dismissActionError}>Dismiss</button></p>}
        {notice && <ActionToast key={notice.id} message={notice.message} onDismiss={() => setDismissedNotice(notice.id)} />}
        <div className="personal-grid">
          {view === "note" && current && selectedNote?.kind === "pdf" && <PrivatePdfView key={current.id} itemId={current.id}
            title={current.title} revision={controller.pdfRevision} loadPdf={controller.loadPdf} platform={platform}
            heading={<>
              <span className="pn-page-icon" aria-hidden="true"><Icon name="pdf" size={22} /></span>
              <div className="workspace-item-heading-copy">{renamingPage(current.id)
                ? <CollectionTitleInput title={current.title} emptyMessage="A PDF needs a title." onDone={(value) => {
                  if (value === null) controller.cancelRename();
                  else void controller.commitRename({ kind: "note", id: current.id }, value);
                }} />
                : <h2><button type="button" className="pn-title-button" data-tooltip="Click to rename"
                  onClick={() => controller.startRename({ kind: "note", id: current.id }, "page")}>{current.title}</button></h2>}
              <span className="workspace-format-tag">PDF</span></div>
            </>}
            notice={selectedNote.textAvailable ? undefined
              : <p className="pn-page-meta">AI needs selectable text in this PDF.</p>}
            toolbar={<>
              <FavoriteToggle item={current} controller={controller} disabled={busyAction === "favorite"} />
              <button type="button" className="secondary-button" disabled={busyAction === "replace-pdf"}
                onClick={() => void controller.replacePdf(current.id)}>{busyAction === "replace-pdf" ? "Replacing…" : "Replace file"}</button>
              {sharingActions}
              {headerMenu(current)}
            </>} />}

          {view === "note" && current && selectedNote?.kind !== "pdf" && <PrivateNoteEditor key={current.id} selectedNote={selectedNote} draftTitle={draft.title} draftBody={draft.body} isDirty={isDirty}
            savedMessage={saveMessage || state.savedMessage}
            toolbar={<>
              <FavoriteToggle item={current} controller={controller} disabled={pending || busyAction === "favorite"} />
              <span className="private-state" aria-live="polite">{controller.autosaving ? "Saving…" : isDirty ? "Unsaved changes" : "Saved"}</span>
              <span className="note-toolbar-spacer" />
              {canDiscard && <button type="button" className="secondary-button" onClick={() => setDiscardingId(current.id)}>Discard changes</button>}
              {sharingActions}
              {headerMenu(current)}
              {/* Notes save themselves (decision 0030); a manual save is offered only to retry one that failed. */}
              {error && isDirty && <button type="button" className="secondary-button" disabled={saving}
                onClick={() => void controller.save(platform, organizationId)}>{saving ? "Saving…" : "Try again"}</button>}
            </>}
            platform={platform} organizationId={organizationId} assistantEnabled={serverBacked}
            contextOpen={contextOpen} onToggleContext={onToggleContext} onApplyTemplate={controller.applyTemplate}
            onTitleChange={controller.editTitle} onBodyChange={controller.editBody} />}

          {view === "collection" && collection && current && <section className="pn-page" aria-labelledby="private-collection-title">
            <div className="pn-page-toolbar">
              <span className="note-toolbar-spacer" />
              <FavoriteToggle item={current} controller={controller} disabled={busyAction === "favorite"} />
              <span className="island-chip"><Icon name="lock" size={12} />Only you</span>
              {headerMenu(current)}
            </div>
            <div className="pn-page-body">
              <div className="pn-page-heading">
                <span className="pn-page-icon" aria-hidden="true"><Icon name="folder" size={22} /></span>
                {controller.renaming?.where === "page" && controller.renaming.kind === "collection" && controller.renaming.id === collection.id
                  ? <CollectionTitleInput title={current.title} onDone={(value) => {
                    if (value === null) controller.cancelRename();
                    else void controller.commitRename({ kind: "collection", id: collection.id }, value);
                    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(".pn-title-button")?.focus());
                  }} />
                  : <>
                    <h2 id="private-collection-title">
                      <button type="button" className="pn-title-button" aria-describedby="pn-title-hint" data-tooltip="Click to rename"
                        onClick={() => controller.startRename({ kind: "collection", id: collection.id }, "page")}>{current.title}</button>
                    </h2>
                    <span id="pn-title-hint" className="sr-only">Select to rename this collection</span>
                  </>}
              </div>
              {(() => {
                const children = childrenOf(collections, state.notes, collection.id, titleOf);
                return <>
                  <p className="pn-page-meta">{children.length === 1 ? "1 item" : `${children.length} items`}</p>
                  {children.length ? <ItemListing key={collection.id} items={children} onOpen={open}
                    label="Folder items" searchPlaceholder="Search this folder…" actions={listingActions} /> : <p className="pn-empty-page">This folder is empty.</p>}
                </>;
              })()}
              <div className="pn-page-actions">{newMenu(collection.id)}</div>
            </div>
          </section>}

          <div className="pn-page" hidden={!overview}>
            <div className="pn-page-body workspace-overview">
              <div className="workspace-overview-toolbar">
                <div className="pn-page-heading"><h1 id={overview ? "personal-workspace-title" : undefined}>Private</h1></div>
                <div className="workspace-overview-actions">
                  {onOpenShared && <button type="button" className="secondary-button workspace-compact-route" onClick={onOpenShared}>Shared</button>}
                  {newMenu(null)}
                </div>
              </div>
              <ItemListing key={view === "pdfs" ? "pdfs" : "inventory"} items={rootItems} onOpen={open}
                label="Private items" searchPlaceholder="Search Private…" actions={listingActions}
                pdfOnly={view === "pdfs"} hidden={!overview || (loading && !rootItems.length)}
                noteLocation={item => ancestorsOf(collections, item.parentId).map(folder => folder.title).join(" / ")} />
            </div>
          </div>

          {view === "trash" && <PrivateNotesTrash controller={controller} />}
          {view === "archive" && <PrivateNotesArchive controller={controller} />}
        </div>
      </WorkspacePageContent>
      {upload && <WorkspacePdfUpload uploadError={actionError} onClose={() => setUpload(null)}
        onUpload={(file, name) => controller.uploadPdf(file, name, upload.folderId)} />}
      {shareOpen && view === "note" && selectedNote && <KnowledgeDialog key={selectedNote.id} compact title="Share with people"
        subtitle={selectedNote.title} onClose={() => setShareOpen(false)}>
        <SharePeoplePanel platform={platform} organizationId={organizationId} item={{ id: selectedNote.id, title: selectedNote.title }}
          authorEmail={authorEmail} onBack={() => setShareOpen(false)} onContribute={createReviewDraft} />
      </KnowledgeDialog>}
      {discardingId === selectedId && canDiscard && <DiscardChangesDialog exiting={false} onCancel={() => setDiscardingId(null)} onDiscard={() => {
        const wasNew = selectedNote ? controller.isPending(selectedNote) : false;
        controller.discardSelected(); setDiscardingId(null);
        if (wasNew) {
          controller.openRoot();
          requestAnimationFrame(() => document.querySelector<HTMLElement>(".workspace-overview .pn-root-new-note")?.focus());
        } else focusNoteTitle();
      }} />}
    </main>
  );
}
