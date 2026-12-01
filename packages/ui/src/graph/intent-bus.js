function cloneIntent(intent) {
    switch (intent.type) {
        case "focus_nodes":
            return { type: "focus_nodes", documentIds: [...intent.documentIds] };
        case "toggle_links":
            return {
                type: "toggle_links",
                enabled: intent.enabled,
                ...(intent.relationshipTypes ? { relationshipTypes: [...intent.relationshipTypes] } : {}),
            };
        case "apply_filter":
            return { ...intent };
        case "isolate_branch":
            return { ...intent };
        case "open_graph":
            return { ...intent };
    }
}
/**
 * Creates an in-memory pub/sub and pending-intent bus for Knowledge Graph intents
 * that works identically on Electron (`file://`, no URL routing) and Web.
 */
export function createGraphIntentBus() {
    let nextId = 1;
    const listeners = new Set();
    let pending = [];
    return {
        dispatch(intent) {
            const envelope = { id: nextId++, intent: cloneIntent(intent) };
            if (listeners.size === 0) {
                pending.push(envelope);
                return envelope;
            }
            for (const listener of [...listeners]) {
                listener(envelope);
            }
            return envelope;
        },
        subscribe(listener, options = {}) {
            listeners.add(listener);
            if (options.flushPending !== false && pending.length > 0) {
                const queued = pending;
                pending = [];
                for (const envelope of queued) {
                    listener(envelope);
                }
            }
            return () => {
                listeners.delete(listener);
            };
        },
        peekPending() {
            return [...pending];
        },
        consumePending() {
            const queued = pending;
            pending = [];
            return queued;
        },
        clear() {
            pending = [];
        },
    };
}
const filterKeys = ["ownerDepartmentId", "typeCode", "collectionId", "readerScope", "validity"];
/**
 * Projects a graph intent onto `/graph` query parameters so Web URLs stay in sync
 * with intent dispatches while keeping unrelated active query filters intact.
 */
export function graphIntentToSearch(intent, currentSearch = "") {
    const baseSearch = intent.type === "open_graph" && intent.search !== undefined ? intent.search : currentSearch;
    const trimmed = baseSearch.startsWith("?") ? baseSearch.slice(1) : baseSearch;
    const params = new URLSearchParams(trimmed);
    switch (intent.type) {
        case "open_graph":
            if (intent.view)
                params.set("view", intent.view);
            if (intent.focusDocumentId)
                params.set("focusDocumentId", intent.focusDocumentId);
            break;
        case "focus_nodes":
            if (intent.documentIds[0])
                params.set("focusDocumentId", intent.documentIds[0]);
            break;
        case "apply_filter":
            for (const key of filterKeys) {
                const value = intent[key];
                if (value === undefined)
                    continue;
                if (value === "")
                    params.delete(key);
                else
                    params.set(key, value);
            }
            break;
        case "isolate_branch":
            params.set("isolate", "true");
            params.delete("q");
            params.delete("focusDocumentId");
            for (const key of filterKeys)
                params.delete(key);
            if (intent.branchKind === "department") {
                params.delete("view");
                params.set("ownerDepartmentId", intent.branchId);
            }
            else if (intent.branchKind === "collection") {
                params.set("view", "collections");
                params.set("collectionId", intent.branchId);
            }
            else if (intent.branchKind === "type") {
                params.delete("view");
                params.set("typeCode", intent.branchId);
            }
            break;
        case "toggle_links":
            if (intent.enabled) {
                params.set("includeLinks", "true");
                if (intent.relationshipTypes && intent.relationshipTypes.length > 0) {
                    params.set("relationshipTypes", intent.relationshipTypes.join(","));
                }
            }
            else {
                params.delete("includeLinks");
                params.delete("relationshipTypes");
            }
            break;
    }
    const serialized = params.toString();
    return serialized ? `?${serialized}` : "";
}
