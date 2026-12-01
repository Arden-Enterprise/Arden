import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useId, useState } from "react";
import { CitedAnswer } from "../ask-arden/CitedAnswer";
import { ApiError, submitAiAnswerFeedback } from "../shared/api-client";
import { askReaderQuestion } from "../shared/reader-question-api";
import { Icon } from "../shared/Icon";
import { useReaderOperation } from "./useReaderOperation";
import { ReaderAiGenerated } from "./ReaderAiPanel";
export function ReaderQuestionPanel({ id, labelledBy, options, access }) {
    const fieldId = useId(), [query, setQuery] = useState(""), [submitted, setSubmitted] = useState("");
    // Feedback belongs to one rated answer in one access scope; a late result for another answer is ignored.
    const [rating, setRating] = useState(null);
    const operation = useReaderOperation(options, access, {
        label: "Document Q&A", busyRetrySeconds: 10,
        run: (config, input, signal) => askReaderQuestion(config.platform, config.context, input, signal),
    });
    const { state } = operation, waiting = state.status === "loading" || state.status === "checking";
    const answerKey = state.result ? `${options.context.organizationId}:${state.result.requestId}` : null;
    const current = rating && rating.key === answerKey ? rating : null;
    const feedback = current?.value ?? null, feedbackError = current?.error ?? false;
    const rateAnswer = async (value) => {
        if (!state.result || !answerKey || feedback)
            return;
        const key = answerKey;
        setRating({ key, value: "SAVING", error: false });
        try {
            await submitAiAnswerFeedback(options.platform, options.context.organizationId, state.result.requestId, value);
            setRating((previous) => previous?.key === key ? { key, value, error: false } : previous);
        }
        catch (error) {
            setRating((previous) => previous?.key === key
                ? { key, value: null, error: !(error instanceof ApiError && error.status === 404) } : previous);
        }
    };
    if (options.visible === false)
        return null;
    const submit = () => {
        if (!query.trim() || waiting)
            return;
        options.onCitation(null);
        setSubmitted(query);
        setRating(null);
        void operation.open(query);
    };
    const showQuestion = Boolean(submitted) && state.status !== "closed";
    return _jsxs("section", { id: id, role: "tabpanel", className: "reader-ai-body reader-ai-ask", "aria-labelledby": labelledBy, children: [_jsxs("div", { className: "reader-ai-thread", children: [showQuestion && _jsxs("p", { className: "reader-ai-question", children: [_jsx("span", { className: "sr-only", children: "Question: " }), submitted] }), waiting && _jsx("p", { role: "status", className: "reader-ai-wait", children: state.status === "loading" ? "Finding an answer…" : "Updating…" }), state.status === "error" && _jsxs("div", { role: "alert", className: "reader-ai-notice is-error", children: [_jsx("p", { children: state.message }), state.retry && _jsx("button", { className: "secondary-button", type: "button", disabled: operation.retryAfterSeconds > 0, onClick: () => void operation.retry(), children: operation.retryAfterSeconds > 0 ? `Retry in ${operation.retryAfterSeconds}s` : "Retry" })] }), state.status === "ready" && state.result && _jsxs("div", { className: "reader-ai-answer", children: [state.result.status === "INSUFFICIENT_EVIDENCE"
                                ? _jsxs("div", { className: "reader-ai-notice is-warning", children: [_jsx(Icon, { name: "warning", size: 15 }), _jsx("p", { children: state.result.answer })] })
                                : _jsxs(_Fragment, { children: [_jsx(ReaderAiGenerated, {}), _jsxs("div", { className: "reader-ai-answer-text", children: [_jsx(CitedAnswer, { body: state.result.answer, citations: [] }), state.result.citations.map((citation, index) => _jsx("button", { className: "reader-ai-source", type: "button", "aria-label": `View answer source ${index + 1}`, onClick: () => void operation.navigate(citation), children: citation.page ? `p. ${citation.page}` : "Source" }, index))] })] }), _jsxs("div", { className: "ask-answer-feedback", "aria-label": "Rate this answer", children: [_jsx("span", { children: feedbackError ? "Feedback could not be saved." : feedback === "POSITIVE" || feedback === "NEGATIVE" ? "Thanks for your feedback." : "Was this helpful?" }), _jsx("button", { type: "button", disabled: Boolean(feedback), "aria-pressed": feedback === "POSITIVE", onClick: () => void rateAnswer("POSITIVE"), children: feedback === "SAVING" ? "Saving…" : "Yes" }), _jsx("button", { type: "button", disabled: Boolean(feedback), "aria-pressed": feedback === "NEGATIVE", onClick: () => void rateAnswer("NEGATIVE"), children: "No" })] }), _jsx("p", { className: "sr-only", role: "status", children: "Answer ready." })] })] }), _jsxs("form", { className: "reader-ai-composer", onSubmit: event => { event.preventDefault(); submit(); }, children: [_jsx("p", { id: `${fieldId}-hint`, children: "Each question is answered on its own." }), _jsxs("div", { className: "reader-ai-composer-field", children: [_jsx("label", { className: "sr-only", htmlFor: fieldId, children: "Your question" }), _jsx("textarea", { id: fieldId, value: query, maxLength: 4_000, rows: 2, placeholder: "Ask about this document\u2026", autoFocus: true, "aria-describedby": `${fieldId}-hint`, onChange: event => setQuery(event.target.value), disabled: waiting, onKeyDown: event => {
                                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                                        event.preventDefault();
                                        submit();
                                    }
                                } }), _jsx("button", { className: "reader-ai-send", type: "submit", "aria-label": "Send question", "data-tooltip": "Send question", disabled: !query.trim() || waiting, children: _jsx(Icon, { name: "arrow-up", size: 15 }) })] })] })] });
}
