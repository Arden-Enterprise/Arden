import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { canPinGraphDocument } from "./context-basket";
import { documentRelationshipTypes, } from "@arden/domain";
import { useShellBridge } from "../app/ShellBridgeContext";
import { GovernanceActionDialog } from "../knowledge/GovernanceActionDialog";
import { ApiError, getKnowledgeGraph, } from "../shared/api-client";
import { Icon } from "../shared/Icon";
import { WorkspaceTopbar } from "../shared/WorkspaceTopbar";
import { GraphCanvas } from "./GraphCanvas";
import { GraphFilterBar } from "./GraphFilterBar";
import { GraphOutlineView } from "./GraphOutlineView";
import { GraphRelationshipDialog } from "./GraphRelationshipDialog";
import { computeGraphLayout, } from "./layout";
import { defaultGraphFilterState, hasActiveFacetFilters, parseGraphSearch, serializeGraphSearch, toClientFilters, toServerGraphQuery, } from "./query-state";
function initialDisplayMode() {
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
        if (window.matchMedia("(max-width: 767px)").matches)
            return "outline";
    }
    return "canvas";
}
function GraphLoadingSkeleton() {
    return (_jsxs("div", { className: "graph-skeleton island", role: "status", "aria-busy": "true", "aria-label": "Loading Knowledge Graph", children: [_jsx("div", { className: "graph-skeleton-column", children: _jsx("div", { className: "graph-skeleton-card is-branch" }) }), _jsxs("div", { className: "graph-skeleton-column", children: [_jsx("div", { className: "graph-skeleton-card is-branch" }), _jsx("div", { className: "graph-skeleton-card is-branch" })] }), _jsxs("div", { className: "graph-skeleton-column", children: [_jsx("div", { className: "graph-skeleton-card is-doc" }), _jsx("div", { className: "graph-skeleton-card is-doc" }), _jsx("div", { className: "graph-skeleton-card is-doc" })] })] }));
}
/**
 * Authorized, tree-first Knowledge Graph workspace (`/graph`).
 * Lazy-loaded by `ArdenShell` so `@xyflow/react`, `d3-hierarchy`, and `elk.bundled.js`
 * never land in Home's initial bundle.
 */
