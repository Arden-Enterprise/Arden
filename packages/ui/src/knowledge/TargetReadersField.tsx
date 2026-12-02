import { useEffect, useId, useState } from "react";
import { ApiError, findKnowledgeReaders, type KnowledgeReaderMatch, type TargetReaders } from "../shared/api-client";
import type { Platform } from "../shared/types";
import { Icon } from "../shared/Icon";

const modeLabels: Record<TargetReaders["mode"], string> = {
  ORGANIZATION: "Everyone in the organization", DEPARTMENT: "Department", SELECTED_MEMBERS: "Selected members",
};

/** True when the selection is complete enough to send; the server still validates membership and limits. */
export function targetReadersComplete(readers: TargetReaders | null | undefined): boolean {
  return Boolean(readers && (readers.mode === "ORGANIZATION"
    || (readers.mode === "DEPARTMENT" && readers.departmentId)
    || (readers.mode === "SELECTED_MEMBERS" && readers.memberIds.length >= 2 && readers.memberIds.length <= 100)));
}

export function readerSelectionError(readers: TargetReaders | null | undefined): string {
  if (targetReadersComplete(readers)) return "";
  if (readers?.mode === "SELECTED_MEMBERS") return readers.memberIds.length > 100
    ? "Select up to 100 members." : "Select at least 2 members.";
  return "Choose who can read this document.";
}

/**
 * Target Readers picker: everyone, one department, or 2–100 members found by name or email (decision 0021).
 * `modes` limits the offered choices. A department-scoped lookup includes active secondary memberships.
 */
export function TargetReadersField({ readers, departments, busy, platform, organizationId, onReaders,
  legend = "Target Readers *", modes = ["ORGANIZATION", "DEPARTMENT", "SELECTED_MEMBERS"], memberReviewId, fixedDepartment, validationError }: {
  readers: TargetReaders | null; departments: Array<{ id: string; name: string }>; busy: boolean;
  platform: Platform; organizationId: string; onReaders: (value: TargetReaders) => void;
  legend?: string; modes?: ReadonlyArray<TargetReaders["mode"]>; memberReviewId?: string;
  /** When set, Department readers are always this department and it cannot be changed. */
  fixedDepartment?: { id: string; name: string } | null;
  validationError?: string;
}) {
  const validationId = useId();
  const validationAttributes = {
    "aria-invalid": Boolean(validationError) || undefined,
    "aria-describedby": validationError ? validationId : undefined,
  };
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<KnowledgeReaderMatch[]>([]);
  const [known, setKnown] = useState<Record<string, KnowledgeReaderMatch>>({});
  const [error, setError] = useState("");
  const [searching, setSearching] = useState(false);
  const memberKey = readers?.mode === "SELECTED_MEMBERS" ? readers.memberIds.join(",") : "";
  useEffect(() => {
    if (readers?.mode !== "SELECTED_MEMBERS") return;
    let present = true;
    const ids = memberKey ? memberKey.split(",") : [];
    if (query.trim().length < 2 && !ids.length) { setMatches([]); return; }
    const timer = window.setTimeout(() => {
      setSearching(true); setError("");
      const search = memberReviewId ? findKnowledgeReaders(platform, organizationId, query, ids, memberReviewId)
        : findKnowledgeReaders(platform, organizationId, query, ids);
      void search.then(items => {
        if (!present) return;
        setMatches(items); setKnown(previous => ({ ...previous, ...Object.fromEntries(items.map(item => [item.id, item])) }));
      }).catch(cause => { if (present) setError(cause instanceof ApiError ? cause.message : "Couldn’t load members."); })
        .finally(() => { if (present) setSearching(false); });
    }, 250);
    return () => { present = false; window.clearTimeout(timer); };
  }, [platform, organizationId, query, memberKey, readers?.mode, memberReviewId]);
  const offered = matches.filter(member => readers?.mode === "SELECTED_MEMBERS" && !readers.memberIds.includes(member.id));
  const showMode = modes.length !== 1 || readers?.mode !== modes[0];

  return <fieldset className="km-readers" disabled={busy}><legend>{legend}</legend>
    {showMode && <select aria-label={legend.replace(/\s*\*$/, "")} value={readers?.mode ?? ""} {...(readers?.mode !== "SELECTED_MEMBERS" ? validationAttributes : {})} onChange={event => {
      const mode = event.target.value as TargetReaders["mode"];
      onReaders({ mode, departmentId: mode === "DEPARTMENT" && fixedDepartment ? fixedDepartment.id : null, memberIds: [] });
      setQuery(""); setMatches([]);
    }}><option value="" disabled>Choose readers</option>
      {modes.map(mode => <option key={mode} value={mode}>{mode === "DEPARTMENT" && fixedDepartment !== undefined
        ? "My department" : modeLabels[mode]}</option>)}</select>}
    {readers?.mode === "DEPARTMENT" && fixedDepartment !== undefined && <p className="km-fixed-department">
      {fixedDepartment ? <>Readers: everyone in <strong>{fixedDepartment.name}</strong></> : "Ask an admin to assign your department."}</p>}
    {readers?.mode === "DEPARTMENT" && fixedDepartment === undefined && <select aria-label="Reader department" value={readers.departmentId ?? ""} onChange={event => onReaders({ ...readers, departmentId: event.target.value || null })}>
      <option value="">Choose department</option>{departments.map(department => <option key={department.id} value={department.id}>{department.name}</option>)}</select>}
    {readers?.mode === "SELECTED_MEMBERS" && <>
      <div className="km-selected-readers">{readers.memberIds.map(id => <button key={id} type="button" data-tooltip={known[id]?.email}
        onClick={() => onReaders({ ...readers, memberIds: readers.memberIds.filter(member => member !== id) })}>
        {known[id]?.name ?? "Selected member"}<Icon name="close" size={11} /><span className="sr-only">Remove {known[id]?.name ?? "member"}</span></button>)}</div>
      {/* Decision 0021: add people by name or email, like sharing in Google Drive; only this organization's members. */}
      <input type="search" maxLength={80} aria-label="Add people by name or email" placeholder="Add people by name or email" {...validationAttributes}
        value={query} onChange={event => setQuery(event.target.value)} />
      {query.trim().length >= 2 && <ul className="km-member-results">{offered.map(member => <li key={member.id}><button type="button" disabled={readers.memberIds.length >= 100}
        aria-label={`Add ${member.name}${member.email ? `, ${member.email}` : ""}`}
        onClick={() => { onReaders({ ...readers, memberIds: [...readers.memberIds, member.id] }); setQuery(""); }}>
        <span className="km-member-identity"><strong>{member.name}</strong>
          {(member.email || member.department) && <small>{[member.email, member.department].filter(Boolean).join(" · ")}</small>}</span>
        <Icon name="plus" size={12} /></button></li>)}</ul>}
      <small role="status">{searching ? "Finding members…" : error || (query.trim().length >= 2 && !matches.length
        ? (query.includes("@") && !memberReviewId ? "No member with this email in this organization." : "No members found.")
        : validationError ? "" : `${readers.memberIds.length} selected · choose 2–100`)}</small>
    </>}
    {validationError && <small id={validationId} className="field-error" role="alert">{validationError}</small>}
  </fieldset>;
}
