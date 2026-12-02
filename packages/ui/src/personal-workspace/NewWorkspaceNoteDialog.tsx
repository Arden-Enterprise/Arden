import { useRef, useState } from "react";
import { knowledgeNoteTemplates, knowledgeTypeLabels, type KnowledgeNoteTemplateId } from "@arden/domain";
import { KnowledgeDialog } from "../knowledge/KnowledgeDialog";

const templateIds = Object.keys(knowledgeNoteTemplates) as KnowledgeNoteTemplateId[];

export function NewWorkspaceNoteDialog({ onCreate, onClose, creationError }: {
  onCreate: (template?: KnowledgeNoteTemplateId) => Promise<boolean>;
  onClose: () => void;
  creationError: string;
}) {
  const [templateId, setTemplateId] = useState<KnowledgeNoteTemplateId | "">("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const inFlight = useRef(false);
  return <KnowledgeDialog compact icon="document" title="New note" onClose={onClose} dismissible={!busy}>
    <form aria-busy={busy} onSubmit={async event => {
      event.preventDefault();
      if (inFlight.current) return;
      inFlight.current = true;
      setBusy(true); setFailed(false);
      try {
        if (await onCreate(templateId || undefined)) onClose();
        else setFailed(true);
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    }}>
      <div className="reason-dialog-body">
        <label className="island-field">Template<select data-autofocus value={templateId} disabled={busy}
          onChange={event => { setTemplateId(templateIds.find(id => id === event.target.value) ?? ""); setFailed(false); }}>
          <option value="">Blank note</option>
          {templateIds.map(id => <option key={id} value={id}>{knowledgeNoteTemplates[id].title}</option>)}
        </select></label>
        {templateId && <p className="island-meta">{knowledgeTypeLabels[knowledgeNoteTemplates[templateId].type]} · {knowledgeNoteTemplates[templateId].sections.join(" · ")}</p>}
        {failed && creationError && <p className="field-error" role="alert">{creationError}</p>}
      </div>
      <div className="reason-dialog-footer">
        <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className="primary-button" disabled={busy}>{busy ? "Creating…" : "Create note"}</button>
      </div>
    </form>
  </KnowledgeDialog>;
}