export function GraphPage({ platform, organizationId, organizationName, contextOpen, onToggleContext, onOpenDocument, openResponsibleViewInPlace = false, pinnedDocumentIds: rawPinnedIds, onPinDocument, onPinBranch, onUnfilteredSnapshot, elkLayoutFn, }) {
    const shellBridge = useShellBridge();
    const [filterState, setFilterState] = useState(() => (parseGraphSearch(shellBridge?.graphSearch ?? "")));
    const [displayMode, setDisplayMode] = useState(initialDisplayMode);
    const [collapsedBranchIds, setCollapsedBranchIds] = useState(() => new Set());
    const [expandedBranchIds, setExpandedBranchIds] = useState(() => new Set());
    const [selectedNodeId, setSelectedNodeId] = useState(null);
    const [focusNodeIds, setFocusNodeIds] = useState([]);
    const [focusNonce, setFocusNonce] = useState(0);
    const [isolateFitNonce, setIsolateFitNonce] = useState(0);
    const [serverFocusDocumentId, setServerFocusDocumentId] = useState(() => filterState.focusDocumentId);
    const [payload, setPayload] = useState(null);
    const payloadRef = useRef(null);
    payloadRef.current = payload;
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [refreshTick, setRefreshTick] = useState(0);
    const [serverTruncated, setServerTruncated] = useState(false);
    const [layout, setLayout] = useState(null);
    const [relationshipDialogDoc, setRelationshipDialogDoc] = useState(null);
    const [responsibleDoc, setResponsibleDoc] = useState(null);
    const filterStateRef = useRef(filterState);
    const lastSyncedSearch = useRef(shellBridge?.graphSearch ?? "");
    const requestIdRef = useRef(0);
    const layoutIdRef = useRef(0);
    const lastHandledIsolateNonce = useRef(0);
    const pinnedSet = useMemo(() => {
        if (!rawPinnedIds)
            return new Set();
        return rawPinnedIds instanceof Set ? rawPinnedIds : new Set(rawPinnedIds);
    }, [rawPinnedIds]);
    const isLocallyFocusable = useCallback((ids) => {
        const currentPayload = payloadRef.current;
        return Boolean(currentPayload
            && !currentPayload.truncation.truncated
            && ids.length > 0
            && ids.every((id) => currentPayload.documents.some((doc) => doc.documentId === id)));
    }, []);
    // Reset workspace state cleanly on organization change.
    useEffect(() => {
        setPayload(null);
        setLayout(null);
        setSelectedNodeId(null);
        setCollapsedBranchIds(new Set());
        setExpandedBranchIds(new Set());
        setServerFocusDocumentId(filterStateRef.current.focusDocumentId);
        setServerTruncated(false);
        setRelationshipDialogDoc(null);
        setResponsibleDoc(null);
    }, [organizationId]);
    // Reset manual expand overrides whenever active filters, view mode, or organization change.
    const filterResetKey = useMemo(() => JSON.stringify([
        organizationId,
        filterState.view,
        filterState.q,
        filterState.ownerDepartmentId,
        filterState.typeCode,
        filterState.collectionId,
        filterState.readerScope,
        filterState.validity,
        filterState.isolateMatching,
        filterState.monitor,
        filterState.onlyOpenCases,
        filterState.onlyUnassignedOrg,
    ]), [
        organizationId,
        filterState.view,
        filterState.q,
        filterState.ownerDepartmentId,
        filterState.typeCode,
        filterState.collectionId,
        filterState.readerScope,
        filterState.validity,
        filterState.isolateMatching,
        filterState.monitor,
        filterState.onlyOpenCases,
        filterState.onlyUnassignedOrg,
    ]);
    useEffect(() => {
        setExpandedBranchIds(new Set());
    }, [filterResetKey]);
    // Sync external URL / history changes (Web Back/Forward) into filterState.
    useEffect(() => {
        const external = shellBridge?.graphSearch ?? "";
        if (external === lastSyncedSearch.current)
            return;
        lastSyncedSearch.current = external;
        const parsed = parseGraphSearch(external);
        filterStateRef.current = parsed;
        setFilterState(parsed);
        if (parsed.focusDocumentId) {
            if (!isLocallyFocusable([parsed.focusDocumentId])) {
                setServerFocusDocumentId(parsed.focusDocumentId);
            }
            setSelectedNodeId(`doc:${parsed.focusDocumentId}`);
            setFocusNodeIds([parsed.focusDocumentId]);
            setFocusNonce((n) => n + 1);
            setCollapsedBranchIds(new Set());
        }
        else {
            setServerFocusDocumentId(null);
        }
    }, [shellBridge?.graphSearch, isLocallyFocusable]);
    const updateFilterState = useCallback((updater, replace = false) => {
        const next = updater(filterStateRef.current);
        filterStateRef.current = next;
        setFilterState(next);
        const serialized = serializeGraphSearch(next);
        if (serialized !== lastSyncedSearch.current) {
            lastSyncedSearch.current = serialized;
            shellBridge?.setGraphSearch(serialized, { replace });
        }
    }, [shellBridge]);
    // Subscribe to GraphIntentBus (identical across Web and Electron file://).
    const applyIntent = useCallback((intent) => {
        switch (intent.type) {
            case "focus_nodes": {
                const firstId = intent.documentIds[0];
                if (!firstId)
                    return;
                if (!isLocallyFocusable(intent.documentIds)) {
                    setServerFocusDocumentId(firstId);
                }
                setSelectedNodeId(`doc:${firstId}`);
                setFocusNodeIds([...intent.documentIds]);
                setFocusNonce((n) => n + 1);
                setCollapsedBranchIds(new Set());
                updateFilterState((current) => ({ ...current, focusDocumentId: firstId }), true);
                break;
            }
            case "apply_filter": {
                updateFilterState((current) => ({
                    ...current,
                    ...(intent.ownerDepartmentId !== undefined ? { ownerDepartmentId: intent.ownerDepartmentId } : {}),
                    ...(intent.typeCode !== undefined ? { typeCode: intent.typeCode } : {}),
                    ...(intent.collectionId !== undefined ? { collectionId: intent.collectionId } : {}),
                    ...(intent.readerScope !== undefined ? { readerScope: intent.readerScope } : {}),
                    ...(intent.validity !== undefined ? { validity: intent.validity } : {}),
                }));
                break;
            }
            case "isolate_branch": {
                setIsolateFitNonce((nonce) => nonce + 1);
                setSelectedNodeId(null);
                setFocusNodeIds([]);
                setServerFocusDocumentId(null);
                setCollapsedBranchIds(new Set());
                setExpandedBranchIds(new Set());
                updateFilterState((current) => {
                    const isolated = {
                        ...current,
                        q: "",
                        ownerDepartmentId: "",
                        typeCode: "",
                        collectionId: "",
                        readerScope: "",
                        validity: "",
                        isolateMatching: true,
                        focusDocumentId: null,
                    };
                    if (intent.branchKind === "department") {
                        return { ...isolated, view: "accountability", ownerDepartmentId: intent.branchId };
                    }
                    if (intent.branchKind === "collection") {
                        return { ...isolated, view: "collections", collectionId: intent.branchId };
                    }
                    return {
                        ...isolated,
                        view: "accountability",
                        typeCode: intent.branchId,
                    };
                });
                break;
            }
            case "toggle_links": {
                updateFilterState((current) => ({
                    ...current,
                    includeLinks: intent.enabled,
                    ...(intent.relationshipTypes && intent.relationshipTypes.length > 0
                        ? { relationshipTypes: [...intent.relationshipTypes] }
                        : intent.enabled && current.relationshipTypes.length === 0
                            ? { relationshipTypes: [...documentRelationshipTypes] }
                            : {}),
                }));
                break;
            }
            case "open_graph": {
                const parsedSearch = intent.search !== undefined ? parseGraphSearch(intent.search) : null;
                const targetFocusId = intent.focusDocumentId ?? parsedSearch?.focusDocumentId ?? null;
                if (targetFocusId) {
                    if (!isLocallyFocusable([targetFocusId])) {
                        setServerFocusDocumentId(targetFocusId);
                    }
                }
                else if (intent.search !== undefined) {
                    setServerFocusDocumentId(null);
                }
                updateFilterState((current) => {
                    const base = parsedSearch ?? current;
                    return {
                        ...base,
                        ...(intent.view ? { view: intent.view } : {}),
                        ...(intent.focusDocumentId ? { focusDocumentId: intent.focusDocumentId } : {}),
                    };
                });
                if (targetFocusId) {
                    setSelectedNodeId(`doc:${targetFocusId}`);
                    setFocusNodeIds([targetFocusId]);
                    setFocusNonce((n) => n + 1);
                    setCollapsedBranchIds(new Set());
                }
                break;
            }
        }
    }, [updateFilterState, isLocallyFocusable]);
    useEffect(() => {
        if (!shellBridge)
            return;
        return shellBridge.graphIntentBus.subscribe((envelope) => {
            applyIntent(envelope.intent);
        });
    }, [shellBridge, applyIntent]);
    const searchInputRef = useRef(null);
    const onUnfilteredSnapshotRef = useRef(onUnfilteredSnapshot);
    onUnfilteredSnapshotRef.current = onUnfilteredSnapshot;
    useEffect(() => {
        const onShortcut = (event) => {
            if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
                event.preventDefault();
                searchInputRef.current?.focus();
                searchInputRef.current?.select();
            }
        };
        window.addEventListener("keydown", onShortcut);
        return () => window.removeEventListener("keydown", onShortcut);
    }, []);
    // Two-tier query key: re-fetch on server mode changes, and also on interactive facet changes when truncated.
    const serverQuery = useMemo(() => toServerGraphQuery({ ...filterState, focusDocumentId: serverFocusDocumentId }, serverTruncated), [filterState, serverFocusDocumentId, serverTruncated]);
    const serverQueryKey = useMemo(() => JSON.stringify(serverQuery), [serverQuery]);
    const serverQueryRef = useRef(serverQuery);
    serverQueryRef.current = serverQuery;
    useEffect(() => {
        const requestId = ++requestIdRef.current;
        let active = true;
        const querySnapshot = serverQueryRef.current;
        const requestedWithFacets = hasActiveFacetFilters(filterStateRef.current);
        setLoading(true);
        setError("");
        void getKnowledgeGraph(platform, organizationId, querySnapshot)
            .then((nextPayload) => {
            if (!active || requestIdRef.current !== requestId)
                return;
            setPayload(nextPayload);
            const latest = filterStateRef.current;
            if (!nextPayload.truncation.truncated && !querySnapshot.monitor && !querySnapshot.focusDocumentId
                && !requestedWithFacets && !latest.monitor && !latest.focusDocumentId
                && !latest.isolateMatching && !hasActiveFacetFilters(latest)) {
                onUnfilteredSnapshotRef.current?.(nextPayload.documents);
            }
            if (nextPayload.truncation.truncated) {
                setServerTruncated(true);
            }
            else if (!requestedWithFacets && !hasActiveFacetFilters(latest)) {
                setServerTruncated(false);
            }
            if (latest.focusDocumentId && nextPayload.documents.some((d) => d.documentId === latest.focusDocumentId)) {
                setSelectedNodeId(`doc:${latest.focusDocumentId}`);
                const focusId = latest.focusDocumentId;
                setFocusNodeIds((current) => current[0] === focusId ? current : [focusId]);
                setFocusNonce((n) => n + 1);
            }
        })
            .catch((caught) => {
            if (!active || requestIdRef.current !== requestId)
                return;
            setError(caught instanceof ApiError ? caught.message : "Couldn’t load the Knowledge Graph.");
        })
            .finally(() => {
            if (active && requestIdRef.current === requestId)
                setLoading(false);
        });
        return () => { active = false; };
    }, [platform, organizationId, serverQueryKey, refreshTick]);
    // Run pure GraphLayoutEngine whenever payload, view mode, collapses, or client filters change.
    const clientFilters = useMemo(() => toClientFilters(filterState), [filterState]);
    const layoutFocusIds = useMemo(() => {
        const focusId = filterState.focusDocumentId;
        if (!focusId)
            return [];
        return focusNodeIds[0] === focusId ? focusNodeIds : [focusId];
    }, [filterState.focusDocumentId, focusNodeIds]);
    const effectiveCrossLinksOn = Boolean(filterState.includeLinks
        && payload?.appliedMode.includeLinksActive
        && filterState.relationshipTypes.length > 0);
    useEffect(() => {
        if (!payload) {
            setLayout(null);
            return;
        }
        const runId = ++layoutIdRef.current;
        let active = true;
        void computeGraphLayout(payload, {
            viewMode: filterState.view,
            collapsedBranchIds,
            expandedBranchIds,
            filters: clientFilters,
            isolateMatching: filterState.isolateMatching,
            focusDocumentIds: layoutFocusIds,
            crossLinksOn: effectiveCrossLinksOn,
            elkLayoutFn,
        }).then((computed) => {
            if (active && layoutIdRef.current === runId) {
                setLayout(computed);
                if (isolateFitNonce > lastHandledIsolateNonce.current && filterState.isolateMatching) {
                    lastHandledIsolateNonce.current = isolateFitNonce;
                    setFocusNonce((nonce) => nonce + 1);
                }
            }
        });
        return () => { active = false; };
    }, [
        payload,
        filterState.view,
        filterState.isolateMatching,
        collapsedBranchIds,
        expandedBranchIds,
        clientFilters,
        layoutFocusIds,
        effectiveCrossLinksOn,
        elkLayoutFn,
        isolateFitNonce,
    ]);
    const handleSelectNode = useCallback((nodeId) => {
        setSelectedNodeId(nodeId);
        if (nodeId === null) {
            setFocusNodeIds([]);
            setServerFocusDocumentId(null);
            if (filterStateRef.current.focusDocumentId !== null) {
                updateFilterState((current) => (current.focusDocumentId === null ? current : { ...current, focusDocumentId: null }), true);
            }
        }
    }, [updateFilterState]);
    const handleToggleBranch = useCallback((branchId, nextCollapsed) => {
        setCollapsedBranchIds((current) => {
            const next = new Set(current);
            if (nextCollapsed)
                next.add(branchId);
            else
                next.delete(branchId);
            return next;
        });
        setExpandedBranchIds((current) => {
            const next = new Set(current);
            if (nextCollapsed)
                next.delete(branchId);
            else
                next.add(branchId);
            return next;
        });
    }, []);
    const handleClearFilters = useCallback(() => {
        setCollapsedBranchIds(new Set());
        setExpandedBranchIds(new Set());
        setServerFocusDocumentId(null);
        updateFilterState((current) => ({
            ...defaultGraphFilterState(),
            view: current.view,
            includeLinks: current.includeLinks,
            relationshipTypes: current.relationshipTypes,
            monitor: current.monitor,
        }));
    }, [updateFilterState]);
    const handleOpenDocument = useCallback((doc) => {
        if (openResponsibleViewInPlace && doc.openTarget === "RESPONSIBLE_VIEW") {
            setResponsibleDoc(doc);
        }
        onOpenDocument?.(doc);
    }, [onOpenDocument, openResponsibleViewInPlace]);
    const handleReportIssue = useCallback((doc) => {
        shellBridge?.openReportIssue({
            documentId: doc.documentId,
            publishedVersionId: doc.publishedVersionId,
            title: doc.title,
            versionLabel: doc.version,
        });
    }, [shellBridge]);
    const handlePinBranch = onPinBranch && payload && !loading
        ? (branch) => {
            const branchIds = new Set(branch.documentIds);
            onPinBranch(branch.label, payload.documents.filter((doc) => branchIds.has(doc.documentId) && canPinGraphDocument(doc)), payload.truncation.truncated);
        }
        : undefined;
    const capabilities = payload?.capabilities ?? {
        canUseMonitorMode: false,
        canIncludeExpired: false,
        canManageRelationships: false,
    };
    const breadcrumbOrg = organizationName || payload?.organization.name || "Arden";
    const isInitialLoading = loading && !payload;
    const isEmpty = Boolean(payload && layout && layout.nodes.length === 0);
    const canClearEmpty = hasActiveFacetFilters(filterState) || filterState.isolateMatching;
    return (_jsxs("main", { id: "arden-main", className: "workspace-page graph-workspace-page", "aria-labelledby": "graph-workspace-title", tabIndex: -1, children: [_jsx(WorkspaceTopbar, { breadcrumb: `${breadcrumbOrg} / Graph`, contextOpen: contextOpen, onToggleContext: onToggleContext }), _jsxs("div", { className: "graph-page-body", children: [_jsxs("header", { className: "graph-page-header", children: [_jsxs("div", { children: [_jsx("span", { className: "meta-label", children: "KNOWLEDGE" }), _jsx("h1", { id: "graph-workspace-title", children: "Knowledge Graph" })] }), payload?.appliedMode.monitorActive && (_jsxs("span", { className: "graph-monitor-active-chip", children: [_jsx(Icon, { name: "shield", size: 13 }), "Monitor Mode active"] }))] }), _jsx(GraphFilterBar, { state: filterState, displayMode: displayMode, departments: payload?.departments ?? [], collections: payload?.collections ?? [], capabilities: capabilities, matchedCount: layout?.matchedDocumentIds.length ?? payload?.documents.length ?? 0, totalCount: payload?.documents.length ?? 0, partialCounts: Boolean(payload?.truncation.truncated), busy: loading, searchInputRef: searchInputRef, onChange: (patch) => updateFilterState((current) => ({ ...current, ...patch })), onDisplayModeChange: setDisplayMode, onClearFilters: handleClearFilters, onRefresh: () => setRefreshTick((tick) => tick + 1) }), payload?.truncation.truncated && (_jsxs("div", { className: "island-note is-warning graph-banner", role: "status", children: [_jsx(Icon, { name: "warning", size: 15 }), _jsxs("span", { children: [_jsxs("strong", { children: ["Showing first ", payload.truncation.limit, " matching documents."] }), " ", "Partial branch counts while filtered \u2014 narrow filters to inspect other documents."] })] })), payload?.truncation.relationshipsTruncated && (_jsxs("div", { className: "island-note is-warning graph-banner", role: "status", children: [_jsx(Icon, { name: "warning", size: 15 }), _jsxs("span", { children: [_jsxs("strong", { children: ["Showing first ", payload.truncation.relationshipsLimit.toLocaleString(), " relationships."] }), " ", "Filter by relationship type or department to focus on a smaller slice."] })] })), layout?.elkThresholdExceeded && (_jsxs("div", { className: "island-note graph-banner", role: "status", children: [_jsx(Icon, { name: "branch", size: 14 }), _jsx("span", { children: "Large graph slice detected \u2014 cross-links are rendered as direct overlays over the tree layout." })] })), error ? (_jsxs("div", { className: "island island-empty graph-state-card", role: "alert", children: [_jsx(Icon, { name: "warning", size: 20 }), _jsx("h2", { children: error }), _jsx("button", { type: "button", className: "secondary-button", onClick: () => setRefreshTick((tick) => tick + 1), children: "Try again" })] })) : isInitialLoading ? (_jsx(GraphLoadingSkeleton, {})) : isEmpty ? (_jsxs("div", { className: "island island-empty graph-state-card", role: "status", children: [_jsx(Icon, { name: "graph", size: 22 }), _jsx("h2", { children: canClearEmpty ? "No matching documents" : "No published documents yet" }), canClearEmpty && (_jsx("button", { type: "button", className: "secondary-button", onClick: handleClearFilters, children: "Clear filters" }))] })) : layout ? (_jsx("section", { className: "graph-viewport-region", "aria-label": "Knowledge Graph view", children: displayMode === "canvas" ? (_jsx(GraphCanvas, { nodes: layout.nodes, edges: layout.edges, selectedNodeId: selectedNodeId, focusNodeIds: layoutFocusIds, focusNonce: focusNonce, pinnedDocumentIds: pinnedSet, onSelectNode: handleSelectNode, onToggleBranch: handleToggleBranch, onOpenDocument: handleOpenDocument, onManageLinks: (doc) => setRelationshipDialogDoc(doc), onPinDocument: onPinDocument, onPinBranch: handlePinBranch, onReportIssue: shellBridge ? handleReportIssue : undefined })) : (_jsx(GraphOutlineView, { rows: layout.outlineRows, edges: layout.edges, selectedNodeId: selectedNodeId, pinnedDocumentIds: pinnedSet, onSelectNode: handleSelectNode, onToggleBranch: handleToggleBranch, onOpenDocument: handleOpenDocument, onManageLinks: (doc) => setRelationshipDialogDoc(doc), onPinDocument: onPinDocument, onPinBranch: handlePinBranch, onReportIssue: shellBridge ? handleReportIssue : undefined })) })) : null] }), relationshipDialogDoc && (() => {
                const canReuseSnapshot = Boolean(payload
                    && payload.appliedMode.includeLinksActive
                    && !payload.truncation.truncated
                    && !payload.truncation.relationshipsTruncated
                    && !hasActiveFacetFilters(filterState)
                    && filterState.relationshipTypes.length === documentRelationshipTypes.length);
                return (_jsx(GraphRelationshipDialog, { platform: platform, organizationId: organizationId, sourceDocument: {
                        documentId: relationshipDialogDoc.documentId,
                        title: relationshipDialogDoc.title,
                        version: relationshipDialogDoc.version,
                    }, documents: canReuseSnapshot ? payload?.documents : undefined, relationships: canReuseSnapshot ? payload?.relationships : undefined, onChanged: () => setRefreshTick((tick) => tick + 1), onClose: () => setRelationshipDialogDoc(null) }));
            })(), responsibleDoc && _jsx(GovernanceActionDialog, { target: { ...responsibleDoc, kind: "responsible" }, platform: platform, organizationId: organizationId, onClose: () => setResponsibleDoc(null) }, responsibleDoc.publishedVersionId)] }));
}
export default GraphPage;
