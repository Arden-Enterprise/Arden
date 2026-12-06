import { useEffect, useRef, useState } from "react";
import type { HydratedDocumentSummary } from "@arden/domain";
import { ApiError, askArden, listAiConversations, loadAiConversation, rateAiAnswer, type AiConversation, type AnswerFeedback,
  type AiConversationSummary, type AskArdenSummarySource } from "../shared/api-client";
import type { Platform } from "../shared/types";
import { askPrivateNote, ratePrivateAnswer } from "../shared/private-workspace-api";
import { nextQuestionContext, type QuestionContext } from "../shared/question-context";
import {
  answerMessage,
  mergeHydratedDocuments,
  parseHydratedDocuments,
  type AnswerCitation,
  type AskArdenMessage,
} from "./askArdenModel";

export type ArdenChat = ReturnType<typeof useArdenChat>;

type DocumentFocus = { source: AskArdenSummarySource; title: string; version: string; scopeKey: string };

export type ChatSource =
  | { kind: "company" }
  | { kind: "private-note"; id: string; version: number; title: string }
  | { kind: "private-empty"; hint: string };

function savedMessages(saved: AiConversation): AskArdenMessage[] {
  return saved.turns.flatMap((turn) => {
    const { status } = turn;
    return [
      { id: `${turn.id}-question`, role: "member", body: turn.question },
      status === "UNAVAILABLE"
        ? { id: turn.id, role: "assistant", body: turn.answer, unavailable: true }
        : answerMessage({ ...turn, status, conversationId: saved.id, turnId: turn.id }, turn.id),
    ];
  });
}

function earlierCursor(saved: AiConversation): number | null {
  const sequence = saved.turns[0]?.sequence;
  return saved.hasMore && typeof sequence === "number" && Number.isSafeInteger(sequence) && sequence > 1 ? sequence : null;
}

