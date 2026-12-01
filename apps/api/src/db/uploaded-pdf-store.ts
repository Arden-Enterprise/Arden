import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import type { StoredContent } from "../private-notes/content-storage.js";

type Transaction = <T>(userId: string, organizationId: string, action: (client: PoolClient) => Promise<T>) => Promise<T>;
type PdfRow = { id: string; name: string; size_bytes: number | null; created_at: Date;
  file_uri: string; content_hash: string; removed_at: Date | null; create_request_hash: string | null;
  legacy_working_version_id: string | null };
export type UploadedPdf = { id: string; name: string; sizeBytes: number | null; createdAt: Date };
const metadata = (row: Pick<PdfRow, "id" | "name" | "size_bytes" | "created_at">): UploadedPdf => ({
  id: row.id, name: row.name, sizeBytes: row.size_bytes, createdAt: row.created_at,
});
type UploadResult = { kind: "created" | "replayed"; file: UploadedPdf } | { kind: "unavailable" } | { kind: "conflict" };

export class UploadedPdfStore {
  constructor(private readonly withActor: Transaction) {}

  list(userId: string, organizationId: string): Promise<UploadedPdf[]> {
    return this.withActor(userId, organizationId, async client => {
      const { rows } = await client.query<PdfRow>(`
        SELECT id, name, size_bytes, created_at FROM uploaded_pdf
        WHERE organization_id = $1 AND removed_at IS NULL ORDER BY created_at DESC, id DESC`, [organizationId]);
      return rows.map(metadata);
    });
  }

  create(userId: string, organizationId: string, ownerId: string, name: string, content: StoredContent, key: string): Promise<UploadResult> {
    return this.withActor(userId, organizationId, async client => {
      const fingerprint = createHash("sha256").update(JSON.stringify([name, content.contentHash])).digest("hex");
      // A member can lose access after the HTTP preflight. The same predicate is enforced by RLS.
      const { rows } = await client.query<PdfRow>(`
        INSERT INTO uploaded_pdf (organization_id, owner_id, name, file_uri, content_hash, size_bytes,
                                  create_request_id, create_request_hash)
        SELECT $1, $2, $3, $4, $5, $6, $7, $8 WHERE actor_owns_private_membership($2)
        ON CONFLICT (owner_id, create_request_id) DO NOTHING
        RETURNING id, name, size_bytes, created_at`,
      [organizationId, ownerId, name, content.sourceUri, content.contentHash, content.contentSizeBytes, key, fingerprint]);
      if (rows[0]) return { kind: "created", file: metadata(rows[0]) };
      const existing = (await client.query<PdfRow>(`
        SELECT id, name, size_bytes, created_at, removed_at, create_request_hash FROM uploaded_pdf
        WHERE organization_id = $1 AND owner_id = $2 AND create_request_id = $3`, [organizationId, ownerId, key])).rows[0];
      if (!existing || existing.removed_at) return { kind: "unavailable" };
      return existing.create_request_hash === fingerprint ? { kind: "replayed", file: metadata(existing) } : { kind: "conflict" };
    });
  }

  read<T>(userId: string, organizationId: string, id: string,
    load: (file: UploadedPdf, uri: string, hash: string) => Promise<T>): Promise<T | null> {
    return this.withActor(userId, organizationId, async client => {
      // Hold the row through the object read. Removal either wins before this
      // query, or waits until the caller has an independent copy of the bytes.
      const row = (await client.query<PdfRow>(`
        SELECT id, name, size_bytes, created_at, file_uri, content_hash FROM uploaded_pdf
        WHERE id = $1 AND organization_id = $2 AND removed_at IS NULL FOR SHARE`, [id, organizationId])).rows[0];
      return row ? load(metadata(row), row.file_uri, row.content_hash) : null;
    });
  }

  rename(userId: string, organizationId: string, id: string, name: string): Promise<UploadedPdf | null> {
    return this.withActor(userId, organizationId, async client => {
      const row = (await client.query<PdfRow>(`
        UPDATE uploaded_pdf SET name = $3 WHERE id = $1 AND organization_id = $2 AND removed_at IS NULL
        RETURNING id, name, size_bytes, created_at`, [id, organizationId, name])).rows[0];
      return row ? metadata(row) : null;
    });
  }

  remove(userId: string, organizationId: string, id: string, requestId: string): Promise<{ eraseUri: string | null } | null> {
    return this.withActor(userId, organizationId, async client => {
      const columns = "owner_id, file_uri, legacy_working_version_id, removed_at";
      const sql = `SELECT ${columns} FROM uploaded_pdf WHERE id = $1 AND organization_id = $2`;
      const params = [id, organizationId];
      type Removal = Pick<PdfRow, "file_uri" | "legacy_working_version_id" | "removed_at"> & { owner_id: string };
      const row = (await client.query<Removal>(`${sql} AND removed_at IS NULL FOR UPDATE`, params)).rows[0]
        ?? (await client.query<Removal>(`${sql} AND removed_at IS NOT NULL`, params)).rows[0];
      if (!row) return null;
      if (!row.removed_at) {
        await client.query("UPDATE uploaded_pdf SET removed_at = now() WHERE id = $1", [id]);
        await client.query(`UPDATE direct_share SET revoked_at = now(), revoked_by_id = $2
          WHERE COALESCE(uploaded_pdf_id, company_document_id) = $1 AND owner_id = $2 AND revoked_at IS NULL`, [id, row.owner_id]);
        await client.query(`INSERT INTO audit_event (organization_id, actor_id, event_type, outcome, details)
          VALUES ($1, $2, 'UPLOADED_PDF_REMOVED', 'SUCCESS', $3::jsonb)`,
        [organizationId, row.owner_id, JSON.stringify({ uploadedPdfId: id, requestId })]);
      }
      // Legacy originals reference sealed bytes still used by the old working
      // version and possibly by a submitted/publication snapshot.
      return { eraseUri: row.legacy_working_version_id ? null : row.file_uri };
    });
  }
}
