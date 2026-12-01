import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "../shared/Icon";
import { starterPrompts } from "../ask-arden/askArdenModel";
import { ChatComposer } from "../ask-arden/ChatComposer";
import { ChatMessages } from "../ask-arden/ChatMessages";
import { CitationSourcesPanel } from "../ask-arden/CitationSourcesPanel";
import { NewChatDialog } from "../ask-arden/NewChatDialog";
import { useArdenChat } from "../ask-arden/useArdenChat";
import { AskPanelResizeHandle } from "./AskPanelResizeHandle";
const ardenMark = new URL("../assets/arden-logo-white.png", import.meta.url).href;
export function AgentPanel(props) {
    const { source, companyChat } = props;
    if (source.kind === "company" && companyChat) {
        return _jsx(AgentPanelView, { ...props, chat: companyChat });
    }
    const sourceKey = source.kind === "private-note" ? `${source.id}:${source.version}` : source.kind;
    return _jsx(LocalAgentPanel, { ...props }, sourceKey);
}
function LocalAgentPanel(props) {
    const chat = useArdenChat({ platform: props.platform, organizationId: props.organizationId, source: props.source });
    return _jsx(AgentPanelView, { ...props, chat: chat });
}
function AgentPanelView({ open, source, chat, basket, onClose, onOpenAskArden, onOpenCitation, onSurfaceAction, resize }) {
    const noteTitle = source.kind === "private-note" ? source.title : undefined;
    const prompts = chat.privateNote ? ["Summarize this note", "What are the key points?", "What action items are listed?"] : starterPrompts;
    const [resetting, setResetting] = useState(false);
    const composerRef = useRef(null);
    const scrollRef = useRef(null);
    const sourcesId = useId();
    const focusComposer = () => requestAnimationFrame(() => composerRef.current?.focus());
    useEffect(() => {
        if (open && !chat.privateNote)
            requestAnimationFrame(() => composerRef.current?.focus());
    }, [open, chat.privateNote]);
    const lastMessageId = chat.messages.at(-1)?.id;
    useEffect(() => {
        const scroller = scrollRef.current;
        if (scroller)
            scroller.scrollTop = scroller.scrollHeight;
    }, [lastMessageId, chat.pending, open]);
    const prefillPrompt = (prompt) => {
        chat.setDraft(prompt);
        if (composerRef.current)
            composerRef.current.focus();
        else
            focusComposer();
    };
    const handleSurfaceAction = (action, opener, documents) => {
        if (onSurfaceAction && source.kind === "company") {
            onSurfaceAction(action, opener, documents);
            return;
        }
        if (action.kind === "open_reader" && !chat.privateNote && onOpenCitation) {
            onOpenCitation({
                documentId: action.documentId,
                versionId: action.publishedVersionId,
                blockId: action.blockId,
                page: action.page,
                excerpt: "",
            });
        }
    };
    const startNewChat = () => {
        chat.reset();
        setResetting(false);
        focusComposer();
    };
    const close = () => onClose();
    return _jsx("aside", { id: "arden-agent-panel", className: "agent-panel", "aria-label": "Ask Arden", "data-state": open ? "open" : "closed", inert: !open, children: open && _jsxs(_Fragment, { children: [resize && _jsx(AskPanelResizeHandle, { ...resize }), _jsxs("header", { className: "agent-panel-header", children: [_jsx("img", { className: "agent-panel-mark", src: ardenMark, alt: "" }), _jsxs("div", { className: "agent-panel-title", children: [_jsx("strong", { children: "Ask Arden" }), _jsx("span", { "data-tooltip": noteTitle, children: noteTitle ?? (chat.empty ? "New chat" : chat.threadTitle) })] }), _jsx("button", { type: "button", className: "agent-panel-action", "aria-label": "New chat", "data-tooltip": "New chat", disabled: chat.empty && !chat.draft, onClick: () => setResetting(true), children: _jsx(Icon, { name: "edit", size: 15 }) }), !chat.privateNote && _jsx("button", { type: "button", className: "agent-panel-action", "aria-label": "Open Ask Arden", "data-tooltip": "Open Ask Arden", onClick: onOpenAskArden, children: _jsx(Icon, { name: "open-external", size: 15 }) }), _jsx("button", { type: "button", className: "agent-panel-action", "aria-label": "Close Ask Arden", "data-tooltip": "Close", onClick: close, children: _jsx(Icon, { name: "close", size: 15 }) })] }), _jsx("div", { ref: scrollRef, className: "agent-panel-scroll", "aria-live": "polite", children: chat.empty ? _jsxs("div", { className: "agent-panel-empty", children: [_jsx("img", { className: "agent-panel-empty-mark", src: ardenMark, alt: "" }), _jsx("h2", { children: chat.privateNote ? "Ask this note" : "Ask about your knowledge" }), _jsx("p", { children: source.kind === "private-note"
                                    ? "Arden sends your question and passages from this saved note to the AI service. Each question stands on its own."
                                    : source.kind === "private-empty" ? source.hint
                                        : chat.canAsk ? "Answers use only documents you can read, with sources." : "Open an organization to ask Arden." }), chat.canAsk && _jsx("div", { className: "agent-panel-starters", "aria-label": "Starter prompts", children: prompts.map((prompt, index) => _jsxs("button", { type: "button", style: { "--i": index }, onClick: () => { chat.setDraft(prompt); focusComposer(); }, children: [_jsx(Icon, { name: index === 0 ? "review" : index === 1 ? "search" : "people", size: 14 }), _jsx("span", { children: prompt })] }, prompt)) })] }) : _jsx(ChatMessages, { chat: chat, sourcesId: sourcesId, onSurfaceAction: handleSurfaceAction, onPrefillPrompt: prefillPrompt }) }), source.kind !== "private-empty" && _jsx(ChatComposer, { chat: chat, basket: source.kind === "company" ? basket : undefined, placement: "panel", composerRef: composerRef }), chat.sourcePanel && _jsx(CitationSourcesPanel, { id: sourcesId, citations: chat.sourcePanel.citations, selected: chat.sourcePanel.selected, hideOpenDocument: chat.privateNote, onOpenDocument: chat.privateNote ? undefined : onOpenCitation, onClose: chat.closeSources }, chat.sourcePanel.messageId), resetting && _jsx(NewChatDialog, { hasDraft: Boolean(chat.draft.trim()), onCancel: () => setResetting(false), onConfirm: startNewChat })] }) });
}
