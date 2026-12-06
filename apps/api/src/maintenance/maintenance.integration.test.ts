import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ArdenRepository } from "../db/repository.js";
import { MaintenanceCaseService } from "./case-service.js";
import { MaintenanceError } from "./contracts.js";
import { comparisonPdf } from "../knowledge/pdf-text.test-support.js";
import { PgIndexGenerationStore } from "../indexing/store.js";

// Requires a disposable, fully migrated arden_test_* database reached by its owner login (CI's
// ARDEN_TEST_DATABASE_URL). The service runs through a restricted login created for this file only.
const adminUrl = process.env.ARDEN_TEST_DATABASE_URL;
const runtimeLogin = `arden_test_maintenance_${randomUUID().replaceAll("-", "")}`;
const runtimePassword = randomUUID();
let runtimeRoleCreated = false;
const org = "11111111-1111-4111-8111-111111111111";
const otherOrg = "22222222-2222-4222-8222-222222222222";
const department = "33333333-3333-4333-8333-333333333311";
const documentId = "33333333-3333-4333-8333-333333333333";
const versionId = "44444444-4444-4444-8444-444444444444";
const readerSelectionId = "55555555-5555-4555-8555-555555555555";
const reporter = { userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", membershipId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
const author = { userId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", membershipId: "ffffffff-ffff-4fff-8fff-ffffffffffff" };
const reviewer = { userId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", membershipId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" };
const rival = { userId: "12121212-1212-4212-8212-121212121212", membershipId: "13131313-1313-4313-8313-131313131313" };
const admin = { userId: "14141414-1414-4414-8414-141414141414", membershipId: "15151515-1515-4515-8515-151515151515" };
const next = { userId: "16161616-1616-4616-8616-161616161616", membershipId: "17171717-1717-4717-8717-171717171717" };
const outsider = { userId: "23232323-2323-4232-8232-232323232323", membershipId: "24242424-2424-4242-8242-242424242424" };
const hash = "ab".repeat(32);

let pool: Pool | null = null;
const adminPool = adminUrl ? new Pool({ connectionString: adminUrl, max: 1 }) : null;

async function assertDisposable(target: Pool, label: string) {
  const identity = await target.query<{ database_name: string; superuser: boolean; bypass: boolean }>(`
    SELECT current_database() AS database_name, r.rolsuper AS superuser, r.rolbypassrls AS bypass
      FROM pg_roles r WHERE r.rolname = current_user`);
  const row = identity.rows[0];
  if (!row || !/^arden_test_[a-z0-9_]+$/.test(row.database_name)) {
    throw new Error(`${label} must use a disposable arden_test_* database`);
  }
  return row;
}

async function seed(target: Pool) {
  const client = await target.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query("SET LOCAL search_path TO arden, public");
    await client.query(`DELETE FROM notification_outbox WHERE organization_id = $1`, [org]);
    await client.query(`DELETE FROM notification WHERE organization_id = $1`, [org]);
    await client.query(`DELETE FROM case_event WHERE organization_id = $1`, [org]);
    await client.query(`DELETE FROM case_intake_key WHERE organization_id = $1`, [org]);
    await client.query(`DELETE FROM maintenance_case WHERE organization_id = $1`, [org]);
    await client.query(`DELETE FROM current_publication WHERE organization_id = ANY($1::uuid[])`, [[org, otherOrg]]);
    await client.query(`DELETE FROM published_version WHERE id = $1`, [versionId]);
    await client.query(`DELETE FROM review_submission WHERE organization_id = $1`, [org]);
    await client.query(`DELETE FROM working_version WHERE document_id = $1`, [documentId]);
    await client.query(`DELETE FROM company_document WHERE organization_id = $1`, [org]);
    await client.query(`DELETE FROM reader_policy WHERE id = $1`, [readerSelectionId]);
    await client.query(`DELETE FROM knowledge_base WHERE organization_id = $1`, [org]);
    await client.query(`DELETE FROM reviewer_grant WHERE organization_id = $1`, [org]);
    await client.query(`DELETE FROM role_assignment WHERE membership_id = ANY($1::uuid[])`,
      [[reporter.membershipId, author.membershipId, reviewer.membershipId, rival.membershipId, admin.membershipId, next.membershipId, outsider.membershipId]]);
    await client.query(`DELETE FROM department_membership WHERE membership_id = ANY($1::uuid[])`, [[author.membershipId]]);
    await client.query(`DELETE FROM role_permission WHERE role_id IN (SELECT id AS role_id FROM role WHERE organization_id = $1)`, [org]);
    await client.query(`DELETE FROM role WHERE organization_id = $1`, [org]);
    await client.query(`DELETE FROM access_scope WHERE organization_id = ANY($1::uuid[])`, [[org, otherOrg]]);
    await client.query(`DELETE FROM membership WHERE organization_id = ANY($1::uuid[])`, [[org, otherOrg]]);
    await client.query(`DELETE FROM department WHERE organization_id = $1`, [org]);
    await client.query(`DELETE FROM organization WHERE id = ANY($1::uuid[])`, [[org, otherOrg]]);
    await client.query(`DELETE FROM account WHERE id = ANY($1::uuid[])`,
      [[reporter.userId, author.userId, reviewer.userId, rival.userId, admin.userId, next.userId, outsider.userId]]);

    await client.query(`INSERT INTO organization (id, name, slug) VALUES
      ($1, 'Flow 4 disposable', 'flow4-disposable'), ($2, 'Flow 4 other', 'flow4-other')`, [org, otherOrg]);
    await client.query(`INSERT INTO account (id, email, full_name) VALUES
      ($1, 'flow4-reporter@example.test', 'Synthetic Reporter'),
      ($2, 'flow4-author@example.test', 'Synthetic Author'),
      ($3, 'flow4-reviewer@example.test', 'Synthetic Reviewer'),
      ($4, 'flow4-rival@example.test', 'Synthetic Rival'),
      ($5, 'flow4-admin@example.test', 'Synthetic Admin'),
      ($6, 'flow4-next@example.test', 'Synthetic Next'),
      ($7, 'flow4-outsider@example.test', 'Synthetic Outsider')`,
    [reporter.userId, author.userId, reviewer.userId, rival.userId, admin.userId, next.userId, outsider.userId]);
    await client.query(`INSERT INTO membership (id, organization_id, account_id) VALUES
      ($1, $8, $9), ($2, $8, $10), ($3, $8, $11), ($4, $8, $12), ($5, $8, $13), ($6, $8, $14), ($7, $15, $16)`,
    [reporter.membershipId, author.membershipId, reviewer.membershipId, rival.membershipId, admin.membershipId, next.membershipId,
      outsider.membershipId, org, reporter.userId, author.userId, reviewer.userId, rival.userId, admin.userId, next.userId,
      otherOrg, outsider.userId]);
    await client.query(`INSERT INTO reader_policy (id, organization_id, mode)
      VALUES ($1, $2, 'ORGANIZATION')`, [readerSelectionId, org]);
    const departmentRole = await client.query<{ role_id: string }>(`INSERT INTO role (organization_id, code, name, is_system)
      VALUES ($1, 'DEPT_DEFAULT_FLOW4', 'Support Member', false) RETURNING id AS role_id`, [org]);
    await client.query(`INSERT INTO department (id, organization_id, code, name, default_role_id)
      VALUES ($1, $2, 'SUPPORT', 'Support', $3)`, [department, org, departmentRole.rows[0]?.role_id]);
    await client.query(`INSERT INTO department_membership (membership_id, department_id, is_primary, status)
      VALUES ($1, $2, true, 'ACTIVE')`, [author.membershipId, department]);
    const scope = await client.query<{ access_scope_id: string }>(`INSERT INTO access_scope (organization_id, scope)
      VALUES ($1, 'ORGANIZATION') RETURNING id AS access_scope_id`, [org]);
    await client.query(`INSERT INTO role_assignment (membership_id, role_id, access_scope_id)
      SELECT $1, id, $2 FROM role WHERE is_system AND organization_id IS NULL AND code IN ('ORG_ADMIN', 'IAM_MEMBERS', 'IAM_DEPARTMENTS', 'IAM_REVIEWER_GRANTS', 'IAM_DOCUMENT_GOVERNANCE', 'IAM_SHARING')`,
    [admin.membershipId, scope.rows[0]?.access_scope_id]);
    await client.query(`INSERT INTO reviewer_grant (organization_id, reviewer_id, granted_by_id,
        classifications, scope)
      VALUES ($1, $2, $5, ARRAY['INTERNAL'], 'ORGANIZATION'),
             ($1, $3, $5, ARRAY['INTERNAL'], 'ORGANIZATION'),
             ($1, $4, $5, ARRAY['INTERNAL'], 'ORGANIZATION')`,
    [org, reviewer.membershipId, rival.membershipId, next.membershipId, admin.membershipId]);
    await client.query(`INSERT INTO company_document (id, organization_id, author_id, title,
        classification, current_version_no, owner_department_id, target_scope)
      VALUES ($1, $2, $3, 'IT Support Guide', 'INTERNAL', 1, $4, 'ORGANIZATION')`,
    [documentId, org, author.membershipId, department]);
    const draftVersion = await client.query<{ shared_draft_version_id: string }>(`INSERT INTO working_version
        (document_id, version_no, file_uri, mime_type, content_hash)
      VALUES ($1, 3, 'arden-private-object://flow4-v3.pdf', 'application/pdf', $2) RETURNING id AS shared_draft_version_id`,
    [documentId, hash]);
    const submission = await client.query<{ submission_id: string }>(`INSERT INTO review_submission (
        private_version_id, working_version_id, submitted_by_id, target_scope, status,
        organization_id, document_id, snapshot_version_no, owner_department_id, title, classification,
        policy_version, file_uri, mime_type, content_hash, submit_request_id,
        publication_state, review_rule, request_type, proposed_reader_policy_id, approved_reader_policy_id)
      VALUES (NULL, $1, $2, 'ORGANIZATION', 'APPROVED', $3, $4, 3, $5, 'IT Support Guide', 'INTERNAL',
        1, 'arden-private-object://flow4-v3.pdf', 'application/pdf', $6, $7, 'ACTIVE', 'GRANT_SCOPE', 'CONTENT', $8, $8)
      RETURNING id AS submission_id`,
    [draftVersion.rows[0]?.shared_draft_version_id, author.membershipId, org, documentId, department, hash, randomUUID(),
      readerSelectionId]);
    const knowledgeBase = await client.query<{ knowledge_base_id: string }>(`INSERT INTO knowledge_base
        (organization_id, name, scope) VALUES ($1, 'Flow 4 guide', 'ORGANIZATION') RETURNING id AS knowledge_base_id`, [org]);
    await client.query(`INSERT INTO published_version (id, review_submission_id, knowledge_base_id,
        title, version_no, file_uri, content_hash, document_id, classification, owner_department_id,
        valid_from, author_id, reader_policy_id)
      VALUES ($1, $2, $3, 'IT Support Guide', 3, 'arden-private-object://flow4-v3.pdf', $4, $5, 'INTERNAL', $6, now(), $7, $8)`,
    [versionId, submission.rows[0]?.submission_id, knowledgeBase.rows[0]?.knowledge_base_id, hash, documentId, department,
      author.membershipId, readerSelectionId]);
    await client.query(`INSERT INTO current_publication (document_id, organization_id, published_version_id,
        target_scope, valid_from, reader_policy_id)
      VALUES ($1, $2, $3, 'ORGANIZATION', now(), $4)`, [documentId, org, versionId, readerSelectionId]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

describe.skipIf(!adminUrl)("maintenance manual path on disposable PostgreSQL", () => {
  let service: MaintenanceCaseService;

  beforeAll(async () => {
    if (!adminPool) throw new Error("ARDEN_TEST_DATABASE_URL was not provided");
    const owner = await assertDisposable(adminPool, "ARDEN_TEST_DATABASE_URL");
    if (!owner.superuser) throw new Error("Fixture setup needs the owner connection on the disposable target");
    // Identifier and password are generated UUIDs, never caller input; the role exists only on this target.
    await adminPool.query(`CREATE ROLE ${runtimeLogin} LOGIN PASSWORD '${runtimePassword}' NOSUPERUSER NOBYPASSRLS NOINHERIT`);
    runtimeRoleCreated = true;
    await adminPool.query(`GRANT arden_runtime TO ${runtimeLogin}`);
    const runtimeUrl = new URL(adminUrl!);
    runtimeUrl.username = runtimeLogin;
    runtimeUrl.password = runtimePassword;
    pool = new Pool({ connectionString: runtimeUrl.href, max: 6, connectionTimeoutMillis: 5000 });
    const runtime = await assertDisposable(pool, "the restricted runtime login");
    if (runtime.superuser || runtime.bypass) throw new Error("The maintenance check connection must be the restricted API login");
    service = new MaintenanceCaseService(new ArdenRepository(pool, {
      read: async () => "Line 1\nLine 2",
      readPdf: async () => comparisonPdf("Line 1. Line 2. Open the retired portal URL."),
    }).maintenance);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL ROLE arden_runtime");
      const role = await client.query<{ actor: string }>("SELECT current_user AS actor");
      await client.query("ROLLBACK");
      if (role.rows[0]?.actor !== "arden_runtime") throw new Error("The API login cannot assume arden_runtime");
    } finally {
      client.release();
    }
    await seed(adminPool);
  });

  afterAll(async () => {
    await pool?.end();
    if (runtimeRoleCreated) await adminPool?.query(`DROP ROLE IF EXISTS ${runtimeLogin}`);
    await adminPool?.end();
  });

  it("pages migrated Closed reports across tied timestamps without exposing another member's history", async () => {
    await adminPool!.query(`WITH cases AS (
      INSERT INTO arden.maintenance_case (organization_id, origin, reporter_id, document_id,
        published_version_id, content_hash, title, description, review_department_id, classification, author_id,
        assignee_id, reporter_status, outcome, reporter_explanation, first_claimed_at, created_at, resolved_at)
      SELECT $1, 'READER_REPORT', $4, $2, $3, $6, 'IT Support Guide', 'Closed ' || n, $7, 'INTERNAL', $8,
        $5, 'Resolved', 'NO_CHANGE_NEEDED', 'Historical disposition.', '2026-01-02 UTC', '2026-01-01 UTC', '2026-01-02 UTC'
        FROM generate_series(1, 205) n RETURNING id AS case_id
    ), imports AS (
      INSERT INTO arden.case_event (organization_id, case_id, sequence, actor_id,
        event_type, visibility, message, occurred_at, source_report_id)
      SELECT $1, case_id, 1, $4, 'IMPORTED', 'PUBLIC', 'Imported from an existing report.', '2026-01-01 UTC', case_id
        FROM cases
    )
    INSERT INTO arden.case_event (id, organization_id, case_id, sequence,
      actor_id, event_type, visibility, message, occurred_at)
    SELECT case_id, $1, case_id, 2, $5, 'RESOLVED', 'PUBLIC', 'The historical report was dismissed.', '2026-01-02 UTC'
      FROM cases`, [org, documentId, versionId, reporter.membershipId, admin.membershipId, hash, department, author.membershipId]);
    const repository = new ArdenRepository(pool!);
    const first = await repository.listClosedPublicationReports(admin.userId, org, null);
    expect(first?.items).toHaveLength(200);
    expect(first?.nextCursor).toBe(first?.items.at(-1)?.id);
    const second = await repository.listClosedPublicationReports(admin.userId, org, first!.nextCursor);
    expect(second?.items).toHaveLength(5);
    expect(second?.nextCursor).toBeNull();
    expect(new Set([...first!.items, ...second!.items].map((item) => item.id)).size).toBe(205);
    expect(second?.items.every((item) => item.resolution === "DISMISSED" && !item.canView)).toBe(true);
    await expect(repository.listClosedPublicationReports(reporter.userId, org, first!.nextCursor))
      .resolves.toEqual({ items: [], nextCursor: null });
    await expect(repository.listClosedPublicationReports(outsider.userId, otherOrg, first!.nextCursor))
      .resolves.toEqual({ items: [], nextCursor: null });
  });

  it("keeps one open case for the legacy endpoint after migration", async () => {
    const message = "The legacy guidance needs a check.";
    const submit = (text: string) => service.acceptLegacyReport(next.userId, org,
      { documentId, publishedVersionId: versionId, message: text });
    const existing = await submit(message);
    await expect(submit(message)).rejects.toMatchObject({ code: "CONFLICT" });

    const close = async (caseId: string) => {
      const claimed = await service.claimCase(reviewer.userId, org, caseId, 1, randomUUID());
      if (claimed.kind !== "assigned") throw new Error("expected the reviewer to claim the case");
      return service.decideNoChange(reviewer.userId, org, caseId, claimed.revision,
        "The guidance is still correct.", "Checked the exact version.", randomUUID());
    };
    await close(existing.caseId);

    const concurrent = await Promise.allSettled([submit(message), submit("Another wording for the same document.")]);
    expect(concurrent.filter((item) => item.status === "fulfilled")).toHaveLength(1);
    const winner = concurrent.find((item) => item.status === "fulfilled")?.value;
    const rejected = concurrent.find((item) => item.status === "rejected");
    expect(rejected?.reason).toMatchObject({ code: "CONFLICT" });
    if (winner?.kind !== "reporter") throw new Error("expected one visible new report");

    await close(winner.caseId);
    const repeat = await submit(winner.description);
    expect(repeat).toMatchObject({ reporterStatus: "Submitted" });
    expect(repeat.caseId).not.toBe(winner.caseId);
  }, 30_000);

  it("proves report, one claim, reassignment, no change, and hidden history", async () => {
    const reportKey = randomUUID();
    const input = { origin: "READER_REPORT" as const, documentId, publishedVersionId: versionId, description: "Step 3 is wrong." };
    const created = await service.createCase(reporter.userId, org, input, reportKey);
    const replay = await service.createCase(reporter.userId, org, input, reportKey);
    expect(replay).toMatchObject({ caseId: created.caseId, kind: "reporter" });
    const notices = await adminPool!.query<{ recipient: string }>(`
      SELECT recipient_id AS recipient FROM arden.notification
       WHERE resource_id = $1 AND event_type = 'MAINTENANCE_CASE_UPDATED' AND event_key = $2`,
    [created.caseId, `maintenance:submitted:${created.caseId}`]);
    expect(notices.rows.map(({ recipient }) => recipient).sort())
      .toEqual([reviewer.membershipId, rival.membershipId, next.membershipId].sort());
    await expect(service.listCases(reviewer.userId, org, "queue"))
      .resolves.toContainEqual(expect.objectContaining({ caseId: created.caseId, unread: true }));
    const before = await adminPool!.query<{ cases: string; events: string }>(`
      SELECT count(*)::text AS cases, (SELECT count(*) FROM arden.case_event WHERE organization_id = $1)::text AS events
        FROM arden.maintenance_case WHERE organization_id = $1`, [org]);

    await expect(service.createCase(outsider.userId, otherOrg, input, randomUUID())).rejects.toMatchObject({ code: "DENIED" });
    await expect(service.getCase(outsider.userId, otherOrg, created.caseId)).rejects.toBeInstanceOf(MaintenanceError);
    await expect(service.claimCase(author.userId, org, created.caseId, 1, randomUUID())).rejects.toMatchObject({ code: "DENIED" });
    const raced = await Promise.allSettled([
      service.claimCase(reviewer.userId, org, created.caseId, 1, randomUUID()),
      service.claimCase(rival.userId, org, created.caseId, 1, randomUUID()),
    ]);
    const won = raced.find((result) => result.status === "fulfilled");
    const lost = raced.find((result) => result.status === "rejected");
    if (!won || won.status !== "fulfilled" || !lost || lost.status !== "rejected") throw new Error("expected exactly one claim to win");
    const winner = won.value;
    expect(winner).toMatchObject({ kind: "assigned", reporterStatus: "In Progress" });
    expect([reviewer.membershipId, rival.membershipId]).toContain(winner.kind === "assigned" ? winner.assigneeMembershipId : "");
    expect(lost.reason).toMatchObject({ code: expect.stringMatching(/^(CONFLICT|STALE)$/) });
    const afterRace = await adminPool!.query<{ cases: string; events: string }>(`
      SELECT count(*)::text AS cases, (SELECT count(*) FROM arden.case_event WHERE organization_id = $1)::text AS events
        FROM arden.maintenance_case WHERE organization_id = $1`, [org]);
    expect(afterRace.rows[0]?.cases).toBe(before.rows[0]?.cases);
    expect(Number(afterRace.rows[0]?.events)).toBeGreaterThan(Number(before.rows[0]?.events));

    if (winner.kind !== "assigned") throw new Error("expected the claim winner to see the assigned case");
    await expect(service.listEligibleReviewers(reporter.userId, org, created.caseId)).rejects.toMatchObject({ code: "DENIED" });
    const choices = await service.listEligibleReviewers(admin.userId, org, created.caseId);
    expect(choices).toContainEqual({ membershipId: next.membershipId, displayName: "Synthetic Next" });
    expect(choices.some((item) => item.membershipId === author.membershipId)).toBe(false);
    const former = winner.assigneeMembershipId === reviewer.membershipId ? reviewer : rival;
    const privateNote = {
      expectedRevision: winner.revision, audience: "REVIEWER" as const, message: "Internal correction.",
      anchor: { versionId, page: 1, passage: "Line 2" },
    };
    const command = randomUUID();
    await expect(service.postDiscussion(former.userId, org, created.caseId, {
      ...privateNote, anchor: { versionId, page: 1, passage: "Text absent from the pinned version." },
    }, randomUUID())).rejects.toMatchObject({ code: "INVALID" });
    await service.postDiscussion(former.userId, org, created.caseId, privateNote, command);
    await service.postDiscussion(former.userId, org, created.caseId, privateNote, command);
    await service.postDiscussion(former.userId, org, created.caseId, {
      ...privateNote, audience: "REPORTER", message: "Which line needs changing?",
    }, randomUUID());
    await expect(service.postDiscussion(reporter.userId, org, created.caseId, privateNote, randomUUID())).rejects.toMatchObject({ code: "DENIED" });
    await service.postDiscussion(reporter.userId, org, created.caseId, {
      expectedRevision: winner.revision, audience: "REPORTER", message: "Line 2 needs the correction.",
    }, randomUUID());
    const reporterDiscussion = await service.listActivity(reporter.userId, org, created.caseId, "discussion", null);
    expect(reporterDiscussion.items).toMatchObject([
      { message: "Which line needs changing?", anchor: { versionId, page: 1, passage: "Line 2" } },
      { message: "Line 2 needs the correction.", author: "Reporter" },
    ]);
    const reviewerDiscussion = await service.listActivity(former.userId, org, created.caseId, "discussion", null);
    expect(reviewerDiscussion.items.filter(item => item.message === "Internal correction.")).toHaveLength(1);
    const reporterChat = await service.listActivity(reporter.userId, org, created.caseId, "discussion", null, "REPORTER");
    expect(reporterChat.recipient).toMatchObject({ role: "Assigned reviewer", assigned: true, displayName: expect.stringMatching(/^Synthetic /) });
    expect(reporterChat.items).toMatchObject([{ mine: false }, { mine: true }]);
    const reviewerChat = await service.listActivity(former.userId, org, created.caseId, "discussion", null, "REPORTER");
    expect(reviewerChat.recipient).toEqual({ role: "Reporter", assigned: true, displayName: "Synthetic Reporter" });
    expect(reviewerChat.items).toMatchObject([{ mine: true }, { mine: false }]);
    const notes = await service.listActivity(former.userId, org, created.caseId, "discussion", null, "REVIEWER");
    expect(notes.items).toMatchObject([{ mine: true, message: "Internal correction." }]);
    await expect(service.listActivity(reporter.userId, org, created.caseId, "discussion", null, "REVIEWER"))
      .rejects.toMatchObject({ code: "DENIED" });
    // Direct runtime SQL checks for migration 0118: restrictive read/write RLS and ck_case_event_details.
    const runtimeClient = await pool!.connect();
    try {
      await runtimeClient.query("BEGIN");
      await runtimeClient.query("SET LOCAL ROLE arden_runtime");
      await runtimeClient.query("SET LOCAL search_path TO arden, public");
      await runtimeClient.query("SELECT set_config('arden.organization_id', $1, true), set_config('arden.actor_id', $2, true)",
        [org, reporter.userId]);
      const directReviewerComments = await runtimeClient.query(
        `SELECT id FROM case_event WHERE case_id = $1 AND details->>'kind' = 'COMMENT' AND details->>'audience' = 'REVIEWER'`,
        [created.caseId],
      );
      expect(directReviewerComments.rows).toEqual([]);
      await expect(runtimeClient.query(
        `INSERT INTO case_event (id, organization_id, case_id, sequence, actor_id, event_type, visibility, message, details, occurred_at)
         VALUES (gen_random_uuid(), $1, $2, 9901, $3, 'MESSAGE', 'REVIEWER', 'Sneak note.',
                 jsonb_build_object('kind', 'COMMENT', 'audience', 'REVIEWER', 'body', 'Should fail RLS'), now())`,
        [org, created.caseId, reporter.membershipId],
      )).rejects.toThrow(/row-level security/i);
      await runtimeClient.query("ROLLBACK");
    } finally {
      runtimeClient.release();
    }
    await expect(adminPool!.query(
      `INSERT INTO arden.case_event (id, organization_id, case_id, sequence, actor_id, event_type, visibility, message, details, occurred_at)
       VALUES (gen_random_uuid(), $1, $2, 9902, $3, 'MESSAGE', 'PUBLIC', 'Invalid body.',
               jsonb_build_object('kind', 'COMMENT', 'audience', 'REPORTER', 'body', '   '), now())`,
      [org, created.caseId, reporter.membershipId],
    )).rejects.toThrow(/ck_case_event_details/);
    await expect(adminPool!.query(
      `INSERT INTO arden.case_event (id, organization_id, case_id, sequence, actor_id, event_type, visibility, message, details, occurred_at)
       VALUES (gen_random_uuid(), $1, $2, 9903, $3, 'MESSAGE', 'PUBLIC', 'Mismatched visibility.',
               jsonb_build_object('kind', 'COMMENT', 'audience', 'REVIEWER', 'body', 'Private in public'), now())`,
      [org, created.caseId, former.membershipId],
    )).rejects.toThrow(/ck_case_event_details/);
    await adminPool!.query(`INSERT INTO arden.case_event
      (id, organization_id, case_id, sequence, actor_id, event_type, visibility, message, details, occurred_at)
      SELECT gen_random_uuid(), $1, $2, initial.sequence + n, $3, 'MESSAGE', 'PUBLIC', 'Reporter replied.',
        jsonb_build_object('kind', 'COMMENT', 'audience', 'REPORTER', 'body', 'Follow-up ' || n), now()
      FROM (SELECT max(sequence) AS sequence FROM arden.case_event WHERE case_id=$2) initial
      CROSS JOIN generate_series(1, 21) n`, [org, created.caseId, reporter.membershipId]);
    const latest = await service.listActivity(reporter.userId, org, created.caseId, "discussion", null, "REPORTER");
    expect(latest.items).toHaveLength(20);
    expect(latest.items[0]?.message).toBe("Follow-up 2");
    expect(latest.items.at(-1)?.message).toBe("Follow-up 21");
    expect(latest.nextCursor).toBe(String(latest.items[0]?.sequence));
    const earlier = await service.listActivity(reporter.userId, org, created.caseId, "discussion", latest.nextCursor, "REPORTER");
    expect(earlier.items.map(entry => entry.message)).toEqual(["Which line needs changing?", "Line 2 needs the correction.", "Follow-up 1"]);
    await expect(service.listActivity(admin.userId, org, created.caseId, "discussion", null)).rejects.toMatchObject({ code: "DENIED" });
    const timeline = await service.listActivity(former.userId, org, created.caseId, "audit", null);
    expect(timeline.items.map(item => item.message)).toEqual(["Case submitted.", "Review claimed."]);
    const moved = await service.reassignCase(admin.userId, org, created.caseId, winner.revision, next.membershipId, "Coverage changed.", randomUUID());
    if (moved.kind !== "assigned") throw new Error("expected the admin to see the reassigned case");
    await expect(service.listActivity(former.userId, org, created.caseId, "discussion", null)).rejects.toMatchObject({ code: "DENIED" });
    await expect(service.listActivity(next.userId, org, created.caseId, "discussion", null))
      .resolves.toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ message: "Internal correction." })]) });
    await expect(service.listActivity(next.userId, org, created.caseId, "discussion", null, "REVIEWER"))
      .resolves.toMatchObject({ items: [{ mine: false, message: "Internal correction." }] });
    await expect(service.decideNoChange(former.userId, org, created.caseId, winner.revision,
      "Nothing to change.", "Former reviewer note.", randomUUID())).rejects.toMatchObject({ code: "DENIED" });
    await expect(service.decideNoChange(next.userId, org, created.caseId, winner.revision,
      "Nothing to change.", "Stale note.", randomUUID())).rejects.toMatchObject({ code: "STALE" });
    const resolved = await service.decideNoChange(next.userId, org, created.caseId, moved.revision,
      "The published step is still correct.", "Checked the source note.", randomUUID());
    expect(resolved).toMatchObject({ reporterStatus: "Resolved" });
    const reporterHistory = await service.listHistory(reporter.userId, org, created.caseId, null);
    expect(reporterHistory.nextCursor).not.toBeNull();
    const reporterHistoryTail = await service.listHistory(reporter.userId, org, created.caseId, reporterHistory.nextCursor);
    const reporterHistoryMessages = [...reporterHistory.items, ...reporterHistoryTail.items].map(item => item.message);
    expect(reporterHistoryMessages).toContain("The published step is still correct.");
    expect(reporterHistoryMessages).not.toContain("Checked the source note.");
    const firstPage = await service.listHistory(next.userId, org, created.caseId, null);
    expect(firstPage.items.length).toBeGreaterThan(0);

    await adminPool!.query(`DELETE FROM arden.current_publication WHERE document_id = $1`, [documentId]);
    const hidden = await service.getCase(reporter.userId, org, created.caseId);
    expect(hidden).toEqual({ kind: "minimal", caseId: created.caseId, reporterStatus: "Resolved", unread: false });
    await expect(service.listHistory(reporter.userId, org, created.caseId, null)).resolves.toEqual({ items: [], nextCursor: null });
    await expect(service.listActivity(reporter.userId, org, created.caseId, "discussion", null)).resolves.toEqual({ items: [], nextCursor: null });
  }, 30_000);

  it("enforces ADR 0045 Root/IAM governance, expiry, RLS hardening, and batched pagination (T-19)", async () => {
    await seed(adminPool!);
    const rootActor = { userId: "31313131-3131-4131-8131-313131313131", membershipId: "32323232-3232-4232-8232-323232323232" };
    const doc2 = "34343434-3434-4434-8434-343434343434";
    const doc2Version = "35353535-3535-4535-8535-353535353535";

    const setupClient = await adminPool!.connect();
    try {
      await setupClient.query("BEGIN");
      await setupClient.query("SET LOCAL session_replication_role = replica");
      await setupClient.query("SET LOCAL search_path TO arden, public");
      await setupClient.query(`DELETE FROM published_version WHERE id = $1`, [doc2Version]);
      await setupClient.query(`DELETE FROM working_version WHERE document_id = $1`, [doc2]);
      await setupClient.query(`DELETE FROM company_document WHERE id = $1`, [doc2]);
      await setupClient.query(`DELETE FROM role_assignment WHERE membership_id = $1`, [rootActor.membershipId]);
      await setupClient.query(`DELETE FROM membership WHERE id = $1`, [rootActor.membershipId]);
      await setupClient.query(`DELETE FROM account WHERE id = $1`, [rootActor.userId]);
      await setupClient.query(`INSERT INTO account (id, email, full_name) VALUES ($1, $2, 'Synthetic Root')`,
        [rootActor.userId, `root+${rootActor.userId}@root.arden.invalid`]);
      await setupClient.query(`INSERT INTO membership (id, organization_id, account_id) VALUES ($1, $2, $3)`, [rootActor.membershipId, org, rootActor.userId]);
      const scopeRow = await setupClient.query<{ id: string }>(`SELECT id FROM access_scope WHERE organization_id = $1 AND scope = 'ORGANIZATION' LIMIT 1`, [org]);
      const scopeId = scopeRow.rows[0]!.id;
      await setupClient.query(`INSERT INTO role_assignment (membership_id, role_id, access_scope_id)
        SELECT $1, id, $2 FROM role WHERE is_system AND organization_id IS NULL
           AND code IN ('ROOT', 'ORG_ADMIN', 'IAM_MEMBERS', 'IAM_DEPARTMENTS', 'IAM_REVIEWER_GRANTS', 'IAM_DOCUMENT_GOVERNANCE', 'IAM_SHARING')`,
      [rootActor.membershipId, scopeId]);
      // Grant author ORG_ADMIN + IAM_SELF_APPROVAL (no reviewer_grant) to prove own-authored self-review without widening scope.
      await setupClient.query(`INSERT INTO role_assignment (membership_id, role_id, access_scope_id)
        SELECT $1, id, $2 FROM role WHERE is_system AND organization_id IS NULL AND code IN ('ORG_ADMIN', 'IAM_SELF_APPROVAL')`, [author.membershipId, scopeId]);
      // Seed a second document authored by `next` so we can verify author(IAM_SELF_APPROVAL) cannot touch it and test expiry.
      await setupClient.query(`INSERT INTO company_document (id, organization_id, author_id, title,
          classification, current_version_no, owner_department_id, target_scope)
        VALUES ($1, $2, $3, 'Expiring Handbook', 'INTERNAL', 1, $4, 'ORGANIZATION')`, [doc2, org, next.membershipId, department]);
      const dv2 = await setupClient.query<{ id: string }>(`INSERT INTO working_version (document_id, version_no, file_uri, mime_type, content_hash)
        VALUES ($1, 1, 'arden-private-object://flow4-doc2-v1', 'text/plain', $2) RETURNING id`, [doc2, hash]);
      const sub2 = await setupClient.query<{ id: string }>(`INSERT INTO review_submission (
          private_version_id, working_version_id, submitted_by_id, target_scope, status,
          organization_id, document_id, snapshot_version_no, owner_department_id, title, classification,
          policy_version, file_uri, mime_type, content_hash, submit_request_id,
          publication_state, review_rule, request_type, proposed_reader_policy_id, approved_reader_policy_id)
        VALUES (NULL, $1, $2, 'ORGANIZATION', 'APPROVED', $3, $4, 1, $5, 'Expiring Handbook', 'INTERNAL',
          1, 'arden-private-object://flow4-doc2-v1', 'text/plain', $6, $7, 'ACTIVE', 'GRANT_SCOPE', 'CONTENT', $8, $8)
        RETURNING id`, [dv2.rows[0]!.id, next.membershipId, org, doc2, department, hash, randomUUID(), readerSelectionId]);
      const kb = await setupClient.query<{ id: string }>(`SELECT id FROM knowledge_base WHERE organization_id = $1 LIMIT 1`, [org]);
      await setupClient.query(`INSERT INTO published_version (id, review_submission_id, knowledge_base_id,
          title, version_no, file_uri, content_hash, document_id, classification, owner_department_id,
          valid_from, author_id, reader_policy_id)
        VALUES ($1, $2, $3, 'Expiring Handbook', 1, 'arden-private-object://flow4-doc2-v1', $4, $5, 'INTERNAL', $6, now(), $7, $8)`,
      [doc2Version, sub2.rows[0]!.id, kb.rows[0]!.id, hash, doc2, department, next.membershipId, readerSelectionId]);
      await setupClient.query(`INSERT INTO current_publication (document_id, organization_id, published_version_id,
          target_scope, valid_from, reader_policy_id)
        VALUES ($1, $2, $3, 'ORGANIZATION', now(), $4)`, [doc2, org, doc2Version, readerSelectionId]);
      await setupClient.query("COMMIT");
    } catch (error) {
      await setupClient.query("ROLLBACK");
      throw error;
    } finally {
      setupClient.release();
    }

    // 1. IAM_DOCUMENT_GOVERNANCE admin (no grant) is triage-only: cannot claim or read original.
    const c1 = await service.createCase(reporter.userId, org, {
      origin: "READER_REPORT", documentId, publishedVersionId: versionId, description: "Check section 1",
    }, randomUUID());
    await expect(service.claimCase(admin.userId, org, c1.caseId, 1, randomUUID())).rejects.toMatchObject({ code: "DENIED" });
    await expect(service.readOriginal(admin.userId, org, c1.caseId, versionId)).rejects.toMatchObject({ code: "DENIED" });

    // 2. Root sees case, triggers B4 DOCUMENT_INSPECTED notice on readOriginal, claims & resolves (selfApproved: false).
    const rootQueue = await service.listCasesPage(rootActor.userId, org, "queue", { limit: 10 });
    expect(rootQueue.items.some((item) => item.caseId === c1.caseId && item.kind === "assigned" && item.canClaim)).toBe(true);
    await service.readOriginal(rootActor.userId, org, c1.caseId, versionId);
    const b4Notice = await adminPool!.query<{ recipient_id: string }>(`
      SELECT recipient_id FROM arden.notification
       WHERE organization_id = $1 AND event_type = 'DOCUMENT_INSPECTED' AND resource_id = $2`, [org, documentId]);
    expect(b4Notice.rows.map((r) => r.recipient_id)).toContain(author.membershipId);
    const rootClaimed = await service.claimCase(rootActor.userId, org, c1.caseId, 1, randomUUID());
    await expect(service.listActivity(reporter.userId, org, c1.caseId, "discussion", null, "REPORTER"))
      .resolves.toMatchObject({ recipient: { role: "Assigned reviewer", assigned: true, displayName: null } });
    if (rootClaimed.kind !== "assigned") throw new Error("expected assigned for Root");
    await service.decideNoChange(rootActor.userId, org, c1.caseId, rootClaimed.revision,
      "Verified accurate.", "Root verified directly.", randomUUID());
    const rootAudit = await adminPool!.query<{ self_approved: string }>(`
      SELECT details->>'selfApproved' AS self_approved FROM arden.audit_event
       WHERE organization_id = $1 AND event_type = 'MAINTENANCE_CASE_RESOLVED' AND details->>'caseId' = $2`, [org, c1.caseId]);
    expect(rootAudit.rows[0]?.self_approved).toBe("false");

    // 3. IAM_SELF_APPROVAL admin can claim & decide own-authored case (selfApproved: true), NOT someone else's.
    const ownCase = await service.createCase(reporter.userId, org, {
      origin: "READER_REPORT", documentId, publishedVersionId: versionId, description: "Author self-review case",
    }, randomUUID());
    const selfClaimed = await service.claimCase(author.userId, org, ownCase.caseId, 1, randomUUID());
    if (selfClaimed.kind !== "assigned") throw new Error("expected assigned for IAM_SELF_APPROVAL author");
    await service.decideNoChange(author.userId, org, ownCase.caseId, selfClaimed.revision,
      "Confirmed accurate.", "Self-approved under ADR 0043.", randomUUID());
    const selfAudit = await adminPool!.query<{ self_approved: string }>(`
      SELECT details->>'selfApproved' AS self_approved FROM arden.audit_event
       WHERE organization_id = $1 AND event_type = 'MAINTENANCE_CASE_RESOLVED' AND details->>'caseId' = $2`, [org, ownCase.caseId]);
    expect(selfAudit.rows[0]?.self_approved).toBe("true");

    const otherDocCase = await service.createCase(reporter.userId, org, {
      origin: "READER_REPORT", documentId: doc2, publishedVersionId: doc2Version, description: "Other author doc case",
    }, randomUUID());
    await expect(service.claimCase(author.userId, org, otherDocCase.caseId, 1, randomUUID())).rejects.toMatchObject({ code: "DENIED" });

    // 4. Direct SQL RLS hardening under arden_runtime: claim-steal, pre-claim analysis, unauthorized case_link.
    const revClaimed = await service.claimCase(reviewer.userId, org, otherDocCase.caseId, 1, randomUUID());
    if (revClaimed.kind !== "assigned") throw new Error("expected assigned for reviewer");
    const rlsClient = await pool!.connect();
    try {
      await rlsClient.query("BEGIN");
      await rlsClient.query("SET LOCAL ROLE arden_runtime");
      await rlsClient.query("SET LOCAL search_path TO arden, public");
      await rlsClient.query(`SELECT set_config('arden.actor_id', $1, true), set_config('arden.organization_id', $2, true), set_config('arden.org_admin', 'false', true)`, [rival.userId, org]);
      const steal = await rlsClient.query(`UPDATE maintenance_case SET assignee_id = $1 WHERE id = $2`, [rival.membershipId, otherDocCase.caseId]);
      expect(steal.rowCount).toBe(0);
      await expect(rlsClient.query(`INSERT INTO case_analysis (organization_id, case_id, started_by_id, status, input_version_ids, findings, attempt)
        VALUES ($1, $2, $3, 'queued', $4::jsonb, '[]'::jsonb, 1)`, [org, otherDocCase.caseId, rival.membershipId, JSON.stringify([doc2Version])])).rejects.toThrow();
      await rlsClient.query("ROLLBACK");

      await rlsClient.query("BEGIN");
      await rlsClient.query("SET LOCAL ROLE arden_runtime");
      await rlsClient.query("SET LOCAL search_path TO arden, public");
      await rlsClient.query(`SELECT set_config('arden.actor_id', $1, true), set_config('arden.organization_id', $2, true), set_config('arden.org_admin', 'false', true)`, [reporter.userId, org]);
      await expect(rlsClient.query(`INSERT INTO case_link (organization_id, left_case_id, right_case_id) VALUES ($1, $2, $3)`,
        [org, ownCase.caseId < otherDocCase.caseId ? ownCase.caseId : otherDocCase.caseId,
          ownCase.caseId < otherDocCase.caseId ? otherDocCase.caseId : ownCase.caseId])).rejects.toThrow();
      await rlsClient.query("ROLLBACK");
    } finally {
      rlsClient.release();
    }

    // 5. UTC-inclusive expiry: expire doc2Version mid-case -> pinnedVersionExpired: true, decideNoChange -> EXPIRED, new intake -> EXPIRED.
    const expireClient = await adminPool!.connect();
    try {
      await expireClient.query("BEGIN");
      await expireClient.query("SET LOCAL session_replication_role = replica");
      await expireClient.query(`UPDATE arden.published_version SET metadata = '{"expirationDate":"2020-01-01"}'::jsonb WHERE id = $1`, [doc2Version]);
      await expireClient.query("COMMIT");
    } finally {
      expireClient.release();
    }
    const expiredView = await service.getCase(reviewer.userId, org, otherDocCase.caseId);
    expect(expiredView.kind === "assigned" && expiredView.pinnedVersionExpired).toBe(true);
    await expect(service.decideNoChange(reviewer.userId, org, otherDocCase.caseId, revClaimed.revision,
      "Still fine.", "Note.", randomUUID())).rejects.toMatchObject({ code: "EXPIRED" });
    await expect(service.createCase(reporter.userId, org, {
      origin: "READER_REPORT", documentId: doc2, publishedVersionId: doc2Version, description: "Post-expiry report",
    }, randomUUID())).rejects.toMatchObject({ code: "EXPIRED" });

    // 6. Batched cursor pagination across reporter's 3 cases.
    const p1 = await service.listCasesPage(reporter.userId, org, "mine", { limit: 2 });
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = await service.listCasesPage(reporter.userId, org, "mine", { limit: 2, cursor: p1.nextCursor });
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
    expect(new Set([...p1.items, ...p2.items].map((item) => item.caseId)).size).toBe(3);

    // 7. Hybrid case linking (T-21): synchronous intake auto-link, confirm, dismiss, and manual re-link under RLS.
    const report = { origin: "READER_REPORT" as const, documentId, publishedVersionId: versionId,
      description: "VPN client restart instruction step 4 points to the retired portal URL." };
    const requestKey = randomUUID();
    await expect(service.createCase(reporter.userId, org, {
      ...report, anchor: { page: 6, passage: "Unrelated passage" },
    }, requestKey)).rejects.toMatchObject({ code: "REPORT_PAGE_OUT_OF_RANGE" });
    const sim1 = await service.createCase(reporter.userId, org, {
      ...report, anchor: { page: 1, passage: "Open the retired portal URL." },
    }, requestKey);
    const sim2 = await service.createCase(reporter.userId, org, {
      origin: "READER_REPORT", documentId, publishedVersionId: versionId,
      description: "Step 4 VPN client restart instruction still links to the retired portal URL.",
      anchor: { page: 1, passage: "Open the retired protal URL." },
    }, randomUUID());
    const autoLinked = await service.listRelated(reviewer.userId, org, sim2.caseId);
    expect(autoLinked).toContainEqual(expect.objectContaining({ caseId: sim1.caseId, linkOrigin: "SYSTEM_SUGGESTED" }));
    await expect(service.listRelated(reporter.userId, org, sim2.caseId)).rejects.toMatchObject({ code: "DENIED" });

    await service.confirmRelatedLink(reviewer.userId, org, sim2.caseId, sim1.caseId, randomUUID());
    expect(await service.listRelated(reviewer.userId, org, sim2.caseId))
      .toContainEqual(expect.objectContaining({ caseId: sim1.caseId, linkOrigin: "MANUAL" }));

    await service.dismissRelatedLink(reviewer.userId, org, sim2.caseId, sim1.caseId, randomUUID());
    expect((await service.listRelated(reviewer.userId, org, sim2.caseId)).some((item) => item.caseId === sim1.caseId)).toBe(false);
    const sug = await service.listRelatedSuggestions(reviewer.userId, org, sim2.caseId);
    expect(sug.suggestions.some((item) => item.caseId === sim1.caseId)).toBe(false);

    await service.linkRelated(reviewer.userId, org, sim2.caseId, sim1.caseId, randomUUID());
    expect(await service.listRelated(reviewer.userId, org, sim2.caseId))
      .toContainEqual(expect.objectContaining({ caseId: sim1.caseId, linkOrigin: "MANUAL" }));
  }, 30_000);

  it("tracks a claimed correction through an immutable submission, publication and reviewer closure", async () => {
    const repository = new ArdenRepository(pool!);
    const indexing = new PgIndexGenerationStore(adminPool!);
    const created = await repository.createNewKnowledgeDraft(author.userId, org, {
      actorMembershipId: author.membershipId, title: "Synthetic correction guide", classification: "INTERNAL",
      idempotencyKey: randomUUID(), requestId: "correction-fixture",
      content: { sourceUri: "arden-private-object://correction-v1", mimeType: "text/plain", contentHash: hash },
    });
    if (created.kind !== "created") throw new Error(`Draft creation failed: ${created.kind}`);
    const draftId = created.draft.id;
    async function saveUpdate(currentVersion: number, version: string, scope: "ORGANIZATION" | "DEPARTMENT" = "ORGANIZATION") {
      const saved = await repository.updateKnowledgeDraft(author.userId, org, draftId, currentVersion, {
        management: { type: "Guide", version, expirationDate: null, changeNote: "Clarify the guide." },
        targetReaders: scope === "ORGANIZATION" ? { mode: scope } : { mode: scope, departmentId: department },
      }, null, "correction-save");
      if (saved.kind !== "updated") throw new Error(`Draft save failed: ${saved.kind}`);
      return saved.draft.currentVersion;
    }
    async function prepare(submission: Awaited<ReturnType<typeof repository.submitKnowledgeDraft>>, approver = reviewer) {
      if (submission.kind !== "submitted") throw new Error(`Submission failed: ${submission.kind}`);
      const snapshot = submission.submission;
      const approved = await repository.decideReview(approver.userId, org, snapshot.id, "APPROVE", snapshot.snapshotVersionId,
        snapshot.contentHash, null, randomUUID(), "correction-approve");
      if (approved.kind !== "decided") throw new Error(`Approval failed: ${approved.kind}`);
      const worker = randomUUID();
      const job = await indexing.claim(worker, 90);
      if (!job || job.submissionId !== snapshot.id) throw new Error("Unexpected publication job");
      return { job, worker };
    }
    async function publish(submission: Awaited<ReturnType<typeof repository.submitKnowledgeDraft>>, approver = reviewer) {
      const { job, worker } = await prepare(submission, approver);
      return indexing.complete(job, worker, { contractVersion: 1, usageContractVersion: 1, usageEvents: [],
        jobId: job.jobId, generationId: job.generationId, snapshotVersionId: job.snapshotVersionId,
        snapshotContentHash: job.snapshotContentHash, compilerVersion: "semantic-markdown-v1",
        chunkingVersion: "langchain-section-token-v1", embeddingModel: "text-embedding-3-small", embeddingDimensions: 1536,
        markdownContentHash: "d".repeat(64), chunksDigest: "e".repeat(64), chunks: [{ chunkId: "f".repeat(64), ordinal: 0,
          contentHash: "1".repeat(64), startOffset: 0, endOffset: 10, sourceBlockIds: ["body"], parentSectionBlockId: null }] });
    }
    const initialDraft = await saveUpdate(created.draft.currentVersion, "1.0");
    const original = await publish(await repository.submitKnowledgeDraft(author.userId, org, draftId, initialDraft, randomUUID(), "original"));
    const item = await service.createCase(reporter.userId, org, {
      origin: "READER_REPORT", documentId: draftId, publishedVersionId: original, description: "The guide needs clarification.",
    }, randomUUID());
    const claim = await service.claimCase(reviewer.userId, org, item.caseId, 1, randomUUID());
    if (claim.kind !== "assigned") throw new Error("Expected an assigned case");
    const instruction = "Please clarify the first step.\n" + "Keep this instruction available. ".repeat(12).trim();
    const requested = await service.handoffToOwnerDepartment(reviewer.userId, org, item.caseId, claim.revision, instruction, randomUUID());
    if (requested.kind !== "assigned") throw new Error("Expected an assigned case after handoff");
    expect(requested).toMatchObject({ correction: { status: "WAITING_FOR_OWNER" }, canCloseWithoutChanges: false });
    const tasks = await service.correctionTasks(author.userId, org, draftId);
    expect(tasks.items).toHaveLength(1);
    const task = tasks.items[0]!;
    expect(task).toMatchObject({ instruction, canClaim: true, owned: false });
    expect((await service.correctionTasks(reporter.userId, org, draftId)).items).toEqual([]);
    await expect(service.correctionTasks(reporter.userId, org, draftId, task.requestId)).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await service.correctionTasks(author.userId, org, draftId, task.requestId)).items[0]?.owned).toBe(true);
    const owned = await service.getCase(reviewer.userId, org, item.caseId);
    if (owned.kind !== "assigned") throw new Error("Expected a claimed correction");
    const cancelled = await service.withdrawCorrection(reviewer.userId, org, item.caseId, owned.revision, "Use the revised instructions.", randomUUID());
    if (cancelled.kind !== "assigned") throw new Error("Expected a cancelled correction");
    expect(cancelled.canCloseWithoutChanges).toBe(true);
    expect((await service.correctionTasks(author.userId, org, draftId)).items).toEqual([]);
    await service.handoffToOwnerDepartment(reviewer.userId, org, item.caseId, cancelled.revision, instruction, randomUUID());
    const replacementTask = (await service.correctionTasks(author.userId, org, draftId)).items[0]!;
    expect(replacementTask.requestId).not.toBe(task.requestId);
    await service.correctionTasks(author.userId, org, draftId, replacementTask.requestId);

    const revisedDraft = await saveUpdate(initialDraft, "2.0");
    const submitKey = randomUUID();
    await expect(repository.submitKnowledgeDraft(author.userId, org, draftId, revisedDraft, randomUUID(), "old task", task.requestId))
      .resolves.toMatchObject({ kind: "correction-conflict" });
    const replacement = await repository.submitKnowledgeDraft(author.userId, org, draftId, revisedDraft, submitKey, "replacement", replacementTask.requestId);
    if (replacement.kind !== "submitted") throw new Error(`Expected a replacement: ${replacement.kind}`);
    await expect(repository.submitKnowledgeDraft(author.userId, org, draftId.toUpperCase(), revisedDraft, submitKey.toUpperCase(), "retry",
      replacementTask.requestId.toUpperCase()))
      .resolves.toMatchObject({ kind: "replayed", submission: { id: replacement.submission.id } });
    await expect(repository.submitKnowledgeDraft(author.userId, org, draftId, revisedDraft, submitKey, "changed intent"))
      .resolves.toMatchObject({ kind: "conflict" });
    const reviewing = await service.getCase(reviewer.userId, org, item.caseId);
    if (reviewing.kind !== "assigned") throw new Error("Expected a case in review");
    expect(reviewing).toMatchObject({ publicationLinkSubmissionId: replacement.submission.id,
      correction: { status: "IN_REVIEW", canWithdraw: false }, reporterStatus: "In Progress" });
    await expect(service.withdrawCorrection(reviewer.userId, org, item.caseId, reviewing.revision, "Withdraw.", randomUUID()))
      .rejects.toMatchObject({ code: "CONFLICT" });
    const published = await publish(replacement);
    const ready = await service.getCase(reviewer.userId, org, item.caseId);
    if (ready.kind !== "assigned") throw new Error("Expected published correction evidence");
    expect(ready).toMatchObject({ publicationReady: true, correction: { status: "PUBLISHED" }, reporterStatus: "In Progress" });
    const reviewerNotices = await repository.notifications.list(reviewer.userId, org, { cursor: null, unreadOnly: false, limit: 30, visibleReviewIds: [] });
    expect(reviewerNotices?.items.some(notice => notice.resourceId === item.caseId && notice.maintenance?.message.includes("ready to verify"))).toBe(true);
    await expect(service.decideNoChange(reviewer.userId, org, item.caseId, ready.revision, "No change.", "Reviewed.", randomUUID()))
      .rejects.toMatchObject({ code: "CONFLICT" });
    await expect(service.confirmPublication(reviewer.userId, org, item.caseId, ready.revision,
      "The correction is live.", "Checked the exact replacement.", published, randomUUID())).resolves.toMatchObject({ reporterStatus: "Resolved" });
    await expect(service.getCase(reporter.userId, org, item.caseId)).resolves.toMatchObject({
      kind: "reporter", resolution: { outcome: "UPDATED", version: { publishedVersionId: published, label: "2.0" } },
    });
    const authorNotices = await repository.notifications.list(author.userId, org, { cursor: null, unreadOnly: false, limit: 30, visibleReviewIds: [] });
    expect(authorNotices?.items.some(notice => notice.resourceId === draftId && notice.maintenance?.documentHandoff)).toBe(false);
    expect(authorNotices?.items.some(notice => notice.resourceId === draftId && notice.maintenance?.message.includes("was resolved"))).toBe(true);
    const closedNotices = await repository.notifications.list(reviewer.userId, org, { cursor: null, unreadOnly: false, limit: 30, visibleReviewIds: [] });
    expect(closedNotices?.items.some(notice => notice.resourceId === item.caseId && notice.maintenance?.message.includes("ready to verify"))).toBe(false);

    const second = await service.createCase(reporter.userId, org, {
      origin: "READER_REPORT", documentId: draftId, publishedVersionId: published, description: "Correct another instruction.",
    }, randomUUID());
    const secondClaim = await service.claimCase(reviewer.userId, org, second.caseId, 1, randomUUID());
    if (secondClaim.kind !== "assigned") throw new Error("Expected an assigned second case");
    await service.handoffToOwnerDepartment(reviewer.userId, org, second.caseId, secondClaim.revision, "Please correct step 2.", randomUUID());
    const restrictedTask = (await service.correctionTasks(author.userId, org, draftId)).items[0]!;
    await service.correctionTasks(author.userId, org, draftId, restrictedTask.requestId);
    const restrictedDraft = await saveUpdate(revisedDraft, "3.0", "DEPARTMENT");
    const failingSubmission = await repository.submitKnowledgeDraft(author.userId, org, draftId, restrictedDraft,
      randomUUID(), "restricted correction", restrictedTask.requestId);
    if (failingSubmission.kind !== "submitted") throw new Error(`Expected a restricted submission: ${failingSubmission.kind}`);
    await adminPool!.query(`INSERT INTO arden.reviewer_grant (organization_id, reviewer_id, granted_by_id, classifications, scope, department_id)
      VALUES ($1, $2, $3, ARRAY['INTERNAL'], 'DEPARTMENT', $4)`, [org, next.membershipId, admin.membershipId, department]);
    const failed = await prepare(failingSubmission, next);
    await expect(indexing.fail(failed.job, failed.worker, "AI_SERVICE_UNAVAILABLE", false)).resolves.toBe("FAILED");
    const failedCase = await service.getCase(reviewer.userId, org, second.caseId);
    if (failedCase.kind !== "assigned") throw new Error("Expected an assigned failed correction");
    expect(failedCase.correction).toMatchObject({ status: "FAILED", canWithdraw: true });
    const ended = await service.withdrawCorrection(reviewer.userId, org, second.caseId, failedCase.revision,
      "The author will submit a fresh correction.", randomUUID());
    await expect(repository.retryKnowledgePublication(author.userId, org, failingSubmission.submission.id))
      .resolves.toMatchObject({ kind: "correction-ended" });
    if (ended.kind !== "assigned") throw new Error("Expected an ended correction");
    await service.handoffToOwnerDepartment(reviewer.userId, org, second.caseId, ended.revision, "Try the correction again.", randomUUID());
    const newTask = (await service.correctionTasks(author.userId, org, draftId)).items[0]!;
    await service.correctionTasks(author.userId, org, draftId, newTask.requestId);
    const newDraft = await saveUpdate(restrictedDraft, "3.1", "DEPARTMENT");
    const restrictedSubmission = await repository.submitKnowledgeDraft(author.userId, org, draftId, newDraft,
      randomUUID(), "new restricted correction", newTask.requestId);
    if (restrictedSubmission.kind !== "submitted") throw new Error(`Expected a restricted submission: ${restrictedSubmission.kind}`);
    const restrictedVersion = await publish(restrictedSubmission, next);
    const restrictedCase = await service.getCase(reviewer.userId, org, second.caseId);
    if (restrictedCase.kind !== "assigned") throw new Error("Expected a case that needs an eligible reviewer");
    expect(restrictedCase).toMatchObject({ publicationNeedsReviewer: true, publicationReady: false,
      publicationLinkSubmissionId: null, publicationProof: { publishedVersionId: null }, correction: { status: "NEEDS_ELIGIBLE_REVIEWER" } });
    expect((await service.listPublicationRequests(reviewer.userId, org, second.caseId)).items.some(
      request => request.submissionId === restrictedSubmission.submission.id)).toBe(false);
    expect((await service.listVersions(reviewer.userId, org, second.caseId)).items.some(
      version => version.publishedVersionId === restrictedVersion)).toBe(false);
    await expect(service.confirmPublication(reviewer.userId, org, second.caseId, restrictedCase.revision,
      "The correction is live.", "Checked the exact replacement.", restrictedVersion, randomUUID())).rejects.toMatchObject({ code: "DENIED" });
    await expect(service.getCase(reporter.userId, org, second.caseId)).resolves.toMatchObject({ kind: "minimal" });
  }, 60_000);
});
