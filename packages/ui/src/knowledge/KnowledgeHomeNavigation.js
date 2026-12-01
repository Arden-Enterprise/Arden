import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
export function KnowledgeHomeNavigation({ tab, onTab, views }) {
    const count = (source) => views[source].status === "ready" ? _jsx("span", { className: "island-badge", children: views[source].items.length }) : null;
    return _jsxs("div", { className: "island-seg knowledge-library-tabs", role: "tablist", "aria-label": "Home knowledge", onKeyDown: event => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key))
                return;
            const buttons = [...event.currentTarget.querySelectorAll('button[role="tab"]:not(:disabled)')];
            const index = buttons.indexOf(event.target);
            if (index < 0)
                return;
            event.preventDefault();
            const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
                : (index + (event.key === "ArrowLeft" ? -1 : 1) + buttons.length) % buttons.length;
            buttons[next]?.focus();
            buttons[next]?.click();
        }, children: [_jsxs("button", { id: "home-tab-organization", type: "button", role: "tab", tabIndex: tab === "organization" ? 0 : -1, "aria-selected": tab === "organization", onClick: () => onTab("organization"), children: ["Organization", count("organization")] }), _jsxs("button", { id: "home-tab-shared", type: "button", role: "tab", tabIndex: tab === "shared" ? 0 : -1, "aria-selected": tab === "shared", onClick: () => onTab("shared"), children: ["Shared with me", count("shared")] }), (views.other.status !== "ready" || views.other.items.length > 0 || tab === "other") && _jsxs("button", { id: "home-tab-other", type: "button", role: "tab", tabIndex: tab === "other" ? 0 : -1, "aria-selected": tab === "other", onClick: () => onTab("other"), children: ["Other documents", count("other")] }), _jsx("button", { id: "home-tab-reports", type: "button", role: "tab", tabIndex: tab === "reports" ? 0 : -1, "aria-selected": tab === "reports", onClick: () => onTab("reports"), children: "My reports" })] });
}
