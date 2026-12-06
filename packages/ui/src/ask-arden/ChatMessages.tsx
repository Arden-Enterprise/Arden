import { useEffect, useRef, useState } from "react";
import { validateStoredBoundSurface, type GuidedFormTarget } from "@arden/domain";
import { Icon } from "../shared/Icon";
import { CitedAnswer } from "./CitedAnswer";
import { ResponseActions } from "./ResponseActions";
import { UiSurfaceRenderer } from "./surface/UiSurfaceRenderer";
import type { SurfaceActionHandler } from "./surface/types";
import type { ArdenChat } from "./useArdenChat";
import { GuidedFormBlock } from "./GuidedFormBlock";
import type { FormChatInputBridge } from "./useFormChatInput";

export function ChatMessages({ chat, sourcesId, onSurfaceAction, onPrefillPrompt, onFocusComposer, attachFormInput }: {
  chat: ArdenChat;
  sourcesId: string;
  onSurfaceAction?: SurfaceActionHandler;
  onPrefillPrompt?: (prompt: string) => void;
  onFocusComposer: () => void;
  attachFormInput?: FormChatInputBridge["attach"];
}) {
  const [activeForm, setActiveForm] = useState<{
    messageId: string; organizationId: string; target: GuidedFormTarget; opener?: HTMLButtonElement;
  } | null>(null);
  const lastPrepared = useRef<string | null>(null);
  const latest = chat.messages.at(-1);
  const formOrganizationId = chat.formSession?.organizationId;
  useEffect(() => {
    if (!formOrganizationId || !latest?.prepareForm || latest.unavailable || !latest.requestId
      || !latest.savedTurn || latest.savedTurn.conversationId !== chat.currentId || lastPrepared.current === latest.id) return;
    const checked = validateStoredBoundSurface(latest.uiSurface, { citationCount: latest.citations?.length ?? 0 });
    if (!checked.ok || checked.surface.display !== "FORM_FILL") return;
    const handle = checked.surface.bindings.documents[0]!;
    const document = chat.hydratedDocuments[handle.publishedVersionId];
    if (!document?.canFillForm || document.documentId !== handle.documentId) return;
    lastPrepared.current = latest.id;
    setActiveForm({ messageId: latest.id, organizationId: formOrganizationId, target: {
      conversationId: latest.savedTurn.conversationId, sourceRequestId: latest.requestId, ...handle,
    } });
  }, [latest, formOrganizationId, chat.currentId, chat.hydratedDocuments]);

  return <section className={`ask-conversation${chat.privateNote ? " is-private" : ""}`} aria-label="Conversation">
    {chat.error && <div className="ask-thread-notice" role="alert"><Icon name="warning" size={14} /><span>{chat.error}</span></div>}
    {chat.earlier && <div className="ask-history-page">
      <button type="button" className="island-link-button"
        disabled={chat.pending || chat.historyLoading || chat.earlier.loading} onClick={chat.loadEarlier}>
        {chat.earlier.loading ? "Loading earlier messages…" : "Load earlier messages"}
      </button>
      {chat.earlier.error && <div className="ask-thread-notice" role="alert">
        <Icon name="warning" size={14} /><span>{chat.earlier.error}</span>
      </div>}
    </div>}
    {chat.messages.map((message) => <article key={message.id}
      className={`ask-message is-${message.role}${message.id === chat.revealingAnswerId ? " is-revealing" : ""}`}>
      <div className="ask-message-meta"><span>{message.role === "member" ? "You" : "Arden"}</span>{message.unavailable && <small>Unavailable</small>}</div>
      {message.role === "assistant" && message.noteCoverage === "PARTIAL" && <div className="ask-thread-notice">
        <Icon name="warning" size={14} /><span>Based on selected passages. Other parts of this note were not reviewed.</span>
      </div>}
      <div className="ask-message-body">{message.role === "assistant" && !message.control
        ? (!message.unavailable && message.uiSurface?.display
          ? <UiSurfaceRenderer
            surface={message.uiSurface}
            hydratedDocuments={chat.hydratedDocuments}
            turnHydration={message.turnHydration ?? null}
            citations={message.citations ?? []}
            fallbackAnswer={message.body}
            onAction={onSurfaceAction}
            onSummarizeDocument={!chat.privateNote && message.requestId && message.uiSurface.display === "DOCUMENT_RESULTS"
              ? (doc) => { void chat.summarizeDocument(message.requestId!, doc); } : undefined}
            onAskAboutDocument={!chat.privateNote && message.requestId && message.uiSurface.display === "DOCUMENT_RESULTS"
              ? (doc) => { if (chat.focusDocument(message.requestId!, doc)) onFocusComposer(); } : undefined}
            onFillForm={chat.formSession && message.savedTurn && message.requestId
              ? (doc, opener) => setActiveForm({
                messageId: message.id, organizationId: chat.formSession!.organizationId, opener,
                target: { conversationId: message.savedTurn!.conversationId, sourceRequestId: message.requestId!,
                  documentId: doc.documentId, publishedVersionId: doc.publishedVersionId },
              }) : undefined}
            documentActionsBusy={chat.pending || chat.historyLoading}
            summarizingVersionId={chat.activeSummary?.sourceRequestId === message.requestId
              ? chat.activeSummary?.publishedVersionId : undefined}
            onOpenCitation={(citation, opener) => chat.showSources(message.id, opener, citation)}
            onPrefillPrompt={onPrefillPrompt}
          />
          : <CitedAnswer body={message.body} citations={message.citations ?? []} onOpen={(citation, opener) => chat.showSources(message.id, opener, citation)} />)
        : <p>{message.body}</p>}</div>
      {activeForm?.messageId === message.id && !message.unavailable && chat.formSession
        && activeForm.organizationId === chat.formSession.organizationId && activeForm.target.conversationId === chat.currentId
        && chat.hydratedDocuments[activeForm.target.publishedVersionId]?.canFillForm === true
        && <GuidedFormBlock key={activeForm.target.publishedVersionId} {...chat.formSession} target={activeForm.target}
          title={chat.hydratedDocuments[activeForm.target.publishedVersionId]!.title} attachChatInput={attachFormInput}
          onClose={() => {
            setActiveForm(null);
            if (activeForm.opener) activeForm.opener.focus();
            else onFocusComposer();
          }} />}
      {chat.questionFailure?.id === message.id && <div className="ask-thread-notice" role="alert">
        <span>{chat.questionFailure.message}</span>
        {chat.questionFailure.retryable && <button type="button" className="island-link-button"
          onClick={() => void chat.retryQuestion()}>Retry</button>}
      </div>}
      {message.role === "assistant" && !message.unavailable && !message.control && <ResponseActions message={message}
        onRate={(chat.privateNote ? message.privateFeedbackToken : message.savedTurn) ? (feedback) => chat.rateAnswer(message, feedback) : undefined}
        onOpenSources={message.citations?.length ? (opener) => chat.showSources(message.id, opener) : undefined}
        sourcesId={sourcesId} sourcesOpen={chat.sourcePanel?.messageId === message.id} />}
    </article>)}
    {chat.pending && <div className="ask-answer-pending" role="status"><span />Working on your question…</div>}
  </section>;
}
