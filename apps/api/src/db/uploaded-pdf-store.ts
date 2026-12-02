import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import type { StoredContent } from "../private-notes/content-storage.js";
import { lockTree } from "../private-notes/organization-store.js";

type Transaction = <T>(userId: string, organizationId: string, action: (client: PoolClient) => Promise<T>) => Promise<T>;
type PdfRow = { id: string; title: string; size_bytes: string | null; created_at: Date; file_uri: string; content_hash: string;
  workspace_id: string; owner_id: string; status: string; trashed_at: Date | null; pdf_upload_request_hash: string | null };
export type UploadedPdf = { id: string; name: string; sizeBytes: number | null; createdAt: Date };
const metadata = (row: Pick<PdfRow, "id" | "title" | "size_bytes" | "created_at">): UploadedPdf => ({
  id: row.id, name: row.title, sizeBytes: row.size_bytes === null ? null : Number(row.size_bytes), createdAt: row.created_at,
});
type UploadResult = { kind: "created" | "replayed"; file: UploadedPdf } | { kind: "unavailable" } | { kind: "conflict" };

const ownedPdf = `
    SELECT d.id, d.title, v.size_bytes, d.created_at, v.file_uri, v.content_hash,
           d.workspace_id, w.membership_id AS owner_id, d.status, d.trashed_at, d.pdf_upload_request_hash
    FROM private_document d
    JOIN private_workspace w ON w.id = d.workspace_id
    JOIN membership m ON m.id = w.membership_id
    JOIN private_version v ON v.document_id = d.id AND v.version_no = d.current_version_no
    WHERE m.organization_id = $1 AND actor_owns_private_membership(w.membership_id)
      AND v.mime_type = 'application/pdf'`;
const available = "d.status = 'ACTIVE' AND d.trashed_at IS NULL";

async function lockOwnedDocument(client: PoolClient, organizationId: string, id: string, lock: "SHARE" | "UPDATE") {
  const { rows } = await client.query<{ workspace_id: string }>(`
    SELECT d.workspace_id FROM private_document d JOIN private_workspace w ON w.id = d.workspace_id
    JOIN membership m ON m.id = w.membership_id
    WHERE d.id = $2 AND m.organization_id = $1 AND actor_owns_private_membership(w.membership_id)
    FOR ${lock} OF d`, [organizationId, id]);
  return rows[0] ?? null;
}

// Compatibility for Root and released clients. The private workspace owns every PDF.
export class UploadedPdfStore {
  constructor(private readonly withActor: Transaction) {}

  list(userId: string, organizationId: string): Promise<UploadedPdf[]> {
    return this.withActor(userId, organizationId, async client => {
      const { rows } = await client.query<PdfRow>(`${ownedPdf} AND ${available}
        AND d.archived_at IS NULL ORDER BY d.created_at DESC, d.id DESC`, [organizationId]);
      return rows.map(metadata);
    });
  }

  create(userId: string, organizationId: string, ownerId: string, name: string, content: StoredContent, key: string): Promise<UploadResult> {
    return this.withActor(userId, organizationId, async client => {
      const fingerprint = createHash("sha256").update(JSON.stringify([name, content.contentHash])).digest("hex");
      await client.query(`INSERT INTO private_workspace (membership_id, name)
        SELECT $1, 'Private workspace' WHERE actor_owns_private_membership($1)
        ON CONFLICT (membership_id) DO NOTHING`, [ownerId]);
      const workspaceId = (await client.query<{ id: string }>(`SELECT w.id FROM private_workspace w
        JOIN membership m ON m.id = w.membership_id
        WHERE w.membership_id = $1 AND m.organization_id = $2 AND actor_owns_private_membership(w.membership_id)`,
      [ownerId, organizationId])).rows[0]?.id;
      if (!workspaceId) return { kind: "unavailable" };
      const id = (await client.query<{ id: string }>(`
        INSERT INTO private_document (workspace_id, title, current_version_no, pdf_upload_request_id, pdf_upload_request_hash)
        VALUES ($1, $2, 1, $3, $4)
        ON CONFLICT (workspace_id, pdf_upload_request_id) DO NOTHING RETURNING id`,
      [workspaceId, name, key, fingerprint])).rows[0]?.id;
      if (id) await client.query(`INSERT INTO private_version
        (document_id, version_no, file_uri, content_hash, mime_type, size_bytes, created_by_id)
        VALUES ($1, 1, $2, $3, 'application/pdf', $4, $5)`,
      [id, content.sourceUri, content.contentHash, content.contentSizeBytes, ownerId]);
      const existing = (await client.query<PdfRow>(`${ownedPdf}
        AND d.workspace_id = $2 AND d.pdf_upload_request_id = $3`, [organizationId, workspaceId, key])).rows[0];
      if (!existing || existing.trashed_at || existing.status !== "ACTIVE") return { kind: "unavailable" };
      if (id) return { kind: "created", file: metadata(existing) };
      return existing.pdf_upload_request_hash === fingerprint ? { kind: "replayed", file: metadata(existing) } : { kind: "conflict" };
    });
  }

