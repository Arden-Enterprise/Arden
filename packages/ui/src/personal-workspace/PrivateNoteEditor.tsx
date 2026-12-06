import { lazy, Suspense, useRef, useState, type ReactNode } from "react";
import { useAutosizeTextarea } from "../shared/useAutosizeTextarea";
import { createKnowledgeNoteBody, knowledgeNoteTemplates, type KnowledgeNoteTemplateId } from "@arden/domain";
import { Icon, type IconName } from "../shared/Icon";
import { KnowledgeDialog } from "../knowledge/KnowledgeDialog";
import type { ContextControlProps } from "../shared/WorkspaceTopbar";
import type { Platform, PrivateNote } from "../shared/types";
import { NoteToolsDock } from "./NoteToolsDock";
import { NOTE_BODY_MAX_BYTES } from "./pdfImport";
import { isRichNoteBody, noteEditorBody, noteText, utf8Bytes } from "./noteDocument";

const ArdenRichTextEditor = lazy(() => import("../knowledge/ArdenRichTextEditor")
  .then((module) => ({ default: module.ArdenRichTextEditor })));
const ArdenDocumentView = lazy(() => import("../knowledge/ArdenRichTextEditor")
  .then((module) => ({ default: module.ArdenDocumentView })));

type PrivateNoteEditorProps = {
  selectedNote: PrivateNote | null;
  draftTitle: string;
  draftBody: string;
  isDirty: boolean;
  savedMessage: string;
  toolbar: ReactNode;
  onTitleChange: (value: string) => void;
  onBodyChange: (value: string) => void;
  onApplyTemplate: (id: string, expectedBody: string, template: KnowledgeNoteTemplateId) => void;
  entering?: boolean;
  platform: Platform;
  assistantEnabled: boolean;
  organizationId: string;
  /** Location trail shown above the title. */
  header?: ReactNode;
} & ContextControlProps;

const ardenMark = new URL("../assets/arden-logo-white.png", import.meta.url).href;
const templateIds = Object.keys(knowledgeNoteTemplates) as KnowledgeNoteTemplateId[];
const templateIcons: Record<KnowledgeNoteTemplateId, IconName> = {
  "lesson-learned": "book-open", "incident-review": "warning", troubleshooting: "settings", checklist: "review",
  runbook: "rectangle-list", "decision-record": "branch", faq: "chat",
};

function NoteTemplatePicker({ onChoose, onClose }: { onChoose: (id: KnowledgeNoteTemplateId) => void; onClose: () => void }) {
  const [selected, setSelected] = useState<KnowledgeNoteTemplateId>("lesson-learned");
  const template = knowledgeNoteTemplates[selected];

  return <KnowledgeDialog title="Note templates" icon="document" compact className="note-template-dialog" onClose={onClose}>
    <div className="note-template-layout">
      <ul className="note-template-list" aria-label="Available templates">
        {templateIds.map((id, index) => <li key={id}>
          <button type="button" aria-pressed={id === selected} data-autofocus={index === 0 ? true : undefined}
            onClick={() => setSelected(id)}>
            <Icon name={templateIcons[id]} size={16} /><span>{knowledgeNoteTemplates[id].title}</span>
          </button>
        </li>)}
      </ul>
      <section key={selected} className="note-template-preview" aria-label="Template preview">
        <div className="note-template-preview-heading">
          <span className="note-template-type">Suggested type · {template.type}</span>
          <h3>{template.title}</h3>
          <p>{template.description}</p>
        </div>
        <div className="note-template-content">
          <Suspense fallback={<p role="status">Loading preview…</p>}>
            <ArdenDocumentView body={createKnowledgeNoteBody(selected)} instanceKey={selected} />
          </Suspense>
        </div>
      </section>
    </div>
    <div className="note-template-footer">
      <button type="button" className="secondary-button" onClick={onClose}>Cancel</button>
      <button type="button" className="primary-button" onClick={() => onChoose(selected)}>Use template</button>
    </div>
  </KnowledgeDialog>;
}

/**
 * The rich editor keeps its own document while the owner types. A body that changes from outside
 * (Discard, a PDF import, a newer saved version) opens a fresh editor with that body.
 */
