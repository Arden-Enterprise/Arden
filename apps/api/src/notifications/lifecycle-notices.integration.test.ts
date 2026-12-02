import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { OrganizationLifecycleEmail, OrganizationLifecycleMailer } from "../email/organization-lifecycle-email.js";
import { ArdenRepository } from "../db/repository.js";
import { PgOrganizationDeletionStore } from "../root/organization-deletion.js";
import { PgRootAccessStore, rootAccountEmail } from "../root/store.js";
import { SystemAuthDatabase } from "../system-auth/database.js";
import { OrganizationLifecycleNoticeWorker } from "./lifecycle-notices.js";

/**
 * ADR 0044 slice 2 with real PostgreSQL roles (migration 0113): lifecycle notices are enqueued with the transition,
 * reach only active ordinary members, are delivered by email while the organization is locked, stay out of Realtime
 * and the inbox, and cancellation supersedes or announces them truthfully.
 */
const databaseUrl = process.env.ARDEN_TEST_DATABASE_URL;
const admin = databaseUrl ? new Pool({ connectionString: databaseUrl, max: 6, options: "-c search_path=arden,public" }) : null;
const repository = admin ? new ArdenRepository(admin) : null;
const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
const systemLogin = `arden_test_orgnotice_${suffix}`;
const password = randomUUID();
const rootId = randomUUID();
let root = { adminId: rootId, sessionId: "" };
let systemPool: Pool | null = null;
let rootStore: PgRootAccessStore | null = null;
let deletion: PgOrganizationDeletionStore | null = null;
const organizations: string[] = [];
const accounts: string[] = [rootId];

class RecordingMailer implements OrganizationLifecycleMailer {
  sent: OrganizationLifecycleEmail[] = [];
  /** Recipients whose next send fails at the transport. */
  readonly failOnce = new Set<string>();
  async sendOrganizationLifecycleNotice(message: OrganizationLifecycleEmail) {
    if (this.failOnce.delete(message.to)) {
      throw Object.assign(new Error(`421 try later for ${message.to}`), { responseCode: 421 });
    }
    this.sent.push(message);
  }
  /** Envelopes of other test organizations may share the queue; assertions look at one organization only. */
  to(organizationName: string) {
    return this.sent.filter((message) => message.organizationName === organizationName);
  }
}

const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };

function quoteIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

function key(): string {
  return `key-${randomUUID()}`;
}

async function addMember(organization: string, departmentId: string, name: string, status = "ACTIVE") {
  const account = randomUUID();
  const membership = randomUUID();
  accounts.push(account);
  await admin!.query("INSERT INTO arden.account (id, email, full_name) VALUES ($1, $2, $3)",
    [account, `${name.toLowerCase().replaceAll(" ", ".")}.${suffix}@example.test`, name]);
  await admin!.query("INSERT INTO arden.membership (id, organization_id, account_id, status) VALUES ($1, $2, $3, $4)",
    [membership, organization, account, status]);
  await admin!.query("INSERT INTO arden.department_membership (membership_id, department_id, is_primary) VALUES ($1, $2, true)",
    [membership, departmentId]);
  return { account, membership, email: `${name.toLowerCase().replaceAll(" ", ".")}.${suffix}@example.test` };
}

async function createOrganization(name: string) {
  const created = await repository!.createOrganization(rootId, rootAccountEmail(rootId), null,
    { name, departmentName: "Operations" }, `create-${name}`, { rootCreator: true });
  organizations.push(created.organizationId);
  await rootStore!.provision(rootId, created.organizationId);
  return { id: created.organizationId, departmentId: created.departmentId!, name };
}

async function schedule(organization: { id: string; name: string }) {
  const revision = (await deletion!.state(rootId, organization.id)).revision;
  return deletion!.schedule(root, organization.id, { confirmationName: organization.name, reason: "Retired",
    expectedRevision: revision, idempotencyKey: key() }, `schedule-${suffix}`);
}

async function outbox(organization: string) {
  return (await admin!.query<{ event_type: string; email: string; status: string; last_error_code: string | null }>(
    `SELECT n.event_type, a.email, o.status, o.last_error_code
       FROM arden.notification n JOIN arden.notification_outbox o ON o.notification_id = n.id
       JOIN arden.membership m ON m.id = n.recipient_id JOIN arden.account a ON a.id = m.account_id
      WHERE n.organization_id = $1 AND n.event_type LIKE 'ORGANIZATION_DELETION_%'
      ORDER BY n.event_type, a.email`, [organization])).rows;
}

function worker(mailer: OrganizationLifecycleMailer) {
  return new OrganizationLifecycleNoticeWorker(randomUUID(), admin!, mailer, "https://arden.example.test/", quiet);
}

/** The worker sends one notice per poll; drain everything currently due. */
async function drain(mailer: OrganizationLifecycleMailer): Promise<number> {
  const running = worker(mailer);
  let polls = 0;
  while (await running.runOnce()) {
    polls += 1;
    if (polls > 100) throw new Error("Lifecycle notice queue did not drain");
  }
  return polls;
}

