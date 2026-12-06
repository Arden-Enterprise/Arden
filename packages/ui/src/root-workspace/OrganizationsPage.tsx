import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ApiError, createRootOrganization, type RootOrganization } from "../shared/api-client";
import type { Platform } from "../shared/types";
import { Icon } from "../shared/Icon";
import { DeleteOrganizationDialog, DeletionReceiptsDialog, DeletionStatusDialog, deletionStatuses, OrganizationActions } from "./OrganizationDeletion";

type Filter = "all" | "needs-root" | "no-iam-admin" | "suspended" | "archived" | "deletion";
type Props = {
  platform: Platform;
  organizations: RootOrganization[] | null;
  onOpen: (organization: RootOrganization) => void;
  onCreated: (organization: { id: string; name: string }) => Promise<void> | void;
  /** Reloads the list after a deletion is scheduled or cancelled (ADR 0044). */
  onLifecycleChanged?: () => Promise<void> | void;
};

/** RW-AC1, with "Needs Root" also covering organizations without an Organization admin (maintainer, 2026-12-01). */
function needsRoot(item: RootOrganization): boolean {
  return item.status === "ACTIVE" && (item.pendingReviewCount > 0 || item.unreadNoticeCount > 0 || item.iamAdminCount === 0);
}
const filters: Array<{ id: Filter; label: string; test: (item: RootOrganization) => boolean }> = [
  { id: "all", label: "All", test: (item) => item.status !== "ARCHIVED" },
  { id: "needs-root", label: "Needs Root", test: needsRoot },
  { id: "no-iam-admin", label: "No Organization admin", test: (item) => item.status === "ACTIVE" && item.iamAdminCount === 0 },
  { id: "suspended", label: "Suspended", test: (item) => item.status === "SUSPENDED" },
  // G3: archived organizations are hidden until this filter is chosen.
  { id: "archived", label: "Archived", test: (item) => item.status === "ARCHIVED" },
  // ADR 0044: organizations whose deletion is scheduled or running.
  { id: "deletion", label: "Deletion", test: (item) => deletionStatuses.has(item.status) },
];
const statusLabels: Record<string, { label: string; tone: string }> = {
  ACTIVE: { label: "Active", tone: "ok" }, SUSPENDED: { label: "Suspended", tone: "warn" },
  ARCHIVED: { label: "Archived", tone: "muted" },
  PENDING_DELETION: { label: "Deletion scheduled", tone: "danger" }, PURGING: { label: "Deleting", tone: "danger" },
};

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join("") || "?";
}
function plural(count: number, one: string, many: string): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}
function footnote(item: RootOrganization): string {
  if (item.status === "PENDING_DELETION") return "Closed to everyone until deletion is cancelled";
  if (item.status === "PURGING") return "Being erased; this can’t be cancelled";
  if (item.status === "SUSPENDED") return "Read-only while suspended";
  if (item.status === "ARCHIVED") return "Archived";
  if (item.iamAdminCount === 0) return "No Organization admin — only you manage it";
  if (item.pendingReviewCount > 0) return `${plural(item.pendingReviewCount, "review", "reviews")} waiting`;
  if (item.unreadNoticeCount > 0) return `${plural(item.unreadNoticeCount, "unread notice", "unread notices")}`;
  return "Nothing waiting for Root";
}

export function OrganizationsPage({ platform, organizations, onOpen, onCreated, onLifecycleChanged }: Props) {
  const [filter, setFilter] = useState<Filter>("all");
  const [creating, setCreating] = useState(false);
  const [showReceipts, setShowReceipts] = useState(false);
  const [lifecycle, setLifecycle] = useState<{ kind: "delete" | "status"; organization: RootOrganization } | null>(null);
  const grid = useRef<HTMLUListElement>(null);
  const visible = useMemo(() => {
    const rule = filters.find((item) => item.id === filter)!;
    return (organizations ?? []).filter(rule.test);
  }, [organizations, filter]);

  const moveFocus = (event: KeyboardEvent<HTMLUListElement>) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1
      : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step || !grid.current) return;
    const buttons = [...grid.current.querySelectorAll<HTMLButtonElement>("button.root-org-open:not(:disabled)")];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    buttons[Math.min(Math.max(index + step, 0), buttons.length - 1)]?.focus();
  };

  return <section className="root-organizations-page" aria-label="Organizations">
    <div className="root-page-head">
      <p>You act inside one organization at a time. Everything you open, decide or change there is audited, and
        authors are told when you open their documents.</p>
      <button type="button" className="root-primary" onClick={() => setCreating(true)}>Create organization</button>
    </div>
    {organizations === null ? <p role="status" className="system-console-loading">Loading organizations…</p> : <>
      <div className="root-filter-chips" aria-label="Filter organizations">
        {filters.map((item) => <button type="button" key={item.id} aria-pressed={filter === item.id}
          className={filter === item.id ? "is-active" : ""} onClick={() => setFilter(item.id)}>
          {item.label} <span>{organizations.filter(item.test).length}</span>
        </button>)}
        {filter === "deletion" && <button type="button" onClick={() => setShowReceipts(true)}>Deletion receipts</button>}
      </div>
      {organizations.length === 0 ? <div className="root-empty">
        <p>No organizations yet.</p>
        <button type="button" className="root-primary" onClick={() => setCreating(true)}>Create organization</button>
      </div> : visible.length === 0 ? <p className="system-console-empty">No organizations match this filter.</p>
        : <ul className="root-org-grid" ref={grid} onKeyDown={moveFocus}>
          {visible.map((item) => <OrganizationCard key={item.id} organization={item} onOpen={onOpen}
            onDelete={() => setLifecycle({ kind: "delete", organization: item })}
            onViewDeletion={() => setLifecycle({ kind: "status", organization: item })} />)}
        </ul>}
    </>}
    {showReceipts && <DeletionReceiptsDialog platform={platform} onClose={() => setShowReceipts(false)} />}
    {creating && <CreateOrganizationDialog platform={platform} onClose={() => setCreating(false)}
      onCreated={async (created) => { setCreating(false); await onCreated(created); }} />}
    {lifecycle?.kind === "delete" && <DeleteOrganizationDialog platform={platform} organization={lifecycle.organization}
      onClose={() => setLifecycle(null)}
      onScheduled={async () => { setLifecycle(null); await onLifecycleChanged?.(); }} />}
    {lifecycle?.kind === "status" && <DeletionStatusDialog platform={platform} organization={lifecycle.organization}
      onClose={() => setLifecycle(null)}
      onCancelled={async () => { setLifecycle(null); await onLifecycleChanged?.(); }} />}
  </section>;
}

