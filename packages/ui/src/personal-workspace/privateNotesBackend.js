import { ApiError } from "../shared/api-client";
import * as api from "../shared/private-workspace-api";
import { itemSubtree, placeNote, UNTITLED_COLLECTION, UNTITLED_NOTE } from "./privateNotesModel";
const toCollection = (record) => ({
    id: record.id, title: record.title, parentId: record.parentId ?? null, favoritedAt: record.favoritedAt ?? null,
});
function toNote(record) {
    return {
        id: record.id, title: record.title, body: record.body,
        updatedLabel: `Saved ${new Date(record.updatedAt).toLocaleString()}`,
        sourceVersionId: record.currentVersion.id, version: record.currentVersion.version,
        collectionId: record.collectionId ?? null, favoritedAt: record.favoritedAt ?? null,
        position: record.position ?? null, createdAt: record.createdAt,
        ...(record.kind === "pdf" ? { kind: "pdf", textAvailable: record.textAvailable ?? false } : {}),
    };
}
const toPlacement = (summary) => ({
    id: summary.id, collectionId: summary.collectionId ?? null, favoritedAt: summary.favoritedAt ?? null,
    position: summary.position ?? null,
});
export function createServerBackend(platform, organizationId) {
    /** Summaries carry no body; read each note, a few at a time. */
    const loadBodies = async (ids) => {
        const loaded = [];
        for (let offset = 0; offset < ids.length; offset += 6) {
            loaded.push(...await Promise.all(ids.slice(offset, offset + 6)
                .map(async (id) => toNote(await api.loadPrivateNote(platform, organizationId, id)))));
        }
        return loaded;
    };
    return {
        kind: "server",
        async load() {
            const summaries = [];
            let cursor = null;
            do {
                const page = await api.listPrivateNotes(platform, organizationId, cursor);
                summaries.push(...page.items);
                cursor = page.nextCursor;
            } while (cursor);
            const [collections, trash, notes] = await Promise.all([
                api.listPrivateCollections(platform, organizationId),
                api.listPrivateTrash(platform, organizationId),
                loadBodies(summaries.map((item) => item.id)),
            ]);
            return { notes, collections: collections.map(toCollection), trash };
        },
        loadTrash: () => api.listPrivateTrash(platform, organizationId),
        async createNote(input) { return toNote(await api.createPrivateNote(platform, organizationId, input)); },
        async updateNote(id, version, input) { return toNote(await api.updatePrivateNote(platform, organizationId, id, version, input)); },
        async createPdf(input) { return toNote(await api.createPrivatePdf(platform, organizationId, input)); },
        async replacePdf(id, version, input) { return toNote(await api.replacePrivatePdf(platform, organizationId, id, version, input)); },
        loadPdf: (id) => api.loadPrivatePdf(platform, organizationId, id),
        async createCollection(title, parentId) { return toCollection(await api.createPrivateCollection(platform, organizationId, { title, parentId })); },
        async updateCollection(id, input) { return toCollection(await api.updatePrivateCollection(platform, organizationId, id, input)); },
        async moveNote(id, collectionId, index) { return toPlacement(await api.movePrivateNote(platform, organizationId, id, collectionId, index)); },
        async archiveNote(id) { return toPlacement(await api.setPrivateNoteArchived(platform, organizationId, id, true)); },
        async unarchiveNote(id) {
            await api.setPrivateNoteArchived(platform, organizationId, id, false);
            return toNote(await api.loadPrivateNote(platform, organizationId, id));
        },
        loadArchive: () => api.listPrivateArchive(platform, organizationId),
        async favoriteNote(id, favorite) { return toPlacement(await api.setPrivateNoteFavorite(platform, organizationId, id, favorite)); },
        async favoriteCollection(id, favorite) { return toCollection(await api.setPrivateCollectionFavorite(platform, organizationId, id, favorite)); },
        async duplicateNote(id) { return toNote(await api.duplicatePrivateNote(platform, organizationId, id)); },
        async duplicateCollection(id) {
            const result = await api.duplicatePrivateCollection(platform, organizationId, id);
            return { collection: toCollection(result.collection), collections: result.collections.map(toCollection),
                notes: await loadBodies(result.notes.map((note) => note.id)) };
        },
        trash: (item) => item.kind === "note"
            ? api.trashPrivateNote(platform, organizationId, item.id)
            : api.trashPrivateCollection(platform, organizationId, item.id),
        async restore(batchId) {
            const result = await api.restorePrivateTrash(platform, organizationId, batchId);
            return { collections: result.collections.map(toCollection), notes: await loadBodies(result.notes.map((note) => note.id)) };
        },
        purge: (batchId) => api.purgePrivateTrash(platform, organizationId, batchId),
    };
}
const TRASH_RETENTION_MS = 30 * 86_400_000;
/**
 * In-memory stand-in used before the controller connects to the server, and by tests. Nothing leaves this
 * browser tab or is written to storage; refreshing or exiting clears it (DESIGN.md private-note contract).
 */
