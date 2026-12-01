import { useEffect, useReducer, useRef, useState } from "react";
import { ApiError } from "../shared/api-client";
import { createNotePreview, getNoteDraft, isNoteDirty, notePreviewReducer } from "./noteDraftModel";
import { createDemoBackend, createServerBackend } from "./privateNotesBackend";
import { choosePdfFile, mergePdfIntoNote, PdfImportError, readPdfText, readPdfUpload } from "./pdfImport";
import { ancestorsOf, itemSubtree, notesIn, placeNote, placementOf, ROOT_LABEL, serverIndex, UNTITLED_COLLECTION, UNTITLED_NOTE } from "./privateNotesModel";
const CONFLICT_MESSAGE = "This note has changed. Copy your edits, then refresh the page.";
/** Decision 0030: an edit is saved this long after typing stops (and at once when another note is opened). */
export const AUTOSAVE_DELAY_MS = 1500;
const isPending = (note) => note.updatedLabel === "Not saved";
function withoutVersion({ version: _version, ...note }) {
    return note;
}
function actionMessage(cause, fallback) {
    if (cause instanceof ApiError && cause.code === "VERSION_CONFLICT")
        return CONFLICT_MESSAGE;
    if (cause instanceof ApiError && cause.status === 404)
        return "This item is no longer available. Your notes were refreshed.";
    return cause instanceof Error && cause.message ? cause.message : fallback;
}
export function usePrivateNotes(initialNotes, initialCollections = []) {
    const [state, dispatch] = useReducer(notePreviewReducer, initialNotes, createNotePreview);
    const [collections, setCollections] = useState(initialCollections);
    const [trash, setTrash] = useState([]);
    const [serverBacked, setServerBacked] = useState(false);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [saveMessage, setSaveMessage] = useState("");
    const [actionError, setActionError] = useState("");
    const [busyAction, setBusyAction] = useState(null);
    const [notice, setNotice] = useState(null);
    const [trashLoading, setTrashLoading] = useState(false);
    const [trashError, setTrashError] = useState("");
    const [archive, setArchive] = useState([]);
    const [archiveHasMore, setArchiveHasMore] = useState(false);
    const [archiveLoading, setArchiveLoading] = useState(false);
    const [archiveError, setArchiveError] = useState("");
    const [focus, setFocus] = useState({ kind: "note" });
    const [expanded, setExpanded] = useState(() => new Set());
    const [treeOpen, setTreeOpen] = useState(true);
    const [renaming, setRenaming] = useState(null);
    const [trashConfirm, setTrashConfirm] = useState(null);
    const backend = useRef(null);
    if (!backend.current)
        backend.current = createDemoBackend({ notes: initialNotes, collections: initialCollections });
    const versions = useRef(new Map(initialNotes.map((note) => [note.id, 1])));
    const loadGeneration = useRef(0);
    const noticeId = useRef(0);
    const latest = useRef({ state, collections, trash, archive });
    latest.current = { state, collections, trash, archive };
    const selectedNote = state.notes.find((note) => note.id === state.selectedId) ?? null;
    const draft = selectedNote ? getNoteDraft(state, selectedNote) : { title: "", body: "" };
    const hasUnsavedDrafts = state.notes.some((note) => isNoteDirty(state, note) || isPending(note));
    useEffect(() => {
        if (!hasUnsavedDrafts)
            return;
        const warnOnUnload = (event) => event.preventDefault();
        window.addEventListener("beforeunload", warnOnUnload);
        return () => window.removeEventListener("beforeunload", warnOnUnload);
    }, [hasUnsavedDrafts]);
    const announce = (message) => setNotice({ id: ++noticeId.current, message });
    const expand = (...ids) => setExpanded((current) => {
        const next = new Set(current);
        for (const id of ids)
            if (id)
                next.add(id);
        return next;
    });
    const expandPath = (parentId, extra) => expand(...ancestorsOf(latest.current.collections, parentId).map((collection) => collection.id), extra);
    const rememberVersions = (notes) => { for (const note of notes)
        versions.current.set(note.id, note.version); };
    const findNote = (id) => latest.current.state.notes.find((note) => note.id === id);
    const findCollection = (id) => latest.current.collections.find((collection) => collection.id === id);
    const titleOf = (item) => item.kind === "note"
        ? (findNote(item.id)?.title || UNTITLED_NOTE) : (findCollection(item.id)?.title || UNTITLED_COLLECTION);
    const isUnsaved = (note) => isPending(note) || isNoteDirty(latest.current.state, note);
    /** Reloads notes, collections and trash; unsaved drafts keep their content and the version they were based on. */
    const refresh = async () => {
        const generation = loadGeneration.current;
        try {
            const loaded = await backend.current.load();
            if (generation !== loadGeneration.current)
                return;
            const current = latest.current.state;
            for (const note of loaded.notes) {
                const local = current.notes.find((entry) => entry.id === note.id);
                if (!local || !isNoteDirty(current, local))
                    versions.current.set(note.id, note.version);
            }
            dispatch({ type: "merge", notes: loaded.notes.map(withoutVersion) });
            setCollections(loaded.collections);
            setTrash(loaded.trash);
            setFocus((focus) => focus.kind === "collection" && !loaded.collections.some((collection) => collection.id === focus.id) ? { kind: "root" } : focus);
        }
        catch (cause) {
            if (generation === loadGeneration.current)
                setActionError(actionMessage(cause, "Couldn’t refresh Private."));
        }
    };
    /** Runs one organization action; failures are shown and followed by a refresh so the tree matches the server. */
    const run = async (label, work, apply, fallback = "This action couldn’t be completed.") => {
        const generation = loadGeneration.current;
        setActionError("");
        setBusyAction(label);
        try {
            const result = await work(backend.current);
            if (generation !== loadGeneration.current)
                return false;
            apply(result);
            return true;
        }
        catch (cause) {
            if (generation !== loadGeneration.current)
                return false;
            setActionError(actionMessage(cause, fallback));
            await refresh();
            return false;
        }
        finally {
            if (generation === loadGeneration.current)
                setBusyAction(null);
        }
    };
    const clearTransient = () => {
        setSaving(false);
        setError("");
        setSaveMessage("");
        setActionError("");
        setBusyAction(null);
        setNotice(null);
        setTrashError("");
        setTrashLoading(false);
        setArchive([]);
        setArchiveHasMore(false);
        setArchiveError("");
        setArchiveLoading(false);
        setRenaming(null);
        setTrashConfirm(null);
        setFocus({ kind: "note" });
        setExpanded(new Set());
        versions.current.clear();
    };
    const connectServer = async (platform, organizationId) => {
        const generation = ++loadGeneration.current;
        backend.current = createServerBackend(platform, organizationId);
        setServerBacked(true);
        setLoading(true);
        clearTransient();
        setCollections([]);
        setTrash([]);
        dispatch({ type: "reset", notes: [] });
        try {
            const loaded = await backend.current.load();
            if (generation !== loadGeneration.current)
                return;
            rememberVersions(loaded.notes);
            setCollections(loaded.collections);
            setTrash(loaded.trash);
            dispatch({ type: "reset", notes: loaded.notes.map(withoutVersion) });
        }
        catch (cause) {
            if (generation === loadGeneration.current) {
                dispatch({ type: "reset", notes: [] });
                setError(cause instanceof Error ? cause.message : "Couldn’t load Private.");
            }
        }
        finally {
            if (generation === loadGeneration.current)
                setLoading(false);
        }
    };
    /** Starts a never-saved note, optionally inside a collection; it reaches the server on Save. */
    const createNote = (collectionId = null) => {
        setError("");
        setSaveMessage("");
        const note = { id: `pending-${crypto.randomUUID()}`, title: UNTITLED_NOTE, body: "", updatedLabel: "Not saved", collectionId };
        dispatch({ type: "create", note });
        setFocus({ kind: "note" });
        setTreeOpen(true);
        if (collectionId)
            expandPath(collectionId, collectionId);
        return note.id;
    };
    /** Notes being saved now, and notes whose last save hit a version conflict (no more autosave until reload). */
    const inFlight = useRef(new Set());
    const conflicted = useRef(new Set());
    const autosaveTimer = useRef(null);
    const [savingId, setSavingId] = useState(null);
    /** Saves one note's draft; `auto` saves skip notes with a conflict and report errors without blocking typing. */
    const saveNote = async (noteId, auto = false) => {
        const current = latest.current.state;
        const note = current.notes.find((entry) => entry.id === noteId);
        if (!note || inFlight.current.has(noteId))
            return;
        if (!isPending(note) && !isNoteDirty(current, note))
            return;
        if (auto && conflicted.current.has(noteId))
            return;
        // A never-saved note is created by autosave only once it has content of its own.
        const content = getNoteDraft(current, note);
        if (auto && isPending(note) && !content.body.trim() && (!content.title.trim() || content.title === UNTITLED_NOTE))
            return;
        const generation = loadGeneration.current;
        inFlight.current.add(noteId);
        setSavingId(noteId);
        const selected = current.selectedId === noteId;
        if (selected) {
            setSaving(true);
            setError("");
            setSaveMessage("");
        }
        try {
            const result = isPending(note)
                ? await backend.current.createNote({ title: content.title, body: content.body, collectionId: note.collectionId ?? null })
                : await backend.current.updateNote(note.id, versions.current.get(note.id) ?? 0, content);
            if (generation !== loadGeneration.current)
                return;
            versions.current.set(result.id, result.version);
            conflicted.current.delete(noteId);
            dispatch({ type: "saved", previousId: note.id, note: withoutVersion(result), sent: content });
            if (latest.current.state.selectedId === noteId)
                setSaveMessage(auto ? "" : "Saved");
        }
        catch (cause) {
            if (generation !== loadGeneration.current)
                return;
            const conflict = cause instanceof ApiError && cause.code === "VERSION_CONFLICT";
            if (conflict)
                conflicted.current.add(noteId);
            const message = conflict ? CONFLICT_MESSAGE : cause instanceof Error && cause.message ? cause.message : "The note was not saved.";
            if (latest.current.state.selectedId === noteId)
                setError(message);
            else
                setActionError(`“${content.title || UNTITLED_NOTE}” was not saved: ${message}`);
        }
        finally {
            inFlight.current.delete(noteId);
            if (generation === loadGeneration.current) {
                setSavingId((currentId) => currentId === noteId ? null : currentId);
                if (selected)
                    setSaving(false);
            }
        }
    };
    const save = async (_platform, _organizationId) => {
        if (!selectedNote)
            return;
        // A manual Save retries a note that had a conflict, so the conflict message comes back if it still applies.
        conflicted.current.delete(selectedNote.id);
        await saveNote(selectedNote.id);
    };
    /** Saves every note with unsaved edits; used by the autosave timer and when another note is opened. */
    const autosaveAll = () => {
        if (autosaveTimer.current !== null) {
            window.clearTimeout(autosaveTimer.current);
            autosaveTimer.current = null;
        }
        const current = latest.current.state;
        for (const note of current.notes) {
            if (isPending(note) || isNoteDirty(current, note))
                void saveNote(note.id, true);
        }
    };
    // Decision 0030: autosave once typing pauses. Re-armed on every draft change; saves that finish while the
    // user kept typing leave the newer draft dirty, which arms the timer again.
    useEffect(() => {
        if (autosaveTimer.current !== null)
            window.clearTimeout(autosaveTimer.current);
        autosaveTimer.current = null;
        if (!hasUnsavedDrafts)
            return;
        autosaveTimer.current = window.setTimeout(() => { autosaveTimer.current = null; autosaveAll(); }, AUTOSAVE_DELAY_MS);
        return () => { if (autosaveTimer.current !== null)
            window.clearTimeout(autosaveTimer.current); autosaveTimer.current = null; };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- re-arm only when drafts change or a save finishes
    }, [state.drafts, state.notes, savingId]);
    const reset = (notes, seedCollections) => {
        const seedNotes = notes ?? initialNotes;
        const seed = seedCollections ?? (notes ? [] : initialCollections);
        loadGeneration.current += 1;
        backend.current = createDemoBackend({ notes: seedNotes, collections: seed });
        setServerBacked(false);
        setLoading(false);
        clearTransient();
        for (const note of seedNotes)
            versions.current.set(note.id, 1);
        setCollections(seed);
        setTrash([]);
        setTreeOpen(true);
        dispatch({ type: "reset", notes: seedNotes });
    };
    const openNote = (id) => {
        const note = findNote(id);
        if (!note)
            return;
        if (latest.current.state.selectedId && latest.current.state.selectedId !== id)
            autosaveAll();
        setError("");
        setSaveMessage("");
        dispatch({ type: "select", id });
        setFocus({ kind: "note" });
        expandPath(note.collectionId ?? null);
    };
    const openCollection = (id) => {
        const collection = findCollection(id);
        if (!collection)
            return;
        setFocus({ kind: "collection", id });
        expandPath(collection.parentId, id);
    };
    const loadTrash = async () => {
        const generation = loadGeneration.current;
        setTrashLoading(true);
        setTrashError("");
        try {
            const items = await backend.current.loadTrash();
            if (generation === loadGeneration.current)
                setTrash(items);
        }
        catch (cause) {
            if (generation === loadGeneration.current)
                setTrashError(actionMessage(cause, "Trash could not be loaded."));
        }
        finally {
            if (generation === loadGeneration.current)
                setTrashLoading(false);
        }
    };
    const loadArchive = async () => {
        const generation = loadGeneration.current;
        setArchiveLoading(true);
        setArchiveError("");
        try {
            const list = await backend.current.loadArchive();
            if (generation !== loadGeneration.current)
                return;
            setArchive(list.items);
            setArchiveHasMore(list.hasMore);
        }
        catch (cause) {
            if (generation === loadGeneration.current)
                setArchiveError(actionMessage(cause, "Archived notes could not be loaded."));
        }
        finally {
            if (generation === loadGeneration.current)
                setArchiveLoading(false);
        }
    };
    /** Creates a saved note straight away (titled "Untitled private note") and opens its inline rename. */
    const addNote = (collectionId = null, where = "tree") => run("create-note", (service) => service.createNote({ title: UNTITLED_NOTE, body: "", collectionId }), (note) => {
        rememberVersions([note]);
        dispatch({ type: "upsert", notes: [withoutVersion(note)] });
        dispatch({ type: "select", id: note.id });
        setFocus({ kind: "note" });
        setTreeOpen(true);
        if (collectionId)
            expandPath(collectionId, collectionId);
        setRenaming(where === "tree" ? { kind: "note", id: note.id, where } : null);
    }, "The note couldn’t be created.");
    /**
     * Spec F03-PDF revision 2: reads a PDF's text in this browser and adds it to the note `noteId`, which opens.
     * The text becomes an ordinary edit, so autosave (or Save) stores it and Discard changes undoes it.
     * Errors are shown like any other action error and leave the note unchanged.
     */
    const importPdf = (noteId, file) => run("import-pdf", async () => {
        const pdf = await readPdfText(file);
        const note = findNote(noteId);
        if (!note)
            throw new PdfImportError("This note is no longer available.");
        return mergePdfIntoNote(getNoteDraft(latest.current.state, note), pdf, UNTITLED_NOTE);
    }, ({ title, body, imported }) => {
        if (latest.current.state.selectedId !== noteId)
            openNote(noteId);
        else
            setFocus({ kind: "note" });
        setSaveMessage("");
        dispatch({ type: "edit", field: "body", value: body });
        dispatch({ type: "edit", field: "title", value: title });
        const pages = `${imported.totalPages} ${imported.totalPages === 1 ? "page" : "pages"}`;
        const included = imported.importedPages === 0 ? "part of the first page" : `the first ${imported.importedPages} of ${pages}`;
        announce(imported.truncated
            ? `Imported ${included}: the rest doesn’t fit in this note`
            : `Imported “${imported.title}” (${pages})`);
    }, "The PDF couldn’t be imported.");
    /** Opens the file picker (must run inside the click) and imports the chosen PDF into the note. */
    const pickPdf = async (noteId) => {
        const generation = loadGeneration.current;
        const file = await choosePdfFile();
        return file && generation === loadGeneration.current ? importPdf(noteId, file) : false;
    };
    /** Counts file replacements so an open PDF item reloads its file (its version id stays the same). */
    const [pdfRevision, setPdfRevision] = useState(0);
    /**
     * Decision 0034 (spec F03-FILE): keeps an original PDF in Private, inside `collectionId` or the root, and opens it.
     * Opens the file picker, so it must run inside the click.
     */
    const uploadPdf = async (collectionId = null) => {
        const generation = loadGeneration.current;
        const file = await choosePdfFile();
        if (!file || generation !== loadGeneration.current)
            return false;
        return run("upload-pdf", async (service) => service.createPdf({ ...(await readPdfUpload(file)), collectionId }), (note) => {
            rememberVersions([note]);
            dispatch({ type: "upsert", notes: [withoutVersion(note)] });
            dispatch({ type: "select", id: note.id });
            setFocus({ kind: "note" });
            setTreeOpen(true);
            if (collectionId)
                expandPath(collectionId, collectionId);
            announce(note.textAvailable ? `Added “${note.title}”` : `Added “${note.title}”. AI needs selectable text`);
        }, "The PDF couldn’t be added.");
    };
    /** Replaces a PDF item's file with another PDF; the title, place and favorites stay. */
    const replacePdf = async (noteId) => {
        const generation = loadGeneration.current;
        const file = await choosePdfFile();
        if (!file || generation !== loadGeneration.current)
            return false;
        return run("replace-pdf", async (service) => {
            const upload = await readPdfUpload(file);
            return service.replacePdf(noteId, versions.current.get(noteId) ?? 0, { pdfBase64: upload.pdfBase64, text: upload.text });
        }, (note) => {
            rememberVersions([note]);
            dispatch({ type: "upsert", notes: [withoutVersion(note)] });
            setPdfRevision((revision) => revision + 1);
            announce("Replaced the file");
        }, "The file couldn’t be replaced.");
    };
    // Stable across renders so a viewer can depend on it; it always reads the current backend.
    const loadPdf = useRef((noteId) => backend.current.loadPdf(noteId)).current;
    const createCollection = (parentId = null, where = "tree") => run("create-collection", (service) => service.createCollection(UNTITLED_COLLECTION, parentId), (collection) => {
        setCollections((current) => [...current, collection]);
        setTreeOpen(true);
        expandPath(parentId, collection.id);
        if (parentId)
            expand(parentId);
        setFocus({ kind: "collection", id: collection.id });
        setRenaming({ kind: "collection", id: collection.id, where });
    }, "The collection couldn’t be created.");
    const commitRename = async (item, value) => {
        setRenaming(null);
        const title = value.trim();
        if (item.kind === "collection") {
            const collection = findCollection(item.id);
            if (!collection || (title || UNTITLED_COLLECTION) === collection.title)
                return;
            await run("rename", (service) => service.updateCollection(item.id, { title }), (updated) => {
                setCollections((current) => current.map((entry) => entry.id === updated.id ? updated : entry));
            }, "The collection couldn’t be renamed.");
            return;
        }
        const note = findNote(item.id);
        if (!note)
            return;
        if (isPending(note)) {
            dispatch({ type: "draftTitle", id: note.id, title: title || UNTITLED_NOTE });
            return;
        }
        if ((title || UNTITLED_NOTE) === note.title)
            return;
        // A rename is a new version of the saved content; unsaved body edits stay in the draft.
        // A PDF item takes a title only (decision 0034).
        const renamed = note.kind === "pdf" ? { title: title || UNTITLED_NOTE } : { title: title || UNTITLED_NOTE, body: note.body };
        await run("rename", (service) => service.updateNote(note.id, versions.current.get(note.id) ?? 0, renamed), (result) => {
            versions.current.set(result.id, result.version);
            const hadDraft = Boolean(latest.current.state.drafts[note.id]);
            dispatch({ type: "upsert", notes: [withoutVersion(result)] });
            if (hadDraft)
                dispatch({ type: "draftTitle", id: note.id, title: result.title });
        }, "The note couldn’t be renamed.");
    };
    const toggleFavorite = (item) => {
        if (item.kind === "note") {
            const note = findNote(item.id);
            if (!note || isPending(note))
                return Promise.resolve(false);
            const favorite = !note.favoritedAt;
            return run("favorite", (service) => service.favoriteNote(note.id, favorite), (placement) => {
                const current = findNote(note.id);
                if (current)
                    dispatch({ type: "upsert", notes: [{ ...current, collectionId: placement.collectionId, favoritedAt: placement.favoritedAt }] });
                announce(favorite ? `Added “${titleOf(item)}” to favorites` : "Removed from favorites");
            }, "Favorites couldn’t be updated.");
        }
        const collection = findCollection(item.id);
        if (!collection)
            return Promise.resolve(false);
        const favorite = !collection.favoritedAt;
        return run("favorite", (service) => service.favoriteCollection(collection.id, favorite), (updated) => {
            setCollections((current) => current.map((entry) => entry.id === updated.id ? updated : entry));
            announce(favorite ? `Added “${updated.title}” to favorites` : "Removed from favorites");
        }, "Favorites couldn’t be updated.");
    };
    const duplicate = (item) => {
        const title = titleOf(item);
        if (item.kind === "note") {
            const note = findNote(item.id);
            if (!note || isPending(note))
                return Promise.resolve(false);
            return run("duplicate", (service) => service.duplicateNote(note.id), (copy) => {
                rememberVersions([copy]);
                dispatch({ type: "upsert", notes: [withoutVersion(copy)] });
                dispatch({ type: "select", id: copy.id });
                setFocus({ kind: "note" });
                announce(`Duplicated “${title}”`);
            }, "The note couldn’t be duplicated.");
        }
        return run("duplicate", (service) => service.duplicateCollection(item.id), (copy) => {
            rememberVersions(copy.notes);
            setCollections((current) => [...current.filter((entry) => !copy.collections.some((added) => added.id === entry.id)), ...copy.collections]);
            dispatch({ type: "upsert", notes: copy.notes.map(withoutVersion) });
            expandPath(copy.collection.parentId);
            setFocus({ kind: "collection", id: copy.collection.id });
            announce(`Duplicated “${title}”`);
        }, "The collection couldn’t be duplicated.");
    };
    /**
     * Places a note at `index` of the displayed notes of `parentId` (null index = last) — drag and drop,
     * Move up/down and Move to (spec F03-ARR). The tree updates at once; a failure refreshes it from the server.
     */
    const placeNoteAt = (noteId, parentId, index, message) => {
        const note = findNote(noteId);
        if (!note)
            return Promise.resolve(false);
        const { state: current, collections: currentCollections } = latest.current;
        const changed = placeNote(currentCollections, current.notes, noteId, parentId, index);
        const displayed = notesIn(currentCollections, current.notes, parentId).filter((entry) => entry.id !== noteId);
        dispatch({ type: "upsert", notes: changed });
        if (parentId)
            expandPath(parentId, parentId);
        const done = () => { if (message)
            announce(message); };
        // A never-saved note has no server placement yet; it moves locally and is created there on Save.
        if (isPending(note)) {
            done();
            return Promise.resolve(true);
        }
        const remoteIndex = index === null ? null : serverIndex(displayed, index, isPending);
        return run("move", (service) => service.moveNote(noteId, parentId, remoteIndex), (placement) => {
            const latestNote = findNote(noteId);
            if (latestNote)
                dispatch({ type: "upsert", notes: [{ ...latestNote, collectionId: placement.collectionId,
                            favoritedAt: placement.favoritedAt, position: placement.position }] });
            done();
        }, "The note couldn’t be moved.");
    };
    /** Keyboard alternative to dragging: one step up or down among the notes of the same place. */
    const shiftNote = (noteId, delta) => {
        const note = findNote(noteId);
        if (!note)
            return Promise.resolve(false);
        const { state: current, collections: currentCollections } = latest.current;
        const parentId = placementOf(note, currentCollections);
        const siblings = notesIn(currentCollections, current.notes, parentId);
        const from = siblings.findIndex((entry) => entry.id === noteId);
        const to = from + delta;
        if (from < 0 || to < 0 || to >= siblings.length)
            return Promise.resolve(false);
        return placeNoteAt(noteId, parentId, to, delta < 0 ? "Moved up" : "Moved down");
    };
    const moveTo = (item, destinationId) => {
        const destination = destinationId ? findCollection(destinationId)?.title ?? UNTITLED_COLLECTION : ROOT_LABEL;
        const done = () => { if (destinationId)
            expandPath(destinationId, destinationId); announce(`Moved to ${destination}`); };
        if (item.kind === "note")
            return placeNoteAt(item.id, destinationId, null, `Moved to ${destination}`);
        return run("move", (service) => service.updateCollection(item.id, { parentId: destinationId }), (updated) => {
            setCollections((current) => current.map((entry) => entry.id === updated.id ? updated : entry));
            done();
        }, "The collection couldn’t be moved.");
    };
    const subtreeNotes = (item) => {
        const { state: current, collections: currentCollections } = latest.current;
        const { noteIds, collectionIds } = itemSubtree(currentCollections, current.notes, item);
        return { notes: current.notes.filter((note) => noteIds.has(note.id)), collectionIds };
    };
    const trashItem = (item) => {
        const title = titleOf(item);
        const { notes, collectionIds } = subtreeNotes(item);
        const pending = notes.filter(isPending).map((note) => note.id);
        const onlyLocal = item.kind === "note" && pending.includes(item.id);
        if (onlyLocal) {
            // A never-saved note has nothing on the server to trash; it is discarded locally.
            dispatch({ type: "remove", ids: [item.id] });
            return Promise.resolve(true);
        }
        return run("trash", (service) => service.trash(item), (entry) => {
            dispatch({ type: "remove", ids: notes.map((note) => note.id) });
            setCollections((current) => current.filter((collection) => !collectionIds.has(collection.id)));
            setTrash((current) => [entry, ...current.filter((existing) => existing.batchId !== entry.batchId)]);
            setFocus((focus) => focus.kind === "collection" && collectionIds.has(focus.id) ? { kind: "root" } : focus);
            setRenaming(null);
            announce(`Moved “${title}” to trash`);
        }, "This couldn’t be moved to trash.");
    };
    /** Archive hides a saved note from the tree, favorites and lists without deleting it (spec F03-ARR). */
    const archiveNote = (noteId) => {
        const note = findNote(noteId);
        if (!note || isUnsaved(note))
            return Promise.resolve(false);
        const title = titleOf({ kind: "note", id: noteId });
        const parentId = placementOf(note, latest.current.collections);
        return run("archive", (service) => service.archiveNote(noteId), () => {
            const archivedAt = new Date().toISOString();
            const parent = parentId ? findCollection(parentId) : undefined;
            dispatch({ type: "remove", ids: [noteId] });
            setArchive((current) => [{ id: noteId, title: note.title, collectionId: parent?.id ?? null, collectionTitle: parent?.title ?? null,
                    archivedAt, createdAt: note.createdAt ?? archivedAt, updatedAt: note.createdAt ?? archivedAt },
                ...current.filter((entry) => entry.id !== noteId)]);
            setFocus((focus) => focus.kind === "note" && latest.current.state.selectedId === noteId
                ? parent ? { kind: "collection", id: parent.id } : { kind: "root" } : focus);
            setRenaming(null);
            announce(`Archived “${title}”`);
        }, "The note couldn’t be archived.");
    };
    /** Back to its collection (or the root when that collection is gone), shown first there. */
    const unarchiveNote = (noteId) => {
        const entry = latest.current.archive.find((item) => item.id === noteId);
        return run("unarchive", (service) => service.unarchiveNote(noteId), (note) => {
            rememberVersions([note]);
            dispatch({ type: "upsert", notes: [withoutVersion(note)] });
            setArchive((current) => current.filter((item) => item.id !== noteId));
            setTreeOpen(true);
            if (note.collectionId)
                expandPath(note.collectionId, note.collectionId);
            const destination = note.collectionId ? findCollection(note.collectionId)?.title ?? UNTITLED_COLLECTION : ROOT_LABEL;
            announce(`Restored “${entry?.title || note.title || UNTITLED_NOTE}” to ${destination}`);
        }, "This note couldn’t be unarchived.");
    };
    /** Delete in the Archived view is the regular Move to trash: the note stays restorable for 30 days. */
    const trashArchived = (noteId) => {
        const entry = latest.current.archive.find((item) => item.id === noteId);
        return run("trash", (service) => service.trash({ kind: "note", id: noteId }), (trashed) => {
            setArchive((current) => current.filter((item) => item.id !== noteId));
            setTrash((current) => [trashed, ...current.filter((existing) => existing.batchId !== trashed.batchId)]);
            announce(`Moved “${entry?.title || UNTITLED_NOTE}” to trash`);
        }, "This couldn’t be moved to trash.");
    };
    /** Moving unsaved work to trash asks first; otherwise it happens straight away (Trash keeps it for 30 days). */
    const requestTrash = (item) => {
        if (subtreeNotes(item).notes.some(isUnsaved)) {
            setTrashConfirm(item);
            return Promise.resolve(false);
        }
        return trashItem(item);
    };
    const restore = (batchId) => {
        const entry = latest.current.trash.find((item) => item.batchId === batchId);
        return run("restore", (service) => service.restore(batchId), (restored) => {
            rememberVersions(restored.notes);
            setCollections((current) => [...current.filter((collection) => !restored.collections.some((added) => added.id === collection.id)), ...restored.collections]);
            dispatch({ type: "upsert", notes: restored.notes.map(withoutVersion) });
            setTrash((current) => current.filter((item) => item.batchId !== batchId));
            announce(`Restored “${entry?.title ?? "item"}”`);
        }, "This couldn’t be restored.");
    };
    const purge = (batchId) => {
        const entry = latest.current.trash.find((item) => item.batchId === batchId);
        return run("purge", (service) => service.purge(batchId), () => {
            setTrash((current) => current.filter((item) => item.batchId !== batchId));
            announce(`Deleted “${entry?.title ?? "item"}” permanently`);
        }, "This couldn’t be deleted.");
    };
    const editDraft = (field, value) => {
        setSaveMessage("");
        const next = { ...draft, [field]: value };
        if (selectedNote && !isPending(selectedNote) && !conflicted.current.has(selectedNote.id)
            && next.title === selectedNote.title && next.body === selectedNote.body)
            setError("");
        dispatch({ type: "edit", field, value });
    };
    return {
        state, selectedNote, draft, hasUnsavedDrafts, serverBacked, loading, saving, error, saveMessage,
        selectedVersion: selectedNote ? versions.current.get(selectedNote.id) : undefined,
        collections, trash, trashLoading, trashError, actionError, busyAction, notice, focus, expanded, treeOpen, renaming, trashConfirm,
        archive, archiveHasMore, archiveLoading, archiveError,
        isDirty: selectedNote ? isNoteDirty(state, selectedNote) || isPending(selectedNote) : false,
        /** True while the selected note is being saved (manually or by autosave). */
        autosaving: Boolean(selectedNote && savingId === selectedNote.id),
        isPending,
        selectNote: (note) => openNote(note.id),
        openNote,
        openCollection,
        openRoot: () => setFocus({ kind: "root" }),
        openTrash: () => { setFocus({ kind: "trash" }); void loadTrash(); },
        loadTrash,
        openArchive: () => { setFocus({ kind: "archive" }); void loadArchive(); },
        loadArchive,
        /** True when the note can be archived now: saved and without unsaved edits. */
        canArchive: (note) => !isUnsaved(note),
        toggleExpanded: (id) => setExpanded((current) => {
            const next = new Set(current);
            if (next.has(id))
                next.delete(id);
            else
                next.add(id);
            return next;
        }),
        /** Opens a collection in the tree without toggling (drag hover). */
        expandCollection: (id) => expand(id),
        setTreeOpen,
        startRename: (item, where = "tree") => {
            const parentId = item.kind === "note" ? findNote(item.id)?.collectionId ?? null : findCollection(item.id)?.parentId ?? null;
            setTreeOpen(true);
            expandPath(parentId);
            setRenaming({ kind: item.kind, id: item.id, where });
        },
        cancelRename: () => setRenaming(null),
        commitRename,
        createNote,
        addNote,
        createCollection,
        toggleFavorite,
        duplicate,
        moveTo,
        placeNoteAt,
        shiftNote,
        importPdf,
        pickPdf,
        uploadPdf,
        replacePdf,
        loadPdf,
        pdfRevision,
        archiveNote,
        unarchiveNote,
        trashArchived,
        requestTrash,
        confirmTrash: () => {
            const item = trashConfirm;
            setTrashConfirm(null);
            if (item)
                void trashItem(item);
        },
        cancelTrash: () => setTrashConfirm(null),
        restore,
        purge,
        refresh,
        dismissActionError: () => setActionError(""),
        discardSelected: () => {
            if (saving)
                return;
            setSaveMessage("");
            // A conflict still needs a retry/reload; an ordinary save error belonged to the discarded edits.
            if (!selectedNote || !conflicted.current.has(selectedNote.id))
                setError("");
            dispatch({ type: "discard" });
        },
        editTitle: (value) => editDraft("title", value),
        editBody: (value) => editDraft("body", value),
        save,
        connectServer,
        reset,
    };
}
