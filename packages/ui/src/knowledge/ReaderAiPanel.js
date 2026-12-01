import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Icon } from "../shared/Icon";
/** The shipped Arden mark (the same asset as the workspace top bar) identifies Arden AI work. */
export const ardenAiMark = new URL("../assets/arden-logo-white.png", import.meta.url).href;
const tasks = [
    { task: "summary", label: "Summary" },
    { task: "question", label: "Ask" },
];
export function readerAiTabId(id, task) { return `${id}-tab-${task}`; }
export function readerAiPanelId(id, task) { return `${id}-panel-${task}`; }
/**
 * Side island for on-request AI work on the open document version. Summary and Ask keep their own
 * lifecycle in the reader; this component only provides the shared frame, task choice and Close.
 */
export function ReaderAiPanel({ id, title, versionLabel, task, onTask, onClose, children }) {
    const moveTab = (event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End")
            return;
        event.preventDefault();
        const index = tasks.findIndex(item => item.task === task);
        const next = event.key === "Home" ? 0 : event.key === "End" ? tasks.length - 1
            : (index + (event.key === "ArrowRight" ? 1 : -1) + tasks.length) % tasks.length;
        onTask(tasks[next].task);
        requestAnimationFrame(() => document.getElementById(readerAiTabId(id, tasks[next].task))?.focus());
    };
    return _jsxs("aside", { id: id, className: "island reader-ai-panel", "aria-labelledby": `${id}-title`, children: [_jsxs("header", { className: "reader-ai-panel-header", children: [_jsx("span", { className: "reader-ai-mark", children: _jsx("img", { src: ardenAiMark, alt: "", width: 18, height: 18 }) }), _jsxs("div", { className: "reader-ai-panel-heading", children: [_jsx("h2", { id: `${id}-title`, children: "Arden AI" }), _jsxs("p", { "data-tooltip": title, children: [title, versionLabel ? ` · v${versionLabel}` : ""] })] }), _jsx("button", { type: "button", className: "island-icon-button reader-ai-close", "aria-label": "Close Arden AI", "data-tooltip": "Close Arden AI", onClick: onClose, children: _jsx(Icon, { name: "close", size: 14 }) })] }), task === null ? _jsxs("div", { className: "reader-ai-launcher", children: [_jsxs("button", { type: "button", className: "reader-ai-task", onClick: () => onTask("summary"), children: [_jsx("span", { className: "reader-ai-task-icon", children: _jsx(Icon, { name: "document", size: 15 }) }), _jsx("strong", { children: "Summarize" })] }), _jsxs("button", { type: "button", className: "reader-ai-task", onClick: () => onTask("question"), children: [_jsx("span", { className: "reader-ai-task-icon", children: _jsx(Icon, { name: "chat", size: 15 }) }), _jsx("strong", { children: "Ask a question" })] })] }) : _jsx("div", { className: "reader-ai-tabs", role: "tablist", "aria-label": "Arden AI tasks", children: tasks.map(item => _jsx("button", { id: readerAiTabId(id, item.task), type: "button", role: "tab", className: "reader-ai-tab", "aria-selected": task === item.task, "aria-controls": readerAiPanelId(id, item.task), tabIndex: task === item.task ? 0 : -1, onKeyDown: moveTab, onClick: () => onTask(item.task), children: item.label }, item.task)) }), children] });
}
export function ReaderAiGenerated({ children }) {
    return _jsxs("div", { className: "reader-ai-meta", children: [_jsx("span", { className: "reader-ai-generated", children: "AI-generated" }), children] });
}