export function useArdenChat({ platform, organizationId, source, sessionKey, scopeDocumentIds }: {
  platform: Platform; organizationId: string | null; source: ChatSource; sessionKey?: string; scopeDocumentIds?: ReadonlySet<string>;
}) {
  const canAsk = Boolean(organizationId) && source.kind !== "private-empty";
  const [draft, setDraft] = useState("");
  const [savedFocus, setSavedFocus] = useState<DocumentFocus | null>(null);
  const focusScopeKey = [...(scopeDocumentIds ?? [])].sort().join(",");
  const documentFocus = savedFocus?.scopeKey === focusScopeKey ? savedFocus : null;
  const [messages, setMessages] = useState<AskArdenMessage[]>([]);
  const [revealingAnswerId, setRevealingAnswerId] = useState<string | null>(null);
  const [hydratedDocuments, setHydratedDocuments] = useState<Record<string, HydratedDocumentSummary>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [questionFailure, setQuestionFailure] = useState<{ id: string; query: string; message: string; retryable: boolean } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<AiConversationSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [savedTitle, setSavedTitle] = useState<string | null>(null);
  const [earlier, setEarlier] = useState<{ cursor: number; loading: boolean; error: string | null } | null>(null);
  const earlierRequest = useRef<symbol | null>(null);
  const [sources, setSources] = useState<{ messageId: string; citation: AnswerCitation | null } | null>(null);
  const sourcesOpener = useRef<HTMLElement | null>(null);
  const conversation = useRef<{ id: string; revision: number }>({ id: crypto.randomUUID(), revision: 0 });
  const exactSession = useRef<QuestionContext | null>(null);
  const retryRequest = useRef<{ query: string; id: string; conversationId: string; revision: number;
    documentIds: string[]; exactSession: QuestionContext | null; summarySource?: AskArdenSummarySource;
    focusSource?: AskArdenSummarySource } | null>(null);
  const pendingQuestion = useRef<{ id: string; query: string; summarySource?: AskArdenSummarySource } | null>(null);
  const requestGeneration = useRef(0);
  const historyListGeneration = useRef(0);
  const openingFromHistory = useRef(false);

  const clearDocumentFocus = () => {
    setSavedFocus(null);
    if (retryRequest.current?.focusSource) {
      retryRequest.current = null;
      setQuestionFailure((failure) => failure ? { ...failure, retryable: false } : null);
    }
  };

  useEffect(() => {
    setSavedFocus((focus) => focus?.scopeKey === focusScopeKey ? focus : null);
    if (retryRequest.current?.focusSource
      && retryRequest.current.documentIds.join(",") !== focusScopeKey) {
      retryRequest.current = null;
      setQuestionFailure((failure) => failure ? { ...failure, retryable: false } : null);
    }
  }, [focusScopeKey]);

  useEffect(() => {
    if (!revealingAnswerId) return;
    // Leave time for the CSS reveal, then let reopened chat surfaces render it immediately.
    const timer = window.setTimeout(() => setRevealingAnswerId(null), 520);
    return () => window.clearTimeout(timer);
  }, [revealingAnswerId]);

  useEffect(() => {
    requestGeneration.current++;
    historyListGeneration.current++;
    openingFromHistory.current = false;
    earlierRequest.current = null;
    conversation.current = { id: crypto.randomUUID(), revision: 0 };
    retryRequest.current = null;
    exactSession.current = null;
    setSavedFocus(null);
    pendingQuestion.current = null;
    setMessages([]); setHydratedDocuments({}); setDraft(""); setError(null); setQuestionFailure(null); setPending(false);
    setRevealingAnswerId(null);
    setHistoryOpen(false); setHistoryLoading(false); setHistory([]); setHistoryError(null); setOpeningId(null);
    setSources(null); setSavedTitle(null); setEarlier(null);
    return () => { requestGeneration.current++; historyListGeneration.current++; openingFromHistory.current = false; earlierRequest.current = null; };
  }, [organizationId, sessionKey]);

  const showConversation = (saved: AiConversation) => {
    conversation.current = { id: saved.id, revision: saved.revision };
    setSavedFocus(null);
    earlierRequest.current = null;
    const cursor = earlierCursor(saved);
    setEarlier(cursor === null ? null : { cursor, loading: false, error: null });
    setSavedTitle(saved.title);
    setSources(null);
    setHydratedDocuments(parseHydratedDocuments(saved.hydratedDocuments));
    setRevealingAnswerId(null);
    setMessages(savedMessages(saved));
  };

  const loadEarlier = async () => {
    if (!organizationId || source.kind !== "company" || pending || historyLoading || !earlier || earlierRequest.current) return;
    const id = conversation.current.id;
    const { cursor } = earlier;
    const request = Symbol();
    earlierRequest.current = request;
    setEarlier({ cursor, loading: true, error: null });
    try {
      const saved = await loadAiConversation(platform, organizationId, id, { beforeSequence: cursor });
      if (earlierRequest.current !== request) return;
      if (saved.id !== id || saved.turns.some((turn) => turn.sequence >= cursor)) throw new Error("Invalid conversation page.");
      const previous = savedMessages(saved);
      setMessages((current) => [...previous, ...current]);
      setHydratedDocuments((current) => mergeHydratedDocuments(current, saved.hydratedDocuments));
      const next = earlierCursor(saved);
      setEarlier(next === null ? null : { cursor: next, loading: false, error: null });
    } catch (cause) {
      if (earlierRequest.current === request) {
        const message = cause instanceof ApiError ? cause.message : "Earlier messages could not be loaded.";
        setEarlier({ cursor, loading: false, error: message });
      }
    } finally {
      if (earlierRequest.current === request) earlierRequest.current = null;
    }
  };

  /** Opens a saved chat from History, or reloads the current one; an error stays where the request started. */
  const openConversation = async (id: string, fromHistory = false): Promise<boolean> => {
    if (!organizationId || pending || source.kind !== "company") return false;
    const generation = ++requestGeneration.current;
    historyListGeneration.current++;
    openingFromHistory.current = fromHistory;
    // Reloading the open chat keeps an unsent follow-up; switching chats starts from an empty draft.
    const sameChat = id === conversation.current.id;
    setHistoryLoading(true); setOpeningId(fromHistory ? id : null);
    if (fromHistory) setHistoryError(null); else setError(null);
    try {
      const saved = await loadAiConversation(platform, organizationId, id);
      if (generation !== requestGeneration.current) return false;
      showConversation(saved); if (!sameChat) setDraft(""); setError(null); setQuestionFailure(null); retryRequest.current = null; setHistoryOpen(false);
      return true;
    } catch (cause) {
      if (generation !== requestGeneration.current) return false;
      const message = cause instanceof ApiError ? cause.message : "Chat could not be opened.";
      if (fromHistory) setHistoryError(message); else setError(message);
      return false;
    } finally {
      if (generation === requestGeneration.current) {
        openingFromHistory.current = false;
        setHistoryLoading(false);
        setOpeningId(null);
      }
    }
  };

  const loadHistory = async () => {
    if (!organizationId || source.kind !== "company") return;
    const generation = ++historyListGeneration.current;
    setHistoryLoading(true); setHistoryError(null);
    try {
      const saved = await listAiConversations(platform, organizationId);
      if (generation === historyListGeneration.current) setHistory(saved);
    } catch (cause) {
      if (generation === historyListGeneration.current) setHistoryError(cause instanceof ApiError ? cause.message : "History is unavailable.");
    } finally { if (generation === historyListGeneration.current) setHistoryLoading(false); }
  };

  const openHistory = () => {
    if (!organizationId || pending || source.kind !== "company") return;
    setHistoryOpen(true); void loadHistory();
  };

  const closeHistory = () => {
    historyListGeneration.current++;
    if (openingFromHistory.current) {
      openingFromHistory.current = false;
      requestGeneration.current++;
    }
    setHistoryOpen(false);
    setHistoryLoading(false);
    setOpeningId(null);
  };

  /** Shows an answer's sources beside the chat; Open in document stays the governed reader path. */
  const showSources = (messageId: string, opener: HTMLElement, citation: AnswerCitation | null = null) => {
    closeHistory();
    sourcesOpener.current = opener;
    setSources({ messageId, citation });
  };
  const closeSources = () => {
    const opener = sourcesOpener.current;
    sourcesOpener.current = null;
    setSources(null);
    requestAnimationFrame(() => { if (opener?.isConnected) opener.focus(); });
  };
  const sourceMessage = sources ? messages.find((message) => message.id === sources.messageId) : undefined;
  const sourcePanel = sources && sourceMessage?.citations?.length
    ? { messageId: sources.messageId, citations: sourceMessage.citations, selected: sources.citation } : null;

  const rateAnswer = async (message: AskArdenMessage, feedback: AnswerFeedback) => {
    if (!organizationId) throw new Error("This answer cannot be rated.");
    const { savedTurn, privateFeedbackToken } = message;
    const result = source.kind === "private-note" && privateFeedbackToken
      ? await ratePrivateAnswer(platform, organizationId, privateFeedbackToken, feedback)
      : source.kind === "company" && savedTurn
        ? await rateAiAnswer(platform, organizationId, savedTurn.conversationId, savedTurn.turnId, feedback)
        : null;
    if (!result) throw new Error("This answer cannot be rated.");
    setMessages((current) => current.map((entry) => entry.id === message.id ? { ...entry, feedback: result.feedback } : entry));
  };

  const send = async (query: string, retrying = false, summarySource?: AskArdenSummarySource) => {
    if (!query || pending || pendingQuestion.current || !organizationId || source.kind === "private-empty") return;
    const focusSource = summarySource ? undefined : retrying ? retryRequest.current?.focusSource : documentFocus?.source;
    const generation = ++requestGeneration.current;
    historyListGeneration.current++;
    openingFromHistory.current = false;
    setHistoryOpen(false);
    setHistoryLoading(false);
    setOpeningId(null);
    const last = messages.at(-1);
    const questionId = last?.role === "member" && last.body === query ? last.id : crypto.randomUUID();
    pendingQuestion.current = { id: questionId, query, summarySource };
    // A different prompt replaces an earlier unsent one; resending the same text retries it in place.
    setMessages((current) => {
      const kept = current.filter((message) => !message.unsent || message.id === questionId)
        .map((message) => message.id === questionId ? { ...message, unsent: false } : message);
      return kept.some((message) => message.id === questionId) ? kept : [...kept, { id: questionId, role: "member", body: query }];
    });
    if (!summarySource) setDraft(current => !retrying || current.trim() === query ? "" : current);
    setError(null);
    setQuestionFailure(null);
    setPending(true);
    try {
      const previous = retryRequest.current;
      const conversationId = conversation.current.id;
      const documentIds = summarySource ? [] : retrying && previous?.query === query
        ? previous.documentIds : [...(scopeDocumentIds ?? [])].sort();
      // An explicit Retry replays the original request, including any selected sources.
      const retry = previous?.query === query && previous.conversationId === conversationId
        && previous.documentIds.join(",") === documentIds.join(",")
        && JSON.stringify(previous.summarySource) === JSON.stringify(summarySource)
        && JSON.stringify(previous.focusSource) === JSON.stringify(focusSource) ? previous : null;
      const requestId = retry?.id ?? crypto.randomUUID();
      const expectedRevision = retry?.revision ?? conversation.current.revision;
      const session = retry ? retry.exactSession : exactSession.current;
      retryRequest.current = {
        query, id: requestId, conversationId, revision: expectedRevision, documentIds, exactSession: session, summarySource, focusSource,
      };
      if (source.kind === "private-note") {
        const answer = await askPrivateNote(platform, organizationId, source.id, source.version, query, requestId,
          ...(session ? [session] : []));
        if (generation === requestGeneration.current) {
          retryRequest.current = null;
          exactSession.current = nextQuestionContext(answer.status, query, answer.answer);
          const answerId = crypto.randomUUID();
          setMessages((current) => [...current, answerMessage(answer, answerId)]);
          setRevealingAnswerId(answerId);
        }
        return;
      }
      const answer = await askArden(platform, organizationId, query, {
        conversationId, expectedRevision, requestId,
        ...(documentIds.length > 0 ? { scopeFilter: { documentIds } } : {}),
        ...(summarySource ? { summarySource } : {}),
        ...(focusSource ? { focusSource } : {}),
      });
      if (generation !== requestGeneration.current) {
        // A stopped request can still commit; keep the revision so the next prompt does not conflict.
        if (answer.conversationId === conversationId && conversation.current.id === conversationId
          && answer.revision !== undefined && answer.revision > conversation.current.revision) {
          conversation.current = { id: conversationId, revision: answer.revision };
        }
        return;
      }
      if (!answer.conversationId || answer.revision === undefined) throw new Error("Conversation persistence is unavailable.");
      conversation.current = { id: answer.conversationId, revision: answer.revision };
      retryRequest.current = null;
      if (answer.documentFocusCleared) setSavedFocus(null);
      const answerId = answer.turnId ?? crypto.randomUUID();
      if (answer.hydratedDocuments) {
        setHydratedDocuments((current) => mergeHydratedDocuments(current, answer.hydratedDocuments));
      }
      setMessages((current) => [...current, answerMessage(answer, answerId, true)]);
      setRevealingAnswerId(answerId);
    } catch (cause) {
      if (generation === requestGeneration.current) {
        const status = cause instanceof ApiError ? cause.status : 0;
        const privateDisabled = cause instanceof ApiError && cause.code === "PRIVATE_NOTE_AI_DISABLED";
        if (focusSource && (status === 403 || status === 404
          || (cause instanceof ApiError && cause.code === "KNOWLEDGE_ACCESS_CHANGED"))) clearDocumentFocus();
        if (source.kind === "private-note" && (privateDisabled || [401, 403, 404, 409, 422].includes(status))) {
          exactSession.current = null;
          retryRequest.current = null;
        }
        const retryable = !privateDisabled && (status === 0 || status === 408 || status === 429 || status >= 500)
          && (!(cause instanceof ApiError) || cause.retryable !== false);
        const message = privateDisabled ? "Private AI is turned off for this organization."
          : status === 401 ? "Sign in again to continue."
          : status === 403 || status === 404 ? "This source is unavailable."
          : status === 409 && cause instanceof ApiError && cause.code === "KNOWLEDGE_ACCESS_CHANGED"
            ? "This document version is unavailable."
          : status === 422 && summarySource ? "Summary is unavailable for this document."
          : status === 409 && source.kind === "company" ? "Reload the chat or start a new one."
          : status === 429 ? "Arden is busy." : "Couldn’t get an answer.";
        setQuestionFailure({ id: questionId, query, message, retryable });
        setMessages((current) => current.map((message) => message.id === questionId ? { ...message, unsent: true } : message));
        if (!summarySource) setDraft((current) => current || query);
      }
    } finally {
      if (generation === requestGeneration.current) { setPending(false); pendingQuestion.current = null; }
    }
  };

  const reset = () => {
    requestGeneration.current++;
    historyListGeneration.current++;
    openingFromHistory.current = false;
    earlierRequest.current = null;
    setPending(false);
    setHistoryOpen(false);
    setHistoryLoading(false);
    setOpeningId(null);
    setDraft("");
    setMessages([]);
    setRevealingAnswerId(null);
    setHydratedDocuments({});
    setError(null);
    setQuestionFailure(null);
    setSources(null);
    setSavedTitle(null);
    setEarlier(null);
    pendingQuestion.current = null;
    exactSession.current = null;
    setSavedFocus(null);
    conversation.current = { id: crypto.randomUUID(), revision: 0 }; retryRequest.current = null;
  };

  const stopWaiting = () => {
    // This dismisses the local wait, not the provider's already-started work or cost.
    const question = pendingQuestion.current;
    requestGeneration.current++; pendingQuestion.current = null;
    if (source.kind === "private-note") retryRequest.current = null;
    setPending(false); setError(null); setQuestionFailure(null);
    if (question) {
      setMessages((current) => current.filter((message) => message.id !== question.id));
      if (!question.summarySource) setDraft((current) => current ? `${question.query}\n\n${current}` : question.query);
    }
  };

  return {
    draft, setDraft, messages, revealingAnswerId, hydratedDocuments, pending, error, history, historyOpen, historyLoading,
    historyError, openingId, sourcePanel, earlier, loadEarlier, questionFailure,
    empty: messages.length === 0,
    currentId: messages.length ? conversation.current.id : null,
    threadTitle: savedTitle ?? messages.find((message) => message.role === "member")?.body.split(/\r?\n/, 1)[0] ?? "New conversation",
    canAsk, privateNote: source.kind !== "company",
    formSession: source.kind === "company" && organizationId ? { platform, organizationId } : null,
    documentFocus, clearDocumentFocus,
    focusDocument: (sourceRequestId: string, doc: HydratedDocumentSummary) => {
      if (source.kind !== "company" || pending || historyLoading) return false;
      clearDocumentFocus();
      setSavedFocus({
        source: { sourceRequestId, documentId: doc.documentId, publishedVersionId: doc.publishedVersionId },
        title: doc.title,
        version: doc.version,
        scopeKey: focusScopeKey,
      });
      return true;
    },
    submit: (query?: string) => send((query ?? draft).trim()),
    activeSummary: pending ? pendingQuestion.current?.summarySource : undefined,
    summarizeDocument: (sourceRequestId: string, doc: HydratedDocumentSummary) => {
      if (source.kind !== "company") return;
      return send("Summarize " + doc.title + " · Version " + doc.version, false,
        { sourceRequestId, documentId: doc.documentId, publishedVersionId: doc.publishedVersionId });
    },
    retryQuestion: () => {
      if (questionFailure?.retryable) return send(questionFailure.query, true, retryRequest.current?.summarySource);
    },
    reset, stopWaiting, openHistory, closeHistory, openConversation, loadHistory, showSources, closeSources, rateAnswer,
    toggleHistory: () => { if (historyOpen) closeHistory(); else openHistory(); },
    reloadConversation: () => openConversation(conversation.current.id),
  };
}
