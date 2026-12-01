import { jsx as _jsx } from "react/jsx-runtime";
import { useMemo } from "react";
import { validateStoredBoundSurface } from "@arden/domain";
import { CitedAnswer } from "../CitedAnswer";
import { SurfaceActionButton } from "./ActionBar";
import { CardBlock, RowBlock, SectionBlock, SplitBlock, StackBlock, TabsBlock, } from "./containers";
import { safeGetOwn } from "./formatters";
import { CalloutBlock, ComparisonTableBlock, DocumentItemBlock, GovernanceKvBlock, LineageTreeBlock, MetricStripBlock, ProseBlock, } from "./leaves";
function renderValidatedNode(nodeId, visited, ctx) {
    if (visited.has(nodeId))
        return null;
    const node = safeGetOwn(ctx.surface.nodes, nodeId);
    if (!node)
        return null;
    const nextVisited = new Set(visited);
    nextVisited.add(nodeId);
    switch (node.kind) {
        case "stack":
            return _jsx(StackBlock, { node: node, visited: nextVisited, ctx: ctx });
        case "row":
            return _jsx(RowBlock, { node: node, visited: nextVisited, ctx: ctx });
        case "card":
            return _jsx(CardBlock, { node: node, visited: nextVisited, ctx: ctx });
        case "section":
            return _jsx(SectionBlock, { node: node, visited: nextVisited, ctx: ctx });
        case "tabs":
            return _jsx(TabsBlock, { node: node, visited: nextVisited, ctx: ctx });
        case "split":
            return _jsx(SplitBlock, { node: node, visited: nextVisited, ctx: ctx });
        case "prose":
            return _jsx(ProseBlock, { node: node, ctx: ctx });
        case "document_item":
            return _jsx(DocumentItemBlock, { node: node, ctx: ctx });
        case "governance_kv":
            return _jsx(GovernanceKvBlock, { node: node, ctx: ctx });
        case "comparison_table":
            return _jsx(ComparisonTableBlock, { node: node, ctx: ctx });
        case "callout":
            return _jsx(CalloutBlock, { node: node, ctx: ctx });
        case "metric_strip":
            return _jsx(MetricStripBlock, { nodeId: nodeId, node: node, ctx: ctx });
        case "lineage_tree":
            return _jsx(LineageTreeBlock, { nodeId: nodeId, node: node, ctx: ctx });
        case "graph_action":
        case "open_reader":
        case "workflow_handoff":
        case "prompt_chip":
            return (_jsx(SurfaceActionButton, { action: node, hydratedDocuments: ctx.hydratedDocuments, onAction: ctx.onAction, onPrefillPrompt: ctx.onPrefillPrompt }));
        default: {
            const exhaustive = node;
            return exhaustive;
        }
    }
}
/**
 * Pure recursive renderer for Core-validated `BoundUiSurface` trees.
 * Degrades defensively to `<CitedAnswer />` on any validation failure or missing root.
 */
export function UiSurfaceRenderer({ surface, hydratedDocuments, turnHydration, citations, fallbackAnswer, onAction, onOpenCitation, onPrefillPrompt, }) {
    const validatedSurface = useMemo(() => {
        const result = validateStoredBoundSurface(surface, { citationCount: citations.length });
        if (!result.ok)
            return null;
        if (!safeGetOwn(result.surface.nodes, result.surface.rootId))
            return null;
        return result.surface;
    }, [surface, citations.length]);
    if (!validatedSurface) {
        return (_jsx(CitedAnswer, { body: fallbackAnswer ?? "", citations: citations, onOpen: onOpenCitation }));
    }
    const ctx = {
        surface: validatedSurface,
        hydratedDocuments,
        turnHydration,
        citations,
        onAction: onAction ? (action, opener) => {
            const documents = validatedSurface.bindings.documents.flatMap((binding) => {
                const doc = safeGetOwn(hydratedDocuments, binding.publishedVersionId);
                return doc?.documentId === binding.documentId && doc.publishedVersionId === binding.publishedVersionId ? [doc] : [];
            });
            onAction(action, opener, documents);
        } : undefined,
        onOpenCitation,
        onPrefillPrompt,
        renderNode: (nodeId, visited) => renderValidatedNode(nodeId, visited, ctx),
    };
    return (_jsx("div", { className: "arden-ui-surface", "data-surface-version": validatedSurface.schemaVersion, children: ctx.renderNode(validatedSurface.rootId, new Set()) }));
}
