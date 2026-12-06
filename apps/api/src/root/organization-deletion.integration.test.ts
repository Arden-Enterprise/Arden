import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ArdenRepository } from "../db/repository.js";
import { IndexOrganizationUnavailableError } from "../indexing/contracts.js";
import { PgIndexGenerationStore } from "../indexing/store.js";
import { SystemAuthDatabase } from "../system-auth/database.js";
import { PgOrganizationDeletionStore } from "./organization-deletion.js";
import { LocalPrivateContentStorage } from "../private-notes/content-storage.js";
import { OrganizationDeletionLedger } from "./organization-deletion-ledger.js";
import { OrganizationPurgeWorker, PgOrganizationPurgeStore } from "./organization-purge-worker.js";
import { reconcileOrganizationDeletionRestore } from "./reconcile-organization-deletion.js";
import { PgRootAccessStore, rootAccountEmail } from "./store.js";

/**
 * ADR 0044 / F02-DEL slice 1 with real PostgreSQL roles (migration 0111): Root-only lifecycle routines, exact
 * confirmation and revision binding, idempotent scheduling, access closed through the restrictive membership gate,
 * paused index activation, private-trash retention and notice delivery, and cancellation bounded by the deadline.
 */
const databaseUrl = process.env.ARDEN_TEST_DATABASE_URL;
const admin = databaseUrl ? new Pool({ connectionString: databaseUrl, max: 6, options: "-c search_path=arden,public" }) : null;
const repository = admin ? new ArdenRepository(admin) : null;
const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
const systemLogin = `arden_test_orgdel_${suffix}`;
const password = randomUUID();
const rootId = randomUUID();
let root = { adminId: rootId, sessionId: "" };
const author = { account: randomUUID(), membership: randomUUID() };
const iamAdmin = { account: randomUUID(), membership: randomUUID() };
let systemPool: Pool | null = null;
let rootStore: PgRootAccessStore | null = null;
let deletion: PgOrganizationDeletionStore | null = null;
const organizations: string[] = [];
let organizationId = "";
let organizationName = "";
let departmentId = "";

function loginUrl(user: string): string {
  const url = new URL(databaseUrl!);
  url.username = user;
  url.password = password;
  return url.href;
}

function quoteIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

function key(): string {
  return `key-${randomUUID()}`;
}

async function asRole<T>(role: string, actor: string, organization: string,
  work: (client: PoolClient) => Promise<T>, settings: Record<string, string> = {}): Promise<T> {
  const client = await admin!.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL ROLE ${role}`);
    await client.query("SET LOCAL search_path TO arden, public");
    await client.query("SELECT set_config('arden.actor_id', $1, true), set_config('arden.organization_id', $2, true)",
      [actor, organization]);
    for (const [name, value] of Object.entries(settings)) {
      await client.query("SELECT set_config($1, $2, true)", [name, value]);
    }
    return await work(client);
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
    client.release();
  }
}

/** Superuser fixture write with triggers off: moves a pending deletion's whole journal back in time. */
async function shiftDeletionIntoPast(organization: string, hours: number) {
  const client = await admin!.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(`UPDATE arden.organization SET deletion_requested_at = deletion_requested_at - make_interval(hours => $2),
      delete_after = delete_after - make_interval(hours => $2) WHERE id = $1`, [organization, hours]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/** Superuser fixture write with triggers off: puts a pending deletion's deadline `seconds` from now. */
async function moveDeadlineTo(organization: string, seconds: number) {
  const client = await admin!.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(`UPDATE arden.organization o
        SET deletion_requested_at = deadline.at - interval '720 hours', delete_after = deadline.at
       FROM (SELECT clock_timestamp() + make_interval(secs => $2) AS at) deadline
      WHERE o.id = $1`, [organization, seconds]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function createOrganization(name: string): Promise<{ id: string; departmentId: string }> {
  const created = await repository!.createOrganization(rootId, rootAccountEmail(rootId), null,
    { name, departmentName: "Operations" }, `create-${name}`, { rootCreator: true });
  organizations.push(created.organizationId);
  await rootStore!.provision(rootId, created.organizationId);
  return { id: created.organizationId, departmentId: created.departmentId! };
}

async function revision(organization: string): Promise<string> {
  return (await deletion!.state(rootId, organization)).revision;
}

async function scheduleDeletion(organization: string, name: string, idempotencyKey = key()) {
  return deletion!.schedule(root, organization, { confirmationName: name, reason: "Retired client workspace",
    expectedRevision: await revision(organization), idempotencyKey }, `schedule-${idempotencyKey}`);
}

async function submitAsAuthor(title: string) {
  const draft = await repository!.createNewKnowledgeDraft(author.account, organizationId, { actorMembershipId: author.membership,
    title, classification: "INTERNAL", idempotencyKey: randomUUID(), content: { sourceUri: `arden-private-object://${title}`,
      mimeType: "text/plain", contentHash: "a".repeat(64) }, requestId: "orgdel-create" });
  if (draft.kind !== "created") throw new Error(`Draft fixture failed: ${draft.kind}`);
  const saved = await repository!.updateKnowledgeDraft(author.account, organizationId, draft.draft.id, 1, {
    management: { type: "Guide", version: "1.0", expirationDate: null, changeNote: "" },
    targetReaders: { mode: "SELECTED_MEMBERS", memberIds: [author.membership, iamAdmin.membership] },
  }, null, "orgdel-save");
  if (saved.kind !== "updated") throw new Error(`Save fixture failed: ${saved.kind}`);
  const submitted = await repository!.submitKnowledgeDraft(author.account, organizationId, draft.draft.id,
    saved.draft.currentVersion, randomUUID(), "orgdel-submit");
  if (submitted.kind !== "submitted") throw new Error(`Submit fixture failed: ${submitted.kind}`);
  return submitted.submission;
}