function OrganizationCard({ organization, onOpen, onDelete, onViewDeletion }: { organization: RootOrganization;
  onOpen: (organization: RootOrganization) => void; onDelete: () => void; onViewDeletion: () => void }) {
  const titleId = useId();
  const status = statusLabels[organization.status] ?? { label: organization.status, tone: "muted" };
  const openable = organization.status === "ACTIVE";
  return <li className={`root-org-card${openable ? "" : " is-readonly"}`} aria-labelledby={titleId}>
    <div className="root-org-head">
      <span className="root-org-avatar" aria-hidden="true">{initials(organization.name)}</span>
      <div><h2 id={titleId} title={organization.name}>{organization.name}</h2>
        <small>{plural(organization.memberCount, "member", "members")} · {plural(organization.departmentCount,
          "department", "departments")}</small></div>
      <span className={`root-status-tag tone-${status.tone}`}>{status.label}</span>
    </div>
    <OrganizationId id={organization.id} />
    <dl className="root-org-stats">
      <div><dd className={organization.pendingReviewCount > 0 ? "is-warn" : ""}>{organization.pendingReviewCount}</dd><dt>Pending reviews</dt></div>
      <div><dd>{organization.unreadNoticeCount}</dd><dt>Unread notices</dt></div>
      <div><dd className={organization.iamAdminCount === 0 && openable ? "is-warn" : ""}>{organization.iamAdminCount}</dd><dt>Organization admins</dt></div>
    </dl>
    <div className="root-org-foot"><span className="root-org-note" title={footnote(organization)}>{footnote(organization)}</span>
      <OrganizationActions organization={organization} onDelete={onDelete} onViewDeletion={onViewDeletion} />
      <button type="button" className="root-org-open" disabled={!openable} onClick={() => onOpen(organization)}>Open</button>
    </div>
  </li>;
}

/** The organization ID in full, for support and audit lookups, with a one-click copy. */
function OrganizationId({ id }: { id: string }) {
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copyId = async () => {
    let result: "copied" | "failed" = "copied";
    // Clipboard access can be missing (insecure context) or refused; say so and leave the ID selectable.
    try { await navigator.clipboard.writeText(id); } catch { result = "failed"; }
    setCopy(result);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopy("idle"), result === "copied" ? 1600 : 4000);
  };
  const label = { idle: "Copy organization ID", copied: "Organization ID copied",
    failed: "Couldn’t copy. Select the ID to copy it manually" }[copy];
  return <div className="root-org-id">
    <span aria-hidden="true">ID</span>
    <code title={id}>{id}</code>
    <button type="button" aria-label={label} title={label} className={`is-${copy}`} onClick={() => void copyId()}>
      <Icon name={copy === "copied" ? "check" : copy === "failed" ? "warning" : "copy"} size={14} />
    </button>
  </div>;
}

function CreateOrganizationDialog({ platform, onClose, onCreated }: { platform: Platform; onClose: () => void;
  onCreated: (organization: { id: string; name: string }) => Promise<void> }) {
  const titleId = useId();
  const [name, setName] = useState("");
  const [departmentName, setDepartmentName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) { setError("Enter a name for the organization."); return; }
    setSaving(true); setError(null);
    try {
      const created = await createRootOrganization(platform, { name: trimmed,
        ...(departmentName.trim() ? { departmentName: departmentName.trim() } : {}) });
      await onCreated(created);
    } catch (cause) {
      setError(cause instanceof ApiError && cause.message ? cause.message : "Couldn’t create the organization.");
      setSaving(false);
    }
  };
  return <div className="root-overlay" onKeyDown={(event) => { if (event.key === "Escape" && !saving) onClose(); }}>
    <form role="dialog" aria-modal="true" aria-labelledby={titleId} className="root-confirm root-create" onSubmit={submit}>
      <h2 id={titleId}>Create organization</h2>
      <p>You won’t become a member admin. Invite people, then make Organization admins.</p>
      <label>Name<input autoFocus value={name} maxLength={120} onChange={(event) => setName(event.target.value)} /></label>
      <label>First department (optional)<input value={departmentName} maxLength={80}
        onChange={(event) => setDepartmentName(event.target.value)} /></label>
      {error && <p role="alert" className="system-console-error">{error}</p>}
      <div><button type="button" onClick={onClose} disabled={saving}>Cancel</button>
        <button type="submit" className="is-primary" disabled={saving}>{saving ? "Creating…" : "Create"}</button></div>
    </form>
  </div>;
}