describe.skipIf(!databaseUrl)("Organization lifecycle notices with real PostgreSQL roles (ADR 0044 slice 2)", () => {
  beforeAll(async () => {
    const identity = await admin!.query<{ database_name: string; is_superuser: boolean }>(
      "SELECT current_database() AS database_name, rolsuper AS is_superuser FROM pg_roles WHERE rolname = current_user");
    if (!identity.rows[0]?.database_name.startsWith("arden_test_") || !identity.rows[0]?.is_superuser) {
      throw new Error("Refusing notice fixtures outside a superuser connection to arden_test_*");
    }
    await admin!.query(`CREATE ROLE ${systemLogin} LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS PASSWORD '${password}'`);
    await admin!.query(`GRANT arden_system_auth TO ${systemLogin}`);
    await admin!.query(`GRANT CONNECT ON DATABASE ${quoteIdentifier(identity.rows[0].database_name)} TO ${systemLogin}`);
    const url = new URL(databaseUrl!);
    url.username = systemLogin;
    url.password = password;
    systemPool = new Pool({ connectionString: url.href, max: 4 });
    const systemDatabase = new SystemAuthDatabase(systemPool);
    rootStore = new PgRootAccessStore(systemDatabase);
    deletion = new PgOrganizationDeletionStore(systemDatabase);
    await admin!.query(`INSERT INTO arden_system.administrator (id, email, full_name, password_hash, status, can_manage_system_admins)
      VALUES ($1, $2, 'Root Person', $3, 'ACTIVE', true)`,
    [rootId, `root-${suffix}@arden.test`, `scrypt$32768$8$1$${"0".repeat(32)}$${"1".repeat(128)}`]);
    await rootStore.provision(rootId, null);
    const session = await admin!.query<{ id: string }>(`INSERT INTO arden_system.admin_session (admin_id, expires_at)
      VALUES ($1, now() + interval '1 hour') RETURNING id`, [rootId]);
    root = { adminId: rootId, sessionId: session.rows[0]!.id };
  });

  afterAll(async () => {
    await systemPool?.end();
    if (!admin) return;
    const client = await admin.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL session_replication_role = replica");
      await client.query("SET LOCAL search_path TO arden, public");
      for (const organization of organizations) {
        for (const table of ["notification_outbox", "notification", "audit_event", "invitation", "reviewer_grant",
          "knowledge_base"]) {
          await client.query(`DELETE FROM ${table} WHERE organization_id = $1`, [organization]);
        }
        for (const table of ["department_membership", "role_assignment"]) {
          await client.query(`DELETE FROM ${table} WHERE membership_id IN (SELECT id FROM membership WHERE organization_id = $1)`, [organization]);
        }
        await client.query("DELETE FROM role_permission WHERE role_id IN (SELECT id FROM role WHERE organization_id = $1)", [organization]);
        await client.query("DELETE FROM private_workspace WHERE membership_id IN (SELECT id FROM membership WHERE organization_id = $1)", [organization]);
        for (const table of ["membership", "department", "role", "access_scope"]) {
          await client.query(`DELETE FROM ${table} WHERE organization_id = $1`, [organization]);
        }
        await client.query("DELETE FROM organization WHERE id = $1", [organization]);
      }
      await client.query("DELETE FROM arden_system.administration_event WHERE actor_id = $1", [rootId]);
      await client.query("DELETE FROM arden_system.admin_session WHERE admin_id = $1", [rootId]);
      await client.query("DELETE FROM account WHERE id = ANY($1::uuid[])", [accounts]);
      await client.query("DELETE FROM arden_system.administrator WHERE id = $1", [rootId]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    const database = (await admin.query<{ name: string }>("SELECT current_database() AS name")).rows[0]!.name;
    await admin.query(`REVOKE CONNECT ON DATABASE ${quoteIdentifier(database)} FROM ${systemLogin}`).catch(() => undefined);
    await admin.query(`DROP ROLE IF EXISTS ${systemLogin}`).catch(() => undefined);
    await admin.end();
  });

  it("emails active ordinary members while the organization is locked, and cancellation announces it (AC9)", async () => {
    const organization = await createOrganization(`Notice QA ${suffix}`);
    const ada = await addMember(organization.id, organization.departmentId, "Ada Member");
    const ivy = await addMember(organization.id, organization.departmentId, "Ivy Admin");
    await rootStore!.setIamAdminPermissions(rootId, organization.id, ivy.membership, ["MEMBERS"], "notice-iam");
    const left = await addMember(organization.id, organization.departmentId, "Left Member", "SUSPENDED");
    await admin!.query(`INSERT INTO arden.invitation (organization_id, invited_by_id, email, token_hash, status, expires_at)
      VALUES ($1, $2, 'invitee@example.test', $3, 'PENDING', now() + interval '3 days')`,
    [organization.id, ivy.membership, randomUUID().replaceAll("-", "").padEnd(64, "0")]);

    const scheduled = await schedule(organization);
    // One envelope per active ordinary member, IAM admins included; not the hidden Root, a disabled member or an invitee.
    expect(await outbox(organization.id)).toEqual([
      { event_type: "ORGANIZATION_DELETION_SCHEDULED", email: ada.email, status: "PENDING", last_error_code: null },
      { event_type: "ORGANIZATION_DELETION_SCHEDULED", email: ivy.email, status: "PENDING", last_error_code: null },
    ]);
    expect((await outbox(organization.id)).map((row) => row.email)).not.toContain(left.email);

    // The first send fails at the transport: the envelope is retried later, with a bounded code and no address.
    const mailer = new RecordingMailer();
    mailer.failOnce.add(ivy.email);
    expect(await drain(mailer)).toBeGreaterThanOrEqual(2);
    const afterFailure = await outbox(organization.id);
    expect(afterFailure.find((row) => row.email === ivy.email)).toMatchObject({ status: "PENDING", last_error_code: "SMTP_421" });
    expect(JSON.stringify(afterFailure)).not.toContain("try later");
    expect(mailer.to(organization.name)).toEqual([{ kind: "SCHEDULED", to: ada.email, recipientName: "Ada Member",
      organizationName: organization.name, deleteAfter: scheduled.deleteAfter, signInUrl: "https://arden.example.test/" }]);

    const summary = (await deletion!.state(rootId, organization.id)).notices;
    expect(summary).toEqual({ queued: 1, accepted: 1, failed: 0 });

    // Cancellation supersedes the unsent envelope and tells only the member who was told about scheduling.
    await deletion!.cancel(root, organization.id, scheduled.operationId, `cancel-${suffix}`);
    const sentTo = ada.email;
    const afterCancel = await outbox(organization.id);
    expect(afterCancel.filter((row) => row.event_type === "ORGANIZATION_DELETION_SCHEDULED"
      && row.status === "FAILED").map((row) => row.last_error_code)).toEqual(["NOTICE_SUPERSEDED"]);
    expect(afterCancel.filter((row) => row.event_type === "ORGANIZATION_DELETION_CANCELLED"))
      .toEqual([{ event_type: "ORGANIZATION_DELETION_CANCELLED", email: sentTo, status: "PENDING", last_error_code: null }]);
    // The reopened organization's inbox does not list lifecycle envelopes; they are email only.
    const inbox = await repository!.notifications.list(ada.account, organization.id,
      { cursor: null, unreadOnly: false, limit: 20, visibleReviewIds: [] });
    expect(inbox).toMatchObject({ items: [], unreadCount: 0 });
    await drain(mailer);
    expect(mailer.to(organization.name).at(-1)).toMatchObject({ kind: "CANCELLED", to: sentTo });
    expect((await outbox(organization.id)).filter((row) => row.status === "SENT")).toHaveLength(2);
  });

  it("closes an envelope that no longer applies instead of sending it, and dedupes per operation (AC9)", async () => {
    const organization = await createOrganization(`Stale QA ${suffix}`);
    const bea = await addMember(organization.id, organization.departmentId, "Bea Member");
    const scheduled = await schedule(organization);
    // The member was suspended before the worker ran.
    await admin!.query("UPDATE arden.membership SET status = 'SUSPENDED' WHERE id = $1", [bea.membership]);
    const mailer = new RecordingMailer();
    await drain(mailer);
    expect(mailer.to(organization.name)).toEqual([]);
    expect(await outbox(organization.id)).toEqual([{ event_type: "ORGANIZATION_DELETION_SCHEDULED", email: bea.email,
      status: "FAILED", last_error_code: "NOTICE_STALE" }]);
    // Replaying the request creates no second operation and no second envelope.
    const replay = await deletion!.schedule(root, organization.id, { confirmationName: organization.name, reason: "Retired",
      expectedRevision: "ignored", idempotencyKey: key() }, "replay").catch((error: { code?: string }) => error.code);
    expect(replay).toBe("DELETION_CONFLICT");
    expect(await outbox(organization.id)).toHaveLength(1);
    expect((await deletion!.state(rootId, organization.id)).notices).toEqual({ queued: 0, accepted: 0, failed: 1 });
    expect(scheduled.status).toBe("PENDING_DELETION");
  });

  it("lets the notification worker reach lifecycle envelopes only through the reviewed routines", async () => {
    const organization = await createOrganization(`Gate QA ${suffix}`);
    await addMember(organization.id, organization.departmentId, "Cy Member");
    await schedule(organization);
    const client = await admin!.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL ROLE arden_notification_worker");
      // The ordinary outbox gate still hides every row of a locked organization from the worker role.
      const direct = await client.query("SELECT id FROM arden.notification_outbox WHERE organization_id = $1", [organization.id]);
      expect(direct.rowCount).toBe(0);
      await expect(client.query("SELECT * FROM arden_system.organization_deletion_notice_summary($1, $2)",
        [rootId, organization.id])).rejects.toMatchObject({ code: "42501" });
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    const runtime = await admin!.connect();
    try {
      await runtime.query("BEGIN");
      await runtime.query("SET LOCAL ROLE arden_runtime");
      await expect(runtime.query("SELECT * FROM arden.claim_organization_lifecycle_notices($1, 60, 5)", [randomUUID()]))
        .rejects.toMatchObject({ code: "42501" });
    } finally {
      await runtime.query("ROLLBACK");
      runtime.release();
    }
  });
});
