import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useId, useRef, useState } from "react";
import { ApiError, runSubmissionReview } from "../shared/api-client";
import { Icon } from "../shared/Icon";
const categoryLabels = {
    CLARITY: "Clarity",
    CONSISTENCY: "Consistency",
    MISSING_CONTEXT: "Missing context",
    SENSITIVE_CONTENT: "Sensitive content",
};
export function SubmissionReviewAi({ platform, organizationId, review, disabled, activeSource, onOpenSource, sourceMessage }) {
    const title = useId();
    const current = useRef(null);
    const [result, setResult] = useState(null);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const [unavailable, setUnavailable] = useState(false);
    useEffect(() => () => current.current?.abort(), []);
    const run = async () => {
        if (current.current || disabled || unavailable)
            return;
        const controller = new AbortController();
        current.current = controller;
        setPending(true);
        setError("");
        try {
            const next = await runSubmissionReview(platform, organizationId, review, controller.signal);
            if (!controller.signal.aborted)
                setResult(next);
        }
        catch (failure) {
            if (controller.signal.aborted)
                return;
            const unavailable = failure instanceof ApiError && [401, 404, 422].includes(failure.status);
            setUnavailable(unavailable);
            setError(failure instanceof ApiError ? failure.message : "AI review is unavailable. You can still review manually.");
        }
        finally {
            current.current = null;
            if (!controller.signal.aborted)
                setPending(false);
        }
    };
    const sourceButtons = (point, label) => {
        const citations = [point.citation, ...(point.additionalCitations ?? [])];
        return citations.map((source, index) => {
            if (source.page !== null && citations.slice(0, index).some(citation => citation.page === source.page))
                return null;
            const additionalExcerpts = source.page === null ? [] : citations.slice(index + 1)
                .filter(citation => citation.page === source.page).map(citation => citation.excerpt);
            const pageLabel = source.page === null ? (citations.length === 1 ? "Source" : `Source ${index + 1}`) : `Page ${source.page}`;
            return _jsxs("button", { type: "button", className: "review-ai-source", "data-tooltip": "Jump to the cited text", "aria-label": `Open ${label} ${source.page === null ? pageLabel.toLowerCase() : `source on page ${source.page}`}`, "aria-current": activeSource === source ? "location" : undefined, disabled: disabled, onClick: () => onOpenSource(source, additionalExcerpts), children: [_jsx(Icon, { name: "arrow", size: 12 }), _jsx("span", { children: pageLabel })] }, index);
        });
    };
    const canRun = !result && !unavailable;
    return _jsxs("section", { className: "review-ai", "aria-labelledby": title, children: [_jsxs("div", { className: "review-ai-head", children: [_jsx("span", { className: "review-ai-mark", "aria-hidden": "true", children: _jsx(Icon, { name: "review", size: 15 }) }), _jsx("div", { className: "review-ai-heading", children: _jsx("h3", { id: title, className: "review-ai-title", children: "AI review" }) }), canRun && _jsx("button", { type: "button", className: "secondary-button review-ai-run", disabled: disabled || pending, "aria-label": pending ? undefined : error ? "Retry AI review" : "Review with AI", onClick: () => void run(), children: pending ? "Reviewing…" : error ? "Retry" : "Review with AI" })] }), result ? _jsxs("div", { role: "region", "aria-label": "AI review results", children: [_jsx("p", { className: "review-ai-hint", children: "Verify AI findings against the submission." }), _jsx("h4", { children: "Summary" }), _jsx("ul", { children: result.summary.map((point, i) => _jsxs("li", { children: [_jsx("p", { children: point.text }), _jsx("div", { className: "review-ai-sources", children: sourceButtons(point, `summary ${i + 1}`) })] }, i)) }), _jsx("h4", { children: "Checks to consider" }), result.checks.length ? _jsx("ul", { className: "review-ai-checks", children: result.checks.map((check, i) => _jsxs("li", { children: [_jsx("strong", { children: categoryLabels[check.category] }), _jsx("p", { children: check.text }), _jsx("div", { className: "review-ai-sources", children: sourceButtons(check, `check ${i + 1}`) })] }, i)) }) : _jsx("p", { className: "review-ai-hint", children: "No issues flagged." }), sourceMessage && _jsx("p", { className: "review-ai-hint review-ai-source-message", role: "status", children: sourceMessage })] }) : _jsxs(_Fragment, { children: [pending && _jsx("span", { role: "status", className: "sr-only", children: "Reviewing submission" }), error && _jsx("p", { role: "alert", className: "field-error", children: error })] })] });
}
