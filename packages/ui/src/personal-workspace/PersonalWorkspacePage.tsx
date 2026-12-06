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
import { IslandPagination } from "../shared/IslandPagination";
import { IslandCell, IslandRow } from "../shared/IslandTable";
import { useListPage } from "../shared/useListPage";
import {
  WorkspaceBrowseControls, WorkspaceFileViews, WorkspaceFilterField, workspaceDateCutoff, workspaceDateOptions,
  workspaceFilterLabel, workspaceFormatOptions,
} from "./WorkspaceBrowseControls";
import { WorkspaceFilesTable } from "./WorkspaceFilesTable";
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

const privateFormats = [...workspaceFormatOptions, { value: "Folder", label: "Folder" }];
const privateFavorites = [{ value: "", label: "All items" }, { value: "yes", label: "Favorites only" }];
const privateSort = [
  { value: "", label: "Folder order" },
  { value: "title", label: "Name A to Z" },
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
];
const privateFormat = (item: TreeItem) => item.kind === "collection" ? "Folder" : item.note.kind === "pdf" ? "PDF" : "Note";
const dateAdded = (item: TreeItem) => item.kind === "collection" ? item.collection.createdAt : item.note.createdAt;

/** Keeps direct children as the default view; searches and filters can surface nested items. */
function ItemListing({ items, onOpen, folderPath, label, searchPlaceholder, actions, pdfOnly = false, hidden = false, loading = false, error }: {
  items: TreeItem[]; onOpen: (item: TreeItem) => void;
  folderPath?: (id: string) => string;
  label: string; searchPlaceholder: string;
  actions: (item: TreeItem) => ReactNode;
  pdfOnly?: boolean;
  hidden?: boolean;
  loading?: boolean;
  error?: string | null;
}) {
  const [query, setQuery] = useState("");
  const [chosenFormat, setFormat] = useState<string | null>(null);
  const [folder, setFolder] = useState("");
  const [favorite, setFavorite] = useState("");
  const [days, setDays] = useState("");
  const [sort, setSort] = useState("");
  const format = chosenFormat ?? (pdfOnly ? "PDF" : "");
  const paths = new Map<string, string>();
  for (const { parentId } of items) {
    if (parentId && folderPath && !paths.has(parentId)) paths.set(parentId, folderPath(parentId));
  }
  const folderOptions = [
    { value: "", label: "All folders" }, { value: "root", label: "Private root" },
    ...Array.from(paths, ([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)),
  ];
  const activeLabels = [workspaceFilterLabel(privateFormats, format), workspaceFilterLabel(folderOptions, folder),
    workspaceFilterLabel(privateFavorites, favorite), workspaceFilterLabel(workspaceDateOptions, days),
    workspaceFilterLabel(privateSort, sort)].filter(Boolean);
  const hasScopeFilter = Boolean(format || folder || favorite || days);
  const needle = query.trim().toLocaleLowerCase();
  const cutoff = workspaceDateCutoff(days);
  const matching = items.filter(item => (!format || privateFormat(item) === format)
    && (!folder || (item.parentId ?? "root") === folder)
    && (!favorite || item.favoritedAt)
    && (cutoff === null || Date.parse(dateAdded(item) ?? "") >= cutoff)
    && (needle || hasScopeFilter || !folderPath || !item.parentId)
    && (!needle || [item.title, paths.get(item.parentId ?? "")]
      .some(value => value?.toLocaleLowerCase().includes(needle))));
  if (sort) matching.sort((a, b) => {
    if (sort !== "title") {
      const left = dateAdded(a);
      const right = dateAdded(b);
      if (left && right && left !== right) return sort === "newest" ? right.localeCompare(left) : left.localeCompare(right);
      if (Boolean(left) !== Boolean(right)) return left ? -1 : 1;
    }
    return a.title.localeCompare(b.title);
  });
  const { visible, pager } = useListPage(matching, JSON.stringify([needle, format, folder, favorite, days, sort]));
  return <div className="workspace-item-list" hidden={hidden}>
    <WorkspaceBrowseControls query={query} onSearch={setQuery} placeholder={searchPlaceholder} activeLabels={activeLabels}
      onClear={() => { setFormat(""); setFolder(""); setFavorite(""); setDays(""); setSort(""); }}>
      <WorkspaceFilterField label="Format" value={format} onChange={setFormat} options={privateFormats} />
      {folderPath && <WorkspaceFilterField label="Folder" value={folder} onChange={setFolder} options={folderOptions} />}
      <WorkspaceFilterField label="Favorites" value={favorite} onChange={setFavorite} options={privateFavorites} />
      <WorkspaceFilterField label="Date added" value={days} onChange={setDays} options={workspaceDateOptions} />
      <WorkspaceFilterField label="Sort by" value={sort} onChange={setSort} options={privateSort} />
    </WorkspaceBrowseControls>
    <WorkspaceFilesTable label={label} dateLabel="Date added" footer={pager.total > pager.pageSize
      ? <IslandPagination label={label} noun="items" {...pager} />
      : !visible.length && <p className="workspace-table-status" role={error ? "alert" : "status"}>{error || (loading ? "Loading Workspace…"
        : needle || activeLabels.length ? "No matching files." : "No private items yet.")}</p>}>
      {visible.map(item => {
        const added = dateAdded(item);
        return <IslandRow className="library-row" key={`${item.kind}:${item.id}`}>
          <IslandCell className="island-row-cell is-name">
            <button type="button" className="island-row-name library-row-name" onClick={() => onOpen(item)}
              aria-label={item.kind === "note" ? `${item.title} ${privateFormat(item)}` : item.title}>
              <span className="library-row-icon"><Icon name={itemIcon(item)} size={16} /></span>
              <span className="library-row-copy"><strong>{item.title}</strong>
                <span className="workspace-item-meta">
                  <span className="workspace-format-tag">{privateFormat(item)}</span>
                  {item.parentId && paths.has(item.parentId) && <span>{paths.get(item.parentId)}</span>}
                </span>
              </span>
            </button>
          </IslandCell>
          <IslandCell className="island-row-cell library-row-date">
            {added && <time dateTime={added}>{libraryDateLabel(added)}</time>}
          </IslandCell>
          <IslandCell className="island-row-cell release-document-actions">{actions(item)}</IslandCell>
        </IslandRow>;
      })}
    </WorkspaceFilesTable>
    {visible.length > 0 && (needle || activeLabels.length > 0) &&
      <p className="sr-only" role="status">{pager.total} matching {pager.total === 1 ? "item" : "items"}</p>}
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
  const statusClass = overview ? "" : " pn-page-status";
  const actionStatus = <>
    {busyAction === "import-pdf" && <p className={`island-meta${statusClass}`} role="status">Reading the PDF…</p>}
    {actionError && <p className={`admin-feedback is-error personal-feedback${statusClass}`} role="alert">{actionError}
      {" "}<button type="button" className="pn-link-button" onClick={controller.dismissActionError}>Dismiss</button></p>}
  </>;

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
    for (const folder of collections) {
      if (folder.parentId) rootItems.push(collectionItem(folder));
    }
    for (const note of state.notes) {
      if (!rootItemIds.has(note.id)) rootItems.push(noteItem(note, collections, titleOf(note)));
    }
  }

  return (
    <main id="arden-main" className={`workspace-page${overview ? " workspace-inventory-page" : ""}`} aria-labelledby="personal-workspace-title" tabIndex={-1}>
      <WorkspaceTopbar breadcrumb={breadcrumb} crumbs={crumbs} contextOpen={contextOpen} onToggleContext={onToggleContext} />
      <WorkspacePageContent className={overview ? "workspace-inventory-content" : "personal-content is-single is-editing-note"}
        scrollClassName={overview ? "workspace-inventory-scroll" : ""} header={!overview && <WorkspacePageHeader className="personal-title-row"
        title={ROOT_LABEL}
        titleId="personal-workspace-title"
      />}>
        {!overview && loading && <p className="island-meta pn-page-status" role="status">Loading Workspace…</p>}
        {!overview && error && <p className="admin-feedback is-error personal-feedback pn-page-status" role="alert">{error}</p>}
        {!overview && actionStatus}
        {notice && <ActionToast key={notice.id} message={notice.message} onDismiss={() => setDismissedNotice(notice.id)} />}
        <div className={overview ? undefined : "personal-grid"}>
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

          <div hidden={!overview}>
            <div className="workspace-overview">
              <div className="workspace-overview-toolbar">
                <div className="pn-page-heading"><h1 id={overview ? "personal-workspace-title" : undefined}>Private</h1></div>
                <div className="workspace-overview-actions">
                  {newMenu(null)}
                </div>
              </div>
              <WorkspaceFileViews current="Private" onSwitch={onOpenShared} />
              <ItemListing key={view === "pdfs" ? "pdfs" : "inventory"} items={rootItems} onOpen={open}
                label="Private items" searchPlaceholder="Search Private…" actions={listingActions}
                pdfOnly={view === "pdfs"} hidden={!overview} loading={loading} error={!rootItems.length ? error : undefined}
                folderPath={id => ancestorsOf(collections, id).map(folder => folder.title).join(" / ")} />
              {overview && error && rootItems.length > 0 && <p className="admin-feedback is-error personal-feedback" role="alert">{error}</p>}
              {overview && actionStatus}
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
