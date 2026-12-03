import { useEffect, useId, useRef, useState } from "react";
import { CitedAnswer } from "../ask-arden/CitedAnswer";
import { AskArdenHelp } from "../ask-arden/AskArdenHelp";
import { isAskArdenHelpQuestion } from "../ask-arden/askArdenModel";
import { ApiError, submitAiAnswerFeedback } from "../shared/api-client";
import { askReaderQuestion, type ReaderAnswer } from "../shared/reader-question-api";
import { nextQuestionContext, isControlAnswer, type QuestionContext } from "../shared/question-context";
import { Icon } from "../shared/Icon";
import { useReaderOperation, type ReaderOperationOptions } from "./useReaderOperation";
import type { ReaderAccessSession } from "./useReaderAccess";
import { ReaderAiGenerated } from "./ReaderAiPanel";

type QuestionRequest = { query: string; requestId: string; session: QuestionContext | null };

export function ReaderQuestionPanel({ id, labelledBy, options, access }: { id: string; labelledBy: string;
  options: ReaderOperationOptions; access: ReaderAccessSession }) {
  const fieldId = useId(), [query, setQuery] = useState(""), [submitted, setSubmitted] = useState("");
  // Feedback belongs to one rated answer in one access scope; a late result for another answer is ignored.
  const [rating, setRating] = useState<{ key: string; value: "POSITIVE" | "NEGATIVE" | "SAVING" | null; error: boolean } | null>(null);
  const [session, setSession] = useState<QuestionContext | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const questionRequest = useRef<QuestionRequest | null>(null);
  const operation = useReaderOperation<ReaderAnswer, QuestionRequest>(options, access, {
    label: "Document Q&A", busyRetrySeconds: 10,
    run: (config, input, signal) => askReaderQuestion(config.platform, config.context, input.query,
      signal, { requestId: input.requestId, context: input.session ?? undefined }),
  });
  const { state } = operation, waiting = state.status === "loading" || state.status === "checking";
  useEffect(() => {
    if (state.status === "error" && !state.retry) {
      setSession(null);
      questionRequest.current = null;
    }
    const request = questionRequest.current;
    if (state.status !== "ready" || !state.result || !request) return;
    questionRequest.current = null;
    setSession(nextQuestionContext(state.result.status, request.query, state.result.answer));
    if (state.result.status === "CLARIFICATION_REQUIRED") {
      setQuery(current => current.trim() === request.query ? "" : current);
    }
  }, [state.status, state.result, state.retry]);
  const answerKey = state.result ? `${options.context.organizationId}:${state.result.requestId}` : null;
  const current = rating && rating.key === answerKey ? rating : null;
  const feedback = current?.value ?? null, feedbackError = current?.error ?? false;
  const rateAnswer = async (value: "POSITIVE" | "NEGATIVE") => {
    if (!state.result || !answerKey || feedback) return;
    const key = answerKey;
    setRating({ key, value: "SAVING", error: false });
    try {
      await submitAiAnswerFeedback(options.platform, options.context.organizationId, state.result.requestId, value);
      setRating((previous) => previous?.key === key ? { key, value, error: false } : previous);
    } catch (error) {
      setRating((previous) => previous?.key === key
        ? { key, value: null, error: !(error instanceof ApiError && error.status === 404) } : previous);
    }
  };
  if (options.visible === false) return null;
  const submit = () => {
    const question = query.trim();
    if (!question || waiting) return;
    if (isAskArdenHelpQuestion(question)) {
      setHelpOpen(true);
      return;
    }
    const request = { query: question, requestId: crypto.randomUUID(), session };
    questionRequest.current = request;
    options.onCitation(null); setSubmitted(request.query); setRating(null); void operation.open(request);
  };
  const showQuestion = Boolean(submitted) && state.status !== "closed";
  return <section id={id} role="tabpanel" className="reader-ai-body reader-ai-ask" aria-labelledby={labelledBy}>
    <div className="reader-ai-thread">
      {showQuestion && <p className="reader-ai-question"><span className="sr-only">Question: </span>{submitted}</p>}
      {waiting && <p role="status" className="reader-ai-wait">{state.status === "loading" ? "Finding an answer…" : "Updating…"}</p>}
      {state.status === "error" && <div role="alert" className="reader-ai-notice is-error"><p>{state.message}</p>
        {state.retry && <button className="secondary-button" type="button" disabled={operation.retryAfterSeconds > 0}
          onClick={() => void operation.retry()}>{operation.retryAfterSeconds > 0 ? `Retry in ${operation.retryAfterSeconds}s` : "Retry"}</button>}</div>}
      {state.status === "ready" && state.result && <div className="reader-ai-answer">
        {isControlAnswer(state.result.status) ? <p className="reader-ai-answer-text">{state.result.answer}</p>
          : state.result.status === "INSUFFICIENT_EVIDENCE"
            ? <div className="reader-ai-notice is-warning"><Icon name="warning" size={15} /><p>{state.result.answer}</p></div>
            : <>
            <ReaderAiGenerated />
            <div className="reader-ai-answer-text"><CitedAnswer body={state.result.answer} citations={[]} />{state.result.citations.map((citation, index) =>
              <button className="reader-ai-source" key={index} type="button" aria-label={`View answer source ${index + 1}`}
                onClick={() => void operation.navigate(citation)}>{citation.page ? `p. ${citation.page}` : "Source"}</button>)}</div>
          </>}
        {!isControlAnswer(state.result.status) && <div className="ask-answer-feedback" aria-label="Rate this answer">
          <span>{feedbackError ? "Feedback could not be saved." : feedback === "POSITIVE" || feedback === "NEGATIVE" ? "Thanks for your feedback." : "Was this helpful?"}</span>
          <button type="button" disabled={Boolean(feedback)} aria-pressed={feedback === "POSITIVE"}
            onClick={() => void rateAnswer("POSITIVE")}>{feedback === "SAVING" ? "Saving…" : "Yes"}</button>
          <button type="button" disabled={Boolean(feedback)} aria-pressed={feedback === "NEGATIVE"}
            onClick={() => void rateAnswer("NEGATIVE")}>No</button>
        </div>}
        <p className="sr-only" role="status">{session?.clarification ? "Arden asked a follow-up question." : "Response ready."}</p>
      </div>}
    </div>
    <form className="reader-ai-composer" onSubmit={event => { event.preventDefault(); submit(); }}>
      <p id={`${fieldId}-hint`}>Arden uses the open version of this document.</p>
      <div className="reader-ai-composer-field">
        <label className="sr-only" htmlFor={fieldId}>Your question</label>
        <textarea id={fieldId} value={query} maxLength={4_000} rows={2} placeholder={session?.clarification ? "Reply to Arden…" : "Ask about this document…"} autoFocus
          aria-describedby={`${fieldId}-hint`} onChange={event => setQuery(event.target.value)} disabled={waiting}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); }
          }} />
        <button className="reader-ai-send" type="submit" aria-label="Send question" data-tooltip="Send question" disabled={!query.trim() || waiting}>
          <Icon name="arrow-up" size={15} />
        </button>
      </div>
    </form>
    {helpOpen && <AskArdenHelp scope="reader" onClose={() => setHelpOpen(false)} />}
  </section>;
}
