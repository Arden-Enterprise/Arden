import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ArdenRepository } from "../db/repository.js";
import { PgIndexGenerationStore } from "../indexing/store.js";
import { SystemAuthDatabase } from "../system-auth/database.js";
import { PgRootAccessStore, rootAccountEmail } from "./store.js";
import { canRead } from "../target-readers/policy.js";

/**
 * Decision 0041 slice D with real PostgreSQL roles: Root provisioning only through `arden_system_auth`, a
 * department-less hidden ROOT membership, Root reading every publication and deciding without a grant, IAM admins
 * needing a grant, and Root-managed IAM permissions with audit.
 */
const databaseUrl = process.env.ARDEN_TEST_DATABASE_URL;
const admin = databaseUrl ? new Pool({ connectionString: databaseUrl, max: 4, options: "-c search_path=arden,public" }) : null;
const repository = admin ? new ArdenRepository(admin) : null;
const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
const systemLogin = `arden_test_root_${suffix}`;
const password = randomUUID();
const rootId = randomUUID();
const author = { account: randomUUID(), membership: randomUUID() };
const iamAdmin = { account: randomUUID(), membership: randomUUID() };
const outsider = { account: randomUUID(), membership: randomUUID() };
let systemPool: Pool | null = null;
let store: PgRootAccessStore | null = null;
let organizationId = "";
let departmentId = "";

function loginUrl(user: string): string {
  const url = new URL(databaseUrl!);
  url.username = user;
  url.password = password;
  return url.href;
}

async function asRuntime<T>(actor: string, work: (client: import("pg").PoolClient) => Promise<T>): Promise<T> {
  const client = await admin!.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE arden_runtime");
    await client.query("SET LOCAL search_path TO arden, public");
    await client.query("SELECT set_config('arden.actor_id', $1, true), set_config('arden.organization_id', $2, true)",
      [actor, organizationId]);
    return await work(client);
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
    client.release();
  }
}

async function submitAsAuthor(title: string, expirationDate: string | null = null) {
  const draft = await repository!.createNewKnowledgeDraft(author.account, organizationId, { actorMembershipId: author.membership,
    title, classification: "INTERNAL", idempotencyKey: randomUUID(), content: { sourceUri: `arden-private-object://${title}`,
      mimeType: "text/plain", contentHash: "a".repeat(64) }, requestId: "root-create" });
  if (draft.kind !== "created") throw new Error(`Draft fixture failed: ${draft.kind}`);
  const saved = await repository!.updateKnowledgeDraft(author.account, organizationId, draft.draft.id, 1, {
    management: { type: "Guide", version: "1.0", expirationDate, changeNote: "" },
    targetReaders: { mode: "SELECTED_MEMBERS", memberIds: [author.membership, iamAdmin.membership] },
  }, null, "root-save");
  if (saved.kind !== "updated") throw new Error(`Save fixture failed: ${saved.kind}`);
  const submitted = await repository!.submitKnowledgeDraft(author.account, organizationId, draft.draft.id,
    saved.draft.currentVersion, randomUUID(), "root-submit");
  if (submitted.kind !== "submitted") throw new Error(`Submit fixture failed: ${submitted.kind}`);
  return submitted.submission;
}

/** The author's document, approved by Root and activated by the index worker. */
async function publishAsAuthor(title: string, expirationDate: string | null = null) {
  const submission = await submitAsAuthor(title, expirationDate);
  const decided = await repository!.decideReview(rootId, organizationId, submission.id, "APPROVE",
    submission.snapshotVersionId, submission.contentHash, null, randomUUID(), `approve-${title}`);
  if (decided.kind !== "decided") throw new Error(`Approval fixture failed: ${decided.kind}`);
  const indexing = new PgIndexGenerationStore(admin!);
  const worker = randomUUID();
  const job = await indexing.claim(worker, 90);
  if (!job || job.submissionId !== submission.id) throw new Error("Unexpected index job");
  const publishedId = await indexing.complete(job, worker, { contractVersion: 1, usageContractVersion: 1, usageEvents: [],
    jobId: job.jobId, generationId: job.generationId, snapshotVersionId: job.snapshotVersionId,
    snapshotContentHash: job.snapshotContentHash, compilerVersion: "semantic-markdown-v1",
    chunkingVersion: "langchain-section-token-v1", embeddingModel: "text-embedding-3-small", embeddingDimensions: 1536,
    markdownContentHash: "d".repeat(64), chunksDigest: "e".repeat(64), chunks: [{ chunkId: "f".repeat(64), ordinal: 0,
      contentHash: "1".repeat(64), startOffset: 0, endOffset: 10, sourceBlockIds: ["body"], parentSectionBlockId: null }] });
  const documentId = (await admin!.query<{ document_id: string }>(
    "SELECT document_id FROM arden.published_version WHERE id = $1", [publishedId])).rows[0]!.document_id;
  return { publishedId, documentId };
}

