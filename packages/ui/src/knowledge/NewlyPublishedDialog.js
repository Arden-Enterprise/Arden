import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { KnowledgeDialog } from "./KnowledgeDialog";
import { defaultRegisterSort, DocumentRegister, sortRegister } from "./KnowledgeLibraryBrowse";
export function NewlyPublishedDialog({ state, onOpen, onRetry, onClose }) {
    const items = sortRegister(state.items.filter(item => !item.earlier && item.targetReaders?.mode === "ORGANIZATION"), defaultRegisterSort).slice(0, 8);
    return _jsx(KnowledgeDialog, { title: "Newly published", className: "knowledge-newly-published", onClose: onClose, children: state.status === "loading" ? _jsx("div", { className: "island island-empty", role: "status", children: "Loading documents\u2026" })
            : state.status === "error" ? _jsxs("div", { className: "island island-empty", children: [_jsx("p", { role: "alert", children: "Couldn\u2019t load documents." }), _jsx("button", { type: "button", className: "secondary-button", onClick: onRetry, children: "Retry" })] })
                : items.length === 0 ? _jsx("div", { className: "island island-empty", children: "No recently published documents." })
                    : _jsx(DocumentRegister, { label: "Newly published documents", items: items, onOpen: onOpen, showRelease: true }) });
}