export function createDemoBackend(seed, now = () => new Date()) {
    let notes = seed.notes.map((note) => ({ ...note, version: 1, collectionId: note.collectionId ?? null, favoritedAt: note.favoritedAt ?? null }));
    let collections = seed.collections.map((collection) => ({ ...collection }));
    const batches = new Map();
    /** Demo PDF items keep their file in this tab only. */
    const pdfFiles = new Map();
    const archived = new Map();
    const newId = () => `preview-${crypto.randomUUID()}`;
    const stamp = () => now().toISOString();
    const missing = () => Promise.reject(new ApiError(404, "This item is no longer available.", "NOT_FOUND"));
    const findNote = (id) => notes.find((note) => note.id === id);
    const findCollection = (id) => collections.find((collection) => collection.id === id);
    const placement = (note) => ({ id: note.id, collectionId: note.collectionId ?? null,
        favoritedAt: note.favoritedAt ?? null, position: note.position ?? null });
    const copyNote = (note, collectionId, title) => ({ ...note, id: newId(), title, collectionId, favoritedAt: null, version: 1, sourceVersionId: undefined, updatedLabel: "Saved in this preview",
        position: null, createdAt: stamp() });
    return {
        kind: "demo",
        async load() { return { notes: notes.map((note) => ({ ...note })), collections: [...collections], trash: [...batches.values()].map((batch) => batch.entry).reverse() }; },
        async loadTrash() { return [...batches.values()].map((batch) => batch.entry).reverse(); },
        async createNote(input) {
            if (input.collectionId && !findCollection(input.collectionId))
                return missing();
            const note = { id: newId(), title: input.title.trim() || UNTITLED_NOTE, body: input.body, updatedLabel: "Saved in this preview",
                version: 1, collectionId: input.collectionId, favoritedAt: null, position: null, createdAt: stamp() };
            notes = [note, ...notes];
            return { ...note };
        },
        async updateNote(id, version, input) {
            const note = findNote(id);
            if (!note)
                return missing();
            if (note.version !== version)
                return Promise.reject(new ApiError(409, "This note has changed.", "VERSION_CONFLICT"));
            if (note.kind === "pdf" && input.body !== undefined)
                return Promise.reject(new ApiError(409, "A PDF can't be edited as text.", "PDF_ITEM_NOT_EDITABLE"));
            const updated = { ...note, title: input.title.trim() || UNTITLED_NOTE, body: input.body ?? note.body, version: note.version + 1, updatedLabel: "Saved in this preview" };
            notes = notes.map((entry) => entry.id === id ? updated : entry);
            return { ...updated };
        },
        async createPdf(input) {
            if (input.collectionId && !findCollection(input.collectionId))
                return missing();
            const note = { id: newId(), title: input.title.trim() || "Untitled PDF", body: "", updatedLabel: "Saved in this preview",
                version: 1, collectionId: input.collectionId, favoritedAt: null, position: null, createdAt: stamp(),
                kind: "pdf", textAvailable: Boolean(input.text.trim()) };
            pdfFiles.set(note.id, input.pdfBase64);
            notes = [note, ...notes];
            return { ...note };
        },
        async replacePdf(id, version, input) {
            const note = findNote(id);
            if (!note || note.kind !== "pdf")
                return missing();
            if (note.version !== version)
                return Promise.reject(new ApiError(409, "This file has changed.", "VERSION_CONFLICT"));
            const updated = { ...note, version: note.version + 1, textAvailable: Boolean(input.text.trim()), updatedLabel: "Saved in this preview" };
            pdfFiles.set(id, input.pdfBase64);
            notes = notes.map((entry) => entry.id === id ? updated : entry);
            return { ...updated };
        },
        async loadPdf(id) {
            const file = pdfFiles.get(id);
            return file ?? missing();
        },
        async createCollection(title, parentId) {
            if (parentId && !findCollection(parentId))
                return missing();
            const collection = { id: newId(), title: title.trim() || UNTITLED_COLLECTION, parentId, favoritedAt: null };
            collections = [...collections, collection];
            return { ...collection };
        },
        async updateCollection(id, input) {
            const collection = findCollection(id);
            if (!collection)
                return missing();
            if (input.parentId !== undefined && input.parentId !== null) {
                if (!findCollection(input.parentId))
                    return missing();
                if (itemSubtree(collections, notes, { kind: "collection", id }).collectionIds.has(input.parentId)) {
                    return Promise.reject(new ApiError(409, "Conflict", "COLLECTION_CYCLE"));
                }
            }
            const updated = { ...collection,
                ...(input.title !== undefined ? { title: input.title.trim() || UNTITLED_COLLECTION } : {}),
                ...(input.parentId !== undefined ? { parentId: input.parentId } : {}) };
            collections = collections.map((entry) => entry.id === id ? updated : entry);
            return { ...updated };
        },
        async moveNote(id, collectionId, index) {
            const note = findNote(id);
            if (!note || (collectionId && !findCollection(collectionId)))
                return missing();
            const changed = new Map(placeNote(collections, notes, id, collectionId, index).map((entry) => [entry.id, entry]));
            notes = notes.map((entry) => changed.has(entry.id) ? { ...entry, ...changed.get(entry.id) } : entry);
            return placement(findNote(id));
        },
        async archiveNote(id) {
            const note = findNote(id);
            if (!note)
                return missing();
            archived.set(id, { note, archivedAt: stamp() });
            notes = notes.filter((entry) => entry.id !== id);
            return placement(note);
        },
        async unarchiveNote(id) {
            const entry = archived.get(id);
            if (!entry)
                return missing();
            archived.delete(id);
            const collectionId = entry.note.collectionId && findCollection(entry.note.collectionId) ? entry.note.collectionId : null;
            const note = { ...entry.note, collectionId, position: null };
            notes = [note, ...notes];
            return { ...note };
        },
        async loadArchive() {
            return {
                hasMore: false,
                items: [...archived.values()].reverse().map(({ note, archivedAt }) => {
                    const collection = note.collectionId ? findCollection(note.collectionId) : undefined;
                    return { id: note.id, title: note.title || UNTITLED_NOTE, collectionId: collection?.id ?? null, collectionTitle: collection?.title ?? null,
                        archivedAt, createdAt: note.createdAt ?? archivedAt, updatedAt: note.createdAt ?? archivedAt };
                }),
            };
        },
        async favoriteNote(id, favorite) {
            const note = findNote(id);
            if (!note)
                return missing();
            note.favoritedAt = favorite ? note.favoritedAt ?? stamp() : null;
            return placement(note);
        },
        async favoriteCollection(id, favorite) {
            const collection = findCollection(id);
            if (!collection)
                return missing();
            const updated = { ...collection, favoritedAt: favorite ? collection.favoritedAt ?? stamp() : null };
            collections = collections.map((entry) => entry.id === id ? updated : entry);
            return { ...updated };
        },
        async duplicateNote(id) {
            const note = findNote(id);
            if (!note)
                return missing();
            const copy = copyNote(note, note.collectionId ?? null, `${note.title} (copy)`);
            const file = pdfFiles.get(id);
            if (file)
                pdfFiles.set(copy.id, file);
            notes = [copy, ...notes];
            return { ...copy };
        },
        async duplicateCollection(id) {
            const root = findCollection(id);
            if (!root)
                return missing();
            const subtree = itemSubtree(collections, notes, { kind: "collection", id });
            const ids = new Map([...subtree.collectionIds].map((source) => [source, newId()]));
            const copiedCollections = collections.filter((collection) => subtree.collectionIds.has(collection.id)).map((collection) => ({
                ...collection, id: ids.get(collection.id), favoritedAt: null,
                title: collection.id === id ? `${collection.title} (copy)` : collection.title,
                parentId: collection.id === id ? collection.parentId : ids.get(collection.parentId) ?? null,
            }));
            const copiedNotes = notes.filter((note) => subtree.noteIds.has(note.id))
                .map((note) => copyNote(note, ids.get(note.collectionId) ?? null, note.title));
            collections = [...collections, ...copiedCollections];
            notes = [...copiedNotes, ...notes];
            return { collection: copiedCollections.find((collection) => collection.id === ids.get(id)), collections: copiedCollections, notes: copiedNotes };
        },
        async trash(item) {
            // An archived note goes to trash like any note; restoring it brings it back to the tree.
            const fromArchive = item.kind === "note" ? archived.get(item.id) : undefined;
            if (fromArchive) {
                archived.delete(item.id);
                notes = [fromArchive.note, ...notes];
            }
            const source = item.kind === "note" ? findNote(item.id) : findCollection(item.id);
            if (!source)
                return missing();
            const subtree = itemSubtree(collections, notes, item);
            const parentId = item.kind === "note" ? source.collectionId ?? null : source.parentId;
            const trashedAt = now();
            const entry = {
                batchId: newId(), kind: item.kind, id: item.id,
                title: source.title || (item.kind === "note" ? UNTITLED_NOTE : UNTITLED_COLLECTION),
                fromCollectionTitle: parentId ? findCollection(parentId)?.title ?? null : null,
                itemCount: subtree.noteIds.size + subtree.collectionIds.size,
                trashedAt: trashedAt.toISOString(), purgeAfter: new Date(trashedAt.getTime() + TRASH_RETENTION_MS).toISOString(),
            };
            batches.set(entry.batchId, {
                entry,
                notes: notes.filter((note) => subtree.noteIds.has(note.id)),
                collections: collections.filter((collection) => subtree.collectionIds.has(collection.id)),
            });
            notes = notes.filter((note) => !subtree.noteIds.has(note.id));
            collections = collections.filter((collection) => !subtree.collectionIds.has(collection.id));
            return { ...entry };
        },
        async restore(batchId) {
            const batch = batches.get(batchId);
            if (!batch)
                return missing();
            batches.delete(batchId);
            // The batch root returns to its original parent only while that collection is still active.
            const rootParentGone = (parentId) => Boolean(parentId && !findCollection(parentId));
            const restoredCollections = batch.collections.map((collection) => collection.id === batch.entry.id && rootParentGone(collection.parentId)
                ? { ...collection, parentId: null } : collection);
            const restoredNotes = batch.notes.map((note) => note.id === batch.entry.id && rootParentGone(note.collectionId)
                ? { ...note, collectionId: null } : note);
            collections = [...collections, ...restoredCollections];
            notes = [...restoredNotes, ...notes];
            return { collections: restoredCollections, notes: restoredNotes.map((note) => ({ ...note })) };
        },
        async purge(batchId) {
            if (!batches.delete(batchId))
                return missing();
        },
    };
}
