import { useId, useRef, useState } from "react";
import type { KnowledgeReviewDetail, TargetReaders } from "../shared/api-client";
import type { Platform } from "../shared/types";
import { targetReadersLabel } from "./KnowledgeMetadataFields";
import { TargetReadersField, targetReadersComplete } from "./TargetReadersField";

/**
 * T2.1/T2.2: a reviewer approves the proposed readers as they are, or keeps fewer of them. Narrowing only:
 * Everyone → one department or selected members; a department → selected members of that department;
 * selected members → a subset of at least two. `null` means "as proposed". The server re-checks every rule.
 */
export function ApprovedReadersField({ review, value, departments, departmentName, busy, platform, organizationId,
  editing, onEditing, onChange }: {
  review: KnowledgeReviewDetail; value: TargetReaders | null;
  departments: Array<{ id: string; name: string }>; departmentName: (id: string | null) => string;
  busy: boolean; platform: Platform; organizationId: string; editing: boolean;
  onEditing: (editing: boolean) => void; onChange: (value: TargetReaders | null) => void;
}) {
  const pickerId = useId();
  const editButton = useRef<HTMLButtonElement>(null);
  const applyButton = useRef<HTMLButtonElement>(null);
  const editor = useRef<HTMLFieldSetElement>(null);
  const [draft, setDraft] = useState<TargetReaders | null>(null);
  const proposed = review.proposedTargetReaders;
  if (review.requestType === "WITHDRAWAL") return null;
  const label = reviewReadAccessLabel(review, value ?? proposed, departmentName);
  if (!proposed) return <section className="review-approved-readers" aria-label="Read access">
    <h3 className="review-section-label">Read access</h3>
    <p className="review-read-access-value">{label}</p>
  </section>;

  const names = proposedMemberNames(review);
  const proposedLabel = reviewReadAccessLabel(review, proposed, departmentName);
  const canLimit = proposed.mode !== "SELECTED_MEMBERS" || proposed.memberIds.length > 2;
  const narrowStart = (): TargetReaders => proposed.mode === "SELECTED_MEMBERS"
    ? { mode: "SELECTED_MEMBERS", departmentId: null, memberIds: [...proposed.memberIds] }
    : proposed.mode === "DEPARTMENT" ? { mode: "SELECTED_MEMBERS", departmentId: null, memberIds: [] }
      : { mode: "DEPARTMENT", departmentId: null, memberIds: [] };

  function openEditor() {
    setDraft(value ?? narrowStart());
    onEditing(true);
    requestAnimationFrame(() => editor.current?.querySelector<HTMLElement>("input, select, button")?.focus());
  }

  function closeEditor() {
    onEditing(false);
    requestAnimationFrame(() => editButton.current?.focus());
  }

  function applyDraft() {
    const sameMembers = draft?.mode === "SELECTED_MEMBERS" && proposed?.mode === "SELECTED_MEMBERS"
      && draft.memberIds.length === proposed.memberIds.length;
    onChange(sameMembers ? null : draft);
    closeEditor();
  }

  return <section className="review-approved-readers" aria-label="Read access">
    <h3 className="review-section-label">Read access</h3>
    <div className="review-confirm-requested">
      <span>Proposed by author</span>
      <p className="review-read-access-value">{proposedLabel}</p>
    </div>
    <div className="review-read-access-summary">
      <div>
        <span className="review-section-label">After approval</span>
        <p className="review-read-access-value">{value ? label : "Same as proposed readers"}</p>
      </div>
      {canLimit && !editing && <button ref={editButton} type="button" className="secondary-button review-access-action" disabled={busy}
        aria-expanded={false} aria-controls={pickerId} onClick={openEditor}>Edit</button>}
    </div>
    <p className="island-note">{value ? "The author will be notified that the reader scope was narrowed."
      : "Keeping the readers proposed by the author."}</p>
    {canLimit && <fieldset ref={editor} id={pickerId} className="review-read-access-editor" hidden={!editing} disabled={busy}
      onKeyDown={event => {
        if (event.key === "Escape" && !busy) { event.stopPropagation(); closeEditor(); }
      }}>
      <legend className="sr-only">Edit read access</legend>
      {editing && <>
        {draft && proposed.mode === "SELECTED_MEMBERS" && <>
          <ul className="review-approved-members" aria-label="Approved readers">
            {proposed.memberIds.map(id => <li key={id}><label><input type="checkbox" checked={draft.memberIds.includes(id)}
              onChange={event => setDraft({ ...draft, memberIds: event.target.checked
                ? proposed.memberIds.filter(member => member === id || draft.memberIds.includes(member))
                : draft.memberIds.filter(member => member !== id) })} />
              <span>{names.get(id) ?? "Member unavailable"}</span></label></li>)}
          </ul>
          <small role="status">{draft.memberIds.length < 2 ? "Keep at least 2 readers."
            : `${draft.memberIds.length} of ${proposed.memberIds.length} kept`}</small>
        </>}
        {draft && proposed.mode !== "SELECTED_MEMBERS" && <TargetReadersField readers={draft}
          departments={departments} busy={busy} platform={platform} organizationId={organizationId} onReaders={setDraft}
          modes={proposed.mode === "DEPARTMENT" ? ["SELECTED_MEMBERS"] : ["DEPARTMENT", "SELECTED_MEMBERS"]}
          legend={proposed.mode === "DEPARTMENT" ? `Members of ${proposedLabel}` : "Narrow to"}
          memberReviewId={proposed.mode === "DEPARTMENT" ? review.id : undefined} />}
        {draft === null && <p className="review-read-access-value" role="status">Proposed readers · {proposedLabel}</p>}
        <div className="review-access-edit-actions">
          {value && draft && <button type="button" className="secondary-button review-access-action review-access-reset"
            aria-label="Reset to proposed readers" onClick={() => {
              setDraft(null);
              requestAnimationFrame(() => applyButton.current?.focus());
            }}>Reset</button>}
          <button type="button" className="secondary-button review-access-action" onClick={closeEditor}>Cancel</button>
          <button ref={applyButton} type="button" className="primary-button review-access-action" onClick={applyDraft}
            disabled={draft !== null && !targetReadersComplete(draft)}>Apply</button>
        </div>
      </>}
    </fieldset>}
  </section>;
}

function proposedMemberNames(review: KnowledgeReviewDetail) {
  return new Map((review.proposedReaders?.members ?? []).map(member => [member.membershipId, member.displayName]));
}

export function reviewReadAccessLabel(review: KnowledgeReviewDetail, readers: TargetReaders | null | undefined,
  departmentName: (id: string | null) => string): string {
  if (!readers) return review.requestType === "RENEWAL" ? "Existing readers" : "Unavailable";
  if (readers.mode === "DEPARTMENT" && review.proposedReaders?.department?.id === readers.departmentId) {
    return review.proposedReaders.department.name;
  }
  if (readers.mode === "SELECTED_MEMBERS" && readers.memberIds.length <= 3) {
    const names = proposedMemberNames(review);
    const selected = readers.memberIds.map(id => names.get(id));
    if (selected.length > 0 && selected.every(Boolean)) return selected.join(", ");
  }
  return targetReadersLabel(readers, departmentName);
}
