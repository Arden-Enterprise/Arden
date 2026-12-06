import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import type { ContextBasket } from "../graph/context-basket";
import { Icon } from "../shared/Icon";
import type { KnowledgeCitationReference } from "../knowledge/knowledgeCitation";
import type { Platform } from "../shared/types";
import { companyStarterPrompts, privateNoteStarterPrompts } from "../ask-arden/askArdenModel";
import { AskArdenHelp } from "../ask-arden/AskArdenHelp";
import { ChatComposer } from "../ask-arden/ChatComposer";
import { ChatHistoryPopover } from "../ask-arden/ChatHistoryPopover";
import { ChatMessages } from "../ask-arden/ChatMessages";
import type { SurfaceActionHandler } from "../ask-arden/surface/types";
import { CitationSourcesPanel } from "../ask-arden/CitationSourcesPanel";
import { NewChatDialog } from "../ask-arden/NewChatDialog";
import { useArdenChat, type ArdenChat, type ChatSource } from "../ask-arden/useArdenChat";
import { useFormChatInput } from "../ask-arden/useFormChatInput";
import { AskPanelResizeHandle, type AskPanelResize } from "./AskPanelResizeHandle";

const ardenMark = new URL("../assets/arden-logo-white.png", import.meta.url).href;

type AgentPanelProps = {
  open: boolean;
  platform: Platform;
  organizationId: string | null;
  source: ChatSource;
  /** Hoisted Company chat instance shared with AskArdenPage; used whenever source.kind === "company". */
  companyChat?: ArdenChat;
  basket?: ContextBasket;
  onClose: () => void;
  onOpenFullScreen?: () => void;
  onOpenCitation?: (citation: KnowledgeCitationReference) => void;
  /** Optional seam for dispatching UiSurface actions (e.g., SurfaceActionDispatcher). */
  onSurfaceAction?: SurfaceActionHandler;
  /** Present only while the panel is docked beside the page (spec F13-RESIZE). */
  resize?: AskPanelResize;
};

export function AgentPanel(props: AgentPanelProps) {
  const { source, companyChat } = props;
  if (source.kind === "company" && companyChat) {
    return <AgentPanelView {...props} chat={companyChat} />;
  }
  const sourceKey = source.kind === "private-note" ? `${source.id}:${source.version}` : source.kind;
  return <LocalAgentPanel key={sourceKey} {...props} />;
}

function LocalAgentPanel(props: AgentPanelProps) {
  const chat = useArdenChat({ platform: props.platform, organizationId: props.organizationId, source: props.source,
    sessionKey: props.source.kind === "private-note" ? String(props.open) : undefined });
  return <AgentPanelView {...props} chat={chat} />;
}

