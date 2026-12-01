import { useEffect, useState } from "react";
import { findKnowledgeReaders, type KnowledgeReaderMatch, type TargetReaders } from "../shared/api-client";
import type { Platform } from "../shared/types";
import { Icon } from "../shared/Icon";
import { KnowledgeDialog } from "./KnowledgeDialog";
import { KnowledgeLoading } from "./KnowledgeLoading";
import { targetReadersComplete } from "./TargetReadersField";

type MemberLookup = { status: "loading" | "failed" } | { status: "ready"; members: KnowledgeReaderMatch[] };

export function ReviewReadAccessValue({ label, readers, platform, organizationId, listLabel, onApply, disabled = false }: {
  label: string;
  readers: TargetReaders | null | undefined;
  platform: Platform;
  organizationId: string;
  listLabel: string;
  disabled?: boolean;
  onApply?: (selection: TargetReaders) => void;
}) {
  const [open, setOpen] = useState(false);
  if (readers?.mode !== "SELECTED_MEMBERS" || !readers.memberIds.length) return <strong>{label}</strong>;

  return <>
    <button type="button" className="review-member-disclosure" aria-haspopup="dialog"
      aria-expanded={open} disabled={disabled} onClick={() => setOpen(true)}>{label}</button>
    {open && <ReviewMemberDialog memberIds={readers.memberIds} platform={platform} organizationId={organizationId}
      title={listLabel} onClose={() => setOpen(false)} onApply={onApply} />}
  </>;
}

function ReviewMemberDialog({ memberIds, platform, organizationId, title, onClose, onApply }: {
  memberIds: string[];
  platform: Platform;
  organizationId: string;
  title: string;
  onClose: () => void;
  onApply?: (selection: TargetReaders) => void;
}) {
  const [draftIds, setDraftIds] = useState(memberIds);
  const [lookup, setLookup] = useState<MemberLookup>({ status: "loading" });
  useEffect(() => {
    let active = true;
    void findKnowledgeReaders(platform, organizationId, "", memberIds).then(members => {
      if (active) setLookup({ status: "ready", members });
    }, () => {
      if (active) setLookup({ status: "failed" });
    });
    return () => { active = false; };
  }, [memberIds, organizationId, platform]);

  const members = lookup.status === "ready" ? new Map(lookup.members.map(member => [member.id, member])) : null;
  const selection: TargetReaders = { mode: "SELECTED_MEMBERS", departmentId: null, memberIds: draftIds };
  const canRemove = draftIds.length > 2;

  // Leave Escape to the native modal instead of also closing the confirmation behind it.
  return <div onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}>
    <KnowledgeDialog title={title} subtitle={`${draftIds.length} selected members`} className="review-member-dialog" compact onClose={onClose}>
      <div className="review-member-dialog-body">
        {members ? <ul className="review-member-tags knowledge-flow-enter" aria-label={title}>
          {draftIds.map(id => {
            const member = members.get(id);
            const name = member?.name ?? "Member unavailable";
            return <li className="review-member-tag" key={id}>
              <span tabIndex={member?.email ? 0 : undefined} data-tooltip={member?.email}>{name}</span>
              {onApply && <button type="button" className="review-member-remove" aria-label={`Remove ${name}`} disabled={!canRemove}
                onClick={() => setDraftIds(current => current.length > 2 ? current.filter(memberId => memberId !== id) : current)}>
                <Icon name="close" size={12} />
              </button>}
            </li>;
          })}
        </ul> : lookup.status === "failed"
          ? <p className="review-member-status" role="alert">Couldn’t load members. Close the list and try again.</p>
          : <KnowledgeLoading label="Loading members…" />}
        {onApply && members && !canRemove && <p className="review-member-status" role="status">Keep at least 2 readers.</p>}
      </div>
      {onApply && <div className="reason-dialog-footer">
        <button type="button" className="secondary-button" onClick={onClose}>Cancel</button>
        <button type="button" className="primary-button" disabled={!members || draftIds.length === memberIds.length || !targetReadersComplete(selection)}
          onClick={() => { onApply(selection); onClose(); }}>Apply</button>
      </div>}
    </KnowledgeDialog>
  </div>;
}
