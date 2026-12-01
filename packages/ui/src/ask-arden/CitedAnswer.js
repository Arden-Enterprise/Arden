import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { Fragment, useMemo } from "react";
import { layoutCitedAnswer } from "./askArdenModel";
function Inline({ parts }) {
    return _jsx(_Fragment, { children: parts.map((part, index) => {
            if (part.code)
                return _jsx("code", { children: part.text }, index);
            let node = part.text;
            if (part.emphasis)
                node = _jsx("em", { children: node });
            if (part.strong)
                node = _jsx("strong", { children: node });
            return _jsx(Fragment, { children: node }, index);
        }) });
}
/**
 * Formats Markdown and links explicit inline source numbers to the corresponding validated passage.
 */
export function CitedAnswer({ body, citations, onOpen }) {
    const blocks = useMemo(() => layoutCitedAnswer(body, citations), [body, citations]);
    const line = (segments) => segments.map((segment, index) => _jsxs(Fragment, { children: [_jsx(Inline, { parts: segment.parts }), onOpen && segment.sourceNumbers.map(number => {
                const citation = citations[number - 1];
                return _jsx("button", { className: "ask-citation-chip", type: "button", "data-tooltip": citation.title, "aria-label": `Source ${number}: ${citation.title}`, onClick: (event) => onOpen(citation, event.currentTarget), children: number }, number);
            }), segment.trailing] }, index));
    return _jsx(_Fragment, { children: blocks.map((block, b) => {
            if (block.kind === "heading")
                return _jsx("p", { className: "ask-answer-heading", children: line(block.line) }, b);
            if (block.kind === "list") {
                const items = block.items.map((item, i) => _jsx("li", { children: line(item) }, i));
                return block.ordered
                    ? _jsx("ol", { className: "ask-answer-list", start: block.start === 1 ? undefined : block.start, children: items }, b)
                    : _jsx("ul", { className: "ask-answer-list", children: items }, b);
            }
            return _jsx("p", { children: block.lines.map((segments, i) => _jsxs(Fragment, { children: [i > 0 && "\n", line(segments)] }, i)) }, b);
        }) });
}
