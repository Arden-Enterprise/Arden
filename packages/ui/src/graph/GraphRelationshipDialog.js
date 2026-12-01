import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { documentRelationshipTypes, } from "@arden/domain";
import { KnowledgeDialog } from "../knowledge/KnowledgeDialog";
import { Icon } from "../shared/Icon";
import { ApiError, createDocumentRelationship, getKnowledgeGraph, removeDocumentRelationship, } from "../shared/api-client";
const RELATIONSHIP_LABELS = {
    REFERENCES: "References",
    RELATED: "Related to",
    SUPERSEDES: "Supersedes (informational lineage)",
};
const RELATIONSHIP_CHIP_LABELS = {
    REFERENCES: "References",
    RELATED: "Related",
    SUPERSEDES: "Supersedes",
};
function relationshipTypeLabel(type) {
    return RELATIONSHIP_CHIP_LABELS[type];
}
function formatRelationshipError(error, fallback) {
    if (error instanceof ApiError) {
        if (error.status === 409 && !error.code) {
            return "This relationship conflicts with an existing link or creates a cycle.";
        }
        if (error.status === 404) {
            return error.message || "That document or link is unavailable.";
        }
        return error.message;
    }
    return fallback;
}
/**
 * Published-only document relationship manager modal (SPEC-knowledge-graph.md §4.1 & §9).
 * Invoked from the Graph floating node toolbar and the Reader Document Information panel.
 * Deliberately free of graph visualization library imports so Home/Reader stays lean.
 */
