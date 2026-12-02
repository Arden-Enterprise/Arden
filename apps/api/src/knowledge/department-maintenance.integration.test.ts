import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ArdenRepository } from "../db/repository.js";
import { GraphProjectionService } from "../graph/graph-service.js";
import { MaintenanceCaseService } from "../maintenance/case-service.js";

// Real PostgreSQL 17 FORCE RLS integration tests for ADR 0044 (T-22 & T-23):
// Department-maintained published documents, Target-Readers gating, single-editor lock + discard,
// sticky Owner Department + audited transfer, version-author provenance, Graph contributor filter,
// and Flow 4 Owner Department handoff / searchable publication-request picker.
// Requires ARDEN_TEST_DATABASE_URL pointing to a disposable arden_test_* database.
const adminUrl = process.env.ARDEN_TEST_DATABASE_URL;
const runtimeLogin = `arden_test_deptmaint_${randomUUID().replaceAll("-", "")}`;
const runtimePassword = randomUUID();
let runtimeRoleCreated = false;

const org = randomUUID();
const deptEng = randomUUID();
const deptOps = randomUUID();
const deptEmpty = randomUUID();

const alice = { userId: randomUUID(), membershipId: randomUUID() };       // Original author (primary: Eng)
const bob = { userId: randomUUID(), membershipId: randomUUID() };         // Teammate (primary: Eng)
const carol = { userId: randomUUID(), membershipId: randomUUID() };       // Teammate (primary: Ops, secondary: Eng)
const excluded = { userId: randomUUID(), membershipId: randomUUID() };    // Teammate (primary: Eng, excluded from SELECTED_MEMBERS)
const outsider = { userId: randomUUID(), membershipId: randomUUID() };    // Ops-only member (not in Eng)
const reviewer = { userId: randomUUID(), membershipId: randomUUID() };    // Org/Dept reviewer
const govAdmin = { userId: randomUUID(), membershipId: randomUUID() };    // IAM_DOCUMENT_GOVERNANCE admin (Ops-only)
const departed = { userId: randomUUID(), membershipId: randomUUID() };    // Former contributor (later suspended)

const selOrg = randomUUID();
const selSelected = randomUUID();
const kbOrg = randomUUID();
const docUnpublished = randomUUID();
const docShared = randomUUID();
const docSelected = randomUUID();
const docWithdrawn = randomUUID();
const docExpired = randomUUID();
const verSharedV1 = randomUUID();
const verSelectedV1 = randomUUID();
const verWithdrawnV1 = randomUUID();
const verExpiredV1 = randomUUID();

const hash = (ch: string) => ch.repeat(64);
let pool: Pool | null = null;
const adminPool = adminUrl ? new Pool({ connectionString: adminUrl, max: 1 }) : null;

