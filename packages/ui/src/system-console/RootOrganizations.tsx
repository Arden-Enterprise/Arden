import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { OrganizationAdminPage } from "../organization/OrganizationAdminPage";
import {
  ApiError, createRootOrganization, defaultIamPermissions, iamPermissionOptions, loadOrganizationAdministration, listIamAdmins,
  listNotifications, listRootOrganizations, markAllNotificationsRead, setIamAdminPermissions, setOrganizationApiScope,
  type IamAdmin, type IamPermission, type NotificationItem, type OrganizationAdministration, type RootOrganization,
} from "../shared/api-client";
import type { Platform } from "../shared/types";

/** Decision 0041: Root manages organizations and their Organization admins from the System Console. */
/** `onOpen` hands the chosen organization to the Root workspace instead of the built-in management panel. */
export function RootOrganizations({ platform, onOpen }: { platform: Platform; onOpen?: (organization: RootOrganization) => void }) {
  const [organizations, setOrganizations] = useState<RootOrganization[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<RootOrganization | null>(null);
  const [name, setName] = useState("");
  const [departmentName, setDepartmentName] = useState("");
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try { setOrganizations(await listRootOrganizations(platform)); }
    catch (cause) { setOrganizations([]); setError(rootError(cause, "Couldn’t load organizations.")); }
  }, [platform]);
  useEffect(() => { void load(); }, [load]);

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) { setError("Enter a name for the organization."); return; }
    setCreating(true); setError(null);
    try {
      await createRootOrganization(platform, { name: trimmed, ...(departmentName.trim() ? { departmentName: departmentName.trim() } : {}) });
      setName(""); setDepartmentName("");
      await load();
    } catch (cause) { setError(rootError(cause, "Couldn’t create the organization.")); }
    finally { setCreating(false); }
  };

  if (selected) return <RootOrganizationPanel platform={platform} organization={selected} onBack={() => setSelected(null)} />;

  return <section className="root-organizations" aria-label="Manage organizations">
    <form className="root-organization-create" onSubmit={create}>
      <h2>Create organization</h2>
      <label>Name<input value={name} maxLength={120} onChange={(event) => setName(event.target.value)} required /></label>
      <label>First department (optional)<input value={departmentName} maxLength={80}
        onChange={(event) => setDepartmentName(event.target.value)} /></label>
      <button type="submit" disabled={creating}>{creating ? "Creating…" : "Create"}</button>
    </form>
    {error && <div role="alert" className="system-console-error">{error}</div>}
    {organizations === null ? <p role="status" className="system-console-loading">Loading organizations…</p>
      : <div className="system-console-table-wrap"><table className="system-console-table">
        <thead><tr><th>Organization</th><th>Status</th><th /></tr></thead>
        <tbody>{organizations.map((organization) => <tr key={organization.id}>
          <td><strong>{organization.name}</strong><small>{organization.id}</small></td>
          <td>{organization.status === "ACTIVE" ? "Active" : organization.status}</td>
          <td><button type="button" className="system-console-link" disabled={organization.status !== "ACTIVE"}
            onClick={() => onOpen ? onOpen(organization) : setSelected(organization)}>Manage</button></td>
        </tr>)}</tbody>
      </table>{organizations.length === 0 && <p className="system-console-empty">No organizations yet.</p>}</div>}
  </section>;
}

function rootError(cause: unknown, fallback: string): string {
  if (cause instanceof ApiError && cause.status === 404) return "Root access isn’t available for this account.";
  return cause instanceof ApiError && cause.message ? cause.message : fallback;
}

type PanelTab = "iam" | "notices" | "administration";

function RootOrganizationPanel({ platform, organization, onBack }: { platform: Platform; organization: RootOrganization;
  onBack: () => void }) {
  const [tab, setTab] = useState<PanelTab>("iam");
  const [contextOpen, setContextOpen] = useState(false);
  // An invitation batch keeps sending after its page unmounts, so leaving is held until it finishes (as in ArdenShell).
  const [sendingInvitations, setSendingInvitations] = useState(false);
  // Organization screens call the member paths; while this panel is mounted they go through Root's route group.
  // A layout effect runs for the whole commit before any child's passive effect starts its first request.
  useLayoutEffect(() => {
    setOrganizationApiScope("root");
    return () => setOrganizationApiScope("member");
  }, []);
  return <section className="root-organization-panel" aria-label={`Manage ${organization.name}`}>
    <div className="root-organization-header">
      <button type="button" className="system-console-link" disabled={sendingInvitations} onClick={onBack}>← Back to organizations</button>
      <h2>{organization.name}</h2>
      <div role="tablist" aria-label="Organization management">
        {([["iam", "Organization admins"], ["notices", "Notices"], ["administration", "Administration"]] as const).map(([id, label]) =>
          <button type="button" role="tab" key={id} aria-selected={tab === id} className={tab === id ? "is-active" : ""}
            disabled={sendingInvitations} onClick={() => setTab(id)}>{label}</button>)}
      </div>
    </div>
    {tab === "iam" ? <IamAdminsPanel platform={platform} organizationId={organization.id} />
      : tab === "notices" ? <RootNoticesPanel platform={platform} organizationId={organization.id} />
      : <OrganizationAdminPage platform={platform} organizationId={organization.id} organizationName={organization.name}
        contextOpen={contextOpen} onToggleContext={() => setContextOpen((open) => !open)}
        onSendingInvitationsChange={setSendingInvitations} />}
  </section>;
}