async function noticesFor(membershipId: string, type: string) {
  return (await admin!.query<{ resource_id: string; shared_by_name: string; request_reason: string | null;
    publication_title: string | null }>(`SELECT resource_id, shared_by_name, request_reason, publication_title
      FROM arden.notification WHERE organization_id = $1 AND recipient_id = $2 AND event_type = $3
     ORDER BY created_at, id`, [organizationId, membershipId, type])).rows;
}

describe.skipIf(!databaseUrl)("Root user with real PostgreSQL roles (decision 0041)", () => {
  beforeAll(async () => {
    const identity = await admin!.query<{ database_name: string; is_superuser: boolean }>(
      "SELECT current_database() AS database_name, rolsuper AS is_superuser FROM pg_roles WHERE rolname = current_user");
    if (!identity.rows[0]?.database_name.startsWith("arden_test_") || !identity.rows[0]?.is_superuser) {
      throw new Error("Refusing Root fixtures outside a superuser connection to arden_test_*");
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
      { name: `Root QA ${suffix}`, departmentName: "Operations" }, "root-org", { rootCreator: true });
    organizationId = created.organizationId;
    departmentId = created.departmentId!;
    await store.provision(rootId, organizationId);
    for (const [person, name] of [[author, "Author"], [iamAdmin, "Ivy Admin"], [outsider, "Outsider"]] as const) {
      await admin!.query("INSERT INTO arden.account (id, email, full_name) VALUES ($1, $2, $3)",
        [person.account, `${person.account}@example.test`, name]);
      await admin!.query("INSERT INTO arden.membership (id, organization_id, account_id) VALUES ($1, $2, $3)",
        [person.membership, organizationId, person.account]);
      await admin!.query("INSERT INTO arden.department_membership (membership_id, department_id, is_primary) VALUES ($1, $2, true)",
        [person.membership, departmentId]);
    }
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
        await client.query("DELETE FROM review_decision WHERE review_submission_id IN (SELECT id FROM review_submission WHERE organization_id = $1)", [organizationId]);
        await client.query("DELETE FROM working_version WHERE document_id IN (SELECT id FROM company_document WHERE organization_id = $1)", [organizationId]);
        await client.query("DELETE FROM published_version WHERE document_id IN (SELECT id FROM company_document WHERE organization_id = $1)", [organizationId]);
        for (const table of ["current_publication", "index_generation", "review_submission", "company_document", "policy_reader",
          "reader_policy", "knowledge_base", "audit_event", "reviewer_grant", "notification_outbox", "notification",
          "inspection"]) {
          await client.query(`DELETE FROM ${table} WHERE organization_id = $1`, [organizationId]);
        }
        for (const table of ["department_membership", "role_assignment"]) {
          await client.query(`DELETE FROM ${table} WHERE membership_id IN (SELECT id FROM membership WHERE organization_id = $1)`, [organizationId]);
        }
        await client.query("DELETE FROM role_permission WHERE role_id IN (SELECT id FROM role WHERE organization_id = $1)", [organizationId]);
        await client.query("DELETE FROM private_workspace WHERE membership_id IN (SELECT id FROM membership WHERE organization_id = $1)", [organizationId]);
        for (const table of ["membership", "department", "role", "access_scope"]) {
          await client.query(`DELETE FROM ${table} WHERE organization_id = $1`, [organizationId]);
        }
        await client.query("DELETE FROM organization WHERE id = $1", [organizationId]);
      }
      await client.query("DELETE FROM account WHERE id = ANY($1::uuid[])",
        [[rootId, author.account, iamAdmin.account, outsider.account]]);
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

  it("provisions Root only through arden_system_auth, as a department-less ROOT member", async () => {
    await expect(asRuntime(author.account, (client) => client.query(
      "SELECT arden_system.provision_root_membership($1, $2)", [rootId, organizationId]))).rejects.toMatchObject({ code: "42501" });
    const roles = await admin!.query<{ codes: string[]; departments: number }>(`SELECT
        ARRAY(SELECT r.code FROM arden.role_assignment ra JOIN arden.role r ON r.id = ra.role_id
               WHERE ra.membership_id = m.id AND ra.status = 'ACTIVE' ORDER BY r.code) AS codes,
        (SELECT count(*)::int FROM arden.department_membership dm WHERE dm.membership_id = m.id) AS departments
      FROM arden.membership m WHERE m.organization_id = $1 AND m.account_id = $2`, [organizationId, rootId]);
    expect(roles.rows).toEqual([{ codes: ["IAM_DEPARTMENTS", "IAM_DOCUMENT_GOVERNANCE", "IAM_MEMBERS", "IAM_REVIEWER_GRANTS",
      "IAM_SHARING", "ORG_ADMIN", "ROOT"], departments: 0 }]);
    expect((await store!.listOrganizations(rootId)).map((item) => item.id)).toContain(organizationId);
  });

  it("lets Root decide without a grant and read every publication; an IAM admin needs a grant", async () => {
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, ["MEMBERS"], "root-iam");
    const submission = await submitAsAuthor("Root reviewed guide");
    // The IAM admin is a selected reader but holds no reviewer grant, so it cannot decide.
    await expect(repository!.decideReview(iamAdmin.account, organizationId, submission.id, "APPROVE",
      submission.snapshotVersionId, submission.contentHash, null, randomUUID(), "iam-decide"))
      .resolves.toEqual({ kind: "denied", reason: "NOT_AUTHORIZED" });
    // Written directly, with the facts read first, so a refusal cannot come from an empty SELECT. Without review
    // scope the pending submission is invisible to the IAM admin, so the readers trigger finds no row (P0002); with
    // visibility, the insert policy (42501) or validate_review_decision (23514) would refuse it.
    await expect(asRuntime(iamAdmin.account, (client) => client.query(`INSERT INTO review_decision (review_submission_id,
        reviewer_id, decision, is_snapshot_review, decision_request_id, working_version_id, content_hash)
      VALUES ($1, $2, 'APPROVED', true, gen_random_uuid(), $3, $4)`,
    [submission.id, iamAdmin.membership, submission.snapshotVersionId, submission.contentHash])))
      .rejects.toMatchObject({ code: expect.stringMatching(/^(23514|42501|P0002)$/) });

    const decided = await repository!.decideReview(rootId, organizationId, submission.id, "APPROVE",
      submission.snapshotVersionId, submission.contentHash, null, randomUUID(), "root-decide");
    expect(decided.kind).toBe("decided");
    const indexing = new PgIndexGenerationStore(admin!);
    const worker = randomUUID();
    const job = await indexing.claim(worker, 90);
    if (!job || job.submissionId !== submission.id) throw new Error("Unexpected index job");
    const publishedId = await indexing.complete(job, worker, { contractVersion: 1, usageContractVersion: 1, usageEvents: [],
      jobId: job.jobId, generationId: job.generationId, snapshotVersionId: job.snapshotVersionId,
      snapshotContentHash: job.snapshotContentHash, compilerVersion: "semantic-markdown-v1",
      chunkingVersion: "langchain-section-token-v1", embeddingModel: "text-embedding-3-small", embeddingDimensions: 1536,
      markdownContentHash: "d".repeat(64), chunksDigest: "e".repeat(64), chunks: [{ chunkId: "f".repeat(64), ordinal: 0,
        contentHash: "1".repeat(64), startOffset: 0, endOffset: 10, sourceBlockIds: ["body"], parentSectionBlockId: null }] });

    // Root is not a selected reader yet reads the publication; an ordinary member who is not selected does not.
    await expect(repository!.getPublishedKnowledge(rootId, organizationId, publishedId)).resolves.not.toBeNull();
    await expect(repository!.getPublishedKnowledge(outsider.account, organizationId, publishedId)).resolves.toBeNull();
    // The HTTP reader checks use the same server-verified Root flag (TargetReaderPolicy.canRead).
    const rootReader = await repository!.getTargetReaderActor(rootId, organizationId);
    expect(rootReader?.isRoot).toBe(true);
    expect((await repository!.getTargetReaderActor(outsider.account, organizationId))?.isRoot).toBeUndefined();
    const listed = await repository!.listPublishedKnowledge(rootId, organizationId);
    const item = listed?.find((entry) => entry.id === publishedId);
    expect(item && canRead(rootReader, { organizationId, readers: item.targetReaders })).toBe(true);
  });

  it("lets Root contribute by choosing the responsible department, and decide its own submission (decision 0043)", async () => {
    const rootMembership = (await repository!.requireActiveMembership(rootId, organizationId))!.membershipId;
    const own = await repository!.createNewKnowledgeDraft(rootId, organizationId, { actorMembershipId: rootMembership,
      title: "Root guide", classification: "INTERNAL", idempotencyKey: randomUUID(), content: {
        sourceUri: "arden-private-object://root-guide", mimeType: "text/plain", contentHash: "b".repeat(64) },
      requestId: "root-own" });
    if (own.kind !== "created") throw new Error(`Root draft failed: ${own.kind}`);
    const management = { type: "Guide" as const, version: "1.0", expirationDate: null, changeNote: "" };
    await expect(repository!.updateKnowledgeDraft(rootId, organizationId, own.draft.id, 1,
      { management, targetReaders: { mode: "ORGANIZATION" }, responsibleDepartmentId: randomUUID() }, null, "root-bad"))
      .resolves.toMatchObject({ kind: "invalid-metadata" });
    const saved = await repository!.updateKnowledgeDraft(rootId, organizationId, own.draft.id, 1,
      { management, targetReaders: { mode: "ORGANIZATION" }, responsibleDepartmentId: departmentId }, null, "root-save");
    if (saved.kind !== "updated") throw new Error(`Root save failed: ${saved.kind}`);
    const submitted = await repository!.submitKnowledgeDraft(rootId, organizationId, own.draft.id,
      saved.draft.currentVersion, randomUUID(), "root-submit");
    if (submitted.kind !== "submitted") throw new Error(`Root submit failed: ${submitted.kind}`);
    // Decision 0043: Root decides its own submission without a grant. A rejection proves the authority in Core and in
    // PostgreSQL (validate_review_decision) without queueing an index job for the later tests.
    await expect(repository!.decideReview(rootId, organizationId, submitted.submission.id, "REJECT",
      submitted.submission.snapshotVersionId, submitted.submission.contentHash, "Root self-review", randomUUID(),
      "root-own-decision")).resolves.toMatchObject({ kind: "decided", submission: { status: "REJECTED" } });
  });

  it("renews IAM roles whose validity ended instead of reporting them as held (decision 0041)", async () => {
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, ["MEMBERS"], "root-valid-1");
    // An ACTIVE row whose window ended grants nothing.
    await admin!.query(`UPDATE arden.role_assignment SET valid_from = now() - interval '2 days',
        valid_until = now() - interval '1 day'
      WHERE membership_id = $1 AND status = 'ACTIVE'`, [iamAdmin.membership]);
    expect(await store!.listIamAdmins(rootId, organizationId)).toEqual([]);
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, ["MEMBERS"], "root-valid-2");
    expect(await store!.listIamAdmins(rootId, organizationId)).toEqual([expect.objectContaining({
      membershipId: iamAdmin.membership, permissions: ["MEMBERS"] })]);
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, [], "root-valid-3");
  });

  it("checks review authority for a decision without a snapshot (decision 0041)", async () => {
    const submission = await submitAsAuthor("Legacy-shaped submission");
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, ["MEMBERS"], "root-legacy");
    const client = await admin!.connect();
    try {
      await client.query("BEGIN");
      // A pending submission without a working version, as older rows have. Rolled back with the transaction.
      await client.query("ALTER TABLE arden.review_submission DROP CONSTRAINT ck_shared_submission_one_version");
      await client.query("SET LOCAL session_replication_role = replica");
      await client.query("UPDATE arden.review_submission SET working_version_id = NULL WHERE id = $1", [submission.id]);
      await client.query("SET LOCAL session_replication_role = origin");
      await client.query(`SELECT set_config('arden.actor_id', $1, true), set_config('arden.organization_id', $2, true),
        set_config('arden.org_admin', 'true', true)`, [iamAdmin.account, organizationId]);
      await expect(client.query(`INSERT INTO arden.review_decision (review_submission_id, reviewer_id, decision,
          is_snapshot_review, decision_request_id, comment) VALUES ($1, $2, 'REJECTED', false, gen_random_uuid(), 'No')`,
      [submission.id, iamAdmin.membership])).rejects.toMatchObject({ code: "23514",
        message: "Review authority does not cover this submission" });
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, [], "root-legacy-end");
    await repository!.withdrawKnowledgeSubmission(author.account, organizationId, submission.id, "legacy-withdraw");
  });

  it("tells the author when Root opens their document, once a day, and when an IAM admin inspects it (B4)", async () => {
    const { publishedId, documentId } = await publishAsAuthor("Inspected guide");
    await expect(repository!.recordRootDocumentView(rootId, organizationId, publishedId)).resolves.toBe(true);
    await expect(repository!.recordRootDocumentView(rootId, organizationId, publishedId)).resolves.toBe(true);
    // Only Root may write this record.
    await expect(repository!.recordRootDocumentView(iamAdmin.account, organizationId, publishedId))
      .rejects.toMatchObject({ code: "42501" });
    const rootMembership = (await repository!.requireActiveMembership(rootId, organizationId))!.membershipId;
    const opened = await admin!.query<{ count: number }>(`SELECT count(*)::int AS count FROM arden.audit_event
      WHERE organization_id = $1 AND actor_id = $2 AND event_type = 'KNOWLEDGE_ROOT_DOCUMENT_OPENED'
        AND details->>'publishedVersionId' = $3`, [organizationId, rootMembership, publishedId]);
    expect(opened.rows[0]!.count).toBe(2);
    expect(await noticesFor(author.membership, "DOCUMENT_INSPECTED")).toEqual([{ resource_id: documentId,
      shared_by_name: "Root", request_reason: null, publication_title: "Inspected guide" }]);

    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, ["DOCUMENT_GOVERNANCE"], "notice-iam");
    const inspection = await repository!.openGovernanceInspection(iamAdmin.account, organizationId, documentId,
      "Quarterly audit");
    expect(inspection.kind).toBe("opened");
    expect((await noticesFor(author.membership, "DOCUMENT_INSPECTED")).at(-1)).toEqual({ resource_id: documentId,
      shared_by_name: "Ivy Admin", request_reason: "Quarterly audit", publication_title: "Inspected guide" });

    // B4: a direct withdrawal carries its reason to the author.
    await expect(repository!.withdrawPublicationDirectly(iamAdmin.account, organizationId, documentId, "Out of date"))
      .resolves.toEqual({ kind: "withdrawn" });
    expect(await noticesFor(author.membership, "PUBLICATION_WITHDRAWN")).toEqual([{ resource_id: documentId,
      shared_by_name: "Ivy Admin", request_reason: "Out of date", publication_title: "Inspected guide" }]);
    // Nobody is told about their own access.
    expect(await noticesFor(iamAdmin.membership, "DOCUMENT_INSPECTED")).toEqual([]);
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, [], "notice-iam-end");
  });

  it("tells Root when an IAM admin changes their own department, not when they move someone else (B3)", async () => {
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, ["MEMBERS", "DEPARTMENTS"],
      "b3-iam");
    await expect(repository!.createDepartment(iamAdmin.account, organizationId, "Research", "b3-department"))
      .resolves.toBe(true);
    const research = (await admin!.query<{ id: string }>(
      "SELECT id FROM arden.department WHERE organization_id = $1 AND name = 'Research'", [organizationId])).rows[0]!.id;
    const rootMembership = (await repository!.requireActiveMembership(rootId, organizationId))!.membershipId;
    await expect(repository!.changePrimaryDepartment(iamAdmin.account, organizationId, outsider.membership, research,
      "b3-other")).resolves.toBe(true);
    expect(await noticesFor(rootMembership, "ADMIN_DEPARTMENT_CHANGED")).toEqual([]);
    await expect(repository!.changePrimaryDepartment(iamAdmin.account, organizationId, iamAdmin.membership, research,
      "b3-self")).resolves.toBe(true);
    expect(await noticesFor(rootMembership, "ADMIN_DEPARTMENT_CHANGED")).toEqual([{ resource_id: research,
      shared_by_name: "Ivy Admin", request_reason: null, publication_title: null }]);
    await repository!.changePrimaryDepartment(iamAdmin.account, organizationId, iamAdmin.membership, departmentId, "b3-back");
    await repository!.changePrimaryDepartment(iamAdmin.account, organizationId, outsider.membership, departmentId, "b3-back-2");
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, [], "b3-iam-end");
  });

  it("lets Root renew on the author's behalf only while no IAM admin holds Document governance", async () => {
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const later = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
    const { documentId } = await publishAsAuthor("Expiring guide", soon);
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, ["DOCUMENT_GOVERNANCE"], "renew-iam");
    const request = () => repository!.requestPublicationRenewal(rootId, organizationId, documentId,
      { expirationDate: later, reason: "Still accurate", idempotencyKey: randomUUID() }, "root-renew");
    await expect(request()).resolves.toEqual({ kind: "not-found" });
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, ["MEMBERS"], "renew-iam-2");
    await expect(request()).resolves.toMatchObject({ kind: "requested" });
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, [], "renew-iam-end");
  });

  it("summarises each organization for the Root workspace without counting Root (RW-AC1, 0108)", async () => {
    const summary = async () => (await store!.listOrganizations(rootId)).find((item) => item.id === organizationId)!;
    const rootMembership = (await repository!.requireActiveMembership(rootId, organizationId))!.membershipId;
    const before = await summary();
    await expect(repository!.createDepartment(rootId, organizationId, `Summary ${suffix}`, "summary-department"))
      .resolves.toBe(true);
    const extra = { account: randomUUID(), membership: randomUUID() };
    await admin!.query("INSERT INTO arden.account (id, email, full_name) VALUES ($1, $2, 'Summary Member')",
      [extra.account, `${extra.account}@example.test`]);
    await admin!.query("INSERT INTO arden.membership (id, organization_id, account_id) VALUES ($1, $2, $3)",
      [extra.membership, organizationId, extra.account]);
    const pending = await submitAsAuthor("Summary pending");
    // The submission also sends Root a review request; count only the notices this test adds next.
    const submitted = await summary();
    for (const [recipient, key] of [[rootMembership, "summary-unread"], [rootMembership, "summary-read"],
      [author.membership, "summary-member"]] as const) {
      await admin!.query(`SELECT arden.insert_admin_notice($1, $2, $3, 'ADMIN_DEPARTMENT_CHANGED', 'DEPARTMENT', $4,
        NULL, 'Ivy Admin', NULL)`, [organizationId, recipient, key, departmentId]);
    }
    await admin!.query("UPDATE arden.notification SET read_at = now() WHERE organization_id = $1 AND event_key = 'summary-read'",
      [organizationId]);
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, ["MEMBERS"], "summary-iam");
    const after = await summary();
    expect({ members: after.memberCount - before.memberCount, departments: after.departmentCount - before.departmentCount,
      pending: after.pendingReviewCount - before.pendingReviewCount,
      unread: after.unreadNoticeCount - submitted.unreadNoticeCount, iamAdmins: after.iamAdminCount })
      .toEqual({ members: 1, departments: 1, pending: 1, unread: 1, iamAdmins: 1 });
    await repository!.withdrawKnowledgeSubmission(author.account, organizationId, pending.id, "summary-withdraw");
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, [], "summary-iam-end");
    await admin!.query("DELETE FROM arden.notification WHERE organization_id = $1 AND event_key LIKE 'summary-%'", [organizationId]);
    await admin!.query("DELETE FROM arden.membership WHERE id = $1", [extra.membership]);
    await admin!.query("DELETE FROM arden.account WHERE id = $1", [extra.account]);
    // Only arden_system_auth may run the summary.
    await expect(asRuntime(author.account, (client) =>
      client.query("SELECT * FROM arden_system.list_root_organizations($1)", [rootId]))).rejects.toMatchObject({ code: "42501" });
  });

  it("refuses Root's on-behalf renewal in PostgreSQL while an IAM admin holds Document governance (F05-AC9, 0108)", async () => {
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const later = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
    const forRoot = await publishAsAuthor("Database renewal guard", soon);
    const forAdmin = await publishAsAuthor("Database renewal by IAM admin", soon);
    const renew = (actor: string, documentId: string) => asRuntime(actor, async (client) => (await client.query<{
      outcome: string }>("SELECT outcome FROM request_publication_renewal($1, $2::date, 'Still accurate', $3)",
    [documentId, later, randomUUID()])).rows[0]!.outcome);
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, ["DOCUMENT_GOVERNANCE"], "guard-iam");
    // Core is bypassed here: the routine itself must refuse Root.
    await expect(renew(rootId, forRoot.documentId)).rejects.toMatchObject({ code: "42501" });
    await expect(renew(iamAdmin.account, forAdmin.documentId)).resolves.toBe("REQUESTED");
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, ["MEMBERS"], "guard-iam-2");
    await expect(renew(rootId, forRoot.documentId)).resolves.toBe("REQUESTED");
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, [], "guard-iam-end");
  });

  it("lets Root list the versions of a document whose readers exclude Root (RW-AC4)", async () => {
    const { publishedId, documentId } = await publishAsAuthor("Version history guide");
    const versions = (actor: string) => asRuntime(actor, async (client) => (await client.query<{ id: string }>(
      "SELECT id FROM readable_document_versions($1)", [documentId])).rows.map((row) => row.id));
    // The readers are the author and the IAM admin; Root reads through its ROOT membership, the outsider cannot.
    await expect(versions(rootId)).resolves.toEqual([publishedId]);
    await expect(versions(outsider.account)).resolves.toEqual([]);
  });

  it("lists Root's own submissions in Root's review queue and detail (RW-AC5, F05-AC5, decision 0043)", async () => {
    const rootMembership = (await repository!.requireActiveMembership(rootId, organizationId))!.membershipId;
    const own = await repository!.createNewKnowledgeDraft(rootId, organizationId, { actorMembershipId: rootMembership,
      title: "Root queue guide", classification: "INTERNAL", idempotencyKey: randomUUID(), content: {
        sourceUri: "arden-private-object://root-queue", mimeType: "text/plain", contentHash: "d".repeat(64) },
      requestId: "root-queue" });
    if (own.kind !== "created") throw new Error(`Root draft failed: ${own.kind}`);
    const saved = await repository!.updateKnowledgeDraft(rootId, organizationId, own.draft.id, 1, {
      management: { type: "Guide", version: "1.0", expirationDate: null, changeNote: "" },
      targetReaders: { mode: "ORGANIZATION" }, responsibleDepartmentId: departmentId }, null, "root-queue-save");
    if (saved.kind !== "updated") throw new Error(`Root save failed: ${saved.kind}`);
    const rootSubmission = await repository!.submitKnowledgeDraft(rootId, organizationId, own.draft.id,
      saved.draft.currentVersion, randomUUID(), "root-queue-submit");
    if (rootSubmission.kind !== "submitted") throw new Error(`Root submit failed: ${rootSubmission.kind}`);
    const memberSubmission = await submitAsAuthor("Queue member guide");
    const queue = (await repository!.listAssignedReviews(rootId, organizationId))!.map((item) => item.submissionId);
    expect(queue).toContain(memberSubmission.id);
    expect(queue).toContain(rootSubmission.submission.id);
    await expect(repository!.getAssignedReview(rootId, organizationId, rootSubmission.submission.id)).resolves
      .toMatchObject({ submittedByMembershipId: rootMembership });
    await repository!.withdrawKnowledgeSubmission(rootId, organizationId, rootSubmission.submission.id, "root-queue-withdraw");
    await repository!.withdrawKnowledgeSubmission(author.account, organizationId, memberSubmission.id, "member-queue-withdraw");
  });

  it("offers Root every active department when it contributes, and no primary department (RW-AC6)", async () => {
    const active = (await admin!.query<{ id: string }>(
      "SELECT id FROM arden.department WHERE organization_id = $1 AND status = 'ACTIVE' ORDER BY id", [organizationId]))
      .rows.map((row) => row.id);
    const options = await repository!.getKnowledgeOptions(rootId, organizationId);
    expect(options?.departments.map((department) => department.id).sort()).toEqual(active);
    expect(options?.primaryDepartmentId).toBeNull();
    // A member still sees only the departments they belong to.
    const member = await repository!.getKnowledgeOptions(author.account, organizationId);
    expect(member?.departments.map((department) => department.id)).toEqual([departmentId]);
  });

  it("lets Ask Arden cite, for Root, publications whose readers exclude Root (RW-AC7)", async () => {
    const { publishedId } = await publishAsAuthor("Ask Arden selected guide");
    const eligible = (actor: string) => asRuntime(actor, async (client) => (await client.query<{ id: string }>(
      "SELECT eligible_ai_publications() AS id")).rows.map((row) => row.id));
    expect(await eligible(rootId)).toContain(publishedId);
    expect(await eligible(outsider.account)).not.toContain(publishedId);
    // Core rechecks cited versions before returning an answer; Root must pass that recheck too.
    await expect(repository!.arePublishedVersionsAvailable(rootId, organizationId, [publishedId])).resolves.toBe(true);
    await expect(repository!.arePublishedVersionsAvailable(outsider.account, organizationId, [publishedId])).resolves.toBe(false);
  });

  it("offers Root renewal on the author's behalf only while no IAM admin holds Document governance (RW-AC10)", async () => {
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const { documentId } = await publishAsAuthor("Renewal hint guide", soon);
    const canRenew = async () => (await repository!.listPublicationRenewalState(rootId, organizationId, documentId))?.[0]?.canRenew;
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, ["DOCUMENT_GOVERNANCE"], "hint-iam");
    await expect(canRenew()).resolves.toBe(false);
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, ["MEMBERS"], "hint-iam-2");
    await expect(canRenew()).resolves.toBe(true);
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, [], "hint-iam-end");
  });

  it("names Root as Root, not by its synthetic sign-in address (0108)", async () => {
    const rootMembership = (await repository!.requireActiveMembership(rootId, organizationId))!.membershipId;
    const named = await admin!.query<{ name: string }>("SELECT arden.renewal_member_name($1) AS name", [rootMembership]);
    expect(named.rows[0]?.name).toBe("Root");
    const own = await repository!.createNewKnowledgeDraft(rootId, organizationId, { actorMembershipId: rootMembership,
      title: "Root named guide", classification: "INTERNAL", idempotencyKey: randomUUID(), content: {
        sourceUri: "arden-private-object://root-named", mimeType: "text/plain", contentHash: "c".repeat(64) },
      requestId: "root-named" });
    if (own.kind !== "created") throw new Error(`Root draft failed: ${own.kind}`);
    const saved = await repository!.updateKnowledgeDraft(rootId, organizationId, own.draft.id, 1, {
      management: { type: "Guide", version: "1.0", expirationDate: null, changeNote: "" },
      targetReaders: { mode: "ORGANIZATION" }, responsibleDepartmentId: departmentId }, null, "root-named-save");
    if (saved.kind !== "updated") throw new Error(`Root save failed: ${saved.kind}`);
    const submitted = await repository!.submitKnowledgeDraft(rootId, organizationId, own.draft.id,
      saved.draft.currentVersion, randomUUID(), "root-named-submit");
    if (submitted.kind !== "submitted") throw new Error(`Root submit failed: ${submitted.kind}`);
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, ["MEMBERS"], "named-iam");
    const authors = await asRuntime(iamAdmin.account, async (client) => (await client.query<{ display_name: string }>(
      "SELECT display_name FROM review_submission_authors($1::uuid[])", [[submitted.submission.id]])).rows);
    expect(authors).toEqual([{ display_name: "Root" }]);
    await repository!.withdrawKnowledgeSubmission(rootId, organizationId, submitted.submission.id, "root-named-withdraw");
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, [], "named-iam-end");
  });

  it("manages IAM admins with audit and hides Root from the IAM list", async () => {
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, ["MEMBERS", "SHARING"], "root-iam-2");
    expect(await store!.listIamAdmins(rootId, organizationId)).toEqual([expect.objectContaining({
      membershipId: iamAdmin.membership, permissions: ["MEMBERS", "SHARING"] })]);
    // Decision 0043: Root toggles Self-approval like any other IAM permission.
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, ["MEMBERS", "SELF_APPROVAL"], "root-iam-self");
    expect(await store!.listIamAdmins(rootId, organizationId)).toEqual([expect.objectContaining({
      membershipId: iamAdmin.membership, permissions: ["MEMBERS", "SELF_APPROVAL"] })]);
    // Decision 0048: and Review all submissions.
    await store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, ["MEMBERS", "REVIEW_ALL"], "root-iam-review-all");
    expect(await store!.listIamAdmins(rootId, organizationId)).toEqual([expect.objectContaining({
      membershipId: iamAdmin.membership, permissions: ["MEMBERS", "REVIEW_ALL"] })]);
    const rootMembership = (await repository!.requireActiveMembership(rootId, organizationId))!.membershipId;
    await expect(store!.setIamAdminPermissions(rootId, organizationId, rootMembership, [], "root-self")).resolves.toBe(false);
    // Root administers the organization without appearing among its members.
    const overview = await repository!.getOrganizationAdministration(rootId, organizationId);
    expect(overview?.members.map((member) => member.id)).not.toContain(rootMembership);
    expect(overview?.members.map((member) => member.id)).toContain(iamAdmin.membership);
    await expect(store!.setIamAdminPermissions(rootId, organizationId, iamAdmin.membership, [], "root-remove")).resolves.toBe(true);
    expect(await store!.listIamAdmins(rootId, organizationId)).toEqual([]);
    await store!.recordAction(rootId, organizationId, "GET", "/knowledge/published", 200, "root-audit");
    // Counted by this test's own request ids, so the result does not depend on other tests.
    const audit = await admin!.query<{ request_id: string; event_type: string }>(`SELECT details->>'requestId' AS request_id,
        event_type FROM arden.audit_event WHERE organization_id = $1 AND actor_id = $2
       AND details->>'requestId' = ANY($3::text[]) ORDER BY request_id`,
    [organizationId, rootMembership, ["root-audit", "root-iam-2", "root-remove", "root-self"]]);
    // Two accepted changes and one Root action; the refused attempt on Root itself writes nothing.
    expect(audit.rows).toEqual([{ request_id: "root-audit", event_type: "ROOT_ACTION" },
      { request_id: "root-iam-2", event_type: "IAM_ADMIN_PERMISSIONS_SET" },
      { request_id: "root-remove", event_type: "IAM_ADMIN_PERMISSIONS_SET" }]);
  });
});
