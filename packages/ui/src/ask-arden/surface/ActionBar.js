import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { createContext, useContext } from "react";
import { Icon } from "../../shared/Icon";
import { isWorkflowHandoffAllowed } from "./formatters";
function actionIcon(action) {
    switch (action.kind) {
        case "graph_action":
            return "layers";
        case "open_reader":
            return "open-external";
        case "workflow_handoff":
            return action.handoff === "open_renewal" ? "refresh" : "flag";
        case "prompt_chip":
            return "chat";
        default: {
            const exhaustive = action;
            return exhaustive;
        }
    }
}
/** Action kinds a host cannot serve (the Root workspace has no Graph or workflow hand-offs); they are not shown. */
export const HiddenSurfaceActionsContext = createContext(new Set());
export function isSurfaceActionVisible(action, hydratedDocuments) {
    if (action.kind === "workflow_handoff") {
        return isWorkflowHandoffAllowed(action, hydratedDocuments);
    }
    return true;
}
export function SurfaceActionButton({ action, hydratedDocuments, onAction, onPrefillPrompt, }) {
    const hidden = useContext(HiddenSurfaceActionsContext);
    if (hidden.has(action.kind) || !isSurfaceActionVisible(action, hydratedDocuments)) {
        return null;
    }
    const handleClick = (event) => {
        const opener = event.currentTarget;
        if (action.kind === "prompt_chip") {
            if (onPrefillPrompt) {
                onPrefillPrompt(action.prompt);
            }
            else {
                onAction?.(action, opener);
            }
            return;
        }
        onAction?.(action, opener);
    };
    return (_jsxs("button", { type: "button", className: "arden-surface-action", "data-action-kind": action.kind, onClick: handleClick, children: [_jsx(Icon, { name: actionIcon(action), size: 13 }), _jsx("span", { children: action.label })] }));
}
export function ActionBar({ actions, hydratedDocuments, onAction, onPrefillPrompt, }) {
    const hidden = useContext(HiddenSurfaceActionsContext);
    const visible = actions.filter(({ action }) => !hidden.has(action.kind) && isSurfaceActionVisible(action, hydratedDocuments));
    if (visible.length === 0)
        return null;
    return (_jsx("div", { className: "arden-surface-action-bar", role: "group", "aria-label": "Suggested actions", children: visible.map(({ id, action }) => (_jsx(SurfaceActionButton, { action: action, hydratedDocuments: hydratedDocuments, onAction: onAction, onPrefillPrompt: onPrefillPrompt }, id))) }));
}
