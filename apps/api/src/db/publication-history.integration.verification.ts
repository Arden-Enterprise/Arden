import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ArdenRepository } from "./repository.js";
import { addFixtureApprover } from "./fixture-approver.integration-support.js";
import { PgIndexGenerationStore } from "../indexing/store.js";
import type { TargetReadersInput } from "../target-readers/policy.js";

// Registered beside the other governed fixtures so worker claims remain serial.
export function registerPublicationHistoryVerification() {
  const url = process.env.ARDEN_TEST_DATABASE_URL;
  const pool = url ? new Pool({ connectionString: url, max: 4 }) : null;
  const repo = pool ? new ArdenRepository(pool) : null;
  const owner = randomUUID();
  const readers = Array.from({ length: 4 }, () => ({ account: randomUUID(), membership: randomUUID() }));
  let org = "", department = "", author = "", document = "", version = 1;
  // Decision 0041 B1: the owner is an admin and cannot approve their own submissions.
  let approver = "";

  async function runtime(actor: string, sql: string, args: unknown[] = [], organization = org) {
    const client = await pool!.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL ROLE arden_runtime");
      await client.query("SET LOCAL search_path TO arden, public");
      await client.query("SELECT set_config('arden.actor_id',$1,true), set_config('arden.organization_id',$2,true)", [actor, organization]);
      const result = await client.query(sql, args);
      await client.query("COMMIT");
      return result.rows;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }

  async function submit(targetReaders: TargetReadersInput) {
    const updated = await repo!.updateKnowledgeDraft(owner, org, document, version, {
      management: { type: "Guide", version: `${version}.0`, expirationDate: null, changeNote: "Updated guidance" },
      targetReaders,
    }, null, "history-update");
    if (updated.kind !== "updated") throw new Error(`History update failed: ${updated.kind}`);
    version = updated.draft.currentVersion;
    const submitted = await repo!.submitKnowledgeDraft(owner, org, document, version, randomUUID(), "history-submit");
    if (submitted.kind !== "submitted") throw new Error(`History submit failed: ${submitted.kind}`);
    return submitted.submission;
  }

  async function publish(targetReaders: TargetReadersInput) {
    const submission = await submit(targetReaders);
    const decision = await repo!.decideReview(approver, org, submission.id, "APPROVE", submission.snapshotVersionId,
      submission.contentHash, null, randomUUID(), "history-approve");
    expect(decision.kind).toBe("decided");
    const store = new PgIndexGenerationStore(pool!); const worker = randomUUID();
    const job = await store.claim(worker, 90);
    if (!job || job.submissionId !== submission.id) throw new Error("Unexpected history fixture job");
    const id = await store.complete(job, worker, { contractVersion: 1, usageContractVersion: 1, usageEvents: [],
      jobId: job.jobId, generationId: job.generationId,
      snapshotVersionId: job.snapshotVersionId, snapshotContentHash: job.snapshotContentHash, compilerVersion: "semantic-markdown-v1",
      chunkingVersion: "langchain-section-token-v1", embeddingModel: "text-embedding-3-small", embeddingDimensions: 1536,
      markdownContentHash: "d".repeat(64), chunksDigest: "e".repeat(64), chunks: [{ chunkId: "f".repeat(64), ordinal: 0,
        contentHash: "1".repeat(64), startOffset: 0, endOffset: 10, sourceBlockIds: ["body"], parentSectionBlockId: null }] });
    return { id, submission };
  }

  describe.skipIf(!pool)("Publication history with real runtime RLS", () => {
    beforeAll(async () => {
      const identity = (await pool!.query("SELECT current_database() AS name, rolsuper FROM pg_roles WHERE rolname=current_user")).rows[0];
      if (!identity?.name.startsWith("arden_test_") || !identity.rolsuper) throw new Error("Disposable superuser database required");
      const created = await repo!.createOrganization(owner, `${owner}@example.test`, "History author",
        { name: `History QA ${owner}`, departmentName: "Engineering" }, "history-fixture");
      org = created.organizationId; department = created.departmentId!;
      author = (await repo!.requireActiveMembership(owner, org))!.membershipId;
      approver = (await addFixtureApprover(pool!, repo!, owner, org, department)).userId;
      for (const reader of readers) {
        await pool!.query("INSERT INTO arden.account(id,email,full_name) VALUES($1,$2,'History reader')", [reader.account, `${reader.account}@example.test`]);
        await pool!.query("INSERT INTO arden.membership(id,organization_id,account_id) VALUES($1,$2,$3)", [reader.membership, org, reader.account]);
      }
      const createdDraft = await repo!.createNewKnowledgeDraft(owner, org, { actorMembershipId: author, title: "History guide",
        classification: "INTERNAL", idempotencyKey: randomUUID(), content: { sourceUri: "arden-private-object://history-fixture",
          mimeType: "text/plain", contentHash: "a".repeat(64) }, requestId: "history-create" });
      if (createdDraft.kind !== "created") throw new Error("History draft fixture failed");
      document = createdDraft.draft.id;
    });

    afterAll(async () => {
      if (!pool) return;
      if (org) {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          await client.query("SET LOCAL search_path TO arden, public");
          // Synthetic organization only, after checking the disposable database.
          await client.query("SET LOCAL session_replication_role = replica");
          await client.query("DELETE FROM review_decision WHERE review_submission_id IN (SELECT id FROM review_submission WHERE organization_id=$1)", [org]);
          await client.query("DELETE FROM working_version WHERE document_id=$1", [document]);
          await client.query("DELETE FROM published_version WHERE document_id=$1", [document]);
          for (const table of ["current_publication", "index_generation", "review_submission", "company_document", "policy_reader",
            "reader_policy", "knowledge_base", "audit_event", "reviewer_grant"])
            await client.query(`DELETE FROM ${table} WHERE organization_id=$1`, [org]);
          for (const table of ["department_membership", "role_assignment"])
            await client.query(`DELETE FROM ${table} WHERE membership_id IN (SELECT id FROM membership WHERE organization_id=$1)`, [org]);
          await client.query("DELETE FROM role_permission WHERE role_id IN (SELECT id FROM role WHERE organization_id=$1)", [org]);
          for (const table of ["membership", "department", "role", "access_scope"])
            await client.query(`DELETE FROM ${table} WHERE organization_id=$1`, [org]);
          await client.query("DELETE FROM organization WHERE id=$1", [org]);
          await client.query("DELETE FROM account WHERE id=ANY($1::uuid[])", [[owner, ...readers.map(r => r.account), ...(approver ? [approver] : [])]]);
          await client.query("COMMIT");
        } catch (error) { await client.query("ROLLBACK"); throw error; }
        finally { client.release(); }
      }
      await pool.end();
    });

    it("requires both frozen reader policies and limits reviewer access to the recorded immutable base", async () => {
      const [oldReader, newReader, common, reviewer] = readers;
      const first = await publish({ mode: "SELECTED_MEMBERS", memberIds: [oldReader!.membership, common!.membership] });
      expect((await pool!.query("SELECT base_published_version_id,base_published_version_recorded FROM arden.review_submission WHERE id=$1", [first.submission.id])).rows)
        .toEqual([{ base_published_version_id: null, base_published_version_recorded: true }]);
      const second = await publish({ mode: "SELECTED_MEMBERS", memberIds: [newReader!.membership, common!.membership] });
      const list = (actor: string) => runtime(actor, "SELECT id,is_current FROM readable_document_versions($1)", [document]);
      expect(await list(oldReader!.account)).toEqual([]);
      expect(await list(newReader!.account)).toEqual([{ id: second.id, is_current: true }]);
      expect(await list(common!.account)).toEqual([{ id: second.id, is_current: true }, { id: first.id, is_current: false }]);
      expect((await repo!.listReadableDocumentVersions(common!.account, org, document))?.map(row => [row.publishedVersionId, row.current]))
        .toEqual([[second.id, true], [first.id, false]]);
      expect(await repo!.listReadableDocumentVersions(oldReader!.account, org, document)).toBeNull();
      expect(await repo!.getPublishedKnowledge(common!.account, org, first.id))
        .toMatchObject({ id: first.id, earlier: true, currentPublishedVersionId: second.id });
      expect(await repo!.getPublishedKnowledge(newReader!.account, org, first.id)).toBeNull();
      expect(await repo!.getPublishedKnowledge(oldReader!.account, org, first.id)).toBeNull();
      expect(await runtime(newReader!.account, "SELECT id FROM published_version WHERE id=$1", [first.id])).toEqual([]);
      expect(await runtime(oldReader!.account, "SELECT id FROM published_version WHERE id=$1", [first.id])).toEqual([]);
      expect(await runtime(common!.account, "SELECT * FROM readable_document_versions($1)", [document], randomUUID())).toEqual([]);
      expect(await runtime(common!.account, "SELECT * FROM readable_document_versions($1)", [randomUUID()])).toEqual([]);
      expect(await runtime(common!.account, "SELECT eligible_ai_publications() AS id")).toEqual([{ id: second.id }]);
      await pool!.query("UPDATE arden.review_submission SET publication_state='WITHDRAWN' WHERE id=$1", [first.submission.id]);
      expect(await list(common!.account)).toEqual([{ id: second.id, is_current: true }]);
      expect(await runtime(common!.account, "SELECT id FROM published_version WHERE id=$1", [first.id])).toEqual([]);
      await pool!.query("UPDATE arden.review_submission SET publication_state='SUPERSEDED' WHERE id=$1", [first.submission.id]);

      // The author has no reader access, but trusted submit still captures v2.
      expect(await list(owner)).toEqual([]);
      const third = await submit({ mode: "SELECTED_MEMBERS", memberIds: [common!.membership, newReader!.membership] });
      expect((await pool!.query("SELECT base_published_version_id,base_published_version_recorded FROM arden.review_submission WHERE id=$1", [third.id])).rows)
        .toEqual([{ base_published_version_id: second.id, base_published_version_recorded: true }]);
      // Replace only this synthetic pending row within a rollback transaction,
      // avoiding the one-submission-per-snapshot uniqueness rule. Insert as the
      // real runtime author, bypassing the repository command, with a forged
      // older base and marker. The BEFORE trigger must overwrite both fields.
      const spoof = await pool!.connect();
      try {
        await spoof.query("BEGIN");
        await spoof.query("SET LOCAL search_path TO arden, public");
        const snapshot = (await spoof.query("SELECT to_jsonb(s) AS row FROM review_submission s WHERE id=$1", [third.id])).rows[0].row;
        await spoof.query("DELETE FROM review_submission WHERE id=$1", [third.id]);
        await spoof.query("SET LOCAL ROLE arden_runtime");
        await spoof.query("SELECT set_config('arden.actor_id',$1,true),set_config('arden.organization_id',$2,true)", [owner, org]);
        const inserted = await spoof.query(`INSERT INTO review_submission
          SELECT * FROM jsonb_populate_record(NULL::review_submission,$1::jsonb)
          RETURNING base_published_version_id,base_published_version_recorded`,
        [JSON.stringify({ ...snapshot, id: randomUUID(), submit_request_id: randomUUID(),
          base_published_version_id: first.id, base_published_version_recorded: false })]);
        expect(inserted.rows).toEqual([{ base_published_version_id: second.id, base_published_version_recorded: true }]);
        await spoof.query("SET CONSTRAINTS ALL IMMEDIATE");
      } finally {
        await spoof.query("ROLLBACK");
        spoof.release();
      }
      await expect(pool!.query("UPDATE arden.review_submission SET base_published_version_id=$2 WHERE id=$1", [third.id, first.id]))
        .rejects.toMatchObject({ code: "55000" });
      await expect(pool!.query("UPDATE arden.review_submission SET base_published_version_recorded=false WHERE id=$1", [third.id]))
        .rejects.toMatchObject({ code: "55000" });

      const base = () => runtime(reviewer!.account, "SELECT published_version_id,file_uri FROM review_submission_base_version($1)", [third.id]);
      expect(await base()).toEqual([]);
      const grant = await pool!.query("INSERT INTO arden.reviewer_grant(organization_id,reviewer_id,department_id,granted_by_id,classifications,scope) VALUES($1,$2,$3,$4,ARRAY['INTERNAL'],'DEPARTMENT') RETURNING id",
        [org, reviewer!.membership, department, author]);
      expect(await base()).toEqual([{ published_version_id: second.id, file_uri: "arden-private-object://history-fixture" }]);
      expect(await repo!.getReviewBaseVersion(reviewer!.account, org, third.id))
        .toMatchObject({ publishedVersionId: second.id, sourceUri: "arden-private-object://history-fixture" });
      expect((await repo!.getAssignedReview(reviewer!.account, org, third.id)))
        .toMatchObject({ basePublishedVersionId: second.id, basePublishedVersionRecorded: true });
      expect(await runtime(reviewer!.account, "SELECT id FROM published_version WHERE id=$1", [second.id])).toEqual([]);
      expect(await runtime(reviewer!.account, "SELECT * FROM review_submission_base_version($1)", [third.id], randomUUID())).toEqual([]);
      await pool!.query("UPDATE arden.reviewer_grant SET status='INACTIVE' WHERE id=$1", [grant.rows[0].id]);
      expect(await base()).toEqual([]);

      // Withdrawing removes the current anchor, so history cannot resurrect it.
      await pool!.query("DELETE FROM arden.current_publication WHERE document_id=$1", [document]);
      expect(await list(common!.account)).toEqual([]);
      expect(await runtime(common!.account, "SELECT id FROM published_version WHERE id=$1", [first.id])).toEqual([]);
    }, 30_000);
  });
}