  read<T>(userId: string, organizationId: string, id: string,
    load: (file: UploadedPdf, uri: string, hash: string) => Promise<T>): Promise<T | null> {
    return this.withActor(userId, organizationId, async client => {
      // Keep the object readable through a concurrent replacement or removal.
      if (!await lockOwnedDocument(client, organizationId, id, "SHARE")) return null;
      const row = (await client.query<PdfRow>(`${ownedPdf}
        AND d.id = $2 AND ${available}`, [organizationId, id])).rows[0];
      return row ? load(metadata(row), row.file_uri, row.content_hash) : null;
    });
  }

  rename(userId: string, organizationId: string, id: string, name: string): Promise<UploadedPdf | null> {
    return this.withActor(userId, organizationId, async client => {
      if (!await lockOwnedDocument(client, organizationId, id, "UPDATE")) return null;
      const row = (await client.query<PdfRow>(`${ownedPdf}
        AND d.id = $2 AND ${available}`, [organizationId, id])).rows[0];
      if (!row) return null;
      await client.query("UPDATE private_document SET title = $2 WHERE id = $1", [id, name]);
      return metadata({ ...row, title: name });
    });
  }

  remove(userId: string, organizationId: string, id: string, requestId: string): Promise<{ sourceUris: string[] } | null> {
    return this.withActor(userId, organizationId, async client => {
      const params = [organizationId, id];
      const item = (await client.query<PdfRow>(`${ownedPdf} AND d.id = $2`, params)).rows[0];
      if (!item) return null;
      await lockTree(client, item.workspace_id);
      if (!await lockOwnedDocument(client, organizationId, id, "UPDATE")) return null;
      const row = (await client.query<PdfRow>(`${ownedPdf} AND d.id = $2`, params)).rows[0];
      if (!row) return null;
      if (row.status !== "PURGED") {
        await client.query(`UPDATE private_document
          SET status = 'PURGED', title = '', description = NULL, favorited_at = NULL, archived_at = NULL,
              trashed_at = COALESCE(trashed_at, now()), trash_batch_id = COALESCE(trash_batch_id, id)
          WHERE id = $1`, [id]);
        await client.query(`UPDATE direct_share SET revoked_at = now(), revoked_by_id = $2
          WHERE document_id = $1 AND owner_id = $2 AND revoked_at IS NULL`, [id, row.owner_id]);
        await client.query(`INSERT INTO audit_event (organization_id, actor_id, event_type, outcome, details)
          VALUES ($1, $2, 'UPLOADED_PDF_REMOVED', 'SUCCESS', $3::jsonb)`,
        [organizationId, row.owner_id, JSON.stringify({ uploadedPdfId: id, requestId })]);
      }
      const { rows } = await client.query<{ uri: string }>(`
        SELECT file_uri AS uri FROM private_version WHERE document_id = $1
        UNION SELECT text_uri FROM private_version WHERE document_id = $1 AND text_uri IS NOT NULL`, [id]);
      return { sourceUris: rows.map(({ uri }) => uri) };
    });
  }
}