export function IamAdminsPanel({ platform, organizationId }: { platform: Platform; organizationId: string }) {
  const [admins, setAdmins] = useState<IamAdmin[] | null>(null);
  const [members, setMembers] = useState<OrganizationAdministration["members"]>([]);
  const [drafts, setDrafts] = useState<Record<string, IamPermission[]>>({});
  const [candidate, setCandidate] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** `saved` refreshes that card from the server and keeps unsaved edits on the other cards. */
  const load = useCallback(async (saved?: string) => {
    setError(null);
    try {
      const [iam, administration] = await Promise.all([listIamAdmins(platform, organizationId),
        loadOrganizationAdministration(platform, organizationId)]);
      setAdmins(iam);
      setMembers(administration.members.filter((member) => member.status === "ACTIVE"));
      setDrafts((current) => Object.fromEntries(iam.map((admin) => [admin.membershipId,
        saved !== undefined && admin.membershipId !== saved && current[admin.membershipId]
          ? current[admin.membershipId]! : admin.permissions])));
    } catch (cause) { setAdmins([]); setError(rootError(cause, "Couldn’t load Organization admins.")); }
  }, [platform, organizationId]);
  useEffect(() => { void load(); }, [load]);

  const save = async (membershipId: string, permissions: IamPermission[], done: string) => {
    setBusy(true); setError(null); setMessage(null);
    try {
      await setIamAdminPermissions(platform, organizationId, membershipId, permissions);
      setMessage(done);
      await load(membershipId);
    } catch (cause) { setError(rootError(cause, "Couldn’t save the permissions.")); }
    finally { setBusy(false); }
  };
  const toggle = (membershipId: string, permission: IamPermission) => setDrafts((current) => {
    const held = current[membershipId] ?? [];
    return { ...current, [membershipId]: held.includes(permission) ? held.filter((item) => item !== permission) : [...held, permission] };
  });
  const adminIds = new Set((admins ?? []).map((admin) => admin.membershipId));
  const candidates = members.filter((member) => !adminIds.has(member.id));

  return <div className="root-iam-admins">
    <p className="system-console-footnote">Organization admins are members with the permissions you enable. They decide
      other people's submissions with a matching reviewer grant or Review all submissions, and their own only with
      Self-approval.</p>
    {error && <div role="alert" className="system-console-error">{error}</div>}
    {message && <div role="status" className="root-iam-message">{message}</div>}
    {admins === null ? <p role="status" className="system-console-loading">Loading Organization admins…</p> : <>
      {admins.length === 0 && <p className="system-console-empty">This organization has no Organization admins. You can manage it yourself.</p>}
      {admins.map((admin) => {
        const draft = drafts[admin.membershipId] ?? [];
        return <fieldset key={admin.membershipId} className="root-iam-admin" disabled={busy}>
          <legend><strong>{admin.fullName}</strong> <small>{admin.email}</small></legend>
          {iamPermissionOptions.map((option) => <label key={option.id} data-tooltip={option.description}>
            <input type="checkbox" checked={draft.includes(option.id)} onChange={() => toggle(admin.membershipId, option.id)} />
            {option.label}</label>)}
          <div className="root-iam-actions">
            <button type="button" disabled={draft.length === 0}
              onClick={() => void save(admin.membershipId, draft, `Saved permissions for ${admin.fullName}.`)}>Save</button>
            <button type="button" className="danger"
              onClick={() => void save(admin.membershipId, [], `${admin.fullName} is no longer an Organization admin.`)}>Remove Organization admin</button>
          </div>
        </fieldset>;
      })}
      <form className="root-iam-add" onSubmit={(event) => {
        event.preventDefault();
        const member = candidates.find((item) => item.id === candidate);
        if (member) void save(member.id, [...defaultIamPermissions], `${member.name} is now an Organization admin.`);
      }}>
        <label>Make a member an Organization admin<select value={candidate} disabled={busy}
          onChange={(event) => setCandidate(event.target.value)}>
          <option value="">Choose an active member</option>
          {candidates.map((member) => <option key={member.id} value={member.id}>{member.name} · {member.email}</option>)}
        </select></label>
        <button type="submit" disabled={busy || !candidate}>Add with default permissions</button>
      </form>
    </>}
  </div>;
}

