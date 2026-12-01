import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { runWritingAction } from "./writing-action-api";
import { ApiError } from "./api-client";
const clipboardActions = [{ action: "cut", label: "Cut" }, { action: "copy", label: "Copy" },
    { action: "paste", label: "Paste" }];
const formatButtons = [
    { format: "bold", label: "Bold", shortcut: "Ctrl+B", glyph: "B" },
    { format: "italic", label: "Italic", shortcut: "Ctrl+I", glyph: "I" },
    { format: "strike", label: "Strikethrough", shortcut: "Ctrl+Shift+S", glyph: "S" },
    { format: "code", label: "Inline code", shortcut: "Ctrl+E", glyph: "</>" },
];
const aiIcons = {
    IMPROVE: "M8 1.5l1.4 3.6 3.6 1.4-3.6 1.4L8 11.5 6.6 7.9 3 6.5l3.6-1.4L8 1.5zM12.5 10l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8z",
    REFORMAT: "M2.5 4h11M2.5 8h7M2.5 12h9",
    EXPLAIN: "M8 14.5A6.5 6.5 0 1 0 8 1.5a6.5 6.5 0 0 0 0 13zM6.2 6.2a1.9 1.9 0 1 1 2.6 1.8c-.5.2-.8.6-.8 1.1v.4M8 11.6v.1",
};
function AiIcon({ action }) {
    const filled = action === "IMPROVE";
    return _jsx("svg", { className: "writing-action-icon", viewBox: "0 0 16 16", width: "16", height: "16", "aria-hidden": "true", fill: filled ? "currentColor" : "none", stroke: filled ? "none" : "currentColor", strokeWidth: "1.4", strokeLinecap: "round", children: _jsx("path", { d: aiIcons[action] }) });
}
export function WritingActionPanel({ platform, organizationId, text, scope, onApply, onClose, canApply = true, anchor, source, focusOnOpen, clipboard, formatting, aiEnabled = true, }) {
    const [pending, setPending] = useState(null);
    const [result, setResult] = useState(null);
    const [error, setError] = useState("");
    const [clipboardPending, setClipboardPending] = useState(false);
    const editable = (action) => typeof canApply === "function" ? canApply(action) : canApply;
    const controller = useRef(null);
    const panel = useRef(null);
    const expanded = Boolean(pending || result || error);
    const canWrite = aiEnabled && Boolean(text.trim()) && text.length <= 12_000;
    const close = (restoreFocus) => {
        controller.current?.abort();
        onClose(restoreFocus);
    };
    useLayoutEffect(() => {
        const element = panel.current;
        if (!element)
            return;
        if (element.showPopover && !element.matches(":popover-open"))
            element.showPopover();
        const place = () => {
            const margin = 8;
            const gap = 6;
            const below = Math.max(0, window.innerHeight - anchor.bottom - gap - margin);
            const above = Math.max(0, anchor.top - gap - margin);
            const fullHeight = element.scrollHeight + element.offsetHeight - element.clientHeight;
            const openAbove = fullHeight > below && above > below;
            element.style.maxHeight = `${Math.min(openAbove ? above : below, 440)}px`;
            const rightLimit = window.innerWidth - margin - element.offsetWidth;
            element.style.left = `${Math.max(margin, Math.min(anchor.left, rightLimit))}px`;
            element.style.top = `${Math.max(margin, openAbove
                ? anchor.top - gap - element.offsetHeight : anchor.bottom + gap)}px`;
        };
        place();
        const observer = new ResizeObserver(place);
        observer.observe(element);
        return () => observer.disconnect();
    }, [anchor, expanded, pending, result, error]);
    useLayoutEffect(() => {
        if (focusOnOpen)
            panel.current?.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
    }, [focusOnOpen]);
    useEffect(() => () => controller.current?.abort(), []);
    useEffect(() => {
        const onKey = (event) => {
            if (event.key === "Escape" && (source.contains(event.target) || panel.current?.contains(event.target))) {
                event.preventDefault();
                close(true);
            }
        };
        const onOutside = (event) => {
            if (event.type === "pointerdown" && source instanceof HTMLButtonElement && source.contains(event.target))
                return;
            if (!panel.current?.contains(event.target))
                close(false);
        };
        const onResize = () => close(false);
        document.addEventListener("keydown", onKey);
        document.addEventListener("pointerdown", onOutside, true);
        window.addEventListener("scroll", onOutside, true);
        window.addEventListener("resize", onResize);
        return () => {
            document.removeEventListener("keydown", onKey);
            document.removeEventListener("pointerdown", onOutside, true);
            window.removeEventListener("scroll", onOutside, true);
            window.removeEventListener("resize", onResize);
        };
    }, [onClose, source]);
    const run = async (action) => {
        controller.current?.abort();
        const next = new AbortController();
        controller.current = next;
        setPending(action);
        setResult(null);
        setError("");
        try {
            const output = await runWritingAction(platform, organizationId, action, text, scope, next.signal);
            if (!next.signal.aborted)
                setResult({ ...output, action });
        }
        catch (cause) {
            if (!next.signal.aborted)
                setError(cause instanceof ApiError && cause.code === "WRITING_AI_DISABLED"
                    ? "AI writing is not enabled for this organization."
                    : cause instanceof ApiError && cause.code === "WRITING_BUSY"
                        ? "Please wait a moment before trying again."
                        : "Writing assistant is unavailable. Try again.");
        }
        finally {
            if (controller.current === next) {
                controller.current = null;
                setPending(null);
            }
        }
    };
    const runClipboard = async (action) => {
        if (!clipboard || controller.current)
            return;
        const next = new AbortController();
        controller.current = next;
        setClipboardPending(true);
        try {
            await clipboard.run(action, next.signal);
            if (!next.signal.aborted)
                onClose(true);
        }
        catch {
            if (!next.signal.aborted)
                setError(`Use the keyboard shortcut to ${action}.`);
        }
        finally {
            if (controller.current === next) {
                controller.current = null;
                setClipboardPending(false);
            }
        }
    };
    return _jsxs("section", { ref: panel, popover: typeof source.showPopover === "function" ? "manual" : undefined, className: `writing-action-panel${expanded ? " is-expanded" : ""}`, "aria-label": "Writing assistant", onMouseDown: event => { if (event.target.closest("button"))
            event.preventDefault(); }, children: [expanded && _jsxs("div", { className: "writing-action-head", children: [_jsx("strong", { children: "Writing assistant" }), _jsx("button", { type: "button", "aria-label": "Close writing assistant", onClick: () => close(true), children: "\u00D7" })] }), clipboard && _jsx("div", { className: "writing-action-options writing-action-clipboard", role: "group", "aria-label": "Clipboard", children: clipboardActions.map(({ action, label }) => _jsx("button", { type: "button", disabled: Boolean(pending) || clipboardPending || (action !== "paste" && !clipboard.hasSelection), onClick: () => void runClipboard(action), children: label }, action)) }), formatting && !expanded && _jsx("div", { className: "writing-action-format", role: "toolbar", "aria-label": "Text formatting", children: formatButtons.map(({ format, label, shortcut, glyph }) => _jsx("button", { type: "button", className: `writing-format-${format}${formatting.active[format] ? " is-active" : ""}`, "aria-label": label, "aria-pressed": formatting.active[format], "data-tooltip": `${label} (${shortcut})`, disabled: Boolean(pending) || clipboardPending, onClick: () => formatting.onToggle(format), children: glyph }, format)) }), canWrite && _jsxs("div", { className: "writing-action-options writing-action-ai", role: "group", "aria-label": "Writing actions", children: [!expanded && _jsx("span", { className: "writing-action-label", "aria-hidden": "true", children: "Arden AI" }), _jsxs("button", { type: "button", disabled: Boolean(pending) || clipboardPending || !editable("IMPROVE"), onClick: () => void run("IMPROVE"), children: [_jsx(AiIcon, { action: "IMPROVE" }), "Improve Writing"] }), _jsxs("button", { type: "button", disabled: Boolean(pending) || clipboardPending || !editable("REFORMAT"), onClick: () => void run("REFORMAT"), children: [_jsx(AiIcon, { action: "REFORMAT" }), "Reformat"] }), _jsxs("button", { type: "button", disabled: Boolean(pending) || clipboardPending, onClick: () => void run("EXPLAIN"), children: [_jsx(AiIcon, { action: "EXPLAIN" }), "Explain"] })] }), canWrite && scope === "PAGE" && !editable("IMPROVE") && !editable("REFORMAT")
                && _jsx("p", { role: "status", children: "To edit with AI, select text in one paragraph with a single style and no links." }), aiEnabled && text.length > 12_000 && _jsx("p", { role: "status", children: "Select up to 12,000 characters to use AI writing." }), pending && _jsx("p", { role: "status", children: pending === "EXPLAIN" ? "Explaining…" : "Preparing suggestion…" }), error && _jsx("p", { role: "alert", children: error }), result?.status === "UNCHANGED" && _jsx("p", { role: "status", children: result.text }), result?.status === "EXPLAINED" && _jsxs("div", { className: "writing-action-chat", role: "status", "aria-label": "AI explanation", children: [_jsx("span", { children: "Arden AI" }), _jsx("p", { children: result.text }), result.sourceQuote && _jsxs("small", { children: ["From this note: \u201C", result.sourceQuote, "\u201D"] })] }), result?.status === "CHANGED" && _jsxs("div", { className: "writing-action-suggestion", children: [_jsx("span", { children: "Suggested text" }), _jsx("pre", { children: result.text }), _jsxs("div", { className: "writing-action-result-actions", children: [_jsxs("button", { type: "button", className: "primary-button", disabled: !editable(result.action), onClick: () => onApply(result.text, result.action), children: ["Replace ", scope === "SELECTION" ? "selection" : "page"] }), _jsx("button", { type: "button", className: "secondary-button", onClick: () => setResult(null), children: "Dismiss" })] }), !editable(result.action)
                        && _jsx("p", { role: "status", children: "This selection cannot be replaced safely. Select text in one paragraph with a single style and no links, then try again." })] })] });
}
