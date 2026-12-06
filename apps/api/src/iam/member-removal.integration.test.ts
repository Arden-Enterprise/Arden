import { createHash, randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ArdenRepository } from "../db/repository.js";
import { SystemAuthDatabase } from "../system-auth/database.js";
import { PgRootAccessStore, rootAccountEmail } from "../root/store.js";
import type { IamPermission } from "./permissions.js";

/**
 * Decision 0050 (F02-REM) with real PostgreSQL roles: Root removes anyone listed, an IAM admin with Members removes
 * ordinary members only, removal revokes every grant in one transaction, Root hears about IAM removals, the runtime
 * cannot set LEFT itself, and a re-invited person gets a new membership.
 */
const databaseUrl = process.env.ARDEN_TEST_DATABASE_URL;
const admin = databaseUrl ? new Pool({ connectionString: databaseUrl, max: 4, options: "-c search_path=arden,public" }) : null;
const repository = admin ? new ArdenRepository(admin) : null;
const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
const systemLogin = `arden_test_removal_${suffix}`;
const password = randomUUID();
const rootId = randomUUID();
type Person = { account: string; email: string; name: string; membership: string };
const people: Record<"iam" | "iamNoMembers" | "otherAdmin" | "member" | "bystander", Person> = {
  iam: person("Ivy Admin"), iamNoMembers: person("Dee Admin"), otherAdmin: person("Oscar Admin"),
  member: person("Mona Member"), bystander: person("Ben Bystander"),
};
let systemPool: Pool | null = null;
let store: PgRootAccessStore | null = null;
let organizationId = "";
let departmentId = "";
let rootMembership = "";

function person(name: string): Person {
  const account = randomUUID();
  return { account, email: `${account}@example.test`, name, membership: "" };
}

function loginUrl(user: string): string {
  const url = new URL(databaseUrl!);
  url.username = user;
  url.password = password;
  return url.href;
}

/** Invites and accepts through the real flow, so department roles exist as they do in production. */
async function join(target: Person, requestId: string): Promise<string> {
  const token = randomUUID();
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const invitation = await repository!.createInvitation(rootId, organizationId, departmentId, target.email, tokenHash,
    new Date(Date.now() + 86_400_000), `${requestId}-invite`);
  if (!invitation) throw new Error("Invitation fixture failed");
  if (!await repository!.acceptInvitation(target.account, target.email, target.name, true, tokenHash, `${requestId}-accept`)) {
    throw new Error("Invitation acceptance fixture failed");
  }
  return (await admin!.query<{ id: string }>(`SELECT id FROM arden.membership
    WHERE organization_id = $1 AND account_id = $2 AND status = 'ACTIVE'`, [organizationId, target.account])).rows[0]!.id;
}

async function makeIamAdmin(target: Person, permissions: IamPermission[]) {
  if (!await store!.setIamAdminPermissions(rootId, organizationId, target.membership, permissions, `iam-${target.name}`)) {
    throw new Error("IAM admin fixture failed");
  }
}

async function asRuntime<T>(actor: string, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await admin!.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE arden_runtime");
    await client.query("SET LOCAL search_path TO arden, public");
    await client.query("SELECT set_config('arden.actor_id', $1, true), set_config('arden.organization_id', $2, true), set_config('arden.org_admin', 'true', true)",
      [actor, organizationId]);
    return await work(client);
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
    client.release();
  }
}

async function membershipState(membershipId: string) {
  return (await admin!.query<{ status: string; left: boolean; active_roles: number; active_departments: number;
    active_grants: number }>(`SELECT m.status, m.left_at IS NOT NULL AS left,
      (SELECT count(*)::int FROM arden.role_assignment WHERE membership_id = m.id AND status = 'ACTIVE') AS active_roles,
      (SELECT count(*)::int FROM arden.department_membership WHERE membership_id = m.id AND status <> 'REMOVED') AS active_departments,
      (SELECT count(*)::int FROM arden.reviewer_grant WHERE reviewer_id = m.id AND status = 'ACTIVE') AS active_grants
     FROM arden.membership m WHERE m.id = $1`, [membershipId])).rows[0]!;
}

async function notices(type: string, recipient?: string) {
  return (await admin!.query<{ recipient_id: string; resource_id: string; shared_by_name: string | null;
    publication_title: string | null; request_reason: string | null }>(`SELECT recipient_id, resource_id, shared_by_name,
      publication_title, request_reason FROM arden.notification WHERE organization_id = $1 AND event_type = $2
      AND ($3::uuid IS NULL OR recipient_id = $3) ORDER BY created_at, id`, [organizationId, type, recipient ?? null])).rows;
}