/**
 * Decision 0041: Root has no member bell, so its notices for this organization (for example an Organization admin changing
 * their own department, or a submission waiting for review) are listed here.
 */
/** RW-AC9: every notice type Root can receive has a visible label; an unknown future type still gets one. */
const noticeTags: Partial<Record<string, { label: string; tone: string }>> = {
  ADMIN_DEPARTMENT_CHANGED: { label: "Department change", tone: "warn" },
  MEMBER_REMOVED: { label: "Member removed", tone: "warn" },
  REVIEW_REQUESTED: { label: "Review request", tone: "info" },
  REVIEW_APPROVED: { label: "Approved", tone: "ok" },
  REVIEW_REJECTED: { label: "Rejected", tone: "danger" },
  PUBLICATION_ACTIVE: { label: "Published", tone: "ok" },
  PUBLICATION_FAILED: { label: "Publication failed", tone: "danger" },
  PUBLICATION_EXPIRING: { label: "Expiring", tone: "warn" },
  PUBLICATION_RENEWAL_ON_BEHALF: { label: "Renewal on your behalf", tone: "info" },
  MAINTENANCE_CASE_UPDATED: { label: "Maintenance case", tone: "info" },
  DOCUMENT_INSPECTED: { label: "Inspection of your document", tone: "danger" },
  PUBLICATION_WITHDRAWN: { label: "Withdrawal of your document", tone: "danger" },
};
function noticeTag(type: string): { label: string; tone: string } {
  return noticeTags[type] ?? { label: "Notice", tone: "muted" };
}

/** `onOpenTarget` opens a notice's item inside the Root workspace; notices without a supported target show no action. */
export function RootNoticesPanel({ platform, organizationId, onOpenTarget }: { platform: Platform; organizationId: string;
  onOpenTarget?: (target: NonNullable<NotificationItem["target"]>) => boolean }) {
  const [items, setItems] = useState<NotificationItem[] | null>(null);
  const [unread, setUnread] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++requestRef.current;
    setError(null);
    setLoadingMore(false);
    try {
      const page = await listNotifications(platform, organizationId, { limit: 50 });
      if (requestId !== requestRef.current) return;
      setItems(page.items); setUnread(page.unreadCount); setNextCursor(page.nextCursor);
    } catch (cause) {
      if (requestId !== requestRef.current) return;
      setItems([]); setNextCursor(null); setError(rootError(cause, "Couldn’t load notices."));
    }
  }, [platform, organizationId]);
  useEffect(() => {
    setItems(null);
    setNextCursor(null);
    void load();
  }, [load]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore || busy) return;
    const cursor = nextCursor;
    const requestId = ++requestRef.current;
    setLoadingMore(true); setError(null);
    try {
      const page = await listNotifications(platform, organizationId, { limit: 50, cursor });
      if (requestId !== requestRef.current) return;
      setItems((current) => {
        const merged = new Map([...(current ?? []), ...page.items].map((item) => [item.id, item]));
        return [...merged.values()];
      });
      setUnread(page.unreadCount);
      setNextCursor(page.nextCursor);
    } catch (cause) {
      if (requestId !== requestRef.current) return;
      setError(rootError(cause, "Couldn’t load older notices."));
    } finally {
      if (requestId === requestRef.current) setLoadingMore(false);
    }
  };

  const markAll = async () => {
    setBusy(true); setError(null);
    try { await markAllNotificationsRead(platform, organizationId); await load(); }
    catch (cause) { setError(rootError(cause, "Couldn’t mark the notices as read.")); }
    finally { setBusy(false); }
  };
  return <div className="root-notices">
    {error && <div role="alert" className="system-console-error">{error}</div>}
    {items === null ? <p role="status" className="system-console-loading">Loading notices…</p> : <>
      <div className="root-notices-actions">
        <span>{unread === 0 ? "No unread notices" : `${unread} unread`}</span>
        <button type="button" disabled={busy || loadingMore || unread === 0} onClick={() => void markAll()}>Mark all as read</button>
      </div>
      {items.length === 0 ? <p className="system-console-empty">No notices for this organization.</p>
        : <>
          <ul className="root-notices-list">{items.map((item) => <li key={item.id} className={item.readAt ? "" : "is-unread"}>
            <span className={`root-status-tag tone-${noticeTag(item.type).tone}`}>{noticeTag(item.type).label}</span>
            <span>{item.message}</span>
            <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time>
            {item.target && onOpenTarget && ["review-queue", "maintenance-case", "reported-case", "knowledge", "contribution"].includes(item.target.view) && <button type="button" className="system-console-link"
              onClick={() => { if (item.target) onOpenTarget(item.target); }}>Open</button>}
          </li>)}</ul>
          {nextCursor && <div className="root-notices-more">
            <button type="button" disabled={busy || loadingMore} onClick={() => void loadMore()}>
              {loadingMore ? "Loading…" : "Load older notices"}
            </button>
          </div>}
        </>}
    </>}
  </div>;
}
