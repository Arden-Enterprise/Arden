import { createHash, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ArdenRepository } from "../db/repository.js";
import { addFixtureApprover } from "../db/fixture-approver.integration-support.js";
import { PgIndexGenerationStore } from "../indexing/store.js";
import type { IndexGenerationManifest } from "../indexing/contracts.js";
import type { TargetReadersInput } from "../target-readers/policy.js";
import type { ReaderSourceResponse } from "../reader-ai/contracts.js";
import { ReaderSourcePreparation } from "../reader-ai/source-preparation.js";
import { ReaderSummary } from "../reader-ai/summary.js";
import { ReaderQuestion } from "../reader-ai/question.js";
import type { EvidenceReference } from "./governed-contracts.js";

const databaseUrl = process.env.ARDEN_TEST_DATABASE_URL;
const pool = databaseUrl ? new Pool({ connectionString: databaseUrl, max: 4 }) : null;
const repo = pool ? new ArdenRepository(pool) : null;
const owner = randomUUID(), member = randomUUID(), other = randomUUID();
const memberId = randomUUID(), otherId = randomUUID();
let org = "", ownerMembership = "", draftId = "", version = 1;
// Decision 0041 B1: the owner is an admin and cannot approve their own submissions.
let approver = "";
const date = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

// All publication tests share the worker queue and are deliberately registered in
// one suite, not raced in independent files against a common disposable database.
export function registerGovernedAnsweringVerification() {
describe.skipIf(!pool)("governed AI published sources and private history with real RLS", () => {
  beforeAll(async () => {
    const identity = await pool!.query("SELECT current_database() AS name, rolsuper FROM pg_roles WHERE rolname = current_user");
    if (!identity.rows[0]?.name.startsWith("arden_test_") || !identity.rows[0]?.rolsuper) throw new Error("Disposable superuser fixture database required");
    const created = await repo!.createOrganization(owner, `${owner}@example.test`, "AI fixture owner",
      { name: `AI QA ${owner}`, departmentName: "Engineering" }, "ai-fixture");
    org = created.organizationId;
    ownerMembership = (await repo!.requireActiveMembership(owner, org))!.membershipId;
    approver = (await addFixtureApprover(pool!, repo!, owner, org, created.departmentId!)).userId;
    for (const [user, membership] of [[member, memberId], [other, otherId]]) {
      await pool!.query("INSERT INTO arden.account(id,email,full_name) VALUES ($1,$2,'AI reader')", [user, `${user}@example.test`]);
      await pool!.query("INSERT INTO arden.membership(id,organization_id,account_id) VALUES ($1,$2,$3)", [membership, org, user]);
    }
    const draft = await repo!.createNewKnowledgeDraft(owner, org, { actorMembershipId: ownerMembership, title: "Published guide",
      classification: "INTERNAL", idempotencyKey: randomUUID(), content: { sourceUri: "arden-private-object://ai-fixture",
        mimeType: "text/plain", contentHash: "a".repeat(64) }, requestId: "ai-create" });
    if (draft.kind !== "created") throw new Error("Draft fixture failed");
    draftId = draft.draft.id;
  });

  afterAll(async () => {
    if (!pool) return;
    if (org) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL search_path TO arden, public");
        // Synthetic fixture only; no production cleanup path uses trigger suppression.
        await client.query("SET LOCAL session_replication_role = replica");
        for (const table of ["turn_display_source", "turn_evidence", "conversation_turn", "conversation"])
          await client.query(`DELETE FROM ${table} WHERE organization_id = $1`, [org]);
        await client.query("DELETE FROM review_decision WHERE review_submission_id IN (SELECT id AS submission_id FROM review_submission WHERE organization_id=$1)", [org]);
        await client.query("DELETE FROM working_version WHERE document_id=$1", [draftId]);
        await client.query("DELETE FROM published_version WHERE document_id=$1", [draftId]);
        for (const table of ["handbook", "current_publication",
          "index_generation", "review_submission", "company_document",
          "policy_reader", "reader_policy", "knowledge_base", "audit_event", "reviewer_grant"])
          await client.query(`DELETE FROM ${table} WHERE organization_id=$1`, [org]);
        for (const table of ["department_membership", "role_assignment"])
          await client.query(`DELETE FROM ${table} WHERE membership_id IN (SELECT id AS membership_id FROM membership WHERE organization_id=$1)`, [org]);
        await client.query("DELETE FROM role_permission WHERE role_id IN (SELECT id AS role_id FROM role WHERE organization_id=$1)", [org]);
        for (const table of ["membership", "department", "role", "access_scope"])
          await client.query(`DELETE FROM ${table} WHERE organization_id=$1`, [org]);
        await client.query("DELETE FROM organization WHERE id=$1", [org]);
        await client.query("DELETE FROM account WHERE id=ANY($1::uuid[])", [[owner, member, other, ...(approver ? [approver] : [])]]);
        await client.query("COMMIT");
      } catch (error) { await client.query("ROLLBACK"); throw error; }
      finally { client.release(); }
    }
    await pool.end();
  });

  async function publish(readers: TargetReadersInput = { mode: "ORGANIZATION" }, expirationDate: string | null = null) {
    // Submission refuses a Valid until that has already passed, so an expired fixture is backdated after activation.
    const updated = await repo!.updateKnowledgeDraft(owner, org, draftId, version, {
      management: { type: "Guide", version: `${version}.0`, expirationDate: null,
        changeNote: version > 1 ? "Updated guidance." : "" }, targetReaders: readers,
    }, null, "ai-update");
    if (updated.kind !== "updated") throw new Error(`Update fixture failed: ${updated.kind}`);
    version = updated.draft.currentVersion;
    const submission = await repo!.submitKnowledgeDraft(owner, org, draftId, version, randomUUID(), "ai-submit");
    if (submission.kind !== "submitted") throw new Error(`Submit fixture failed: ${submission.kind}`);
    const decision = await repo!.decideReview(approver, org, submission.submission.id, "APPROVE", submission.submission.snapshotVersionId,
      submission.submission.contentHash, null, randomUUID(), "ai-approve");
    expect(decision.kind).toBe("decided");
    const indexing = new PgIndexGenerationStore(pool!); const worker = randomUUID();
    const job = await indexing.claim(worker, 120);
    if (!job || job.submissionId !== submission.submission.id) throw new Error("Unexpected fixture job");
    const text = "Use MFA for every sign-in.";
    const chunk = { chunkId: createHash("sha256").update(job.generationId).digest("hex"), ordinal: 0,
      contentHash: createHash("sha256").update(text).digest("hex"), startOffset: 0, endOffset: text.length,
      sourceBlockIds: ["body"], parentSectionBlockId: null };
    const manifest: IndexGenerationManifest = { contractVersion: 1, usageContractVersion: 1, usageEvents: [],
      jobId: job.jobId, generationId: job.generationId,
      snapshotVersionId: job.snapshotVersionId, snapshotContentHash: job.snapshotContentHash, compilerVersion: "semantic-markdown-v1",
      chunkingVersion: "langchain-section-token-v1", embeddingModel: "text-embedding-3-small", embeddingDimensions: 1536,
      markdownContentHash: createHash("sha256").update(text).digest("hex"),
      chunksDigest: createHash("sha256").update(JSON.stringify([chunk], Object.keys(chunk).sort())).digest("hex"), chunks: [chunk] };
    const publishedVersionId = await indexing.complete(job, worker, manifest);
    if (expirationDate) {
      const client = await pool!.connect();
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL session_replication_role = replica");
        await client.query(`UPDATE arden.published_version
          SET metadata = metadata || jsonb_build_object('expirationDate', $2::text) WHERE id = $1`,
        [publishedVersionId, expirationDate]);
        await client.query("COMMIT");
      } catch (error) { await client.query("ROLLBACK"); throw error; }
      finally { client.release(); }
    }
    const reference: EvidenceReference = { generationId: job.generationId, publishedVersionId,
      snapshotVersionId: job.snapshotVersionId, snapshotContentHash: job.snapshotContentHash, chunkId: chunk.chunkId };
    return reference;
  }
  const sources = async (user: string) =>
    (await repo!.listAuthorizedAiSources(user, org, undefined, undefined))!.filter(source => source.draftId === draftId);

  it("removes legacy scope storage and entry points without changing conversation tables", async () => {
    const result = await pool!.query(`SELECT
      to_regclass('arden.knowledge_ai_release') IS NULL AS retired_lineage,
      to_regprocedure('arden.maintain_knowledge_ai_release()') IS NULL AS retired_trigger,
      to_regprocedure('arden.eligible_ai_publications(text)') IS NULL AS retired_selector,
      to_regprocedure('arden.eligible_ai_publications()') IS NOT NULL AS current_sources,
      NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='arden'
          AND table_name='conversation_turn' AND column_name='version_scope') AS retired_column,
      to_regclass('arden.turn_evidence') IS NOT NULL AS evidence_preserved`);
    expect(Object.values(result.rows[0])).toEqual([true, true, true, true, true, true]);
  });

  it("uses the latest published version; denies fallback after expiry/ACL and after withdrawal", async () => {
    const baseline = await publish();
    const latest = await publish();
    // Reader preparation resolves exactly the requested eligible version; no default substitution.
    expect(await repo!.readerSources.resolve(member, org, baseline.publishedVersionId)).toBeNull();
    expect((await repo!.readerSources.resolve(member, org, latest.publishedVersionId))?.source.generationId).toBe(latest.generationId);
    expect(await repo!.readerSources.resolve(member, randomUUID(), latest.publishedVersionId)).toBeNull();
    expect(await repo!.readerSources.resolve(member, org, randomUUID())).toBeNull();
    expect((await sources(member)).map(s => s.publishedVersionId)).toEqual([latest.publishedVersionId]);
    // Reader history is available with both frozen policies; AI still resolves only the current version.
    expect(await repo!.getPublishedKnowledge(member, org, baseline.publishedVersionId)).toMatchObject({ earlier: true });
    const restricted = await publish({ mode: "SELECTED_MEMBERS", memberIds: [memberId, otherId] });
    expect(await sources(owner)).toEqual([]); // Org Admin is not an automatic reader.
    expect(await repo!.readerSources.resolve(owner, org, restricted.publishedVersionId)).toBeNull();
    expect(await repo!.readerSources.resolve(member, org, restricted.publishedVersionId)).not.toBeNull();
    expect(await repo!.readerSources.resolve(member, org, baseline.publishedVersionId)).toBeNull();
    expect((await sources(member)).map(s => s.publishedVersionId)).toEqual([restricted.publishedVersionId]);
    expect(await repo!.getPublishedKnowledge(owner, org, baseline.publishedVersionId)).toBeNull();
    const expired = await publish({ mode: "ORGANIZATION" }, date(-2));
    expect(await repo!.readerSources.resolve(member, org, expired.publishedVersionId)).toBeNull();
    expect(await sources(member)).toEqual([]); // no resurrection of a readable older policy
    await pool!.query("DELETE FROM arden.current_publication WHERE document_id=$1", [draftId]);
    expect(await repo!.readerSources.resolve(member, org, restricted.publishedVersionId)).toBeNull();
    expect(await sources(member)).toEqual([]);
    await publish();
    expect(await sources(member)).toHaveLength(1); // a new publication is usable immediately
    expect(await repo!.getPublishedKnowledge(member, org, baseline.publishedVersionId)).toMatchObject({ earlier: true });
  }, 30_000);

  it("persists private turns atomically under runtime RLS, rejects stale evidence and serializes writers", async () => {
    const ref = await publish();
    const conversations = repo!.conversations, id = randomUUID();
    await conversations.ensure(member, org, id, "My private question");
    expect(await conversations.load(owner, org, id)).toBeNull();
    expect(await conversations.list(owner, org)).toEqual([]);
    await expect(conversations.ensure(owner, org, id, "Cannot take over")).rejects.toMatchObject({ code: "NOT_FOUND" });
    const turn = { id: randomUUID(), requestId: randomUUID(), question: "MFA?", answer: "Use MFA.",
      status: "ANSWERED" as const, citations: [], evidence: [ref] };
    const attempts = await Promise.allSettled([conversations.append(member, org, id, 0, turn),
      conversations.append(member, org, id, 0, { ...turn, id: randomUUID(), requestId: randomUUID() })]);
    expect(attempts.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(attempts.filter(result => result.status === "rejected")).toHaveLength(1);
    expect((await conversations.load(member, org, id))?.turns).toHaveLength(1);
    const before = await conversations.load(member, org, id);
    // The second duplicate reference fails after the turn and first reference
    // were inserted. The whole real transaction must roll back, including revision.
    await expect(conversations.append(member, org, id, 1, { ...turn, id: randomUUID(), requestId: randomUUID(),
      evidence: [ref, ref] })).rejects.toMatchObject({ code: "23505" });
    expect(await conversations.load(member, org, id)).toEqual(before);
    await expect(conversations.append(member, org, id, 1, { ...turn, id: randomUUID(), requestId: randomUUID(),
      evidence: [{ ...ref, snapshotContentHash: "0".repeat(64) }] })).rejects.toMatchObject({ code: "ACCESS_CHANGED" });
    expect(await conversations.load(member, org, id)).toEqual(before);
    const savedTurnId = before!.turns[0].id;
    expect(await conversations.setFeedback(owner, org, id, savedTurnId, "GOOD")).toBe(false);
    expect(await conversations.setFeedback(member, randomUUID(), id, savedTurnId, "GOOD")).toBe(false);
    expect(await conversations.setFeedback(member, org, id, savedTurnId, "BAD")).toBe(true);
    expect(await conversations.load(member, org, id)).toMatchObject({ revision: 1,
      turns: [{ id: savedTurnId, answer: "Use MFA.", feedback: "BAD" }] });
    expect(await conversations.setFeedback(member, org, id, savedTurnId, null)).toBe(true);
    expect(await conversations.load(member, org, id)).toEqual(before);
    await pool!.query("UPDATE arden.membership SET status='SUSPENDED' WHERE id=$1", [memberId]);
    expect(await conversations.setFeedback(member, org, id, savedTurnId, "GOOD")).toBe(false);
    expect(await repo!.readerSources.resolve(member, org, ref.publishedVersionId)).toBeNull();
    expect(await conversations.load(member, org, id)).toBeNull();
    expect(await repo!.listAuthorizedAiSources(member, org)).toBeNull();
    await pool!.query("UPDATE arden.membership SET status='ACTIVE' WHERE id=$1", [memberId]);
    expect((await conversations.load(member, org, id))?.revision).toBe(1);
    await pool!.query("UPDATE arden.account SET status='DISABLED' WHERE id=$1", [member]);
    expect(await conversations.load(member, org, id)).toBeNull();
    await pool!.query("UPDATE arden.account SET status='ACTIVE' WHERE id=$1", [member]);
  }, 30_000);

  it("withholds exact-document Q&A after real runtime membership revocation without storing turns", async () => {
    const ref = await publish(), requestId = randomUUID();
    const historyBefore = await repo!.conversations.list(member, org);
    const record = await repo!.readerSources.resolve(member, org, ref.publishedVersionId);
    if (!record) throw new Error("Reader source fixture unavailable");
    const unused = async (): Promise<never> => { throw new Error("Q&A must not read storage or prepare Summary"); };
    const gate = new ReaderSourcePreparation(repo!, repo!.readerSources, { read: unused, readPdf: unused }, null);
    const text = "Use MFA for every sign-in.", chunk = record.manifest.chunks[0];
    const ai = {
      retrieve: async (input: { requestId: string; query: string }) => ({ contractVersion: 2 as const,
        usageContractVersion: 1 as const, usageEvents: [], requestId: input.requestId,
        standaloneQuery: input.query, retrievalMode: "HYBRID" as const, evidence: [{ chunkId: chunk.chunkId,
          contentHash: chunk.contentHash, content: text, startOffset: chunk.startOffset, endOffset: chunk.endOffset,
          sourceBlockIds: chunk.sourceBlockIds, parentSectionBlockId: chunk.parentSectionBlockId, label: "fixture",
          generationId: ref.generationId, snapshotVersionId: ref.snapshotVersionId, snapshotContentHash: ref.snapshotContentHash }] }),
      generate: async () => ({ contractVersion: 2 as const, usageContractVersion: 1 as const, usageEvents: [],
        requestId, status: "ANSWERED" as const, answer: "Use MFA.",
        usedEvidence: [chunk.chunkId], citations: [{ chunkId: chunk.chunkId, quote: text }] }),
    };
    expect((await new ReaderQuestion(gate, ai).answer(member, org, ref.publishedVersionId, requestId, "How to sign in?")).citations[0].versionId).toBe(ref.publishedVersionId);
    const revoked = new ReaderQuestion(gate, { ...ai, generate: async () => {
      await pool!.query("UPDATE arden.membership SET status='SUSPENDED' WHERE id=$1", [memberId]);
      return ai.generate();
    } });
    try {
      await expect(revoked.answer(member, org, ref.publishedVersionId, requestId, "How to sign in?")).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(new ReaderQuestion(gate, ai).answer(member, org, ref.publishedVersionId, requestId, "q")).rejects.toMatchObject({ code: "NOT_FOUND" });
    } finally { await pool!.query("UPDATE arden.membership SET status='ACTIVE' WHERE id=$1", [memberId]); }
    expect(await repo!.conversations.list(member, org)).toEqual(historyBefore);
  }, 30_000);

  it("withholds Reader Summary after real runtime membership revocation during fake generation", async () => {
    const ref = await publish(), requestId = randomUUID();
    const historyBefore = await repo!.conversations.list(member, org);
    const record = await repo!.readerSources.resolve(member, org, ref.publishedVersionId);
    if (!record) throw new Error("Reader source fixture unavailable");
    const manifest = record.manifest, text = "Use MFA for every sign-in.";
    const prepared: ReaderSourceResponse = { contractVersion: 1, purpose: "READER_SUMMARY", requestId,
      organizationId: org, publishedVersionId: ref.publishedVersionId, generationId: ref.generationId,
      snapshotVersionId: ref.snapshotVersionId, snapshotContentHash: ref.snapshotContentHash,
      compilerVersion: manifest.compilerVersion, chunkingVersion: manifest.chunkingVersion,
      markdownContentHash: manifest.markdownContentHash, chunksDigest: manifest.chunksDigest,
      markdown: text, chunks: manifest.chunks.map(chunk => ({ ...chunk, content: text })) };
    const unused = async (): Promise<never> => { throw new Error("Preparation adapter must not run in this RLS-only test"); };
    const gate = new ReaderSourcePreparation(repo!, repo!.readerSources, { read: unused, readPdf: unused }, { prepareReaderSource: unused });
    expect(await gate.checkAccess(member, org, ref.publishedVersionId)).toEqual({ documentId: record.documentId,
      versionId: ref.publishedVersionId, contentHash: record.source.snapshotContentHash });
    await expect(gate.checkAccess(member, randomUUID(), ref.publishedVersionId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const source = { checkAccess: gate.checkAccess.bind(gate), revalidate: gate.revalidate.bind(gate),
      prepare: async () => structuredClone(prepared) };
    const output = { ...prepared, status: "COMPLETED", coverage: [{ startOffset: 0, endOffset: text.length }],
      usedChunkIds: prepared.chunks.map(chunk => chunk.chunkId), points: [{ kind: "KEY_POINT", text: "Use MFA.",
        citations: [{ chunkId: prepared.chunks[0].chunkId, quote: text }] }],
      usageContractVersion: 1, usageEvents: [] };
    const { compilerVersion: _compiler, chunkingVersion: _chunker, markdown: _text, chunks: _chunks, ...response } = output;
    const allowed = new ReaderSummary(source, { summarizeReaderSource: async () => response });
    expect((await allowed.summarize(member, org, ref.publishedVersionId, requestId)).points[0].citations[0].versionId).toBe(ref.publishedVersionId);
    const revoked = new ReaderSummary(source, { summarizeReaderSource: async () => {
      await pool!.query("UPDATE arden.membership SET status='SUSPENDED' WHERE id=$1", [memberId]);
      return response;
    } });
    try {
      await expect(revoked.summarize(member, org, ref.publishedVersionId, requestId)).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(gate.checkAccess(member, org, ref.publishedVersionId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    } finally {
      await pool!.query("UPDATE arden.membership SET status='ACTIVE' WHERE id=$1", [memberId]);
    }
    expect(await repo!.conversations.list(member, org)).toEqual(historyBefore); // Summary never appends chat history.
  }, 30_000);
});
}
