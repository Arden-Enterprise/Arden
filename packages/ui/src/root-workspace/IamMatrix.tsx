import { useCallback, useEffect, useId, useState } from "react";
import { ApiError, iamPermissionOptions, listIamAdmins, loadOrganizationAdministration, setIamAdminPermissions,
  type IamAdmin, type IamPermission, type OrganizationAdministration, type RootOrganization } from "../shared/api-client";
import type { Platform } from "../shared/types";
import { useRootUnsavedChanges } from "./rootUnsaved";

type Props = { platform: Platform; organization: RootOrganization };

function sameSet(a: readonly IamPermission[], b: readonly IamPermission[]): boolean {
  return a.length === b.length && a.every((item) => b.includes(item));
}
function ordered(permissions: Iterable<IamPermission>): IamPermission[] {
  const held = new Set(permissions);
  return iamPermissionOptions.map((option) => option.id).filter((id) => held.has(id));
}
function failure(cause: unknown, fallback: string): string {
  return cause instanceof ApiError && cause.message ? cause.message : fallback;
}

/** RW-AC8: every Organization admin against the seven permissions (0043 adds Self-approval, 0048 Review all submissions); changes are staged and saved once (G12 guards the last admin). */
export function IamMatrix({ platform, organization }: Props) {
  const unsaved = useRootUnsavedChanges();
  const [admins, setAdmins] = useState<IamAdmin[] | null>(null);
  const [members, setMembers] = useState<OrganizationAdministration["members"]>([]);
  const [drafts, setDrafts] = useState<Record<string, IamPermission[]>>({});
  const [candidate, setCandidate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [removing, setRemoving] = useState<IamAdmin | null>(null);
  const titleId = useId();

  /** `keepExcept` keeps staged switches of every admin other than the one an action just changed. */
  const load = useCallback(async (keepExcept?: string) => {
    const [iam, administration] = await Promise.all([listIamAdmins(platform, organization.id),
      loadOrganizationAdministration(platform, organization.id)]);
    setAdmins(iam);
    setMembers(administration.members.filter((member) => member.status === "ACTIVE"));
    setDrafts((current) => Object.fromEntries(iam.map((admin) => [admin.membershipId,
      keepExcept !== undefined && admin.membershipId !== keepExcept && current[admin.membershipId]
        ? current[admin.membershipId]! : admin.permissions])));
  }, [platform, organization.id]);
  useEffect(() => {
    load().catch((cause) => { setAdmins([]); setError(failure(cause, "Couldn’t load Organization admins.")); });
  }, [load]);

  const changed = (admins ?? []).filter((admin) => !sameSet(drafts[admin.membershipId] ?? [], admin.permissions));
  const changeCount = (admins ?? []).reduce((count, admin) => {
    const draft = drafts[admin.membershipId] ?? [];
    return count + iamPermissionOptions.filter((option) =>
      draft.includes(option.id) !== admin.permissions.includes(option.id)).length;
  }, 0);
  useEffect(() => { unsaved.setDirty("iam", changeCount > 0); }, [unsaved, changeCount]);
  useEffect(() => () => unsaved.setDirty("iam", false), [unsaved]);

  const toggle = (membershipId: string, permission: IamPermission) => setDrafts((current) => {
    const held = new Set(current[membershipId] ?? []);
    if (held.has(permission)) held.delete(permission); else held.add(permission);
    return { ...current, [membershipId]: ordered(held) };
  });
  const run = async (work: () => Promise<void>, done: string, fallback: string, keepExcept?: string) => {
    setBusy(true); setError(null); setMessage(null);
    try { await work(); setMessage(done); await load(keepExcept); }
    catch (cause) {
      setError(failure(cause, fallback));
      // Some saves may have landed; refresh the server values and keep every staged switch.
      await load("").catch(() => undefined);
    }
    finally { setBusy(false); }
  };
  const saveChanges = () => void run(async () => {
    for (const admin of changed) {
      await setIamAdminPermissions(platform, organization.id, admin.membershipId, drafts[admin.membershipId] ?? []);
    }
  }, "Permissions saved. They apply on each admin’s next request.", "Couldn’t save the permissions. Your changes are kept.");
  const remove = (admin: IamAdmin) => void run(() => setIamAdminPermissions(platform, organization.id, admin.membershipId, []),
    `${admin.fullName} is no longer an Organization admin.`, "Couldn’t remove the Organization admin.", admin.membershipId);
  const adminIds = new Set((admins ?? []).map((admin) => admin.membershipId));
  const candidates = members.filter((member) => !adminIds.has(member.id));

  return <section className="root-iam" aria-label="Organization admins">
    <p className="root-lead">Members with the permissions you enable. They review other people’s work with a matching
      reviewer grant or, in every department, with Review all submissions; their own only with Self-approval. Changes take effect on the admin’s next request.</p>
    {error && <p role="alert" className="system-console-error">{error}</p>}
    {message && <p role="status" className="root-iam-message">{message}</p>}
    {admins === null ? <p role="status" className="system-console-loading">Loading Organization admins…</p> : <>
      {admins.length === 0 ? <p className="system-console-empty">{organization.name} has no Organization admins. Only you can manage
        it, so it appears under Needs Root.</p>
        : <div className="root-iam-matrix" role="table" aria-label="Organization admin permissions">
          <div className="root-iam-row is-head" role="row">
            <span role="columnheader">Admin</span>
            {iamPermissionOptions.map((option) => <span role="columnheader" key={option.id} data-tooltip={option.description}>
              {option.label}</span>)}
            <span role="columnheader"><span className="sr-only">Actions</span></span>
          </div>
          {admins.map((admin) => {
            const draft = drafts[admin.membershipId] ?? [];
            return <div className="root-iam-row" role="row" key={admin.membershipId}>
              <span role="rowheader" className="root-iam-who"><strong>{admin.fullName}</strong><small>{admin.email}</small></span>
              {iamPermissionOptions.map((option) => {
                const on = draft.includes(option.id);
                const isChanged = on !== admin.permissions.includes(option.id);
                return <span role="cell" key={option.id}>
                  <button type="button" role="switch" aria-checked={on} disabled={busy}
                    aria-label={`${option.label} for ${admin.fullName}`}
                    className={`root-switch${on ? " is-on" : ""}${isChanged ? " is-changed" : ""}`}
                    onClick={() => toggle(admin.membershipId, option.id)} />
                </span>;
              })}
              <span role="cell"><button type="button" className="system-console-link" disabled={busy}
                aria-label={`Remove ${admin.fullName} as Organization admin`}
                onClick={() => admins.length === 1 ? setRemoving(admin) : remove(admin)}>Remove</button></span>
            </div>;
          })}
          {changeCount > 0 && <div className="root-iam-savebar">
            <span>{changeCount === 1 ? "1 unsaved change" : `${changeCount} unsaved changes`}</span>
            <button type="button" disabled={busy} onClick={() => setDrafts(Object.fromEntries(admins.map((admin) =>
              [admin.membershipId, admin.permissions])))}>Discard</button>
            <button type="button" className="root-primary" disabled={busy || changed.some((admin) =>
              (drafts[admin.membershipId] ?? []).length === 0)} onClick={saveChanges}>Save changes</button>
          </div>}
        </div>}
      <form className="root-iam-add" onSubmit={(event) => {
        event.preventDefault();
        const chosen = candidates.find((item) => item.id === candidate);
        if (chosen) void run(() => setIamAdminPermissions(platform, organization.id, chosen.id, ["MEMBERS"]),
          `${chosen.name} is now an Organization admin with Members. Turn on more permissions as needed.`,
          "Couldn’t make the member an Organization admin.", chosen.id);
      }}>
        <label>Member<select value={candidate} disabled={busy} onChange={(event) => setCandidate(event.target.value)}>
          <option value="">Choose an active member</option>
          {candidates.map((member) => <option key={member.id} value={member.id}>{member.name} · {member.email}</option>)}
        </select></label>
        <button type="submit" className="root-primary" disabled={busy || !candidate}>Make Organization admin</button>
      </form>
    </>}
    {removing && <div className="root-overlay">
      <div role="alertdialog" aria-modal="true" aria-labelledby={titleId} className="root-confirm">
        <h2 id={titleId}>Remove the last Organization admin?</h2>
        <p>Nobody else will be able to manage {organization.name}. It will appear under Needs Root.</p>
        <div><button type="button" autoFocus onClick={() => setRemoving(null)}>Cancel</button>
          <button type="button" className="is-primary" onClick={() => { const admin = removing; setRemoving(null); remove(admin); }}>
            Remove</button></div>
      </div>
    </div>}
  </section>;
}