async function assertDisposable(target: Pool, label: string) {
  const res = await target.query<{ db: string; superuser: boolean; bypass: boolean }>(`
    SELECT current_database() AS db, r.rolsuper AS superuser, r.rolbypassrls AS bypass
      FROM pg_roles r WHERE r.rolname = current_user`);
  const row = res.rows[0];
  if (!row || !/^arden_test_[a-z0-9_]+$/.test(row.db)) {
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

    await client.query(`INSERT INTO organization (id, name, slug) VALUES ($1, 'Dept Maint Org', $2)`,
      [org, `dept-maint-${org.slice(0, 8)}`]);

    const accounts = [
      [alice.userId, `alice-${org.slice(0, 6)}@example.test`, "Alice Original"],
      [bob.userId, `bob-${org.slice(0, 6)}@example.test`, "Bob Teammate"],
      [carol.userId, `carol-${org.slice(0, 6)}@example.test`, "Carol Secondary"],
      [excluded.userId, `excluded-${org.slice(0, 6)}@example.test`, "Evan Excluded"],
      [outsider.userId, `outsider-${org.slice(0, 6)}@example.test`, "Omar Ops"],
      [reviewer.userId, `reviewer-${org.slice(0, 6)}@example.test`, "Rita Reviewer"],
      [govAdmin.userId, `gov-${org.slice(0, 6)}@example.test`, "Gina Governance"],
      [departed.userId, `dep-${org.slice(0, 6)}@example.test`, "Dan Departed"],
    ];
    for (const [id, email, name] of accounts) {
      await client.query(`INSERT INTO account (id, email, full_name) VALUES ($1, $2, $3)`, [id, email, name]);
    }
    const members = [alice, bob, carol, excluded, outsider, reviewer, govAdmin, departed];
    for (const m of members) {
      await client.query(`INSERT INTO membership (id, organization_id, account_id, status) VALUES ($1, $2, $3, 'ACTIVE')`,
        [m.membershipId, org, m.userId]);
    }

    const engRole = (await client.query<{ id: string }>(`INSERT INTO role (organization_id, code, name, is_system)
      VALUES ($1, 'DEPT_ENG', 'Eng Member', false) RETURNING id`, [org])).rows[0]!.id;
    const opsRole = (await client.query<{ id: string }>(`INSERT INTO role (organization_id, code, name, is_system)
      VALUES ($1, 'DEPT_OPS', 'Ops Member', false) RETURNING id`, [org])).rows[0]!.id;
    const emptyRole = (await client.query<{ id: string }>(`INSERT INTO role (organization_id, code, name, is_system)
      VALUES ($1, 'DEPT_EMPTY', 'Empty Member', false) RETURNING id`, [org])).rows[0]!.id;

    await client.query(`INSERT INTO department (id, organization_id, code, name, default_role_id) VALUES
      ($1, $4, 'ENG', 'Engineering', $5),
      ($2, $4, 'OPS', 'Operations', $6),
      ($3, $4, 'EMP', 'Archived Target', $7)`, [deptEng, deptOps, deptEmpty, org, engRole, opsRole, emptyRole]);

    await client.query(`INSERT INTO department_membership (membership_id, department_id, is_primary, status) VALUES
      ($1, $8, true, 'ACTIVE'),
      ($2, $8, true, 'ACTIVE'),
      ($3, $9, true, 'ACTIVE'),
      ($3, $8, false, 'ACTIVE'),
      ($4, $8, true, 'ACTIVE'),
      ($5, $9, true, 'ACTIVE'),
      ($6, $9, true, 'ACTIVE'),
      ($7, $9, true, 'ACTIVE'),
      ($10, $8, true, 'ACTIVE')`,
    [alice.membershipId, bob.membershipId, carol.membershipId, excluded.membershipId,
      outsider.membershipId, reviewer.membershipId, govAdmin.membershipId, deptEng, deptOps, departed.membershipId]);

    const scopeId = (await client.query<{ id: string }>(`INSERT INTO access_scope (organization_id, scope)
      VALUES ($1, 'ORGANIZATION') RETURNING id`, [org])).rows[0]!.id;
    await client.query(`INSERT INTO role_assignment (membership_id, role_id, access_scope_id)
      SELECT $1, id, $2 FROM role WHERE is_system AND organization_id IS NULL AND code IN ('ORG_ADMIN', 'IAM_DOCUMENT_GOVERNANCE')`,
    [govAdmin.membershipId, scopeId]);

    await client.query(`INSERT INTO reviewer_grant (organization_id, reviewer_id, granted_by_id, classifications, scope, department_id)
      VALUES ($1, $2, $3, ARRAY['INTERNAL', 'CONFIDENTIAL'], 'ORGANIZATION', NULL),
             ($1, $2, $3, ARRAY['INTERNAL', 'CONFIDENTIAL'], 'DEPARTMENT', $4),
             ($1, $2, $3, ARRAY['INTERNAL', 'CONFIDENTIAL'], 'DEPARTMENT', $5)`,
    [org, reviewer.membershipId, govAdmin.membershipId, deptEng, deptOps]);

    await client.query(`INSERT INTO reader_policy (id, organization_id, mode) VALUES
      ($1, $3, 'ORGANIZATION'),
      ($2, $3, 'SELECTED_MEMBERS')`, [selOrg, selSelected, org]);
    await client.query(`INSERT INTO policy_reader (reader_policy_id, organization_id, membership_id, position) VALUES
      ($1, $2, $3, 1), ($1, $2, $4, 2)`,
    [selSelected, org, alice.membershipId, bob.membershipId]);

    await client.query(`INSERT INTO knowledge_base (id, organization_id, name, scope) VALUES ($1, $2, 'Org KB', 'ORGANIZATION')`,
      [kbOrg, org]);

    // 1. Unpublished draft authored by Alice in Engineering.
    await client.query(`INSERT INTO company_document (id, organization_id, author_id, title, classification, current_version_no, owner_department_id, target_scope, reader_policy_id)
      VALUES ($1, $2, $3, 'Unpublished Eng Draft', 'INTERNAL', 1, $4, 'ORGANIZATION', $5)`,
    [docUnpublished, org, alice.membershipId, deptEng, selOrg]);
    await client.query(`INSERT INTO working_version (document_id, version_no, file_uri, mime_type, content_hash)
      VALUES ($1, 1, 'arden-private-object://unpub-v1', 'text/plain', $2)`, [docUnpublished, hash("1")]);

    const seedPublished = async (input: {
      docId: string; verId: string; title: string; policyId: string; targetScope: "ORGANIZATION" | "DEPARTMENT";
      authorId: string; validUntil: string | null; withdrawn?: boolean; versionLabel: string;
    }) => {
      const wvId = randomUUID();
      const subId = randomUUID();
      const validFromSql = input.validUntil === "2020-01-01" ? "'2019-01-01T00:00:00Z'::timestamptz" : "now() - interval '3 days'";
      await client.query(`INSERT INTO company_document (id, organization_id, author_id, title, classification, current_version_no, owner_department_id, target_scope, reader_policy_id, metadata)
        VALUES ($1, $2, $3, $4, 'INTERNAL', 1, $5, $6, $7, $8::jsonb)`,
      [input.docId, org, input.authorId, input.title, deptEng, input.targetScope, input.policyId,
        JSON.stringify({ type: "Guide", version: input.versionLabel, expirationDate: input.validUntil, changeNote: "" })]);
      await client.query(`INSERT INTO working_version (id, document_id, version_no, file_uri, mime_type, content_hash)
        VALUES ($1, $2, 1, $3, 'text/plain', $4)`,
      [wvId, input.docId, `arden-private-object://${input.docId}-v1`, hash("a")]);
      await client.query(`INSERT INTO review_submission (
          id, organization_id, document_id, working_version_id, snapshot_version_no, submitted_by_id,
          target_scope, target_department_id, owner_department_id, title, classification, policy_version,
          review_rule, file_uri, mime_type, content_hash, status, publication_state, submit_request_id,
          proposed_reader_policy_id, approved_reader_policy_id, metadata)
        VALUES ($1, $2, $3, $4, 1, $5, $6, $7, $8, $9, 'INTERNAL', 1, 'GRANT_SCOPE', $10, 'text/plain', $11,
          'APPROVED', $12, gen_random_uuid(), $13, $13, $14::jsonb)`,
      [subId, org, input.docId, wvId, input.authorId, input.targetScope, input.targetScope === "DEPARTMENT" ? deptEng : null,
        deptEng, input.title, `arden-private-object://${input.docId}-v1`, hash("a"),
        input.withdrawn ? "WITHDRAWN" : "ACTIVE", input.policyId,
        JSON.stringify({ type: "Guide", version: input.versionLabel, expirationDate: input.validUntil, changeNote: "" })]);
      await client.query(`INSERT INTO published_version (
          id, review_submission_id, knowledge_base_id, title, version_no, file_uri, content_hash,
          document_id, classification, owner_department_id, author_id, published_by_id,
          reader_policy_id, index_status, published_at, valid_from, valid_until, metadata)
        VALUES ($1, $2, $3, $4, 1, $5, $6, $7, 'INTERNAL', $8, $9, NULL, $10, 'INDEXED', ${validFromSql}, ${validFromSql}, $11, $12::jsonb)`,
      [input.verId, subId, kbOrg, input.title, `arden-private-object://${input.docId}-v1`, hash("a"),
        input.docId, deptEng, input.authorId, input.policyId,
        input.validUntil ? `${input.validUntil}T23:59:59Z` : null,
        JSON.stringify({ type: "Guide", version: input.versionLabel, expirationDate: input.validUntil, changeNote: "" })]);
      if (!input.withdrawn) {
        await client.query(`INSERT INTO current_publication (
            document_id, organization_id, published_version_id, target_scope, target_department_id, reader_policy_id, valid_from)
          VALUES ($1, $2, $3, $4, $5, $6, ${validFromSql})`,
        [input.docId, org, input.verId, input.targetScope, input.targetScope === "DEPARTMENT" ? deptEng : null, input.policyId]);
      }
    };

    // 2. Active published org-wide doc authored by Alice in Engineering.
    await seedPublished({ docId: docShared, verId: verSharedV1, title: "Eng Runbook", policyId: selOrg, targetScope: "ORGANIZATION", authorId: alice.membershipId, validUntil: "2099-12-31", versionLabel: "1.0" });
    // 3. Confidential SELECTED_MEMBERS doc authored by Alice (only Alice & Bob are readers; Evan Excluded is in Eng but NOT a reader!).
    await seedPublished({ docId: docSelected, verId: verSelectedV1, title: "Restricted Eng Playbook", policyId: selSelected, targetScope: "DEPARTMENT", authorId: alice.membershipId, validUntil: "2099-12-31", versionLabel: "1.0" });
    // 4. Withdrawn doc.
    await seedPublished({ docId: docWithdrawn, verId: verWithdrawnV1, title: "Withdrawn Eng Guide", policyId: selOrg, targetScope: "ORGANIZATION", authorId: alice.membershipId, validUntil: "2099-12-31", withdrawn: true, versionLabel: "1.0" });
    // 5. Expired doc.
    await seedPublished({ docId: docExpired, verId: verExpiredV1, title: "Expired Eng Guide", policyId: selOrg, targetScope: "ORGANIZATION", authorId: alice.membershipId, validUntil: "2020-01-01", versionLabel: "1.0" });

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

describe.skipIf(!adminUrl)("ADR 0044 department-maintained documents & provenance (real PostgreSQL 17)", () => {
  beforeAll(async () => {
    if (!adminPool || !adminUrl) return;
    await assertDisposable(adminPool, "ARDEN_TEST_DATABASE_URL");
    await adminPool.query(`CREATE ROLE ${runtimeLogin} LOGIN PASSWORD '${runtimePassword}' IN ROLE arden_runtime`);
    runtimeRoleCreated = true;
    const runtimeUrl = new URL(adminUrl);
    runtimeUrl.username = runtimeLogin;
    runtimeUrl.password = runtimePassword;
    pool = new Pool({ connectionString: runtimeUrl.toString(), max: 4 });
    const identity = await assertDisposable(pool, "runtime role");
    expect(identity.superuser).toBe(false);
    expect(identity.bypass).toBe(false);
    await seed(adminPool);
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
    if (adminPool) {
      const client = await adminPool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL session_replication_role = replica");
        await client.query("SET LOCAL search_path TO arden, public");
        await client.query(`DELETE FROM notification_outbox WHERE organization_id = $1`, [org]);
        await client.query(`DELETE FROM notification WHERE organization_id = $1`, [org]);
        await client.query(`DELETE FROM audit_event WHERE organization_id = $1`, [org]);
        await client.query(`DELETE FROM case_event WHERE organization_id = $1`, [org]);
        await client.query(`DELETE FROM case_intake_key WHERE organization_id = $1`, [org]);
        await client.query(`DELETE FROM maintenance_case WHERE organization_id = $1`, [org]);
        await client.query(`DELETE FROM publication_renewal WHERE organization_id = $1`, [org]);
        await client.query(`DELETE FROM current_publication WHERE organization_id = $1`, [org]);
        await client.query(`DELETE FROM published_version WHERE document_id IN (SELECT id FROM company_document WHERE organization_id = $1)`, [org]);
        await client.query(`DELETE FROM review_decision WHERE review_submission_id IN (SELECT id FROM review_submission WHERE organization_id = $1)`, [org]);
        await client.query(`DELETE FROM review_submission WHERE organization_id = $1`, [org]);
        await client.query(`DELETE FROM working_version WHERE document_id IN (SELECT id FROM company_document WHERE organization_id = $1)`, [org]);
        await client.query(`DELETE FROM company_document WHERE organization_id = $1`, [org]);
        await client.query(`DELETE FROM policy_reader WHERE reader_policy_id = ANY($1::uuid[])`, [[selOrg, selSelected]]);
        await client.query(`DELETE FROM reader_policy WHERE organization_id = $1`, [org]);
        await client.query(`DELETE FROM knowledge_base WHERE organization_id = $1`, [org]);
        await client.query(`DELETE FROM reviewer_grant WHERE organization_id = $1`, [org]);
        await client.query(`DELETE FROM role_assignment WHERE membership_id IN (SELECT id FROM membership WHERE organization_id = $1)`, [org]);
        await client.query(`DELETE FROM department_membership WHERE department_id = ANY($1::uuid[])`, [[deptEng, deptOps, deptEmpty]]);
        await client.query(`DELETE FROM department WHERE organization_id = $1`, [org]);
        await client.query(`DELETE FROM role WHERE organization_id = $1`, [org]);
        await client.query(`DELETE FROM access_scope WHERE organization_id = $1`, [org]);
        await client.query(`DELETE FROM membership WHERE organization_id = $1`, [org]);
        await client.query(`DELETE FROM organization WHERE id = $1`, [org]);
        await client.query(`DELETE FROM account WHERE id = ANY($1::uuid[])`,
          [[alice.userId, bob.userId, carol.userId, excluded.userId, outsider.userId, reviewer.userId, govAdmin.userId, departed.userId]]);
        await client.query("COMMIT");
      } catch {
        await client.query("ROLLBACK");
      } finally {
        client.release();
      }
      if (runtimeRoleCreated) {
        await adminPool.query(`DROP ROLE IF EXISTS ${runtimeLogin}`);
      }
      await adminPool.end();
    }
  });

  it("enforces Target-Readers-gated department maintenance, single-editor lock, sticky owner department, and discard", async () => {
    const repo = new ArdenRepository(pool!);

    // 1. Unpublished draft stays strictly Original-author-only.
    expect(await repo.getKnowledgeDraft(bob.userId, org, docUnpublished)).toBeNull();
    expect(await repo.updateKnowledgeDraft(bob.userId, org, docUnpublished, 1, { title: "Hijack" }, null, randomUUID()))
      .toEqual({ kind: "not-found" });

    // 2. Department listing enforces Target Readers + excludes withdrawn/expired/unpublished.
    const bobDept = await repo.listKnowledgeDrafts(bob.userId, org, undefined, "DEPARTMENT");
    expect((bobDept ?? []).map((d) => d.id).sort()).toEqual([docShared, docSelected].sort());

    const carolDept = await repo.listKnowledgeDrafts(carol.userId, org, undefined, "DEPARTMENT");
    expect((carolDept ?? []).map((d) => d.id)).toEqual([docShared]); // Carol is secondary Eng, not in selSelected

    const excludedDept = await repo.listKnowledgeDrafts(excluded.userId, org, undefined, "DEPARTMENT");
    expect((excludedDept ?? []).map((d) => d.id)).toEqual([docShared]); // Excluded from selSelected!
    expect(await repo.getKnowledgeDraft(excluded.userId, org, docSelected)).toBeNull();
    expect(await repo.getKnowledgeDraft(bob.userId, org, docWithdrawn)).toBeNull();
    expect(await repo.getKnowledgeDraft(bob.userId, org, docExpired)).toBeNull();
    expect(await repo.getKnowledgeDraft(outsider.userId, org, docShared)).toBeNull();
    expect(await repo.getKnowledgeDraft(govAdmin.userId, org, docShared)).toBeNull(); // IAM_DOCUMENT_GOVERNANCE cannot edit!

    // 3. Carol (primary: Ops, secondary: Eng) cannot silently change Owner Department to Ops;
    // valid edit claims lock AND keeps sticky Owner Department = Eng!
    const carolHijack = await repo.updateKnowledgeDraft(carol.userId, org, docShared, 1, {
      title: "Eng Runbook v1.1",
      responsibleDepartmentId: deptOps,
    }, null, randomUUID());
    expect(carolHijack.kind).toBe("invalid-metadata");

    const carolEdit = await repo.updateKnowledgeDraft(carol.userId, org, docShared, 1, {
      title: "Eng Runbook v1.1",
      management: { type: "Guide", version: "1.1", expirationDate: "2099-12-31", changeNote: "Clarified steps" },
      targetReaders: { mode: "ORGANIZATION", departmentId: null, memberIds: [] },
    }, { sourceUri: "arden-private-object://shared-v2", mimeType: "text/plain", contentHash: hash("b") }, randomUUID());
    expect(carolEdit.kind).toBe("updated");
    if (carolEdit.kind !== "updated") throw new Error("expected updated");
    expect(carolEdit.draft.responsibleDepartmentId).toBe(deptEng);
    expect(carolEdit.draft.activeEditor?.isSelf).toBe(true);

    // 4. Bob sees Carol's active lock and is blocked (409 locked) from editing or discarding a fresh lock.
    const bobRead = await repo.getKnowledgeDraft(bob.userId, org, docShared);
    expect(bobRead?.activeEditor?.isSelf).toBe(false);
    expect(bobRead?.activeEditor?.displayName).toBe("Carol Secondary");
    expect(bobRead?.activeEditor?.stale).toBe(false);
    expect(bobRead?.canDiscardUpdate).toBe(false);

    const bobBlocked = await repo.updateKnowledgeDraft(bob.userId, org, docShared, carolEdit.draft.currentVersion, {
      title: "Concurrent hijack",
    }, null, randomUUID());
    expect(bobBlocked.kind).toBe("locked");

    const bobFreshDiscard = await repo.discardUpdateDraft(bob.userId, org, docShared, carolEdit.draft.currentVersion, randomUUID());
    expect(bobFreshDiscard.kind).toBe("locked");

    // 4b. When lock ages past 24h TTL, teammate Bob CAN discard the stale update draft!
    await adminPool!.query(`UPDATE arden.company_document SET active_editor_updated_at = now() - interval '25 hours' WHERE id = $1`, [docShared]);
    const bobStaleRead = await repo.getKnowledgeDraft(bob.userId, org, docShared);
    expect(bobStaleRead?.activeEditor?.stale).toBe(true);
    expect(bobStaleRead?.canDiscardUpdate).toBe(true);
    const bobStaleDiscard = await repo.discardUpdateDraft(bob.userId, org, docShared, carolEdit.draft.currentVersion, randomUUID());
    expect(bobStaleDiscard.kind).toBe("discarded");

    // 5. Carol edits again; IAM_DOCUMENT_GOVERNANCE admin (not in Eng) CAN discard the fresh active lock (discard-only).
    const afterStale = await repo.getKnowledgeDraft(carol.userId, org, docShared);
    const carolEdit2 = await repo.updateKnowledgeDraft(carol.userId, org, docShared, afterStale!.currentVersion, {
      title: "Eng Runbook temp",
    }, null, randomUUID());
    expect(carolEdit2.kind).toBe("updated");
    if (carolEdit2.kind !== "updated") throw new Error("expected updated");
    const govDiscard = await repo.discardUpdateDraft(govAdmin.userId, org, docShared, carolEdit2.draft.currentVersion, randomUUID());
    expect(govDiscard.kind).toBe("discarded");
    const afterDiscard = await repo.getKnowledgeDraft(bob.userId, org, docShared);
    expect(afterDiscard?.title).toBe("Eng Runbook");
    expect(afterDiscard?.activeEditor ?? null).toBeNull();

    // 6. Bob edits and submits v1.1 -> lock clears atomically, submitted_by_id = Bob, version published -> provenance shows Alice + Bob (never reviewer).
    const bobEdit = await repo.updateKnowledgeDraft(bob.userId, org, docShared, afterDiscard!.currentVersion, {
      title: "Eng Runbook",
      management: { type: "Guide", version: "1.1", expirationDate: "2099-12-31", changeNote: "Updated by Bob" },
      targetReaders: { mode: "ORGANIZATION", departmentId: null, memberIds: [] },
    }, { sourceUri: "arden-private-object://shared-v1-1", mimeType: "text/plain", contentHash: hash("c") }, randomUUID());
    expect(bobEdit.kind).toBe("updated");
    if (bobEdit.kind !== "updated") throw new Error("expected updated");

    const submitted = await repo.submitKnowledgeDraft(bob.userId, org, docShared, bobEdit.draft.currentVersion, randomUUID(), randomUUID());
    expect(submitted.kind).toBe("submitted");
    if (submitted.kind !== "submitted") throw new Error("expected submitted");
    const subRow = await adminPool!.query<{ submitted_by_id: string }>(`SELECT submitted_by_id FROM arden.review_submission WHERE id = $1`, [submitted.submission.id]);
    expect(subRow.rows[0]?.submitted_by_id).toBe(bob.membershipId);

    // Transfer must be REFUSED while PENDING_REVIEW!
    const blockedTransfer = await repo.transferDocumentOwnerDepartment(govAdmin.userId, org, docShared, deptOps, "Reorg", randomUUID());
    expect(blockedTransfer.kind).toBe("pending-review");

    // Simulate approval + published v2 authored by Bob (and v3 authored by Dan Departed, then suspend Dan).
    const verV2 = randomUUID();
    const verV3 = randomUUID();
    const simClient = await adminPool!.connect();
    await simClient.query("BEGIN");
    try {
      await simClient.query("SET LOCAL session_replication_role = replica");
      await simClient.query("SET LOCAL search_path TO arden, public");
      await simClient.query(`UPDATE review_submission SET status = 'APPROVED', publication_state = 'ACTIVE', approved_reader_policy_id = proposed_reader_policy_id WHERE id = $1`, [submitted.submission.id]);
      await simClient.query(`INSERT INTO published_version (
          id, review_submission_id, knowledge_base_id, title, version_no, file_uri, content_hash,
          document_id, classification, owner_department_id, author_id, published_by_id,
          reader_policy_id, index_status, published_at, valid_from, valid_until, metadata)
        VALUES ($1, $2, $3, 'Eng Runbook', 2, 'arden-private-object://shared-v1-1', $4, $5, 'INTERNAL', $6, $7, NULL, $8, 'INDEXED', now() - interval '2 days', now() - interval '2 days', '2099-12-31T23:59:59Z', $9::jsonb)`,
      [verV2, submitted.submission.id, kbOrg, hash("c"), docShared, deptEng, bob.membershipId, selOrg,
        JSON.stringify({ type: "Guide", version: "1.1", expirationDate: "2099-12-31", changeNote: "Updated by Bob" })]);
      const wv3 = randomUUID();
      const sub3 = randomUUID();
      await simClient.query(`INSERT INTO working_version (id, document_id, version_no, file_uri, mime_type, content_hash)
        VALUES ($1, $2, 99, 'arden-private-object://shared-v1-2', 'text/plain', $3)`, [wv3, docShared, hash("d")]);
      await simClient.query(`INSERT INTO review_submission (
          id, organization_id, document_id, working_version_id, snapshot_version_no, submitted_by_id,
          target_scope, owner_department_id, title, classification, policy_version, review_rule,
          file_uri, mime_type, content_hash, status, publication_state, submit_request_id,
          proposed_reader_policy_id, approved_reader_policy_id, metadata)
        VALUES ($1, $2, $3, $4, 99, $5, 'ORGANIZATION', $6, 'Eng Runbook', 'INTERNAL', 1, 'GRANT_SCOPE',
          'arden-private-object://shared-v1-2', 'text/plain', $7, 'APPROVED', 'ACTIVE', gen_random_uuid(), $8, $8, $9::jsonb)`,
      [sub3, org, docShared, wv3, departed.membershipId, deptEng, hash("d"), selOrg,
        JSON.stringify({ type: "Guide", version: "1.2", expirationDate: "2099-12-31", changeNote: "Updated by Dan" })]);
      await simClient.query(`INSERT INTO published_version (
          id, review_submission_id, knowledge_base_id, title, version_no, file_uri, content_hash,
          document_id, classification, owner_department_id, author_id, published_by_id,
          reader_policy_id, index_status, published_at, valid_from, valid_until, metadata)
        VALUES ($1, $2, $3, 'Eng Runbook', 3, 'arden-private-object://shared-v1-2', $4, $5, 'INTERNAL', $6, $7, NULL, $8, 'INDEXED', now() - interval '1 day', now() - interval '1 day', '2099-12-31T23:59:59Z', $9::jsonb)`,
      [verV3, sub3, kbOrg, hash("d"), docShared, deptEng, departed.membershipId, selOrg,
        JSON.stringify({ type: "Guide", version: "1.2", expirationDate: "2099-12-31", changeNote: "Updated by Dan" })]);
      await simClient.query(`UPDATE current_publication SET published_version_id = $1 WHERE document_id = $2`, [verV3, docShared]);
      // Suspend Dan Departed so provenance must emit null ID & null displayName.
      await simClient.query(`UPDATE membership SET status = 'SUSPENDED' WHERE id = $1`, [departed.membershipId]);
      await simClient.query("COMMIT");
    } catch (error) {
      await simClient.query("ROLLBACK");
      throw error;
    } finally {
      simClient.release();
    }

    // 7. Verify published_version.author_id immutability trigger.
    await expect(adminPool!.query(`UPDATE arden.published_version SET author_id = $1 WHERE id = $2`, [alice.membershipId, verV2]))
      .rejects.toThrow(/immutable/i);

    // 8. Verify ADR 0046 600-char summary CHECK constraint (added in 0112 so Batch 3 needs 0 migrations).
    await expect(adminPool!.query(
      `UPDATE arden.company_document SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{summary}', to_jsonb($1::text)) WHERE id = $2`,
      ["x".repeat(601), docUnpublished],
    )).rejects.toThrow(/ck_company_document_metadata_summary_len/i);

    // 8b. Verify ADR 0044 Decision #5: eligible teammate can request READER_CHANGE, cannot request WITHDRAWAL.
    const teammateWithdraw = await repo.requestPublicationChange(
      bob.userId, org, docShared, { type: "WITHDRAWAL", reason: "Teammate attempt", idempotencyKey: randomUUID() }, randomUUID(),
    );
    expect(teammateWithdraw.kind).toBe("not-found");

    // 9. Verify provenance on getPublishedKnowledge & listReadableDocumentVersions & GraphProjectionService.
    const pubDetail = await repo.getPublishedKnowledge(outsider.userId, org, verV3);
    expect(pubDetail?.originalAuthorId).toBe(alice.membershipId);
    expect(pubDetail?.originalAuthorDisplayName).toBe("Alice Original");
    expect(pubDetail?.canUpdate).toBe(false);
    expect(pubDetail?.contributors).toEqual([
      expect.objectContaining({ memberId: null, displayName: null }),
      expect.objectContaining({ memberId: bob.membershipId, displayName: "Bob Teammate" }),
    ]);
    // Reviewer identity must NEVER appear in provenance.
    expect(JSON.stringify(pubDetail)).not.toContain(reviewer.membershipId);
    expect(JSON.stringify(pubDetail)).not.toContain("Rita Reviewer");

    const versions = await repo.listReadableDocumentVersions(outsider.userId, org, docShared);
    expect(versions?.map((v) => ({ label: v.label, authorDisplayName: v.authorDisplayName }))).toEqual([
      { label: "1.2", authorDisplayName: null },
      { label: "1.1", authorDisplayName: "Bob Teammate" },
      { label: "1.0", authorDisplayName: "Alice Original" },
    ]);

    const graphService = new GraphProjectionService(repo.graph);
    const graphByBob = await graphService.getGraph(outsider.userId, org, { contributorId: bob.membershipId });
    expect(graphByBob?.documents.map((d) => d.documentId)).toEqual([docShared]);
    expect(graphByBob?.documents[0]?.originalAuthorDisplayName).toBe("Alice Original");
    expect(graphByBob?.documents[0]?.contributors).toEqual([
      expect.objectContaining({ memberId: null, displayName: null }),
      expect.objectContaining({ memberId: bob.membershipId, displayName: "Bob Teammate" }),
    ]);

    // 9b. ADR 0023 confidentiality: govAdmin (not in selSelected) in Monitor Mode must see masked provenance on docSelected.
    const govMonitor = await graphService.getGraph(govAdmin.userId, org, { monitor: true });
    const hiddenSelected = govMonitor?.documents.find((d) => d.documentId === docSelected);
    expect(hiddenSelected).toMatchObject({
      openTarget: "ADMIN_INSPECTION",
      originalAuthorId: null,
      originalAuthorDisplayName: null,
      contributors: [],
    });

    // 10. Audited Owner Department transfer (Eng -> Ops) when idle updates company_document, published_version, and live views!
    const transferred = await repo.transferDocumentOwnerDepartment(govAdmin.userId, org, docShared, deptOps, "Ops now owns runbook", randomUUID());
    expect(transferred.kind).toBe("transferred");

    // Now Omar Ops (in Ops) CAN see & update docShared, while Bob & Alice (Eng-only) can no longer maintain or edit it!
    const omarDetail = await repo.getPublishedKnowledge(outsider.userId, org, verV3);
    expect(omarDetail?.responsibleDepartmentId).toBe(deptOps);
    expect(omarDetail?.canUpdate).toBe(true);
    const bobAfterTransfer = await repo.getPublishedKnowledge(bob.userId, org, verV3);
    expect(bobAfterTransfer?.canUpdate).toBe(false);
    expect(await repo.getKnowledgeDraft(alice.userId, org, docShared)).toBeNull();
    expect(await repo.getKnowledgeDraft(bob.userId, org, docShared)).toBeNull();

    // 11. Flow 4 F4-05b Owner Department handoff + searchable publication requests.
    const maint = new MaintenanceCaseService(repo.maintenance);
    const created = await maint.createCase(bob.userId, org, {
      origin: "READER_REPORT",
      documentId: docShared,
      publishedVersionId: verV3,
      description: "Needs updated Ops escalation steps.",
    }, randomUUID());
    const claimed = await maint.claimCase(reviewer.userId, org, created.caseId, 1, randomUUID());
    expect(claimed.kind).toBe("assigned");

    const requests = await maint.listPublicationRequests(reviewer.userId, org, created.caseId);
    expect(requests.items.length).toBeGreaterThanOrEqual(2);

    const handedOff = await maint.handoffToOwnerDepartment(
      reviewer.userId, org, created.caseId, 2, "Please update escalation contacts for Ops.", randomUUID(),
    );
    expect(handedOff.kind).toBe("assigned");
    if (handedOff.kind === "assigned") {
      expect(handedOff.revision).toBe(3);
      expect(handedOff.handoffNotifiedCount).toBeGreaterThanOrEqual(1);
    }

    // Omar Ops (in new Owner Department Ops) received the handoff notification with the requested change; Bob (former dept Eng) did NOT!
    const omarNotifs = await repo.notifications.list(outsider.userId, org, { cursor: null, unreadOnly: false, limit: 20, visibleReviewIds: [] });
    expect(omarNotifs?.items.some((n) =>
      n.type === "MAINTENANCE_CASE_UPDATED"
      && n.resourceType === "DOCUMENT"
      && n.resourceId === docShared
      && n.maintenance?.documentHandoff === true
      && n.maintenance.message.includes("Please update escalation contacts for Ops."))).toBe(true);
    const bobNotifs = await repo.notifications.list(bob.userId, org, { cursor: null, unreadOnly: false, limit: 20, visibleReviewIds: [] });
    expect(bobNotifs?.items.some((n) => n.type === "MAINTENANCE_CASE_UPDATED" && n.resourceType === "DOCUMENT" && n.resourceId === docShared)).toBe(false);

    // 12. Expired publications after transfer never fall back to Original-author private draft access,
    //     while the current eligible editor who saved an update before expiry can still discard their own lock.
    const omarDraftBeforeExpiry = await repo.getKnowledgeDraft(outsider.userId, org, docShared);
    expect(omarDraftBeforeExpiry).not.toBeNull();
    const omarEditBeforeExpiry = await repo.updateKnowledgeDraft(
      outsider.userId, org, docShared, omarDraftBeforeExpiry!.currentVersion,
      { title: "Ops Secret Update Before Expiry" }, null, randomUUID(),
    );
    expect(omarEditBeforeExpiry.kind).toBe("updated");
    if (omarEditBeforeExpiry.kind !== "updated") throw new Error("expected updated");

    const expClient = await adminPool!.connect();
    await expClient.query("BEGIN");
    try {
      await expClient.query("SET LOCAL session_replication_role = replica");
      await expClient.query("SET LOCAL search_path TO arden, public");
      await expClient.query(
        `UPDATE published_version
            SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{expirationDate}', '"2020-01-01"'::jsonb)
          WHERE id = $1`,
        [verV3],
      );
      await expClient.query("COMMIT");
    } catch (error) {
      await expClient.query("ROLLBACK");
      throw error;
    } finally {
      expClient.release();
    }

    // Transferred-out Original author (Alice) MUST NOT see Ops's draft once expired.
    expect(await repo.getKnowledgeDraft(alice.userId, org, docShared)).toBeNull();
    expect(await repo.updateKnowledgeDraft(alice.userId, org, docShared, omarEditBeforeExpiry.draft.currentVersion, { title: "Alice hijack" }, null, randomUUID()))
      .toEqual({ kind: "not-found" });

    // Current editor (Omar) cannot save or submit after expiry, but CAN discard his own update draft & lock.
    expect(await repo.updateKnowledgeDraft(outsider.userId, org, docShared, omarEditBeforeExpiry.draft.currentVersion, { title: "Post-expiry edit" }, null, randomUUID()))
      .toEqual({ kind: "not-found" });
    expect(await repo.submitKnowledgeDraft(outsider.userId, org, docShared, omarEditBeforeExpiry.draft.currentVersion, randomUUID(), randomUUID()))
      .toEqual({ kind: "not-found" });
    const omarDiscardAfterExpiry = await repo.discardUpdateDraft(
      outsider.userId, org, docShared, omarEditBeforeExpiry.draft.currentVersion, randomUUID(),
    );
    expect(omarDiscardAfterExpiry.kind).toBe("discarded");

    // 13. Teammate who authored the latest published version (Bob, not Original author Alice) can read
    //     and decide an on-behalf renewal even after that version has expired.
    const renClient = await adminPool!.connect();
    await renClient.query("BEGIN");
    try {
      await renClient.query("SET LOCAL session_replication_role = replica");
      await renClient.query("SET LOCAL search_path TO arden, public");
      await renClient.query(
        `UPDATE published_version
            SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{expirationDate}', '"2020-01-01"'::jsonb)
          WHERE id = $1`,
        [verV2],
      );
      await renClient.query(`UPDATE current_publication SET published_version_id = $1 WHERE document_id = $2`, [verV2, docShared]);
      await renClient.query("COMMIT");
    } catch (error) {
      await renClient.query("ROLLBACK");
      throw error;
    } finally {
      renClient.release();
    }

    const onBehalf = await repo.requestPublicationRenewal(
      reviewer.userId, org, docShared,
      { expirationDate: "2099-12-31", reason: "Renew Bob's expired v2", idempotencyKey: randomUUID() },
      randomUUID(),
    );
    expect(onBehalf.kind).toBe("requested");
    if (onBehalf.kind !== "requested") throw new Error(`expected requested, got ${onBehalf.kind}`);
    const bobRenewalState = await repo.listPublicationRenewalState(bob.userId, org);
    expect(bobRenewalState?.find((item) => item.documentId === docShared)?.pending).toMatchObject({
      submissionId: onBehalf.submission.id,
      onBehalfOfAuthor: true,
      canDecide: true,
    });
    const bobDecided = await repo.decideReview(
      bob.userId, org, onBehalf.submission.id, "APPROVE",
      onBehalf.submission.snapshotVersionId, onBehalf.submission.contentHash,
      "Confirmed still accurate", randomUUID(), randomUUID(),
    );
    expect(bobDecided).toMatchObject({ kind: "decided", submission: { status: "APPROVED", requestType: "RENEWAL" } });
  }, 60_000);
});