function AgentPanelView({ open, source, chat, basket, onClose, onOpenFullScreen, onOpenCitation, onSurfaceAction, resize }: AgentPanelProps & { chat: ArdenChat }) {
  const noteTitle = source.kind === "private-note" ? source.title : undefined;
  const prompts = chat.privateNote ? privateNoteStarterPrompts : companyStarterPrompts;
  const [resetting, setResetting] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const formInput = useFormChatInput(chat.currentId);
  const openHelp = () => { if (chat.historyOpen) chat.closeHistory(); setHelpOpen(true); };
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const historyButtonRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const historyId = useId();
  const sourcesId = useId();
  const focusComposer = (caret?: number) => requestAnimationFrame(() => {
    const input = composerRef.current;
    input?.focus();
    if (caret !== undefined) input?.setSelectionRange(caret, caret);
  });

  const wasOpenRef = useRef(open);
  const historyOpenRef = useRef(chat.historyOpen);
  historyOpenRef.current = chat.historyOpen;
  const closeHistoryRef = useRef(chat.closeHistory);
  closeHistoryRef.current = chat.closeHistory;

  useEffect(() => {
    if (open && !chat.privateNote) requestAnimationFrame(() => composerRef.current?.focus());
  }, [open, chat.privateNote]);
  useEffect(() => {
    // Only close History when this panel itself transitions from open to closed so a closed mounted
    // AgentPanel never interferes with AskArdenPage (/ask) sharing the same companyChat instance.
    if (wasOpenRef.current && !open && historyOpenRef.current) closeHistoryRef.current();
    wasOpenRef.current = open;
  }, [open]);
  useEffect(() => () => {
    // Also close History if an open Company panel unmounts (e.g., keyboard navigation into Private).
    if (wasOpenRef.current && historyOpenRef.current) closeHistoryRef.current();
  }, []);
  const lastMessageId = chat.messages.at(-1)?.id;
  useEffect(() => {
    const scroller = scrollRef.current;
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }, [lastMessageId, chat.pending, open]);

  const prefillPrompt = (prompt: string) => {
    chat.setDraft(prompt);
    focusComposer(prompt.length);
  };
  const handleSurfaceAction: SurfaceActionHandler = (action, opener, documents) => {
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

  return <aside id="arden-agent-panel" className="agent-panel" aria-label="Ask Arden" data-state={open ? "open" : "closed"} inert={!open}>
    {open && <>
      {resize && <AskPanelResizeHandle {...resize} />}
      <header className="agent-panel-header">
        <img className="agent-panel-mark" src={ardenMark} alt="" />
        <div className="agent-panel-title">
          <strong>Ask Arden</strong>
          <span data-tooltip={noteTitle}>{noteTitle ?? (chat.empty ? "New chat" : chat.threadTitle)}</span>
        </div>
        <button type="button" className="agent-panel-action" aria-label="New chat" data-tooltip="New chat" disabled={chat.empty && !chat.draft}
          onClick={() => { if (chat.historyOpen) chat.closeHistory(); setResetting(true); }}><Icon name="edit" size={15} /></button>
        {!chat.privateNote && <span className="ask-history-anchor">
          <button ref={historyButtonRef} type="button"
            className={`agent-panel-action agent-panel-history-trigger${chat.historyOpen ? " is-open" : ""}`}
            aria-label="History" data-tooltip="Chat history" aria-haspopup="dialog"
            aria-expanded={chat.historyOpen} aria-controls={chat.historyOpen ? historyId : undefined}
            disabled={!chat.canAsk || (chat.pending && !chat.historyOpen)}
            onClick={chat.toggleHistory}>
            <Icon name="history" size={15} />
            <span className="agent-panel-history-caret" aria-hidden="true"><Icon name="expand" size={11} /></span>
          </button>
          {chat.historyOpen && <ChatHistoryPopover id={historyId} anchor={historyButtonRef} items={chat.history}
            loading={chat.historyLoading} error={chat.historyError} currentId={chat.currentId} openingId={chat.openingId}
            onOpen={(id) => { void chat.openConversation(id, true).then((opened) => { if (opened) focusComposer(); }); }}
            onRetry={() => void chat.loadHistory()} onClose={chat.closeHistory} />}
        </span>}
        {source.kind === "company" && onOpenFullScreen && (
          <button type="button" className="agent-panel-action" aria-label="Open full screen" data-tooltip="Open full screen" onClick={onOpenFullScreen}>
            <Icon name="open-external" size={15} />
          </button>
        )}
        <button type="button" className="agent-panel-action" aria-label="Close Ask Arden" data-tooltip="Close" onClick={close}>
          <Icon name="close" size={15} /></button>
      </header>
      <div ref={scrollRef} className="agent-panel-scroll" aria-live="polite">
        {chat.empty ? <div className="agent-panel-empty">
          <span className="agent-panel-empty-mark"><img src={ardenMark} alt="" /></span>
          <h2>{chat.privateNote ? "Ask this note" : "Ask about your knowledge"}</h2>
          <p>{source.kind === "private-note"
            ? "Arden sends your question and passages from this saved note to the AI service."
            : source.kind === "private-empty" ? source.hint
            : chat.canAsk ? "Answers use only documents you can read, with sources." : "Open an organization to ask Arden."}</p>
          {chat.canAsk && <div className="agent-panel-starters" role="group" aria-label="Starter prompts">
            {prompts.map(({ label, icon, draft }, index) => (
              <button key={label} type="button" style={{ "--i": index } as CSSProperties}
                aria-haspopup={draft === null ? "dialog" : undefined}
                onClick={() => { if (draft === null) openHelp(); else prefillPrompt(draft); }}>
                <Icon name={icon} size={14} /><span>{label}</span>
              </button>
            ))}
          </div>}
        </div> : <ChatMessages chat={chat} sourcesId={sourcesId} onSurfaceAction={handleSurfaceAction}
          onPrefillPrompt={prefillPrompt} onFocusComposer={focusComposer} attachFormInput={formInput.attach} />}
      </div>
      {source.kind !== "private-empty" && <ChatComposer chat={chat} basket={source.kind === "company" ? basket : undefined}
        placement="panel" composerRef={composerRef} onOpenHelp={openHelp} formInput={formInput} />}
      {/* In the narrow panel, Close or Escape returns focus to the source control that opened the overlay. */}
      {chat.sourcePanel && <CitationSourcesPanel key={chat.sourcePanel.messageId} id={sourcesId} citations={chat.sourcePanel.citations}
        selected={chat.sourcePanel.selected} hideOpenDocument={chat.privateNote}
        onOpenDocument={chat.privateNote ? undefined : onOpenCitation} onClose={chat.closeSources} />}
      {helpOpen && <AskArdenHelp scope={chat.privateNote ? "private-note" : "company"} onClose={() => setHelpOpen(false)} />}
      {resetting && <NewChatDialog hasDraft={Boolean(chat.draft.trim() || formInput.draft.trim())} onCancel={() => setResetting(false)} onConfirm={startNewChat} />}
    </>}
  </aside>;
}
