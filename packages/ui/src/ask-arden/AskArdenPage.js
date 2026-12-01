import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useId, useRef, useState, useEffect } from "react";
import { ToastContent } from "../shared/ActionToast";
import { Icon } from "../shared/Icon";
import { useStatusIsland } from "../shared/StatusIslandContext";
import { useWorkspaceNavigation } from "../shared/WorkspaceNavigationContext";
import { starterPrompts } from "./askArdenModel";
import { ChatComposer } from "./ChatComposer";
import { ChatMessages } from "./ChatMessages";
import { ChatHistoryPopover } from "./ChatHistoryPopover";
import { CitationSourcesPanel } from "./CitationSourcesPanel";
import { NewChatDialog } from "./NewChatDialog";
import { useArdenChat } from "./useArdenChat";
const ardenOrbSource = new URL("./assets/arden-orb-source.png", import.meta.url).href;
const companySource = { kind: "company" };
export function AskArdenPage(props) {
    if (props.chat)
        return _jsx(AskArdenPageContent, { ...props, chat: props.chat });
    return _jsx(StandaloneAskArdenPage, { ...props });
}
function StandaloneAskArdenPage(props) {
    const chat = useArdenChat({ platform: props.platform, organizationId: props.organizationId, source: companySource });
    return _jsx(AskArdenPageContent, { ...props, chat: chat });
}
function AskArdenPageContent({ chat, basket, onOpenCitation, onSurfaceAction, active = true, routeRequest, onConversationChange, onRouteSettled, embedded = false }) {
    const [examplesVisible, setExamplesVisible] = useState(true);
    const [resetting, setResetting] = useState(false);
    const composerRef = useRef(null);
    const historyButton = useRef(null);
    const historyId = useId(), sourcesId = useId();
    const navigation = useWorkspaceNavigation();
    const island = useStatusIsland();
    const toast = island?.toast ?? null;
    const focusComposer = () => requestAnimationFrame(() => composerRef.current?.focus());
    const openingSaved = useRef(false);
    const reportedId = useRef(null);
    useEffect(() => {
        // Asking the first question saves the new chat under its id: the address changes in place, not as a new page.
        const replace = reportedId.current === null && chat.currentId !== null && !openingSaved.current;
        openingSaved.current = false;
        reportedId.current = chat.currentId;
        onConversationChange?.(chat.currentId, { replace });
    }, [chat.currentId, onConversationChange]);
    const handledRoute = useRef(null);
    useEffect(() => {
        if (!routeRequest || handledRoute.current === routeRequest.navigationId)
            return;
        handledRoute.current = routeRequest.navigationId;
        const target = routeRequest.conversationId;
        // A waiting answer is never abandoned by Back; the address returns to this chat instead.
        if (target === chat.currentId || chat.pending) {
            onRouteSettled?.();
            return;
        }
        if (!target) {
            chat.reset();
            onRouteSettled?.();
            return;
        }
        openingSaved.current = true;
        void chat.openConversation(target).finally(() => onRouteSettled?.());
    }, [routeRequest]);
    const ask = (prompt) => {
        chat.setDraft(prompt);
        if (composerRef.current)
            composerRef.current.focus();
        else
            focusComposer();
    };
    const handleSurfaceAction = (action, opener, documents) => {
        if (onSurfaceAction) {
            onSurfaceAction(action, opener, documents);
            return;
        }
        if (action.kind === "open_reader" && onOpenCitation) {
            onOpenCitation({
                documentId: action.documentId,
                versionId: action.publishedVersionId,
                blockId: action.blockId,
                page: action.page,
                excerpt: "",
            });
        }
    };
    const reset = () => {
        chat.reset();
        setResetting(false);
        focusComposer();
    };
    // The first send swaps the centered composer for the docked one; move focus with it.
    const composerFocused = useRef(false);
    const wasEmpty = useRef(chat.empty);
    useEffect(() => {
        if (wasEmpty.current && !chat.empty && composerFocused.current)
            composerRef.current?.focus();
        wasEmpty.current = chat.empty;
    }, [chat.empty]);
    if (!active)
        return null;
    const Wrapper = embedded ? "div" : "main";
    return _jsxs(Wrapper, { id: embedded ? undefined : "arden-main", className: "workspace-page ask-arden-page", "aria-labelledby": "ask-arden-title", tabIndex: -1, children: [_jsx("h1", { id: "ask-arden-title", className: "sr-only", children: "Ask Arden" }), _jsxs("div", { className: `ask-arden-stage${chat.empty ? " is-empty" : " is-thread"}${chat.sourcePanel ? " has-sources" : ""}`, onFocusCapture: (event) => { composerFocused.current = event.target === composerRef.current; }, onBlurCapture: (event) => { if (event.target === composerRef.current && event.relatedTarget)
                    composerFocused.current = false; }, children: [_jsxs("header", { className: "ask-thread-header", children: [navigation && _jsx("button", { type: "button", className: "ask-menu-button", "aria-label": navigation.open ? "Close navigation" : "Open navigation", "aria-controls": "arden-primary-navigation", "aria-expanded": navigation.open, onClick: () => navigation.setOpen((open) => !open), children: _jsx(Icon, { name: navigation.open ? "close" : "menu", size: 17 }) }), _jsx("div", { className: "ask-thread-title", children: _jsx("strong", { children: chat.empty ? "New chat" : chat.threadTitle }) }), _jsxs("span", { className: "ask-history-anchor", children: [_jsxs("button", { ref: historyButton, type: "button", className: `island-link-button ask-history-trigger${chat.historyOpen ? " is-open" : ""}`, "aria-expanded": chat.historyOpen, "aria-controls": chat.historyOpen ? historyId : undefined, disabled: chat.pending && !chat.historyOpen, onClick: chat.toggleHistory, children: ["History ", _jsx(Icon, { name: "arrow-down", size: 11 })] }), chat.historyOpen && _jsx(ChatHistoryPopover, { id: historyId, anchor: historyButton, items: chat.history, loading: chat.historyLoading, error: chat.historyError, currentId: chat.currentId, openingId: chat.openingId, onOpen: (id) => { openingSaved.current = true; void chat.openConversation(id, true).then((opened) => { if (opened)
                                            focusComposer(); }); }, onRetry: () => void chat.loadHistory(), onClose: chat.closeHistory })] }), !chat.empty && _jsx("button", { type: "button", className: "island-link-button", disabled: chat.pending || chat.historyLoading, onClick: chat.reloadConversation, children: "Reload chat" }), !chat.empty && _jsx("button", { type: "button", className: "island-link-button", onClick: () => setResetting(true), children: "New chat" })] }), toast && _jsx("div", { className: "status-island is-toast ask-status-island", role: "region", "aria-label": "Status island", children: _jsx("div", { className: "status-island-live", role: "status", "aria-live": "polite", children: _jsx("div", { className: "status-island-content status-island-toast", children: _jsx(ToastContent, { message: toast.message, onDismiss: toast.onDismiss, action: toast.action }) }) }) }), _jsx("div", { className: "ask-thread-scroll", "aria-live": "polite", children: chat.empty ? _jsxs("section", { className: "ask-empty-state", "aria-labelledby": "ask-arden-title", children: [_jsx("img", { className: "ask-brand-watermark", src: ardenOrbSource, alt: "", "aria-hidden": "true" }), _jsx(ChatComposer, { chat: chat, basket: basket, placement: "center", composerRef: composerRef }), examplesVisible && _jsxs("div", { className: "ask-examples", children: [_jsxs("div", { className: "ask-examples-heading", children: [_jsx("span", { children: "Try asking" }), _jsx("button", { type: "button", "aria-label": "Hide examples", onClick: () => setExamplesVisible(false), children: _jsx(Icon, { name: "close", size: 12 }) })] }), _jsx("div", { className: "ask-starter-grid", "aria-label": "Starter prompts", children: starterPrompts.map((prompt, index) => _jsxs("button", { type: "button", onClick: () => ask(prompt), children: [_jsx(Icon, { name: index === 0 ? "review" : index === 1 ? "search" : "people", size: 14 }), _jsx("span", { children: prompt })] }, prompt)) })] })] }) : _jsx(ChatMessages, { chat: chat, sourcesId: sourcesId, onSurfaceAction: handleSurfaceAction, onPrefillPrompt: ask }) }), !chat.empty && _jsx(ChatComposer, { chat: chat, basket: basket, placement: "dock", composerRef: composerRef }), chat.sourcePanel && _jsx(CitationSourcesPanel, { id: sourcesId, citations: chat.sourcePanel.citations, selected: chat.sourcePanel.selected, onOpenDocument: onOpenCitation, onClose: chat.closeSources }, chat.sourcePanel.messageId)] }), resetting && _jsx(NewChatDialog, { hasDraft: Boolean(chat.draft.trim()), onCancel: () => setResetting(false), onConfirm: reset })] });
}
