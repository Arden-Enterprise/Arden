import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Fragment, useId, useRef, useState } from "react";
import { Icon } from "../../shared/Icon";
import { ActionBar } from "./ActionBar";
import { isSurfaceActionNode, safeGetOwn } from "./formatters";
export function StackBlock({ node, visited, ctx, }) {
    return (_jsx("div", { className: "arden-surface-stack", "data-gap": node.gap ?? "md", children: node.childIds.map((childId) => (_jsx(Fragment, { children: ctx.renderNode(childId, visited) }, childId))) }));
}
export function RowBlock({ node, visited, ctx, }) {
    return (_jsx("div", { className: "arden-surface-row", "data-columns": node.columns ?? 2, children: node.childIds.map((childId) => (_jsx("div", { className: "arden-surface-row-cell", children: ctx.renderNode(childId, visited) }, childId))) }));
}
export function CardBlock({ node, visited, ctx, }) {
    const headingId = useId();
    const footerActions = [];
    if (node.footerIds && node.footerIds.length > 0) {
        for (const footerId of node.footerIds) {
            if (visited.has(footerId))
                continue;
            const footerNode = safeGetOwn(ctx.surface.nodes, footerId);
            if (footerNode && isSurfaceActionNode(footerNode)) {
                footerActions.push({ id: footerId, action: footerNode });
            }
        }
    }
    return (_jsxs("section", { className: "arden-surface-card", "data-tone": node.tone ?? "default", "aria-labelledby": node.title ? headingId : undefined, children: [(node.title || node.subtitle) && (_jsxs("header", { className: "arden-surface-card-header", children: [node.title && (_jsx("h3", { id: headingId, className: "arden-surface-card-title", children: node.title })), node.subtitle && _jsx("p", { className: "arden-surface-card-subtitle", children: node.subtitle })] })), _jsx("div", { className: "arden-surface-card-body", children: node.bodyIds.map((childId) => (_jsx(Fragment, { children: ctx.renderNode(childId, visited) }, childId))) }), footerActions.length > 0 && (_jsx("footer", { className: "arden-surface-card-footer", children: _jsx(ActionBar, { actions: footerActions, hydratedDocuments: ctx.hydratedDocuments, onAction: ctx.onAction, onPrefillPrompt: ctx.onPrefillPrompt }) }))] }));
}
export function SectionBlock({ node, visited, ctx, }) {
    const [open, setOpen] = useState(node.defaultOpen ?? true);
    const panelId = useId();
    return (_jsxs("section", { className: "arden-surface-section", "data-open": open ? "true" : "false", children: [_jsxs("button", { type: "button", className: "arden-surface-section-trigger", "aria-expanded": open, "aria-controls": panelId, onClick: () => setOpen((current) => !current), children: [_jsx("span", { className: "arden-surface-section-chevron", "aria-hidden": "true", children: _jsx(Icon, { name: "chevron", size: 13 }) }), _jsx("span", { className: "arden-surface-section-title", children: node.title })] }), _jsx("div", { id: panelId, className: "arden-surface-section-panel", hidden: !open, children: open &&
                    node.childIds.map((childId) => (_jsx(Fragment, { children: ctx.renderNode(childId, visited) }, childId))) })] }));
}
export function TabsBlock({ node, visited, ctx, }) {
    const baseId = useId();
    const [selectedId, setSelectedId] = useState(() => node.tabs.some((tab) => tab.id === node.defaultTabId)
        ? node.defaultTabId
        : (node.tabs[0]?.id ?? ""));
    const tabRefs = useRef([]);
    const activeTabId = node.tabs.some((tab) => tab.id === selectedId)
        ? selectedId
        : node.tabs.some((tab) => tab.id === node.defaultTabId)
            ? node.defaultTabId
            : (node.tabs[0]?.id ?? "");
    const selectByIndex = (nextIndex) => {
        const nextTab = node.tabs[nextIndex];
        if (!nextTab)
            return;
        setSelectedId(nextTab.id);
        tabRefs.current[nextIndex]?.focus();
    };
    const handleKeyDown = (event, index) => {
        const total = node.tabs.length;
        if (total === 0)
            return;
        if (event.key === "ArrowRight") {
            event.preventDefault();
            selectByIndex((index + 1) % total);
        }
        else if (event.key === "ArrowLeft") {
            event.preventDefault();
            selectByIndex((index - 1 + total) % total);
        }
        else if (event.key === "Home") {
            event.preventDefault();
            selectByIndex(0);
        }
        else if (event.key === "End") {
            event.preventDefault();
            selectByIndex(total - 1);
        }
    };
    return (_jsxs("div", { className: "arden-surface-tabs", children: [_jsx("div", { className: "arden-surface-tabs-list", role: "tablist", "aria-orientation": "horizontal", children: node.tabs.map((tab, index) => {
                    const isSelected = tab.id === activeTabId;
                    return (_jsx("button", { ref: (element) => {
                            tabRefs.current[index] = element;
                        }, id: `${baseId}-tab-${tab.id}`, type: "button", role: "tab", className: "arden-surface-tab", "aria-selected": isSelected, "aria-controls": `${baseId}-panel-${tab.id}`, tabIndex: isSelected ? 0 : -1, onClick: () => setSelectedId(tab.id), onKeyDown: (event) => handleKeyDown(event, index), children: tab.label }, tab.id));
                }) }), node.tabs.map((tab) => {
                const isSelected = tab.id === activeTabId;
                return (_jsx("div", { id: `${baseId}-panel-${tab.id}`, role: "tabpanel", className: "arden-surface-tab-panel", "aria-labelledby": `${baseId}-tab-${tab.id}`, tabIndex: 0, hidden: !isSelected, children: isSelected &&
                        tab.childIds.map((childId) => (_jsx(Fragment, { children: ctx.renderNode(childId, visited) }, childId))) }, tab.id));
            })] }));
}
export function SplitBlock({ node, visited, ctx, }) {
    return (_jsxs("div", { className: "arden-surface-split", children: [_jsxs("div", { className: "arden-surface-split-pane", children: [node.leftTitle && _jsx("h4", { className: "arden-surface-split-title", children: node.leftTitle }), _jsx("div", { className: "arden-surface-split-body", children: ctx.renderNode(node.leftId, visited) })] }), _jsxs("div", { className: "arden-surface-split-pane", children: [node.rightTitle && _jsx("h4", { className: "arden-surface-split-title", children: node.rightTitle }), _jsx("div", { className: "arden-surface-split-body", children: ctx.renderNode(node.rightId, visited) })] })] }));
}