describe.skipIf(!databaseUrl)("Organization member removal with real PostgreSQL roles (decision 0050)", () => {
  beforeAll(async () => {
    const identity = await admin!.query<{ database_name: string; is_superuser: boolean }>(
      "SELECT current_database() AS database_name, rolsuper AS is_superuser FROM pg_roles WHERE rolname = current_user");
    if (!identity.rows[0]?.database_name.startsWith("arden_test_") || !identity.rows[0]?.is_superuser) {
      throw new Error("Refusing removal fixtures outside a superuser connection to arden_test_*");
    }
    await admin!.query(`CREATE ROLE ${systemLogin} LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS PASSWORD '${password}'`);
    await admin!.query(`GRANT arden_system_auth TO ${systemLogin}`);
    await admin!.query(`GRANT CONNECT ON DATABASE ${identity.rows[0].database_name} TO ${systemLogin}`);
    systemPool = new Pool({ connectionString: loginUrl(systemLogin), max: 2 });
    store = new PgRootAccessStore(new SystemAuthDatabase(systemPool));
    await admin!.query(`INSERT INTO arden_system.administrator (id, email, full_name, password_hash, status, can_manage_system_admins)
      VALUES ($1, $2, 'Root Person', $3, 'ACTIVE', true)`,
    [rootId, `root-${suffix}@arden.test`, `scrypt$32768$8$1$${"0".repeat(32)}$${"1".repeat(128)}`]);
    await store.provision(rootId, null);
    const created = await repository!.createOrganization(rootId, rootAccountEmail(rootId), null,
      { name: `Removal QA ${suffix}`, departmentName: "Operations" }, "removal-org", { rootCreator: true });
    organizationId = created.organizationId;
    departmentId = created.departmentId!;
    rootMembership = (await store.provision(rootId, organizationId))!;
    for (const [key, target] of Object.entries(people)) target.membership = await join(target, key);
    await makeIamAdmin(people.iam, ["MEMBERS"]);
    await makeIamAdmin(people.otherAdmin, ["MEMBERS"]);
    await makeIamAdmin(people.iamNoMembers, ["DEPARTMENTS"]);
    const grant = await repository!.createReviewerGrant(rootId, organizationId, { reviewerMembershipId: people.member.membership,
      scope: "DEPARTMENT", departmentId, classifications: ["INTERNAL"], validUntil: null }, "removal-grant");
    if (!grant) throw new Error("Reviewer grant fixture failed");
  });

  afterAll(async () => {
    await systemPool?.end();
    if (!admin) return;
    const client = await admin.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL session_replication_role = replica");
      await client.query("SET LOCAL search_path TO arden, public");
      if (organizationId) {
        for (const table of ["audit_event", "reviewer_grant", "notification_outbox", "notification", "invitation"]) {
          await client.query(`DELETE FROM ${table} WHERE organization_id = $1`, [organizationId]);
        }
        for (const table of ["department_membership", "role_assignment", "private_workspace"]) {
          await client.query(`DELETE FROM ${table} WHERE membership_id IN (SELECT id FROM membership WHERE organization_id = $1)`, [organizationId]);
        }
        await client.query("DELETE FROM role_permission WHERE role_id IN (SELECT id FROM role WHERE organization_id = $1)", [organizationId]);
        for (const table of ["membership", "department", "role", "access_scope"]) {
          await client.query(`DELETE FROM ${table} WHERE organization_id = $1`, [organizationId]);
        }
        await client.query("DELETE FROM organization WHERE id = $1", [organizationId]);
      }
      await client.query("DELETE FROM account WHERE id = ANY($1::uuid[])", [[rootId, ...Object.values(people).map((item) => item.account)]]);
      await client.query("DELETE FROM arden_system.administrator WHERE id = $1", [rootId]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    const database = (await admin.query<{ name: string }>("SELECT current_database() AS name")).rows[0]!.name;
    await admin.query(`REVOKE CONNECT ON DATABASE ${database} FROM ${systemLogin}`).catch(() => undefined);
    await admin.query(`DROP ROLE IF EXISTS ${systemLogin}`).catch(() => undefined);
    await admin.end();
  });

  it("offers removal only where the rules allow it", async () => {
    const asIam = await repository!.getOrganizationAdministration(people.iam.account, organizationId);
    const removableByIam = Object.fromEntries(asIam!.members.map((member) => [member.id, member.canRemove]));
    expect(removableByIam).toMatchObject({ [people.member.membership]: true, [people.bystander.membership]: true,
      [people.otherAdmin.membership]: false, [people.iamNoMembers.membership]: false, [people.iam.membership]: false });
    expect(removableByIam).not.toHaveProperty(rootMembership);
    const asRoot = await repository!.getOrganizationAdministration(rootId, organizationId);
    expect(asRoot!.members.find((member) => member.id === people.otherAdmin.membership)?.canRemove).toBe(true);
    const withoutMembers = await repository!.getOrganizationAdministration(people.iamNoMembers.account, organizationId);
    expect(withoutMembers!.members.every((member) => !member.canRemove)).toBe(true);
  });

  it("refuses actors without authority and targets outside the rules", async () => {
    const remove = (actor: string, target: string) => repository!.removeMember(actor, organizationId, target, "Left", "deny");
    await expect(remove(people.bystander.account, people.member.membership)).resolves.toBe("NOT_FOUND");
    await expect(remove(people.iamNoMembers.account, people.member.membership)).resolves.toBe("NOT_FOUND");
    await expect(remove(people.iam.account, people.otherAdmin.membership)).resolves.toBe("NOT_ALLOWED");
    await expect(remove(people.iam.account, people.iam.membership)).resolves.toBe("NOT_ALLOWED");
    await expect(remove(people.iam.account, rootMembership)).resolves.toBe("NOT_FOUND");
    await expect(remove(rootId, rootMembership)).resolves.toBe("NOT_FOUND");
    await expect(remove(people.iam.account, randomUUID())).resolves.toBe("NOT_FOUND");
    await expect(repository!.removeMember(people.iam.account, organizationId, people.member.membership, "   ", "blank"))
      .rejects.toMatchObject({ code: "22023" });
    for (const target of Object.values(people)) expect((await membershipState(target.membership)).status).toBe("ACTIVE");
  });

  it("keeps LEFT behind the reviewed routine and final", async () => {
    await expect(asRuntime(people.iam.account, (client) => client.query(
      "UPDATE membership SET status = 'LEFT', left_at = now() WHERE id = $1", [people.otherAdmin.membership])))
      .rejects.toMatchObject({ code: "42501" });
    await expect(asRuntime(people.iam.account, (client) => client.query(
      "SELECT remove_organization_member($1, 'Left', 'direct')", [people.otherAdmin.membership])))
      .resolves.toMatchObject({ rows: [{ remove_organization_member: "NOT_ALLOWED" }] });
    const privileges = await admin!.query<{ definer: boolean; owner: string; runtime: boolean; everyone: boolean }>(`
      SELECT p.prosecdef AS definer, pg_get_userbyid(p.proowner) AS owner,
             has_function_privilege('arden_runtime', p.oid, 'EXECUTE') AS runtime,
             EXISTS (SELECT 1 FROM aclexplode(p.proacl) acl WHERE acl.grantee = 0) AS everyone
        FROM pg_proc p WHERE p.oid = 'arden.remove_organization_member(uuid, text, text)'::regprocedure`);
    expect(privileges.rows).toEqual([{ definer: true, owner: "postgres", runtime: true, everyone: false }]);
  });

  it("lets an IAM admin with Members remove an ordinary member and tells Root", async () => {
    const before = await membershipState(people.member.membership);
    expect(before).toMatchObject({ status: "ACTIVE", active_departments: 1, active_grants: 1 });
    expect(before.active_roles).toBeGreaterThan(0);

    await expect(repository!.removeMember(people.iam.account, organizationId, people.member.membership,
      "  Left the company  ", "remove-member")).resolves.toBe("REMOVED");

    expect(await membershipState(people.member.membership)).toEqual({ status: "LEFT", left: true, active_roles: 0,
      active_departments: 0, active_grants: 0 });
    const audit = await admin!.query<{ actor_id: string; details: Record<string, unknown> }>(`SELECT actor_id, details
      FROM arden.audit_event WHERE organization_id = $1 AND event_type = 'ORGANIZATION_MEMBER_REMOVED'`, [organizationId]);
    expect(audit.rows).toEqual([{ actor_id: people.iam.membership, details: expect.objectContaining({
      membershipId: people.member.membership, reason: "Left the company", removedByRoot: false,
      removedAdministrator: false, deactivatedReviewerGrants: 1, requestId: "remove-member" }) }]);
    expect(await notices("MEMBER_REMOVED")).toEqual([{ recipient_id: rootMembership, resource_id: people.member.membership,
      shared_by_name: people.iam.name, publication_title: people.member.name, request_reason: "Left the company" }]);
    expect(await notices("REVIEWER_GRANT_REVOKED", people.member.membership)).toEqual([]);

    // Access ends at the next request; the same account keeps its account row.
    await expect(repository!.getKnowledgeOptions(people.member.account, organizationId)).resolves.toBeNull();
    expect((await repository!.listMemberships(people.member.account)).map((item) => item.organizationId))
      .not.toContain(organizationId);
    const listed = await repository!.getOrganizationAdministration(rootId, organizationId);
    expect(listed!.members.map((member) => member.id)).not.toContain(people.member.membership);
    await expect(repository!.removeMember(people.iam.account, organizationId, people.member.membership, "Again", "again"))
      .resolves.toBe("NOT_FOUND");
    await expect(admin!.query("UPDATE arden.membership SET status = 'ACTIVE', left_at = NULL WHERE id = $1",
      [people.member.membership])).rejects.toMatchObject({ code: "23514" });
  });

  it("lets Root remove an IAM admin without notifying itself", async () => {
    const noticesBefore = (await notices("MEMBER_REMOVED")).length;
    await expect(repository!.removeMember(rootId, organizationId, people.otherAdmin.membership, "Contract ended",
      "remove-admin")).resolves.toBe("REMOVED");
    expect(await membershipState(people.otherAdmin.membership)).toMatchObject({ status: "LEFT", active_roles: 0 });
    expect((await store!.listIamAdmins(rootId, organizationId)).map((item) => item.membershipId))
      .not.toContain(people.otherAdmin.membership);
    expect(await notices("MEMBER_REMOVED")).toHaveLength(noticesBefore);
    const audit = await admin!.query<{ actor_id: string; details: Record<string, unknown> }>(`SELECT actor_id, details
      FROM arden.audit_event WHERE organization_id = $1 AND event_type = 'ORGANIZATION_MEMBER_REMOVED'
        AND details->>'requestId' = 'remove-admin'`, [organizationId]);
    expect(audit.rows).toEqual([{ actor_id: rootMembership, details: expect.objectContaining({ removedByRoot: true,
      removedAdministrator: true, reason: "Contract ended" }) }]);
  });

  it("gives a re-invited person a new membership with nothing carried over", async () => {
    const earlier = people.member.membership;
    const rejoined = await join(people.member, "rejoin");
    expect(rejoined).not.toBe(earlier);
    expect((await membershipState(earlier)).status).toBe("LEFT");
    expect(await membershipState(rejoined)).toMatchObject({ status: "ACTIVE", active_departments: 1, active_grants: 0 });
    const memberships = await repository!.listMemberships(people.member.account);
    expect(memberships.filter((item) => item.organizationId === organizationId)).toHaveLength(1);
    await expect(repository!.getKnowledgeOptions(people.member.account, organizationId)).resolves.not.toBeNull();
    const listed = await repository!.getOrganizationAdministration(rootId, organizationId);
    expect(listed!.members.filter((member) => member.email === people.member.email).map((member) => member.id))
      .toEqual([rejoined]);
    // Still one current membership per account and organization.
    await expect(admin!.query("INSERT INTO arden.membership (organization_id, account_id) VALUES ($1, $2)",
      [organizationId, people.member.account])).rejects.toMatchObject({ code: "23505" });
    people.member.membership = rejoined;
  });

  it("lets Root remove the last organization admin and records one outcome for concurrent requests", async () => {
    await expect(repository!.removeMember(rootId, organizationId, people.iamNoMembers.membership,
      "Handover complete", "remove-department-admin")).resolves.toBe("REMOVED");
    expect((await store!.listIamAdmins(rootId, organizationId)).map((item) => item.membershipId))
      .toEqual([people.iam.membership]);

    const results = await Promise.all(["first", "second"].map((requestId) =>
      repository!.removeMember(rootId, organizationId, people.iam.membership, "Handover complete", requestId)));
    expect(results.sort()).toEqual(["NOT_FOUND", "REMOVED"]);
    await expect(store!.listIamAdmins(rootId, organizationId)).resolves.toEqual([]);
    expect(await membershipState(people.iam.membership)).toMatchObject({ status: "LEFT", active_roles: 0 });
    await expect(repository!.getOrganizationAdministration(rootId, organizationId)).resolves.not.toBeNull();
    const events = await admin!.query(`SELECT id FROM arden.audit_event
      WHERE organization_id = $1 AND event_type = 'ORGANIZATION_MEMBER_REMOVED' AND details->>'membershipId' = $2`,
    [organizationId, people.iam.membership]);
    expect(events.rows).toHaveLength(1);
  });
});
