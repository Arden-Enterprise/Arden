import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import "@xyflow/react/dist/style.css";
import { canPinGraphDocument } from "./context-basket";
import { Background, Controls, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider, useReactFlow, } from "@xyflow/react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../shared/Icon";
const GraphCanvasActionsContext = createContext({
    selectedNodeId: null,
    pinnedDocumentIds: new Set(),
    onToggleBranch: () => undefined,
});
const SCOPE_BADGES = {
    ORGANIZATION: { icon: "building", label: "Organization" },
    DEPARTMENT: { icon: "people", label: "Department" },
    SELECTED_MEMBERS: { icon: "lock", label: "Selected" },
    LEGACY_AUDIENCE: { icon: "layers", label: "Other readers" },
};
function iconForBranch(kind) {
    switch (kind) {
        case "department":
            return "building";
        case "type":
            return "layers";
        case "collection":
        case "unassigned":
            return "folder";
        case "shared":
            return "people";
        default:
            return "graph";
    }
}
function openTargetLabel(doc) {
    switch (doc.openTarget) {
        case "MY_CONTRIBUTIONS":
            return "Open in Contributions";
        case "ADMIN_INSPECTION":
            return "Inspect in Admin";
        case "RESPONSIBLE_VIEW":
            return "Responsible view";
        case "READER":
        default:
            return "Open";
    }
}
function prefersReducedMotion() {
    return typeof window !== "undefined"
        && typeof window.matchMedia === "function"
        && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
function OrgCardNode({ data }) {
    return (_jsxs("div", { className: "graph-card graph-card-org", style: { opacity: data.opacity }, children: [_jsxs("div", { className: "graph-card-head", children: [_jsx("span", { className: "graph-card-icon", "aria-hidden": "true", children: _jsx(Icon, { name: "organization", size: 15 }) }), _jsx("span", { className: "graph-card-title", "data-tooltip": data.label, children: data.label })] }), _jsxs("div", { className: "graph-card-foot", children: [_jsx("span", { className: "graph-card-subtitle", children: data.subtitle ?? "Organization" }), _jsxs("span", { className: "graph-count-pill", children: [data.matchCount !== data.totalCount ? `${data.matchCount}/${data.totalCount}` : data.totalCount, data.partialCounts ? " · Partial" : ""] })] }), _jsx(Handle, { type: "source", position: Position.Right, className: "graph-handle", isConnectable: false })] }));
}
function BranchCardNode({ data }) {
    const { selectedNodeId, onToggleBranch, onPinBranch } = useContext(GraphCanvasActionsContext);
    const selected = selectedNodeId === data.id;
    const countText = data.matchCount !== data.totalCount
        ? `${data.matchCount}/${data.totalCount}`
        : `${data.totalCount}`;
    return (_jsxs("div", { className: `graph-card graph-card-branch${selected ? " is-selected" : ""}${data.dimmed ? " is-dimmed" : ""}`, style: { opacity: data.opacity }, children: [_jsx(Handle, { type: "target", position: Position.Left, className: "graph-handle", isConnectable: false }), _jsxs("div", { className: "graph-card-head", children: [data.hasChildren && (_jsx("button", { type: "button", className: "graph-branch-toggle", "aria-expanded": !data.collapsed, "aria-label": data.collapsed ? `Expand ${data.label}` : `Collapse ${data.label}`, onClick: (event) => {
                            event.stopPropagation();
                            onToggleBranch(data.id, !data.collapsed);
                        }, children: _jsx(Icon, { name: "chevron", size: 11 }) })), _jsx("span", { className: "graph-card-icon", "aria-hidden": "true", children: _jsx(Icon, { name: iconForBranch(data.kind), size: 14 }) }), _jsx("span", { className: "graph-card-title", "data-tooltip": data.label, children: data.label })] }), _jsxs("div", { className: "graph-card-foot", children: [data.subtitle && _jsx("span", { className: "graph-card-subtitle", children: data.subtitle }), _jsxs("span", { className: "graph-count-pill", children: [countText, data.partialCounts ? " · Partial" : ""] }), onPinBranch && data.branchKind && data.branchId && (_jsx("button", { type: "button", className: "graph-card-mini-pin", "aria-label": `Pin ${data.label} to Ask Arden`, disabled: data.documentIds.length === 0, "data-tooltip": data.documentIds.length === 0 ? "No matching documents in this branch to pin" : "Pin branch to Ask Arden", onClick: (event) => {
                            event.stopPropagation();
                            if (data.documentIds.length === 0)
                                return;
                            onPinBranch({
                                kind: data.branchKind,
                                id: data.branchId,
                                label: data.label,
                                documentIds: data.documentIds,
                            });
                        }, children: "Pin" }))] }), _jsx(Handle, { type: "source", position: Position.Right, className: "graph-handle", isConnectable: false })] }));
}
function DocumentCardNode({ data }) {
    const { selectedNodeId, pinnedDocumentIds } = useContext(GraphCanvasActionsContext);
    const doc = data.document;
    if (!doc)
        return null;
    const selected = selectedNodeId === data.id;
    const pinned = pinnedDocumentIds.has(doc.documentId);
    const scopeMeta = SCOPE_BADGES[doc.readerScope];
    const openCases = doc.monitorSignals?.openMaintenanceCaseCount ?? null;
    return (_jsxs("div", { className: `graph-card graph-card-document${selected ? " is-selected" : ""}${pinned ? " is-pinned" : ""}${data.dimmed ? " is-dimmed" : ""}`, style: { opacity: data.opacity }, children: [_jsx(Handle, { type: "target", position: Position.Left, className: "graph-handle", isConnectable: false }), _jsxs("div", { className: "graph-card-head", children: [_jsx("span", { className: "graph-card-icon", "aria-hidden": "true", children: _jsx(Icon, { name: "document", size: 14 }) }), _jsx("span", { className: "graph-card-title", children: doc.title }), pinned && _jsx("span", { className: "graph-pinned-dot", role: "img", "aria-label": "Pinned to Ask Arden", "data-tooltip": "Pinned" })] }), _jsxs("div", { className: "graph-card-meta", children: [_jsx("span", { className: "graph-type-badge", children: doc.type ?? "Uncategorized" }), _jsxs("span", { className: "graph-version-badge", children: ["v", doc.version] })] }), _jsxs("div", { className: "graph-card-foot", children: [_jsxs("span", { className: "graph-scope-inline", children: [_jsx(Icon, { name: scopeMeta.icon, size: 11 }), _jsx("span", { children: scopeMeta.label })] }), _jsxs("span", { className: "graph-card-signals", children: [doc.validityStatus === "Expired" && (_jsxs("span", { className: "graph-chip is-danger", children: [_jsx(Icon, { name: "warning", size: 10 }), "Expired"] })), doc.validityStatus === "Expiring soon" && (_jsxs("span", { className: "graph-chip is-warning", children: [_jsx(Icon, { name: "calendar", size: 10 }), doc.daysUntilExpiry === 0 ? "Today" : `${doc.daysUntilExpiry}d`] })), openCases !== null && openCases > 0 && (_jsxs("span", { className: "graph-chip is-danger", children: [_jsx(Icon, { name: "flag", size: 10 }), openCases, " ", openCases === 1 ? "case" : "cases"] })), doc.monitorSignals?.isUnassignedOrgDoc && (_jsxs("span", { className: "graph-chip is-warning", children: [_jsx(Icon, { name: "folder", size: 10 }), "Unassigned"] })), doc.monitorSignals?.requiresAuditedInspection && (_jsxs("span", { className: "graph-chip is-info", children: [_jsx(Icon, { name: "shield", size: 10 }), "Inspect"] }))] })] }), _jsx(Handle, { type: "source", position: Position.Right, className: "graph-handle", isConnectable: false })] }));
}
const NODE_TYPES = {
    orgNode: OrgCardNode,
    branchNode: BranchCardNode,
    documentNode: DocumentCardNode,
};
function GraphCanvasInner({ nodes, edges, selectedNodeId, focusNodeIds, focusNonce, pinnedDocumentIds, onSelectNode, onToggleBranch, onOpenDocument, onManageLinks, onPinDocument, onPinBranch, onReportIssue, }) {
    const reactFlow = useReactFlow();
    const glideActiveRef = useRef(false);
    const glideTimerRef = useRef(null);
    const initialFitDone = useRef(false);
    const interruptCameraGlide = useCallback(() => {
        if (!glideActiveRef.current)
            return;
        glideActiveRef.current = false;
        if (glideTimerRef.current !== null) {
            window.clearTimeout(glideTimerRef.current);
            glideTimerRef.current = null;
        }
        try {
            const current = reactFlow.getViewport();
            void reactFlow.setViewport(current, { duration: 0 });
        }
        catch {
            /* Ignore when unmounted or mocked. */
        }
    }, [reactFlow]);
    const startCameraGlide = useCallback((run) => {
        const duration = prefersReducedMotion() ? 0 : 280;
        if (glideTimerRef.current !== null)
            window.clearTimeout(glideTimerRef.current);
        glideActiveRef.current = duration > 0;
        run(duration);
        if (duration > 0) {
            glideTimerRef.current = window.setTimeout(() => {
                glideActiveRef.current = false;
                glideTimerRef.current = null;
            }, duration + 20);
        }
    }, []);
    useEffect(() => () => {
        if (glideTimerRef.current !== null)
            window.clearTimeout(glideTimerRef.current);
    }, []);
    // Initial fitView on first non-empty render; kept stable across AgentPanel container resizes.
    useEffect(() => {
        if (initialFitDone.current || nodes.length === 0)
            return;
        initialFitDone.current = true;
        if (focusNonce > 0)
            return;
        startCameraGlide((duration) => {
            void reactFlow.fitView({ padding: 0.16, duration, maxZoom: 1.1 });
        });
    }, [focusNonce, nodes.length, reactFlow, startCameraGlide]);
    // Interruptible camera glide when focus_nodes / focusDocumentId intent arrives.
    const lastHandledFocusNonce = useRef(0);
    useEffect(() => {
        if (focusNonce === 0 || focusNonce === lastHandledFocusNonce.current || nodes.length === 0)
            return;
        if (focusNodeIds.length === 0) {
            lastHandledFocusNonce.current = focusNonce;
            startCameraGlide((duration) => { void reactFlow.fitView({ padding: 0.16, duration, maxZoom: 1.1 }); });
            return;
        }
        const targets = focusNodeIds
            .map((id) => nodes.find((node) => node.id === id || node.id === `doc:${id}`))
            .filter((node) => Boolean(node));
        if (targets.length === 0)
            return;
        lastHandledFocusNonce.current = focusNonce;
        startCameraGlide((duration) => {
            if (targets.length === 1) {
                const target = targets[0];
                void reactFlow.setCenter(target.position.x + target.width / 2, target.position.y + target.height / 2, { zoom: 1, duration });
            }
            else {
                void reactFlow.fitView({
                    nodes: targets.map((item) => ({ id: item.id })),
                    padding: 0.24,
                    duration,
                    maxZoom: 1.1,
                });
            }
        });
    }, [focusNonce, focusNodeIds, nodes, reactFlow, startCameraGlide]);
    const rfNodes = useMemo(() => nodes.map((node) => ({
        id: node.id,
        type: node.type,
        position: node.position,
        width: node.width,
        height: node.height,
        selected: node.id === selectedNodeId,
        data: node.data,
        domAttributes: { "data-tooltip": node.data.document?.title },
    })), [nodes, selectedNodeId]);
    const rfEdges = useMemo(() => edges.map((edge) => {
        const isRel = edge.kind === "relationship";
        return {
            id: edge.id,
            source: edge.source,
            target: edge.target,
            type: edge.type,
            label: edge.label,
            animated: false,
            className: isRel
                ? `graph-edge-rel graph-edge-rel-${edge.relationshipType?.toLowerCase() ?? "related"}`
                : "graph-edge-hierarchy",
            style: {
                opacity: edge.opacity,
            },
            markerEnd: isRel ? { type: MarkerType.ArrowClosed, width: 14, height: 14 } : undefined,
        };
    }), [edges]);
    const selectedDocument = useMemo(() => {
        if (!selectedNodeId)
            return null;
        const found = nodes.find((node) => node.id === selectedNodeId);
        return found?.data.document ?? null;
    }, [nodes, selectedNodeId]);
    const [exitingDocument, setExitingDocument] = useState(null);
    const lastSelectedRef = useRef(null);
    const toolbarExitTimer = useRef(null);
    useEffect(() => {
        if (selectedDocument) {
            if (toolbarExitTimer.current !== null) {
                window.clearTimeout(toolbarExitTimer.current);
                toolbarExitTimer.current = null;
            }
            lastSelectedRef.current = selectedDocument;
            setExitingDocument(null);
        }
        else if (lastSelectedRef.current) {
            const previous = lastSelectedRef.current;
            lastSelectedRef.current = null;
            if (prefersReducedMotion()) {
                setExitingDocument(null);
            }
            else {
                setExitingDocument(previous);
                toolbarExitTimer.current = window.setTimeout(() => {
                    toolbarExitTimer.current = null;
                    setExitingDocument(null);
                }, 125);
            }
        }
    }, [selectedDocument]);
    useEffect(() => () => {
        if (toolbarExitTimer.current !== null)
            window.clearTimeout(toolbarExitTimer.current);
    }, []);
    const toolbarDocument = selectedDocument ?? exitingDocument;
    const toolbarExiting = !selectedDocument && exitingDocument !== null;
    const isSelectedPinned = toolbarDocument ? pinnedDocumentIds.has(toolbarDocument.documentId) : false;
    const actionsContextValue = useMemo(() => ({
        selectedNodeId,
        pinnedDocumentIds,
        onToggleBranch,
        onPinBranch,
    }), [selectedNodeId, pinnedDocumentIds, onToggleBranch, onPinBranch]);
    return (_jsx(GraphCanvasActionsContext.Provider, { value: actionsContextValue, children: _jsxs("div", { className: "graph-canvas-stage", onPointerDown: interruptCameraGlide, onWheel: interruptCameraGlide, onKeyDown: (event) => {
                if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
                    interruptCameraGlide();
                }
                if (event.key === "Escape" && selectedNodeId) {
                    onSelectNode(null);
                }
            }, children: [_jsxs(ReactFlow, { nodes: rfNodes, edges: rfEdges, nodeTypes: NODE_TYPES, nodesDraggable: false, nodesConnectable: false, minZoom: 0.25, maxZoom: 1.75, proOptions: { hideAttribution: true }, onNodeClick: (_event, node) => {
                        onSelectNode(node.id);
                    }, onPaneClick: () => onSelectNode(null), children: [_jsx(Background, { gap: 22, size: 1, color: "var(--arden-border)" }), _jsx(Controls, { showInteractive: false })] }), toolbarDocument && (_jsxs("div", { className: `graph-floating-toolbar${toolbarExiting ? " is-exiting" : ""}`, role: toolbarExiting ? undefined : "toolbar", "aria-label": toolbarExiting ? undefined : `Actions for ${toolbarDocument.title}`, "aria-hidden": toolbarExiting ? "true" : undefined, children: [_jsxs("div", { className: "graph-floating-toolbar-title", "data-tooltip": toolbarDocument.title, children: [_jsx("strong", { children: toolbarDocument.title }), _jsxs("small", { children: [toolbarDocument.type ?? "Uncategorized", " \u00B7 v", toolbarDocument.version, " \u00B7 ", toolbarDocument.ownerDepartmentName] })] }), _jsxs("div", { className: "graph-floating-toolbar-actions", children: [_jsxs("button", { type: "button", className: "primary-button graph-toolbar-btn", disabled: toolbarExiting, onClick: () => onOpenDocument(toolbarDocument), children: [_jsx(Icon, { name: "open-external", size: 13 }), openTargetLabel(toolbarDocument)] }), toolbarDocument.canEditRelationships && onManageLinks && (_jsxs("button", { type: "button", className: "secondary-button graph-toolbar-btn", disabled: toolbarExiting, onClick: () => onManageLinks(toolbarDocument), children: [_jsx(Icon, { name: "branch", size: 13 }), "Manage links"] })), onPinDocument && canPinGraphDocument(toolbarDocument) && (_jsxs("button", { type: "button", className: "secondary-button graph-toolbar-btn", disabled: toolbarExiting, "aria-pressed": isSelectedPinned, onClick: () => onPinDocument(toolbarDocument), children: [_jsx(Icon, { name: "star", size: 13 }), isSelectedPinned ? "Unpin" : "Pin to Ask Arden"] })), onReportIssue && canPinGraphDocument(toolbarDocument) && (_jsxs("button", { type: "button", className: "secondary-button graph-toolbar-btn", disabled: toolbarExiting, onClick: () => onReportIssue(toolbarDocument), children: [_jsx(Icon, { name: "flag", size: 13 }), "Report issue"] })), _jsx("button", { type: "button", className: "island-icon-button graph-toolbar-close", "aria-label": "Close selection toolbar", disabled: toolbarExiting, onClick: () => onSelectNode(null), children: _jsx(Icon, { name: "close", size: 14 }) })] })] }))] }) }));
}
/** Lazy-loaded React Flow Knowledge Graph canvas with fixed Island node cards and origin-aware action toolbar. */
export function GraphCanvas(props) {
    return (_jsx(ReactFlowProvider, { children: _jsx(GraphCanvasInner, { ...props }) }));
}