function useEditorInstance(noteId: string, body: string) {
  const state = useRef<{ noteId: string; emitted: string; revision: number; editorBody: string | null } | null>(null);
  if (!state.current || state.current.noteId !== noteId) state.current = {
    noteId, emitted: body, revision: 0, editorBody: noteEditorBody(body, NOTE_BODY_MAX_BYTES),
  };
  else if (body !== state.current.emitted) {
    state.current = { noteId, emitted: body, revision: state.current.revision + 1, editorBody: noteEditorBody(body, NOTE_BODY_MAX_BYTES) };
  }
  const current = state.current;
  return {
    key: `${noteId}:${current.revision}`,
    editorBody: current.editorBody,
    accept: (next: string) => { current.emitted = next; },
  };
}

export function PrivateNoteEditor({
  selectedNote,
  draftTitle,
  draftBody,
  isDirty,
  savedMessage,
  toolbar,
  onTitleChange,
  onBodyChange,
  entering = false,
  platform,
  assistantEnabled,
  organizationId,
  header,
  contextOpen,
  onToggleContext,
  onApplyTemplate,
}: PrivateNoteEditorProps) {
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const titleRef = useAutosizeTextarea(draftTitle, 40);
  const instance = useEditorInstance(selectedNote?.id ?? "", draftBody);

  const canApplyTemplate = instance.editorBody !== null && !noteText(draftBody).trim();
  const actions = <>
    <button type="button" className="secondary-button note-ask-button" aria-controls="arden-agent-panel"
      aria-expanded={contextOpen} onClick={onToggleContext}>
      <img src={ardenMark} alt="" width={13} height={13} />Ask Arden
    </button>
    {canApplyTemplate && <button type="button" className="secondary-button note-templates-button" aria-haspopup="dialog"
      onClick={() => setTemplatesOpen(true)}><Icon name="document" size={14} />Templates</button>}
  </>;

  return (
    <section className={`note-editor-card island${entering ? " is-entering" : ""}`} aria-label="Private note editor">
      {selectedNote ? (
        <>
          <div className="private-editor-toolbar" role="toolbar" aria-label="Note actions">{toolbar}</div>
          <div className="note-editor-page">
            {header}
            <label className="editor-title-label">
              <span className="sr-only">Note title</span>
              <textarea
                ref={titleRef}
                rows={1}
                value={draftTitle}
                onChange={(event) => onTitleChange(event.target.value)}
                placeholder="Untitled private note"
              />
            </label>
            <span className="workspace-format-tag workspace-note-format">Note</span>
            <span className={`edit-state${isDirty ? " is-dirty" : ""}`}>
              {isDirty ? "Unsaved changes" : selectedNote.updatedLabel}
            </span>
            <div className="editor-body-label note-rich-body" aria-label="Note content" role="group">
              {instance.editorBody === null ? <>
                <p className="island-meta">This note exceeds the rich editor’s limits. You can still edit its text.</p>
                <textarea aria-label="Note content" value={draftBody}
                  onChange={(event) => {
                    const next = event.target.value;
                    if (utf8Bytes(next) > NOTE_BODY_MAX_BYTES) return;
                    instance.accept(next);
                    onBodyChange(next);
                  }} />
              </> : <Suspense fallback={<p className="island-meta" role="status">Loading editor…</p>}>
                  <ArdenRichTextEditor key={instance.key} instanceKey={instance.key} body={instance.editorBody} selectionFormatting
                    maxLength={NOTE_BODY_MAX_BYTES} measure={utf8Bytes} pageWriting
                    noteActions={{ content: actions, dialogOpen: templatesOpen && canApplyTemplate, title: draftTitle }}
                    platform={assistantEnabled ? platform : undefined} organizationId={assistantEnabled ? organizationId : undefined}
                    onChange={(next) => { instance.accept(next); onBodyChange(next); }} />
                </Suspense>}
            </div>
            {instance.editorBody === null && <NoteToolsDock>{actions}</NoteToolsDock>}
            {templatesOpen && canApplyTemplate && <NoteTemplatePicker onClose={() => setTemplatesOpen(false)}
              onChoose={id => {
                onApplyTemplate(selectedNote.id, draftBody, id);
                setTemplatesOpen(false);
                requestAnimationFrame(() => titleRef.current?.focus());
              }} />}
          </div>
          <footer className="editor-footer" aria-live="polite">
            {savedMessage && <span>{savedMessage}</span>}
            {/* A legacy Markdown note counts the text it opens as, not its markers. */}
            <span>{(instance.editorBody === null ? draftBody : noteText(isRichNoteBody(draftBody) ? draftBody : instance.editorBody)).length} characters</span>
          </footer>
        </>
      ) : (
        <div className="island-empty empty-editor">
          <span className="island-tile" aria-hidden="true"><Icon name="lock" size={16} /></span>
          <h3>Select a private note</h3>
        </div>
      )}
    </section>
  );
}
