import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { lazy, Suspense, useRef } from "react";
import { useAutosizeTextarea } from "../shared/useAutosizeTextarea";
import { Icon } from "../shared/Icon";
import { NOTE_BODY_MAX_BYTES } from "./pdfImport";
import { isRichNoteBody, noteEditorBody, noteText, utf8Bytes } from "./noteDocument";
const ArdenRichTextEditor = lazy(() => import("../knowledge/ArdenRichTextEditor")
    .then((module) => ({ default: module.ArdenRichTextEditor })));
/**
 * The rich editor keeps its own document while the owner types. A body that changes from outside
 * (Discard, a PDF import, a newer saved version) opens a fresh editor with that body.
 */
function useEditorInstance(noteId, body) {
    const state = useRef(null);
    if (!state.current || state.current.noteId !== noteId)
        state.current = {
            noteId, emitted: body, revision: 0, editorBody: noteEditorBody(body, NOTE_BODY_MAX_BYTES),
        };
    else if (body !== state.current.emitted) {
        state.current = { noteId, emitted: body, revision: state.current.revision + 1, editorBody: noteEditorBody(body, NOTE_BODY_MAX_BYTES) };
    }
    const current = state.current;
    return {
        key: `${noteId}:${current.revision}`,
        editorBody: current.editorBody,
        accept: (next) => { current.emitted = next; },
    };
}
export function PrivateNoteEditor({ selectedNote, draftTitle, draftBody, isDirty, savedMessage, toolbar, onTitleChange, onBodyChange, entering = false, platform, assistantEnabled, organizationId, header, }) {
    const titleRef = useAutosizeTextarea(draftTitle, 40);
    const instance = useEditorInstance(selectedNote?.id ?? "", draftBody);
    return (_jsx("section", { className: `note-editor-card island${entering ? " is-entering" : ""}`, "aria-label": "Private note editor", children: selectedNote ? (_jsxs(_Fragment, { children: [_jsx("div", { className: "private-editor-toolbar", role: "toolbar", "aria-label": "Note actions", children: toolbar }), _jsxs("div", { className: "note-editor-page", children: [header, _jsxs("label", { className: "editor-title-label", children: [_jsx("span", { className: "sr-only", children: "Note title" }), _jsx("textarea", { ref: titleRef, rows: 1, value: draftTitle, onChange: (event) => onTitleChange(event.target.value), placeholder: "Untitled private note" })] }), _jsx("span", { className: `edit-state${isDirty ? " is-dirty" : ""}`, children: isDirty ? "Unsaved changes" : selectedNote.updatedLabel }), _jsx("div", { className: "editor-body-label note-rich-body", "aria-label": "Note content", role: "group", children: instance.editorBody === null ? _jsxs(_Fragment, { children: [_jsx("p", { className: "island-meta", children: "This note exceeds the rich editor\u2019s limits. You can still edit its text." }), _jsx("textarea", { "aria-label": "Note content", value: draftBody, onChange: (event) => {
                                            const next = event.target.value;
                                            if (utf8Bytes(next) > NOTE_BODY_MAX_BYTES)
                                                return;
                                            instance.accept(next);
                                            onBodyChange(next);
                                        } })] }) : _jsx(Suspense, { fallback: _jsx("p", { className: "island-meta", role: "status", children: "Loading editor\u2026" }), children: _jsx(ArdenRichTextEditor, { instanceKey: instance.key, body: instance.editorBody, selectionFormatting: true, maxLength: NOTE_BODY_MAX_BYTES, measure: utf8Bytes, pageWriting: true, platform: assistantEnabled ? platform : undefined, organizationId: assistantEnabled ? organizationId : undefined, onChange: (next) => { instance.accept(next); onBodyChange(next); } }, instance.key) }) })] }), _jsxs("footer", { className: "editor-footer", "aria-live": "polite", children: [savedMessage && _jsx("span", { children: savedMessage }), _jsxs("span", { children: [(instance.editorBody === null ? draftBody : noteText(isRichNoteBody(draftBody) ? draftBody : instance.editorBody)).length, " characters"] })] })] })) : (_jsxs("div", { className: "island-empty empty-editor", children: [_jsx("span", { className: "island-tile", "aria-hidden": "true", children: _jsx(Icon, { name: "lock", size: 16 }) }), _jsx("h3", { children: "Select a private note" })] })) }));
}
