import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { KnowledgeDialog } from "../knowledge/KnowledgeDialog";
export function NewChatDialog({ hasDraft, onCancel, onConfirm }) {
    return _jsxs(KnowledgeDialog, { confirmation: true, title: "Start a new chat?", onClose: onCancel, children: [_jsx("p", { children: hasDraft ? "Your unsent message will be discarded. Saved chats stay in History." : "Saved chats stay in History." }), _jsxs("div", { className: "dialog-actions", children: [_jsx("button", { type: "button", className: "secondary-button", onClick: onCancel, children: "Cancel" }), _jsx("button", { type: "button", className: "primary-button", onClick: onConfirm, children: "New chat" })] })] });
}
