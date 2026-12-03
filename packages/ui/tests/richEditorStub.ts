import { createElement, Fragment, type ReactNode } from "react";
import { semanticBodyText } from "@arden/domain";

/**
 * jsdom cannot drive BlockNote, so note tests replace the rich editor with a text box that shows the
 * document's text and reports edits as plain text (a body the note backend accepts as written).
 */
export function ArdenRichTextEditor({ body, onChange, noteActions }: { body: string; onChange?: (body: string) => void; noteActions?: { content: ReactNode } }) {
  return createElement(Fragment, null, createElement("textarea", { "aria-label": "Note content", "data-editor-body": body,
    defaultValue: semanticBodyText(body) ?? "", onChange: (event: { target: { value: string } }) => onChange?.(event.target.value) }), noteActions?.content);
}

export function ArdenDocumentView() { return null; }