function manifestFor(job: NonNullable<Awaited<ReturnType<PgIndexGenerationStore["claim"]>>>) {
  return { contractVersion: 1 as const, usageContractVersion: 1 as const, usageEvents: [],
    jobId: job.jobId, generationId: job.generationId, snapshotVersionId: job.snapshotVersionId,
    snapshotContentHash: job.snapshotContentHash, compilerVersion: "semantic-markdown-v1",
    chunkingVersion: "langchain-section-token-v1", embeddingModel: "text-embedding-3-small", embeddingDimensions: 1536,
    markdownContentHash: "d".repeat(64), chunksDigest: "e".repeat(64), chunks: [{ chunkId: "f".repeat(64), ordinal: 0,
      contentHash: "1".repeat(64), startOffset: 0, endOffset: 10, sourceBlockIds: ["body"], parentSectionBlockId: null }] };
}

describe.skipIf(!databaseUrl)("Organization deletion slice 1 with real PostgreSQL roles (ADR 0044)", () => {
  beforeAll(async () => {
    const identity = await admin!.query<{ database_name: string; is_superuser: boolean }>(
      "SELECT current_database() AS database_name, rolsuper AS is_superuser FROM pg_roles WHERE rolname = current_user");
    if (!identity.rows[0]?.database_name.startsWith("arden_test_") || !identity.rows[0]?.is_superuser) {
      throw new Error("Refusing deletion fixtures outside a superuser connection to arden_test_*");
    }
    await admin!.query(`CREATE ROLE ${systemLogin} LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS PASSWORD '${password}'`);
    await admin!.query(`GRANT arden_system_auth TO ${systemLogin}`);
    await admin!.query(`GRANT CONNECT ON DATABASE ${quoteIdentifier(identity.rows[0].database_name)} TO ${systemLogin}`);
    systemPool = new Pool({ connectionString: loginUrl(systemLogin), max: 4 });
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

    organizationName = `Deletion QA ${suffix}`;
    const created = await createOrganization(organizationName);
    organizationId = created.id;
    departmentId = created.departmentId;
    for (const [person, name] of [[author, "Author"], [iamAdmin, "Ivy Admin"]] as const) {
      await admin!.query("INSERT INTO arden.account (id, email, full_name) VALUES ($1, $2, $3)",
        [person.account, `${person.account}@example.test`, name]);
      await admin!.query("INSERT INTO arden.membership (id, organization_id, account_id) VALUES ($1, $2, $3)",
        [person.membership, organizationId, person.account]);
      await admin!.query("INSERT INTO arden.department_membership (membership_id, department_id, is_primary) VALUES ($1, $2, true)",
        [person.membership, departmentId]);
    }
    await rootStore.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership,
      ["MEMBERS", "DEPARTMENTS", "REVIEWER_GRANTS", "DOCUMENT_GOVERNANCE", "SHARING"], "orgdel-iam");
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
        await client.query("DELETE FROM review_decision WHERE review_submission_id IN (SELECT id FROM review_submission WHERE organization_id = $1)", [organization]);
        await client.query("DELETE FROM working_version WHERE document_id IN (SELECT id FROM company_document WHERE organization_id = $1)", [organization]);
        await client.query("DELETE FROM published_version WHERE document_id IN (SELECT id FROM company_document WHERE organization_id = $1)", [organization]);
        for (const table of ["current_publication", "index_generation", "review_submission", "company_document", "policy_reader",
          "reader_policy", "knowledge_base", "audit_event", "reviewer_grant", "notification_outbox", "notification",
          "inspection", "invitation"]) {
          await client.query(`DELETE FROM ${table} WHERE organization_id = $1`, [organization]);
        }
        await client.query(`DELETE FROM private_document WHERE workspace_id IN (SELECT w.id FROM private_workspace w
          JOIN membership m ON m.id = w.membership_id WHERE m.organization_id = $1)`, [organization]);
        for (const table of ["department_membership", "role_assignment"]) {
          await client.query(`DELETE FROM ${table} WHERE membership_id IN (SELECT id FROM membership WHERE organization_id = $1)`, [organization]);
        }
        await client.query("DELETE FROM role_permission WHERE role_id IN (SELECT id FROM role WHERE organization_id = $1)", [organization]);
        await client.query(`DELETE FROM private_version WHERE document_id IN (
          SELECT d.id FROM private_document d JOIN private_workspace w ON w.id=d.workspace_id
          JOIN membership m ON m.id=w.membership_id WHERE m.organization_id=$1)`, [organization]);
        await client.query("DELETE FROM private_workspace WHERE membership_id IN (SELECT id FROM membership WHERE organization_id = $1)", [organization]);
        for (const table of ["membership", "department", "role", "access_scope"]) {
          await client.query(`DELETE FROM ${table} WHERE organization_id = $1`, [organization]);
        }
        await client.query("DELETE FROM organization WHERE id = $1", [organization]);
      }
      await client.query("DELETE FROM arden_system.administration_event WHERE actor_id = $1", [rootId]);
      await client.query("DELETE FROM arden_system.admin_session WHERE admin_id = $1", [rootId]);
      await client.query("DELETE FROM account WHERE id = ANY($1::uuid[])", [[rootId, author.account, iamAdmin.account]]);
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

  it("lets only Root run the lifecycle routines; members and full IAM admins cannot (AC1)", async () => {
    for (const routine of ["preview_organization_deletion($1, $2)", "organization_deletion_state($1, $2)"]) {
      await expect(asRole("arden_runtime", iamAdmin.account, organizationId, (client) =>
        client.query(`SELECT * FROM arden_system.${routine}`, [rootId, organizationId])))
        .rejects.toMatchObject({ code: "42501" });
    }
    await expect(asRole("arden_runtime", iamAdmin.account, organizationId, (client) => client.query(
      "SELECT * FROM arden_system.schedule_organization_deletion($1, $2, $3, 'r', 'x', $4, 'r')",
      [rootId, organizationId, organizationName, key()]))).rejects.toMatchObject({ code: "42501" });
    // An administrator id that is not the active Root is refused inside the routine.
    await expect(deletion!.preview(randomUUID(), organizationId, "orgdel-preview"))
      .rejects.toMatchObject({ code: "ROOT_UNAVAILABLE" });
    // The runtime cannot move an organization into or out of deletion directly.
    const direct = await asRole("arden_runtime", iamAdmin.account, organizationId, (client) => client.query(
      "UPDATE arden.organization SET status = 'ARCHIVED' WHERE id = $1", [organizationId]));
    expect(direct.rowCount).toBe(0);
  });

  it("previews aggregate impact without content and binds scheduling to the exact name and revision (AC2, AC3)", async () => {
    await admin!.query(`INSERT INTO arden.invitation (organization_id, invited_by_id, email, token_hash, status, expires_at)
      VALUES ($1, $2, 'invitee@example.test', $3, 'PENDING', now() + interval '3 days')`,
    [organizationId, iamAdmin.membership, "c".repeat(64)]);
    const preview = await deletion!.preview(rootId, organizationId, "orgdel-preview");
    expect(preview.organization).toEqual({ id: organizationId, name: organizationName, status: "ACTIVE" });
    expect(preview.impact).toMatchObject({ memberCount: 2, departmentCount: 1, pendingInvitationCount: 1 });
    expect(Object.keys(preview.impact).every((name) => name.endsWith("Count"))).toBe(true);

    const current = preview.revision;
    const attempt = (input: { confirmationName?: string; reason?: string; expectedRevision?: string }) =>
      deletion!.schedule(root, organizationId, { confirmationName: organizationName, reason: "Retired",
        expectedRevision: current, idempotencyKey: key(), ...input }, "orgdel-refused");
    await expect(attempt({ confirmationName: organizationName.toLowerCase() })).rejects.toMatchObject({ code: "INVALID_CONFIRMATION" });
    await expect(attempt({ reason: "   " })).rejects.toMatchObject({ code: "INVALID_CONFIRMATION" });
    await expect(attempt({ reason: "x".repeat(501) })).rejects.toMatchObject({ code: "INVALID_CONFIRMATION" });
    await expect(attempt({ expectedRevision: "2000-01-01T00:00:00.000000Z" })).rejects.toMatchObject({ code: "STALE_REVISION" });
    await expect(deletion!.schedule(root, organizationId, { confirmationName: organizationName, reason: "Retired",
      expectedRevision: current, idempotencyKey: "short" }, "orgdel-key")).rejects.toMatchObject({ code: "INVALID_CONFIRMATION" });
    expect((await deletion!.state(rootId, organizationId)).organization.status).toBe("ACTIVE");
    expect((await admin!.query("SELECT 1 FROM arden.invitation WHERE organization_id = $1 AND status = 'PENDING'",
      [organizationId])).rowCount).toBe(1);
  });

  // One scenario: each step depends on the pending deletion the previous step created, so it runs as a unit and
  // passes when selected by name.
  it("runs a pending deletion from scheduling to cancellation: paused work, closed access, restored state (AC5-AC7)",
    async () => {
    await admin!.query(`INSERT INTO arden.invitation (organization_id, invited_by_id, email, token_hash, status, expires_at)
      VALUES ($1, $2, 'scenario-invitee@example.test', $3, 'PENDING', now() + interval '3 days')`,
    [organizationId, iamAdmin.membership, "d".repeat(64)]);
    const invitationStatus = async () => (await admin!.query<{ status: string }>(
      "SELECT status FROM arden.invitation WHERE organization_id = $1 AND token_hash = $2",
      [organizationId, "d".repeat(64)])).rows[0]?.status;

    // Index activation pauses for a job that was running when deletion was scheduled (AC6).
    const submission = await submitAsAuthor("Running when locked");
    const decided = await repository!.decideReview(rootId, organizationId, submission.id, "APPROVE",
      submission.snapshotVersionId, submission.contentHash, null, randomUUID(), "orgdel-approve");
    expect(decided.kind).toBe("decided");
    const indexing = new PgIndexGenerationStore(admin!);
    const worker = randomUUID();
    const job = await indexing.claim(worker, 90);
    expect(job?.submissionId).toBe(submission.id);

    const idempotencyKey = key();
    const scheduled = await scheduleDeletion(organizationId, organizationName, idempotencyKey);
    expect(scheduled).toMatchObject({ status: "PENDING_DELETION", replayed: false });
    expect(scheduled.deleteAfter.valueOf() - scheduled.requestedAt.valueOf()).toBe(720 * 3600 * 1000);

    await expect(indexing.complete(job!, worker, manifestFor(job!))).rejects.toBeInstanceOf(IndexOrganizationUnavailableError);
    await expect(indexing.fail(job!, worker, "ORGANIZATION_UNAVAILABLE", true)).resolves.toBe("PENDING");
    const generation = (await admin!.query<{ attempt_count: number; status: string }>(
      "SELECT attempt_count, status FROM arden.index_generation WHERE job_id = $1", [job!.jobId])).rows[0];
    expect(generation).toEqual({ attempt_count: 0, status: "PENDING" });
    await admin!.query("UPDATE arden.index_generation SET available_at = now() WHERE job_id = $1", [job!.jobId]);
    await expect(indexing.claim(randomUUID(), 90)).resolves.toBeNull();
    expect((await admin!.query("SELECT 1 FROM arden.published_version pv JOIN arden.company_document c ON c.id = pv.document_id WHERE c.organization_id = $1",
      [organizationId])).rowCount).toBe(0);

    // The replay returns the original operation; nothing new is created.
    const replay = await deletion!.schedule(root, organizationId, { confirmationName: organizationName, reason: "Retired",
      expectedRevision: "ignored-on-replay", idempotencyKey }, "orgdel-replay");
    expect(replay).toMatchObject({ operationId: scheduled.operationId, status: "PENDING_DELETION", replayed: true });
    await expect(scheduleDeletion(organizationId, organizationName)).rejects.toMatchObject({ code: "DELETION_CONFLICT" });
    expect(await invitationStatus()).toBe("REVOKED");

    // Member, IAM admin and Root content access is closed while deletion is pending (AC5).
    const memberships = await repository!.listMemberships(author.account);
    expect(memberships.map((item) => item.organizationId)).not.toContain(organizationId);
    await expect(repository!.listKnowledgeDrafts(author.account, organizationId)).resolves.toBeNull();
    await expect(repository!.getOrganizationAdministration(iamAdmin.account, organizationId)).resolves.toBeNull();
    await expect(rootStore!.provision(rootId, organizationId)).rejects.toMatchObject({ code: "ORGANIZATION_UNAVAILABLE" });
    const visible = await asRole("arden_runtime", author.account, organizationId, (client) => client.query(
      "SELECT id FROM arden.membership WHERE organization_id = $1", [organizationId]));
    expect(visible.rowCount).toBe(0);
    // The organization row itself is frozen while pending, even for trusted writers.
    await expect(admin!.query("UPDATE arden.organization SET name = 'Renamed' WHERE id = $1", [organizationId]))
      .rejects.toMatchObject({ code: "55000" });
    await expect(admin!.query("UPDATE arden.organization SET delete_after = delete_after + interval '1 hour', deletion_requested_at = deletion_requested_at + interval '1 hour' WHERE id = $1",
      [organizationId])).rejects.toMatchObject({ code: "55000" });
    await expect(admin!.query("UPDATE arden.organization SET status = 'PURGING' WHERE id = $1", [organizationId]))
      .rejects.toMatchObject({ code: "55000" });

    // Notice delivery and private-trash retention pause without losing their timestamps (AC6).
    expect((await admin!.query("SELECT 1 FROM arden.notification_outbox WHERE organization_id = $1",
      [organizationId])).rowCount).toBeGreaterThan(0);
    const outbox = await asRole("arden_notification_worker", "", "", (client) => client.query(
      "SELECT id FROM arden.notification_outbox WHERE organization_id = $1", [organizationId]));
    expect(outbox.rowCount).toBe(0);

    const workspace = (await admin!.query<{ id: string }>(
      "INSERT INTO arden.private_workspace (membership_id, name) VALUES ($1, 'Mine') RETURNING id", [author.membership])).rows[0]!.id;
    await admin!.query(`INSERT INTO arden.private_document (workspace_id, title, status, trashed_at, trash_batch_id)
      VALUES ($1, 'Old trash', 'ACTIVE', now() - interval '45 days', gen_random_uuid())`, [workspace]);
    const retention = await asRole("arden_runtime", "", "", (client) => client.query(
      "SELECT id FROM arden.private_document WHERE workspace_id = $1", [workspace]),
    { "arden.private_trash_retention": "true" });
    expect(retention.rowCount).toBe(0);

    // Cancellation before the deadline restores the saved state and keeps revoked invitations revoked (AC7).
    const state = await deletion!.state(rootId, organizationId);
    expect(state.operation).toMatchObject({ previousStatus: "ACTIVE", stage: "WAITING", canCancel: true });
    await expect(deletion!.cancel(root, organizationId, randomUUID(), "orgdel-cancel-wrong"))
      .rejects.toMatchObject({ code: "DELETION_CONFLICT" });
    const operationId = state.operation!.id;
    await expect(deletion!.cancel(root, organizationId, operationId, "orgdel-cancel"))
      .resolves.toEqual({ status: "ACTIVE", replayed: false });
    await expect(deletion!.cancel(root, organizationId, operationId, "orgdel-cancel-again"))
      .resolves.toEqual({ status: "ACTIVE", replayed: true });
    const cleared = await admin!.query("SELECT * FROM arden.organization WHERE id = $1", [organizationId]);
    expect(cleared.rows[0]).toMatchObject({ status: "ACTIVE", deletion_operation_id: null, delete_after: null,
      deletion_reason: null, deletion_progress: null });
    expect(await invitationStatus()).toBe("REVOKED");
    expect((await repository!.listMemberships(author.account)).map((item) => item.organizationId)).toContain(organizationId);

    // Retention and the paused job resume once the organization reopens, from their original timestamps.
    const resumed = await asRole("arden_runtime", "", "", (client) => client.query(
      "SELECT id FROM arden.private_document WHERE workspace_id = $1", [workspace]),
    { "arden.private_trash_retention": "true" });
    expect(resumed.rowCount).toBe(1);
    const resumedJob = await new PgIndexGenerationStore(admin!).claim(randomUUID(), 90);
    expect(resumedJob?.organizationId).toBe(organizationId);
    const events = await admin!.query<{ event_type: string; details: Record<string, unknown> }>(
      `SELECT event_type, details FROM arden_system.administration_event
        WHERE details ->> 'operationId' = $1 ORDER BY occurred_at`, [operationId]);
    expect(events.rows.map((row) => row.event_type)).toEqual(["ORGANIZATION_DELETION_SCHEDULED", "ORGANIZATION_DELETION_CANCELLED"]);
    expect(JSON.stringify(events.rows)).not.toContain("Retired client workspace");
  });

  it("purges only the due organization, resumes on failure, and preserves shared files and the other membership", async () => {
    const directory = await mkdtemp(join(tmpdir(), "arden-orgdel-"));
    const storage = new LocalPrivateContentStorage(join(directory, "files"));
    const ledgerDirectory = join(directory, "ledger");
    await mkdir(ledgerDirectory);
    const installationId = randomUUID();
    await writeFile(join(ledgerDirectory, "installation-id"), installationId);
    const ledger = new OrganizationDeletionLedger(ledgerDirectory, installationId);
    const targetName = `Disposable purge ${suffix}`;
    const target = await createOrganization(targetName);
    const survivor = await createOrganization(targetName);
    const targetMember = randomUUID();
    const survivorMember = randomUUID();
    const purgeLogin = `arden_test_purge_${suffix}`;
    await admin!.query(`CREATE ROLE ${purgeLogin} LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS PASSWORD '${password}'`);
    await admin!.query(`GRANT arden_organization_purge_worker TO ${purgeLogin}`);
    const purgePool = new Pool({ connectionString: loginUrl(purgeLogin), max: 2 });
    try {
      await admin!.query("INSERT INTO arden.membership (id, organization_id, account_id) VALUES ($1, $2, $5), ($3, $4, $5)",
        [targetMember, target.id, survivorMember, survivor.id, author.account]);
      await admin!.query("INSERT INTO arden.department_membership (membership_id, department_id, is_primary) VALUES ($1,$2,true),($3,$4,true)",
        [targetMember, target.departmentId, survivorMember, survivor.departmentId]);

      const targetFile = await storage.write("erasable private text");
      const sharedFile = await storage.writePdf(Buffer.from("%PDF-1.4 synthetic shared payload"));
      const scratch = await storage.write("erasable text variant");
      for (const member of [targetMember, survivorMember]) {
        const workspace = (await admin!.query<{ id: string }>(
          "INSERT INTO arden.private_workspace (membership_id, name) VALUES ($1,'Private') RETURNING id", [member])).rows[0].id;
        const draft = (await admin!.query<{ id: string }>(
          "INSERT INTO arden.private_document (workspace_id, title, status) VALUES ($1,'Synthetic PDF','ACTIVE') RETURNING id",
          [workspace])).rows[0].id;
        await admin!.query(`INSERT INTO arden.private_version (document_id, version_no, file_uri, mime_type, content_hash,
          size_bytes, created_by_id, sealed_at, text_uri, text_content_hash)
          VALUES ($1,1,$2,$3,$4,$5,$6,now(),$7,$8)`,
        [draft, sharedFile.sourceUri, sharedFile.mimeType, sharedFile.contentHash, sharedFile.contentSizeBytes, member,
          member === targetMember ? scratch.sourceUri : null, member === targetMember ? scratch.contentHash : null]);
      }
      const draft = await repository!.createNewKnowledgeDraft(author.account, target.id, {
        actorMembershipId: targetMember, title: "Disposable draft", classification: "INTERNAL",
        idempotencyKey: randomUUID(), content: targetFile, requestId: "purge-draft",
      });
      expect(draft.kind).toBe("created");
      if (draft.kind !== "created") throw new Error("Purge draft fixture failed");
      const edited = await repository!.updateKnowledgeDraft(author.account, target.id, draft.draft.id, 1, {
        management: { type: "Guide", version: "1.0", expirationDate: null, changeNote: "" },
        targetReaders: { mode: "ORGANIZATION" },
      }, null, "purge-update");
      if (edited.kind !== "updated") throw new Error("Could not prepare purge submission");
      const submitted = await repository!.submitKnowledgeDraft(author.account, target.id, draft.draft.id,
        edited.draft.currentVersion, randomUUID(), "purge-submit");
      if (submitted.kind !== "submitted") throw new Error("Could not submit purge snapshot");
      expect((await repository!.decideReview(rootId, target.id, submitted.submission.id, "APPROVE",
        submitted.submission.snapshotVersionId, submitted.submission.contentHash, null, randomUUID(),
        "purge-approve")).kind).toBe("decided");
      const indexer = new PgIndexGenerationStore(admin!);
      const indexWorker = randomUUID();
      const job = await indexer.claim(indexWorker, 90);
      expect(job?.organizationId).toBe(target.id);
      await indexer.complete(job!, indexWorker, manifestFor(job!));
      const token = key();
      const scheduled = await scheduleDeletion(target.id, targetName, token);
      expect((await deletion!.state(rootId, survivor.id)).organization.status).toBe("ACTIVE");
      const store = new PgOrganizationPurgeStore(purgePool);
      await store.check();
      await expect(store.claim()).resolves.toBeNull();
      await expect(asRole("arden_runtime", author.account, target.id, client => client.query(
        "SELECT arden_system.claim_organization_purge()"))).rejects.toMatchObject({ code: "42501" });
      await expect(asRole("arden_organization_purge_worker", "", "", client => client.query(
        "DELETE FROM arden.organization WHERE id=$1", [survivor.id]))).rejects.toMatchObject({ code: "42501" });
      await shiftDeletionIntoPast(target.id, 720);

      const leases = (await Promise.all([store.claim(), store.claim()])).filter(lease => lease !== null);
      expect(leases).toHaveLength(1);
      await admin!.query(`UPDATE arden.organization
        SET deletion_progress = deletion_progress || '{"leaseUntil":"2000-01-01T00:00:00Z"}' WHERE id=$1`, [target.id]);
      await expect(store.advance(leases[0], null)).rejects.toMatchObject({ code: "AD410" });

      let failFile = true;
      const failures: string[] = [];
      const ai: string[] = [];
      const worker = new OrganizationPurgeWorker(store, ledger, {
        async erase(claim) { ai.push(claim.organizationId); },
      }, { async remove(uri) {
        await storage.removeForPurge(uri);
        if (failFile) { failFile = false; throw new Error("Synthetic crash after unlink"); }
      } }, failure => failures.push(failure));
      await expect(worker.runOnce()).resolves.toBe(true);
      await expect(worker.runOnce()).resolves.toBe(true);
      expect(failures).toEqual(["FILE_CLEANUP"]);
      expect((await deletion!.state(rootId, target.id)).operation?.stage).toBe("RETRYING");
      await expect(worker.runOnce()).resolves.toBe(false);
      expect(await ledger.outstanding()).toMatchObject([{ organizationId: target.id, operationId: scheduled.operationId }]);
      expect((await repository!.listMemberships(author.account)).map(item => item.organizationId)).toContain(survivor.id);
      expect(await repository!.listKnowledgeDrafts(author.account, survivor.id)).toEqual([]);
      await expect(storage.readPdf(sharedFile.sourceUri, sharedFile.contentHash)).resolves.toBeInstanceOf(Buffer);

      const controlFile = await storage.write("a new publication in the control organization");
      const controlDraft = await repository!.createNewKnowledgeDraft(author.account, survivor.id, {
        actorMembershipId: survivorMember, title: "Control publication", classification: "INTERNAL",
        idempotencyKey: randomUUID(), content: controlFile, requestId: "purge-control-draft",
      });
      if (controlDraft.kind !== "created") throw new Error("Control workspace is unavailable");
      const controlEdit = await repository!.updateKnowledgeDraft(author.account, survivor.id, controlDraft.draft.id, 1, {
        management: { type: "Guide", version: "1.0", expirationDate: null, changeNote: "" },
        targetReaders: { mode: "ORGANIZATION" },
      }, null, "purge-control-update");
      if (controlEdit.kind !== "updated") throw new Error("Control draft stayed locked");
      const controlSubmission = await repository!.submitKnowledgeDraft(author.account, survivor.id, controlDraft.draft.id,
        controlEdit.draft.currentVersion, randomUUID(), "purge-control-submit");
      if (controlSubmission.kind !== "submitted") throw new Error("Control publishing could not submit");
      expect((await repository!.decideReview(rootId, survivor.id, controlSubmission.submission.id, "APPROVE",
        controlSubmission.submission.snapshotVersionId, controlSubmission.submission.contentHash, null, randomUUID(),
        "purge-control-approve")).kind).toBe("decided");
      const controlJob = await indexer.claim(indexWorker, 90);
      expect(controlJob?.organizationId).toBe(survivor.id);
      await indexer.complete(controlJob!, indexWorker, manifestFor(controlJob!));
      expect(await repository!.listPublishedKnowledge(author.account, survivor.id))
        .toContainEqual(expect.objectContaining({ title: "Control publication" }));

      await admin!.query(`UPDATE arden.organization
        SET deletion_progress = deletion_progress || '{"failures":5}' WHERE id=$1`, [target.id]);
      expect((await deletion!.state(rootId, target.id)).operation?.stage).toBe("FAILED");
      await expect(deletion!.retry(root, target.id, randomUUID(), "wrong-purge-retry"))
        .rejects.toMatchObject({ code: "DELETION_CONFLICT" });
      await deletion!.retry(root, target.id, scheduled.operationId, "orgdel-purge-retry");
      expect((await deletion!.state(rootId, target.id)).operation?.stage).toBe("FILES");
      for (let step = 0; step < 4 && await worker.runOnce(); step++) { /* drain bounded test batches */ }
      if (failures.length > 1) {
        const claim = (await admin!.query("SELECT deletion_progress FROM arden.organization WHERE id=$1",[target.id])).rows[0];
        throw new Error(`Unexpected cleanup failure: ${JSON.stringify(claim?.deletion_progress)}`);
      }
      expect(ai).toEqual([target.id]);
      await expect(deletion!.state(rootId, target.id)).rejects.toMatchObject({ code: "ORGANIZATION_UNAVAILABLE" });
      const receipts = await deletion!.receipts(rootId, scheduled.operationId);
      expect(receipts).toMatchObject([{ organizationId: target.id, operationId: scheduled.operationId }]);
      await expect(deletion!.schedule(root, target.id, { confirmationName: targetName, reason: "Replay",
        expectedRevision: "unused", idempotencyKey: token }, "purge-replay"))
        .resolves.toMatchObject({ replayed: true, status: "DELETED", operationId: scheduled.operationId });
      expect((await admin!.query("SELECT 1 FROM arden.audit_event WHERE organization_id=$1", [target.id])).rowCount).toBe(0);
      await expect(storage.read(targetFile.sourceUri, targetFile.contentHash)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(storage.read(scratch.sourceUri, scratch.contentHash)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(storage.readPdf(sharedFile.sourceUri, sharedFile.contentHash)).resolves.toBeInstanceOf(Buffer);
      // Remove the survivor test fixture using the verified workflow too, so no immutable private rows are left by CI.
      await scheduleDeletion(survivor.id, targetName);
      await shiftDeletionIntoPast(survivor.id, 720);
      for (let step = 0; step < 5 && await worker.runOnce(); step++) { /* drain bounded test batches */ }
      await expect(storage.readPdf(sharedFile.sourceUri, sharedFile.contentHash)).rejects.toMatchObject({ code: "ENOENT" });
      expect((await admin!.query("SELECT 1 FROM arden.account WHERE id=$1", [author.account])).rowCount).toBe(1);
      await admin!.query(`UPDATE arden_system.administration_event SET details = details ||
        '{"backupExpiresAt":"2000-01-01T00:00:00Z"}' WHERE details->>'operationId' = $1`, [scheduled.operationId]);
      await store.expireReceipts();
      expect((await admin!.query("SELECT 1 FROM arden_system.administration_event WHERE details->>'operationId'=$1",
        [scheduled.operationId])).rowCount).toBe(0);
    } finally {
      await purgePool.end();
      await admin!.query(`DROP ROLE ${purgeLogin}`);
      await rm(directory, { recursive: true, force: true });
    }
  }, 20_000);

  it("reconciles newer deletion and cancellation evidence before a restored tenant can reopen", async () => {
    const dir = await mkdtemp(join(tmpdir(), "arden-orgdel-restore-"));
    const installation = randomUUID();
    await writeFile(join(dir, "installation-id"), installation);
    const restoreLedger = new OrganizationDeletionLedger(dir, installation);
    const target = await createOrganization(`Restore target ${suffix}`);
    const reopenedName = `Restore cancelled ${suffix}`;
    const reopened = await createOrganization(reopenedName);
    const cancelled = await scheduleDeletion(reopened.id, reopenedName);
    const existingRecord = { organizationId: reopened.id, operationId: cancelled.operationId, rootId,
      requestedAt: cancelled.requestedAt.toISOString(), deleteAfter: cancelled.deleteAfter.toISOString() };
    await restoreLedger.record("SCHEDULED", existingRecord);
    await restoreLedger.record("CANCELLING", existingRecord);
    await restoreLedger.record("CANCELLED", existingRecord);

    // This old database contains the still-active target and the old pending copy of the cancelled org.
    const request = Date.now() - 720 * 3600_000 - 60_000;
    const newerRecord = { organizationId: target.id, operationId: randomUUID(), rootId,
      requestedAt: new Date(request).toISOString(), deleteAfter: new Date(request + 720 * 3600_000).toISOString() };
    await restoreLedger.record("SCHEDULED", newerRecord);
    const client = await admin!.connect();
    try {
      const database = (await client.query<{ name: string }>("SELECT current_database() AS name")).rows[0].name;
      await expect(reconcileOrganizationDeletionRestore(client, restoreLedger, database)).rejects.toThrow(/needs reconciliation/);
      expect((await deletion!.state(rootId, target.id)).organization.status).toBe("ACTIVE");
      expect((await deletion!.state(rootId, reopened.id)).organization.status).toBe("PENDING_DELETION");
      await restoreLedger.record("CONFIRMED", newerRecord);
      const gate = new PgOrganizationPurgeStore(admin!);
      await expect(gate.checkRestore(await restoreLedger.outstanding())).rejects.toThrow(/before opening Core/);
      await expect(reconcileOrganizationDeletionRestore(client, restoreLedger, database)).resolves.toBe(2);
      await expect(gate.checkRestore(await restoreLedger.outstanding())).resolves.toBeUndefined();
      expect((await deletion!.state(rootId, target.id)).operation).toMatchObject({
        id: newerRecord.operationId, canCancel: false, deleteAfter: new Date(newerRecord.deleteAfter),
      });
      expect(await repository!.isOrganizationResponseClosed(target.id)).toBe(true);
      expect((await deletion!.state(rootId, reopened.id)).organization.status).toBe("ACTIVE");
      expect(await repository!.isOrganizationResponseClosed(reopened.id)).toBe(false);
    } finally {
      client.release();
      await rm(dir, { recursive: true, force: true });
    }
  }, 10_000);

  it("restores a suspended organization without reopening member workflows", async () => {
    const name = `Suspended QA ${suffix}`;
    const target = await createOrganization(name);
    await admin!.query("UPDATE arden.organization SET status='SUSPENDED' WHERE id=$1", [target.id]);
    const planned = await scheduleDeletion(target.id, name);
    await expect(deletion!.cancel(root, target.id, planned.operationId, "orgdel-suspended"))
      .resolves.toMatchObject({ status: "SUSPENDED" });
    await expect(repository!.requireActiveMembership(rootId, target.id)).resolves.toBeNull();
  });

  it("restores an archived organization and refuses cancellation at the deadline (AC7, AC8)", async () => {
    const archivedName = `Archived QA ${suffix}`;
    const archived = await createOrganization(archivedName);
    await admin!.query("UPDATE arden.organization SET status = 'ARCHIVED' WHERE id = $1", [archived.id]);
    const first = await scheduleDeletion(archived.id, archivedName);
    await expect(deletion!.cancel(root, archived.id, first.operationId, "orgdel-archived"))
      .resolves.toEqual({ status: "ARCHIVED", replayed: false });

    const second = await scheduleDeletion(archived.id, archivedName);
    expect(second.operationId).not.toBe(first.operationId);
    await shiftDeletionIntoPast(archived.id, 720);
    const due = await deletion!.state(rootId, archived.id);
    expect(due.operation).toMatchObject({ id: second.operationId, canCancel: false });
    await expect(deletion!.cancel(root, archived.id, second.operationId, "orgdel-late"))
      .rejects.toMatchObject({ code: "RECOVERY_WINDOW_ENDED" });
    // Trusted writers cannot bypass the deadline either.
    await expect(admin!.query("UPDATE arden.organization SET status = 'ARCHIVED', deletion_operation_id = NULL, deletion_requested_at = NULL, delete_after = NULL, deletion_previous_status = NULL, deletion_requested_by_id = NULL, deletion_reason = NULL, deletion_progress = NULL WHERE id = $1",
      [archived.id])).rejects.toMatchObject({ code: "AD412" });
    expect((await deletion!.state(rootId, archived.id)).organization.status).toBe("PENDING_DELETION");
  });

  it("creates at most one operation for concurrent requests and refuses a reused key elsewhere (AC4)", async () => {
    const name = `Concurrent QA ${suffix}`;
    const target = await createOrganization(name);
    const expectedRevision = await revision(target.id);
    const results = await Promise.allSettled([0, 1, 2].map(() => deletion!.schedule(root, target.id, {
      confirmationName: name, reason: "Duplicate clicks", expectedRevision, idempotencyKey: key() }, "orgdel-race")));
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const operations = await admin!.query("SELECT deletion_operation_id FROM arden.organization WHERE id = $1", [target.id]);
    expect(operations.rows[0]?.deletion_operation_id).not.toBeNull();

    const sameKey = key();
    const scheduledOnce = await Promise.all([0, 1].map(() => deletion!.schedule(root, organizationId, {
      confirmationName: organizationName, reason: "Two tabs", expectedRevision: "unused", idempotencyKey: sameKey },
    "orgdel-same-key").catch((error: unknown) => error)));
    // The first request fails on the stale revision; neither creates an operation, and the key stays unused.
    expect(scheduledOnce.every((result) => (result as { code?: string }).code === "STALE_REVISION")).toBe(true);
    const fresh = await scheduleDeletion(organizationId, organizationName, sameKey);
    await expect(deletion!.schedule(root, target.id, { confirmationName: name, reason: "Reuse",
      expectedRevision: "unused", idempotencyKey: sameKey }, "orgdel-reuse")).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    await deletion!.cancel(root, organizationId, fresh.operationId, "orgdel-reuse-cancel");
    const afterCancel = await deletion!.schedule(root, organizationId, { confirmationName: organizationName,
      reason: "Replay after cancel", expectedRevision: "unused", idempotencyKey: sameKey }, "orgdel-replay-cancelled");
    expect(afterCancel).toMatchObject({ operationId: fresh.operationId, status: "CANCELLED", replayed: true });
    expect((await deletion!.state(rootId, organizationId)).organization.status).toBe("ACTIVE");
  });
  it("refuses a lifecycle change once the Root session has ended, without changing anything", async () => {
    const name = `Session QA ${suffix}`;
    const target = await createOrganization(name);
    const ended = (await admin!.query<{ id: string }>(`INSERT INTO arden_system.admin_session (admin_id, expires_at, revoked_at)
      VALUES ($1, now() + interval '1 hour', now()) RETURNING id`, [rootId])).rows[0]!.id;
    await expect(deletion!.schedule({ adminId: rootId, sessionId: ended }, target.id, { confirmationName: name,
      reason: "Retired", expectedRevision: await revision(target.id), idempotencyKey: key() }, "orgdel-ended"))
      .rejects.toMatchObject({ code: "SESSION_ENDED" });
    expect((await deletion!.state(rootId, target.id)).organization.status).toBe("ACTIVE");
    const scheduled = await scheduleDeletion(target.id, name);
    await expect(deletion!.cancel({ adminId: rootId, sessionId: ended }, target.id, scheduled.operationId, "orgdel-ended"))
      .rejects.toMatchObject({ code: "SESSION_ENDED" });
    expect((await deletion!.state(rootId, target.id)).organization.status).toBe("PENDING_DELETION");
  });

  it("refuses a cancellation whose wait for the organization lock crosses the deadline (AC8)", async () => {
    const name = `Deadline QA ${suffix}`;
    const target = await createOrganization(name);
    const scheduled = await scheduleDeletion(target.id, name);
    await moveDeadlineTo(target.id, 2);
    const holder = await admin!.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM arden.organization WHERE id = $1 FOR UPDATE", [target.id]);
      // The cancellation starts before the deadline and waits on the lock until after it.
      const cancellation = deletion!.cancel(root, target.id, scheduled.operationId, "orgdel-wait")
        .then(() => "CANCELLED", (error: { code?: string }) => error.code);
      await new Promise((resolve) => setTimeout(resolve, 3000));
      await holder.query("COMMIT");
      await expect(cancellation).resolves.toBe("RECOVERY_WINDOW_ENDED");
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
    }
    expect((await deletion!.state(rootId, target.id)).organization.status).toBe("PENDING_DELETION");
  }, 15_000);
});
