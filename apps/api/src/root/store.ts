import type { SystemAuthDatabase } from "../system-auth/database.js";
import { recordSystemAdministrationEvent } from "../system-auth/store.js";
import { iamPermissionRoleCodes, iamPermissions, type IamPermission } from "../iam/permissions.js";

/**
 * Decision 0041: Root keeps the isolated System Admin identity. Its linked `arden.account` shares the administrator
 * id and uses a reserved, non-deliverable address so it never collides with a member account.
 */
export function rootAccountEmail(adminId: string): string {
  return `root+${adminId}@root.arden.invalid`;
}

/** One organization with the counts the Root workspace landing shows (RW-AC1, migration 0108). */
export type RootOrganization = { id: string; name: string; status: string; createdAt: Date; memberCount: number; departmentCount: number; pendingReviewCount: number;
  unreadNoticeCount: number; iamAdminCount: number };
export type IamAdmin = { membershipId: string; fullName: string; email: string; permissions: IamPermission[] };

export class RootAccessError extends Error {
  constructor(readonly code: "ORGANIZATION_UNAVAILABLE" | "ROOT_UNAVAILABLE" | "INVALID_PERMISSION") { super(code); }
}

/** Root-only writes run through reviewed `arden_system` routines that only `arden_system_auth` may execute. */
export interface RootAccessStore {
  /** Ensures Root's linked account and, for an organization, its hidden ROOT membership. */
  provision(adminId: string, organizationId: string | null): Promise<string | null>;
  listOrganizations(adminId: string): Promise<RootOrganization[]>;
  listIamAdmins(adminId: string, organizationId: string): Promise<IamAdmin[]>;
  /** Empty `permissions` removes IAM admin status. False when the member is not an active non-Root member. */
  setIamAdminPermissions(adminId: string, organizationId: string, membershipId: string,
    permissions: readonly IamPermission[], requestId: string): Promise<boolean>;
  /** Status 0 records an attempt before the request runs; a later call records its outcome. */
  recordAction(adminId: string, organizationId: string, method: string, route: string, status: number,
    requestId: string): Promise<void>;
  /** Installation-level Root actions that belong to no organization, in the isolated administration log. */
  recordInstallationAction(adminId: string, eventType: "ROOT_ORGANIZATIONS_LISTED" | "ROOT_ORGANIZATION_CREATE_STARTED",
    requestId: string): Promise<void>;
}

function sqlState(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : undefined;
}

function translate(error: unknown): never {
  const state = sqlState(error);
  if (state === "42704") throw new RootAccessError("ORGANIZATION_UNAVAILABLE");
  if (state === "42501") throw new RootAccessError("ROOT_UNAVAILABLE");
  if (state === "22023") throw new RootAccessError("INVALID_PERMISSION");
  throw error;
}

const permissionByRoleCode = new Map(iamPermissions.map((permission) => [iamPermissionRoleCodes[permission], permission]));

export class PgRootAccessStore implements RootAccessStore {
  constructor(private readonly database: SystemAuthDatabase) {}

  private run<T>(adminId: string, work: Parameters<SystemAuthDatabase["transaction"]>[2]): Promise<T> {
    return this.database.transaction("session", { actorId: adminId }, work as never) as Promise<T>;
  }

  async provision(adminId: string, organizationId: string | null) {
    try {
      return await this.run<string | null>(adminId, async (client) => (await client.query<{ membership_id: string | null }>(
        "SELECT arden_system.provision_root_membership($1, $2) AS membership_id", [adminId, organizationId])).rows[0]
        ?.membership_id ?? null);
    } catch (error) { return translate(error); }
  }

  async listOrganizations(adminId: string) {
    try {
      return await this.run<RootOrganization[]>(adminId, async (client) => (await client.query<{
        organization_id: string; name: string; status: string; created_at: Date; member_count: number;
        department_count: number; pending_review_count: number; unread_notice_count: number; iam_admin_count: number }>(
        "SELECT * FROM arden_system.list_root_organizations($1)", [adminId])).rows
        .map((row) => ({ id: row.organization_id, name: row.name, status: row.status, createdAt: row.created_at,
          memberCount: row.member_count, departmentCount: row.department_count,
          pendingReviewCount: row.pending_review_count, unreadNoticeCount: row.unread_notice_count,
          iamAdminCount: row.iam_admin_count })));
    } catch (error) { return translate(error); }
  }

  async listIamAdmins(adminId: string, organizationId: string) {
    try {
      return await this.run<IamAdmin[]>(adminId, async (client) => (await client.query<{
        membership_id: string; full_name: string; email: string; permissions: string[] }>(
        "SELECT * FROM arden_system.list_iam_admins($1, $2)", [adminId, organizationId])).rows
        .map((row) => ({ membershipId: row.membership_id, fullName: row.full_name, email: row.email,
          permissions: row.permissions.flatMap((code) => permissionByRoleCode.get(code) ?? []) })));
    } catch (error) { return translate(error); }
  }

  async setIamAdminPermissions(adminId: string, organizationId: string, membershipId: string,
    permissions: readonly IamPermission[], requestId: string) {
    try {
      return await this.run<boolean>(adminId, async (client) => (await client.query<{ updated: boolean }>(
        "SELECT arden_system.set_iam_admin_permissions($1, $2, $3, $4::text[], $5) AS updated",
        [adminId, organizationId, membershipId, permissions.map((permission) => iamPermissionRoleCodes[permission]),
          requestId])).rows[0]?.updated === true);
    } catch (error) { return translate(error); }
  }

  async recordAction(adminId: string, organizationId: string, method: string, route: string, status: number,
    requestId: string) {
    try {
      await this.run<void>(adminId, async (client) => {
        await client.query("SELECT arden_system.record_root_action($1, $2, $3, $4, $5, $6)",
          [adminId, organizationId, method, route, status, requestId]);
      });
    } catch (error) { translate(error); }
  }

  async recordInstallationAction(adminId: string, eventType: "ROOT_ORGANIZATIONS_LISTED" | "ROOT_ORGANIZATION_CREATE_STARTED",
    requestId: string) {
    await this.run<void>(adminId, (client) => recordSystemAdministrationEvent(client, adminId, eventType, null, requestId));
  }
}