export function GraphRelationshipDialog({ platform, organizationId, sourceDocument, documents: providedDocuments, relationships: providedRelationships, onChanged, onClose, }) {
    const targetFieldId = useId();
    const typeFieldId = useId();
    const errorId = useId();
    const [documents, setDocuments] = useState(providedDocuments ?? []);
    const [relationships, setRelationships] = useState(providedRelationships ?? []);
    const [loading, setLoading] = useState(!providedDocuments || !providedRelationships);
    const [loadError, setLoadError] = useState("");
    const [incompleteResults, setIncompleteResults] = useState(false);
    const [targetDocumentId, setTargetDocumentId] = useState("");
    const [relationshipType, setRelationshipType] = useState("REFERENCES");
    const [busy, setBusy] = useState(false);
    const [removingId, setRemovingId] = useState(null);
    const [actionError, setActionError] = useState("");
    const [statusMessage, setStatusMessage] = useState("");
    const mountedRef = useRef(true);
    const loadRequestIdRef = useRef(0);
    const pendingAddKeyRef = useRef(null);
    const pendingRemoveKeysRef = useRef(new Map());
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            loadRequestIdRef.current += 1;
        };
    }, []);
    useEffect(() => {
        if (providedDocuments)
            setDocuments(providedDocuments);
    }, [providedDocuments]);
    useEffect(() => {
        if (providedRelationships)
            setRelationships(providedRelationships);
    }, [providedRelationships]);
    const loadSnapshot = useCallback(async () => {
        const requestId = ++loadRequestIdRef.current;
        setLoading(true);
        setLoadError("");
        try {
            const payload = await getKnowledgeGraph(platform, organizationId, {
                includeLinks: true,
                focusDocumentId: sourceDocument.documentId,
            });
            if (!mountedRef.current || loadRequestIdRef.current !== requestId)
                return;
            setDocuments(payload.documents);
            setRelationships(payload.relationships);
            setIncompleteResults(Boolean(payload.truncation.truncated || payload.truncation.relationshipsTruncated));
        }
        catch (caught) {
            if (!mountedRef.current || loadRequestIdRef.current !== requestId)
                return;
            setLoadError(formatRelationshipError(caught, "Couldn’t load document links."));
        }
        finally {
            if (mountedRef.current && loadRequestIdRef.current === requestId) {
                setLoading(false);
            }
        }
    }, [platform, organizationId, sourceDocument.documentId]);
    useEffect(() => {
        if (providedDocuments && providedRelationships)
            return;
        void loadSnapshot();
        return () => {
            loadRequestIdRef.current += 1;
        };
    }, [loadSnapshot, providedDocuments, providedRelationships]);
    const titleById = useMemo(() => {
        const map = new Map();
        map.set(sourceDocument.documentId, sourceDocument.title);
        for (const doc of documents) {
            map.set(doc.documentId, doc.title);
        }
        return map;
    }, [documents, sourceDocument.documentId, sourceDocument.title]);
    const targetChoices = useMemo(() => documents
        .filter((doc) => doc.documentId !== sourceDocument.documentId && doc.validityStatus !== "Expired")
        .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" })), [documents, sourceDocument.documentId]);
    const outgoing = useMemo(() => relationships.filter((rel) => rel.sourceDocumentId === sourceDocument.documentId), [relationships, sourceDocument.documentId]);
    const incoming = useMemo(() => relationships.filter((rel) => rel.targetDocumentId === sourceDocument.documentId), [relationships, sourceDocument.documentId]);
    const handleAdd = async () => {
        if (!targetDocumentId) {
            setActionError("Choose a published target document.");
            return;
        }
        setBusy(true);
        setActionError("");
        setStatusMessage("");
        const signature = `${sourceDocument.documentId}:${targetDocumentId}:${relationshipType}`;
        const idempotencyKey = pendingAddKeyRef.current?.signature === signature
            ? pendingAddKeyRef.current.key
            : crypto.randomUUID();
        pendingAddKeyRef.current = { signature, key: idempotencyKey };
        try {
            const created = await createDocumentRelationship(platform, organizationId, sourceDocument.documentId, { targetDocumentId, relationshipType }, idempotencyKey);
            pendingAddKeyRef.current = null;
            if (!mountedRef.current)
                return;
            setRelationships((current) => (current.some((item) => item.relationshipId === created.relationshipId)
                ? current
                : [...current, created]));
            setTargetDocumentId("");
            setStatusMessage("Link added.");
            onChanged?.();
        }
        catch (caught) {
            // Preserve the idempotency key across transient 5xx/network errors; mint a fresh key after deterministic 4xx rejections.
            if (caught instanceof ApiError && caught.status >= 400 && caught.status < 500) {
                pendingAddKeyRef.current = null;
            }
            if (!mountedRef.current)
                return;
            setActionError(formatRelationshipError(caught, "Couldn’t add this link."));
        }
        finally {
            if (mountedRef.current)
                setBusy(false);
        }
    };
    const handleRemove = async (edge) => {
        setRemovingId(edge.relationshipId);
        setActionError("");
        setStatusMessage("");
        const idempotencyKey = pendingRemoveKeysRef.current.get(edge.relationshipId) ?? crypto.randomUUID();
        pendingRemoveKeysRef.current.set(edge.relationshipId, idempotencyKey);
        try {
            await removeDocumentRelationship(platform, organizationId, sourceDocument.documentId, edge.relationshipId, idempotencyKey);
            pendingRemoveKeysRef.current.delete(edge.relationshipId);
            if (!mountedRef.current)
                return;
            setRelationships((current) => current.filter((item) => item.relationshipId !== edge.relationshipId));
            setStatusMessage("Link removed.");
            onChanged?.();
        }
        catch (caught) {
            if (caught instanceof ApiError && caught.status >= 400 && caught.status < 500) {
                pendingRemoveKeysRef.current.delete(edge.relationshipId);
            }
            if (!mountedRef.current)
                return;
            setActionError(formatRelationshipError(caught, "Couldn’t remove this link."));
        }
        finally {
            if (mountedRef.current)
                setRemovingId(null);
        }
    };
    const subtitle = sourceDocument.version
        ? `${sourceDocument.title} · v${sourceDocument.version}`
        : sourceDocument.title;
    return (_jsx(KnowledgeDialog, { title: "Manage links", subtitle: subtitle, icon: "graph", dismissible: !busy && removingId === null, onClose: onClose, children: _jsxs("div", { className: "graph-rel-dialog", children: [loading ? (_jsx("div", { className: "graph-rel-loading", role: "status", "aria-busy": "true", children: "Loading document links\u2026" })) : loadError ? (_jsxs("div", { className: "graph-rel-error-block", role: "alert", children: [_jsx("p", { children: loadError }), _jsx("button", { type: "button", className: "secondary-button", onClick: () => void loadSnapshot(), children: "Try again" })] })) : (_jsxs(_Fragment, { children: [_jsxs("form", { className: "graph-rel-form", onSubmit: (event) => {
                                event.preventDefault();
                                void handleAdd();
                            }, children: [_jsxs("div", { className: "graph-rel-form-row", children: [_jsxs("label", { className: "island-field", htmlFor: typeFieldId, children: [_jsx("span", { children: "Relationship type" }), _jsx("select", { id: typeFieldId, value: relationshipType, disabled: busy, onChange: (event) => {
                                                        setRelationshipType(event.target.value);
                                                        setActionError("");
                                                    }, children: documentRelationshipTypes.map((type) => (_jsx("option", { value: type, children: RELATIONSHIP_LABELS[type] }, type))) })] }), _jsxs("label", { className: "island-field", htmlFor: targetFieldId, children: [_jsx("span", { children: "Target document" }), _jsxs("select", { id: targetFieldId, value: targetDocumentId, disabled: busy, "aria-invalid": Boolean(actionError) || undefined, "aria-describedby": actionError ? errorId : undefined, onChange: (event) => {
                                                        setTargetDocumentId(event.target.value);
                                                        setActionError("");
                                                    }, children: [_jsx("option", { value: "", children: "Choose published document\u2026" }), targetChoices.map((doc) => (_jsxs("option", { value: doc.documentId, children: [doc.title, " (", doc.ownerDepartmentName, ")"] }, doc.documentId)))] })] })] }), relationshipType === "SUPERSEDES" && (_jsx("p", { className: "graph-rel-hint", children: "Supersedes records informational cross-document lineage only; it does not replace versions or withdraw the target document." })), _jsx("div", { className: "graph-rel-form-actions", children: _jsxs("button", { type: "submit", className: "primary-button", disabled: busy || !targetDocumentId, children: [_jsx(Icon, { name: "plus", size: 14 }), busy ? "Adding…" : "Add link"] }) })] }), actionError && (_jsx("p", { id: errorId, className: "knowledge-live-error graph-rel-alert", role: "alert", children: actionError })), statusMessage && !actionError && (_jsx("p", { className: "graph-rel-status", role: "status", "aria-live": "polite", children: statusMessage })), incompleteResults && (_jsxs("div", { className: "island-note is-warning graph-banner", role: "status", children: [_jsx(Icon, { name: "warning", size: 14 }), _jsx("span", { children: "Showing links across up to 500 documents and 1,000 links. Some target choices or links in large organizations may be omitted." })] })), _jsxs("section", { className: "graph-rel-section", "aria-labelledby": "graph-rel-outgoing-title", children: [_jsxs("h3", { id: "graph-rel-outgoing-title", children: ["Outgoing links (", outgoing.length, ")"] }), outgoing.length === 0 ? (_jsx("p", { className: "graph-rel-empty", children: "No outgoing links declared from this document." })) : (_jsx("ul", { className: "graph-rel-list", children: outgoing.map((edge) => {
                                        const targetTitle = titleById.get(edge.targetDocumentId) ?? "Unavailable document";
                                        const isRemoving = removingId === edge.relationshipId;
                                        return (_jsxs("li", { className: "graph-rel-item", children: [_jsx("span", { className: "graph-rel-type-chip", children: relationshipTypeLabel(edge.relationshipType) }), _jsx("span", { className: "graph-rel-target", "data-tooltip": targetTitle, children: targetTitle }), _jsxs("button", { type: "button", className: "secondary-button graph-rel-remove", disabled: busy || removingId !== null, "aria-label": `Remove link to ${targetTitle}`, onClick: () => void handleRemove(edge), children: [_jsx(Icon, { name: "trash", size: 13 }), isRemoving ? "Removing…" : "Remove"] })] }, edge.relationshipId));
                                    }) }))] }), _jsxs("section", { className: "graph-rel-section", "aria-labelledby": "graph-rel-incoming-title", children: [_jsxs("h3", { id: "graph-rel-incoming-title", children: ["Incoming links (", incoming.length, ")"] }), incoming.length === 0 ? (_jsx("p", { className: "graph-rel-empty", children: "No visible published documents link to this document." })) : (_jsx("ul", { className: "graph-rel-list", children: incoming.map((edge) => {
                                        const sourceTitle = titleById.get(edge.sourceDocumentId) ?? "Published document";
                                        return (_jsxs("li", { className: "graph-rel-item", children: [_jsx("span", { className: "graph-rel-type-chip", children: relationshipTypeLabel(edge.relationshipType) }), _jsx("span", { className: "graph-rel-target", "data-tooltip": sourceTitle, children: sourceTitle })] }, edge.relationshipId));
                                    }) }))] })] })), _jsx("div", { className: "graph-rel-footer", children: _jsx("button", { type: "button", className: "secondary-button", disabled: busy || removingId !== null, onClick: onClose, children: "Close" }) })] }) }));
}
