import { useEffect, useRef, useState } from "react";
import { ApiError, deleteKnowledgeDraft, type KnowledgeDraftSummary } from "../shared/api-client";
import type { Platform } from "../shared/types";
import { KnowledgeDialog } from "./KnowledgeDialog";

export function DeleteDraftDialog({ draft, platform, organizationId, onClose, onDeleted, onRefresh }: {
  draft: KnowledgeDraftSummary; platform: Platform; organizationId: string;
  onClose: () => void; onDeleted: () => void; onRefresh: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const active = useRef(true);
  const writing = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);

  const confirm = async () => {
    if (writing.current) return;
    writing.current = true;
    setBusy(true); setError("");
    try {
      await deleteKnowledgeDraft(platform, organizationId, draft.id, draft.currentVersion);
      if (active.current) onDeleted();
    } catch (cause) {
      if (active.current) {
        setError(cause instanceof ApiError ? cause.message : "Couldn’t delete this draft. Try again.");
        setNeedsRefresh(cause instanceof ApiError && [404, 409, 412].includes(cause.status));
      }
    } finally {
      writing.current = false;
      if (active.current) setBusy(false);
    }
  };

  return <KnowledgeDialog title="Delete this draft?" compact confirmation tone="danger" dismissible={!busy} onClose={onClose}>
    <div className="reason-dialog-body">
      <p style={{ overflowWrap: "anywhere" }}><strong>{draft.title}</strong> will be removed from My Documents. You cannot reopen it after deletion.</p>
      <p>Any private original and retained review history stay unchanged.</p>
      {error && <p role="alert" className="knowledge-live-error">{error}</p>}
    </div>
    <div className="reason-dialog-footer">
      <button type="button" className="secondary-button" data-autofocus disabled={busy} onClick={onClose}>Keep draft</button>
      {needsRefresh
        ? <button type="button" className="secondary-button" onClick={onRefresh}>Refresh My Documents</button>
        : <button type="button" className="secondary-button contribution-withdraw-confirm" disabled={busy}
          onClick={() => void confirm()}>{busy ? "Deleting…" : "Delete draft"}</button>}
    </div>
  </KnowledgeDialog>;
}
