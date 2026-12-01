import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { expect, it } from "vitest";
import type { ArdenRepository, StoredContentFields } from "./repository.js";

/** Uses the parent suite's disposable tenant, real runtime context and cleanup. */
export function registerDraftDeletionVerification(pool: Pool | null, repo: ArdenRepository | null, ids: {
  owner: string; manager: string; organization: string; ownerMembership: string; department: string;
}) {
  const resolved = <T>(result: PromiseSettledResult<T>): T => { if (result.status === "rejected") throw result.reason; return result.value; };
  const content = (): StoredContentFields => ({ sourceUri: `arden-private-object://${randomUUID()}`, mimeType: "text/plain", contentHash: "a".repeat(64) });
  async function create() {
    const input = { actorMembershipId: ids.ownerMembership, title: "Unfinished QA draft", classification: "INTERNAL" as const,
      idempotencyKey: randomUUID(), content: content(), requestId: "delete-draft-create" };
    const result = await repo!.createNewKnowledgeDraft(ids.owner, ids.organization, input);
    if (result.kind !== "created") throw new Error(`Draft fixture failed: ${result.kind}`);
    return { draft: result.draft, input };
  }
  async function ready() {
    const { draft } = await create();
    const saved = await repo!.updateKnowledgeDraft(ids.owner, ids.organization, draft.id, 1, {
      management: { type: "Guide", version: "1.0", expirationDate: null, changeNote: "" },
      targetReaders: { mode: "DEPARTMENT", departmentId: ids.department },
    }, null, "delete-draft-ready");
    if (saved.kind !== "updated") throw new Error(`Draft configuration failed: ${saved.kind}`);
    return saved.draft;
  }
  async function runtime(sql: string, values: unknown[]) {
    const client = await pool!.connect();
    try {
      await client.query("BEGIN"); await client.query("SET LOCAL ROLE arden_runtime");
      await client.query("SET LOCAL search_path TO arden, public");
      await client.query("SELECT set_config('arden.actor_id',$1,true),set_config('arden.organization_id',$2,true)", [ids.owner, ids.organization]);
      return await client.query(sql, values);
    } finally { await client.query("ROLLBACK"); client.release(); }
  }

  it("F07-AC8 disposes only an active owner's current draft and preserves its tombstone", async () => {
    const { draft, input } = await create();
    expect(draft.canDelete).toBe(true);
    const remove = (actor = ids.owner, organization = ids.organization, version = 1) =>
      repo!.deleteKnowledgeDraft(actor, organization, draft.id, version, "delete-draft-confirm");
    expect(await remove(ids.manager)).toEqual({ kind: "not-found" });
    expect(await remove(ids.owner, randomUUID())).toEqual({ kind: "not-found" });
    expect(await remove(ids.owner, ids.organization, 2)).toEqual({ kind: "conflict" });
    // Revoked account, membership and organization cannot dispose even a known owned ID.
    for (const [table, id] of [["account", ids.owner], ["membership", ids.ownerMembership], ["organization", ids.organization]]) {
      await pool!.query(`UPDATE arden.${table} SET status='SUSPENDED' WHERE id=$1`, [id]);
      try { expect(await remove()).toEqual({ kind: "not-found" }); }
      finally { await pool!.query(`UPDATE arden.${table} SET status='ACTIVE' WHERE id=$1`, [id]); }
    }
    expect(await remove()).toEqual({ kind: "deleted" });
    expect(await remove()).toEqual({ kind: "deleted" });
    expect(await repo!.getKnowledgeDraft(ids.owner, ids.organization, draft.id)).toBeNull();
    expect(await repo!.listKnowledgeDrafts(ids.owner, ids.organization)).not.toContainEqual(expect.objectContaining({ id: draft.id }));
    expect(await repo!.listKnowledgeDraftVersions(ids.owner, ids.organization, draft.id)).toBeNull();
    expect(await repo!.getKnowledgeDraftVersion(ids.owner, ids.organization, draft.id, draft.versionId)).toBeNull();
    expect(await repo!.updateKnowledgeDraft(ids.owner, ids.organization, draft.id, 1, { title: "resurrect" }, null, "delete-save")).toEqual({ kind: "not-found" });
    expect(await repo!.submitKnowledgeDraft(ids.owner, ids.organization, draft.id, 1, randomUUID(), "delete-submit")).toEqual({ kind: "not-found" });
    expect(await repo!.createNewKnowledgeDraft(ids.owner, ids.organization, input)).toEqual({ kind: "unavailable" });
    expect((await pool!.query("SELECT status FROM arden.company_document WHERE id=$1", [draft.id])).rows).toEqual([{ status: "ARCHIVED" }]);
    expect((await pool!.query("SELECT count(*)::int AS count FROM arden.audit_event WHERE event_type='SHARED_DRAFT_DELETED' AND details->>'draftId'=$1", [draft.id])).rows[0].count).toBe(1);
    await expect(runtime("UPDATE company_document SET status='ACTIVE' WHERE id=$1", [draft.id])).resolves.toMatchObject({ rowCount: 0 });
  });

  it("F07-AC8 keeps the contributed private original and immutable withdrawn snapshot", async () => {
    const original = await repo!.createDraft(ids.owner, ids.organization, { title: "Private original", body: "Private words" }, content(), "delete-private-create");
    if (!original) throw new Error("Private draft fixture failed");
    const source = await repo!.getPrivateContributionSource(ids.owner, ids.organization, original.versionId);
    if (!source) throw new Error("Contribution source fixture failed");
    const copy = await repo!.createKnowledgeDraft(ids.owner, ids.organization, { actorMembershipId: ids.ownerMembership,
      sourceVersionId: original.versionId, expectedSource: source, copiedContent: content(), classification: "INTERNAL",
      idempotencyKey: randomUUID(), requestId: "delete-copy-create" });
    if (copy.kind !== "created") throw new Error("Contribution fixture failed");
    expect(await repo!.deleteKnowledgeDraft(ids.owner, ids.organization, copy.draft.id, 1, "delete-copy")).toEqual({ kind: "deleted" });
    expect(await repo!.getDraft(ids.owner, ids.organization, original.id)).toMatchObject({ id: original.id, sourceUri: original.sourceUri });

    const draft = await ready();
    const submitted = await repo!.submitKnowledgeDraft(ids.owner, ids.organization, draft.id, draft.currentVersion, randomUUID(), "delete-pending-submit");
    if (submitted.kind !== "submitted") throw new Error("Pending fixture failed");
    const frozen = (await pool!.query("SELECT file_uri,content_hash,working_version_id FROM arden.review_submission WHERE id=$1", [submitted.submission.id])).rows;
    expect((await repo!.getKnowledgeDraft(ids.owner, ids.organization, draft.id))?.canDelete).toBe(false);
    expect(await repo!.deleteKnowledgeDraft(ids.owner, ids.organization, draft.id, draft.currentVersion, "delete-pending")).toEqual({ kind: "not-deletable" });
    await expect(runtime("UPDATE company_document SET status='ARCHIVED' WHERE id=$1", [draft.id])).rejects.toMatchObject({ code: "23514" });
    await repo!.withdrawKnowledgeSubmission(ids.owner, ids.organization, submitted.submission.id, "delete-withdraw");
    expect(await repo!.deleteKnowledgeDraft(ids.owner, ids.organization, draft.id, draft.currentVersion, "delete-withdrawn")).toEqual({ kind: "deleted" });
    expect((await pool!.query("SELECT file_uri,content_hash,working_version_id FROM arden.review_submission WHERE id=$1", [submitted.submission.id])).rows).toEqual(frozen);
    expect(await repo!.getKnowledgeDraftVersion(ids.owner, ids.organization, draft.id, submitted.submission.snapshotVersionId))
      .toMatchObject({ id: submitted.submission.snapshotVersionId, contentHash: draft.contentHash });
    expect(await repo!.getKnowledgeDraftVersion(ids.manager, ids.organization, draft.id, submitted.submission.snapshotVersionId)).toBeNull();
  });

  it("F07-AC8 serializes deletion with concurrent save and submit", async () => {
    const { draft } = await create();
    const saveRace = await Promise.allSettled([
      repo!.deleteKnowledgeDraft(ids.owner, ids.organization, draft.id, 1, "delete-race-save"),
      repo!.updateKnowledgeDraft(ids.owner, ids.organization, draft.id, 1, { title: "Concurrent save" }, null, "delete-race-update"),
    ]);
    const deleted = resolved(saveRace[0]); const saved = resolved(saveRace[1]);
    expect([deleted.kind, saved.kind]).toEqual(deleted.kind === "deleted" ? ["deleted", "not-found"] : ["conflict", "updated"]);
    const candidate = await ready();
    const submitRace = await Promise.allSettled([
      repo!.deleteKnowledgeDraft(ids.owner, ids.organization, candidate.id, candidate.currentVersion, "delete-race-submit"),
      repo!.submitKnowledgeDraft(ids.owner, ids.organization, candidate.id, candidate.currentVersion, randomUUID(), "delete-race-submit"),
    ]);
    const disposed = resolved(submitRace[0]); const submitted = resolved(submitRace[1]);
    expect([disposed.kind, submitted.kind]).toEqual(disposed.kind === "deleted" ? ["deleted", "not-found"] : ["not-deletable", "submitted"]);
    if (submitted.kind === "submitted") await repo!.withdrawKnowledgeSubmission(ids.owner, ids.organization, submitted.submission.id, "delete-race-cleanup");
  });
}
