import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Pool } from "pg";
import { LocalPrivateContentStorage } from "../private-notes/content-storage.js";
import { assertMigrationTarget } from "./migrate.js";

type LegacyOriginal = { id: string; file_uri: string; content_hash: string; removed_at: Date | null };

// Reserve one UUIDv5 per upload so an interrupted database commit can reuse the staged copy.
function detachedObjectId(uploadId: string): string {
  const namespace = Buffer.from("b6a8fcc110e041dc8872fabed83f5a4f", "hex");
  const id = createHash("sha1").update(namespace).update(uploadId).digest().subarray(0, 16);
  id[6] = (id[6]! & 0x0f) | 0x50;
  id[8] = (id[8]! & 0x3f) | 0x80;
  const hex = id.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function detachUploadedPdfs(pool: Pool, storage: LocalPrivateContentStorage, expectedDatabase: string):
Promise<{ copied: number; removed: number }> {
  const client = await pool.connect();
  const result = { copied: 0, removed: 0 };
  let lockHeld = false;
  try {
    const { rows: [target] } = await client.query<{ database: string; is_operator: boolean }>(`
      SELECT current_database() AS database, rolsuper AS is_operator
      FROM pg_catalog.pg_roles WHERE rolname = current_user`);
    if (target?.database !== expectedDatabase || !target.is_operator) {
      throw new Error("PDF detachment requires the verified database operator");
    }
    const { rows: [lock] } = await client.query<{ acquired: boolean }>(
      "SELECT pg_try_advisory_lock(hashtext('arden:migrations')) AS acquired");
    if (!lock?.acquired) throw new Error("Another Arden migration is running");
    lockHeld = true;

    const { rows: [schema] } = await client.query<{ backfilled: boolean; already_detached: boolean }>(`
      SELECT EXISTS (SELECT 1 FROM public.arden_schema_migrations WHERE migration_id = '0103_uploaded_pdf_library') AS backfilled,
        EXISTS (SELECT 1 FROM public.arden_schema_migrations WHERE migration_id = '0107_detach_uploaded_pdf_files') AS already_detached`);
    if (schema?.already_detached) return result;
    if (!schema?.backfilled) throw new Error("PDF detachment requires migration 0103");

    while (true) {
      await client.query("BEGIN");
      try {
        await client.query("SET LOCAL lock_timeout = '5s'");
        const { rows: [original] } = await client.query<LegacyOriginal>(`
          SELECT id, file_uri, content_hash, removed_at FROM arden.uploaded_pdf
          WHERE legacy_working_version_id IS NOT NULL ORDER BY id LIMIT 1 FOR UPDATE`);
        if (!original) {
          await client.query("COMMIT");
          return result;
        }
        const objectId = detachedObjectId(original.id);
        const uri = `arden-private-object://${objectId}.pdf`;
        const { rowCount } = await client.query(`
          SELECT 1 FROM arden.uploaded_pdf WHERE file_uri = $1
          UNION ALL SELECT 1 FROM arden.working_version WHERE file_uri = $1
          UNION ALL SELECT 1 FROM arden.review_submission WHERE file_uri = $1
          UNION ALL SELECT 1 FROM arden.published_version WHERE file_uri = $1
          UNION ALL SELECT 1 FROM arden.private_version WHERE file_uri = $1 LIMIT 1`, [uri]);
        if (rowCount) throw new Error("Reserved PDF destination is already referenced");

        if (original.removed_at) {
          // Keep a removed upload's retry pointed at its own object, even if a copy was staged earlier.
          await storage.remove(uri);
        } else {
          const bytes = await storage.readPdf(original.file_uri, original.content_hash);
          await storage.writePdf(bytes, objectId);
          await storage.readPdf(uri, original.content_hash);
        }
        await client.query(`
          UPDATE arden.uploaded_pdf SET file_uri = $2, legacy_working_version_id = NULL WHERE id = $1`,
        [original.id, uri]);
        await client.query("COMMIT");
        if (original.removed_at) result.removed++;
        else result.copied++;
      } catch (error) {
        // Keep staged files after uncertain outcomes. A retry uses the same UUID and checks its hash.
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      }
    }
  } finally {
    try {
      if (lockHeld) await client.query("SELECT pg_advisory_unlock(hashtext('arden:migrations'))");
    } finally {
      client.release(true);
    }
  }
}

async function run([mode, database, ...extra]: string[]) {
  const connectionString = process.env.ARDEN_MIGRATION_DATABASE_URL;
  const root = process.env.ARDEN_PRIVATE_STORAGE_ROOT;
  if (!connectionString || !root || !isAbsolute(root) || !database || extra.length
    || (mode !== "--local" && mode !== "--shared")) {
    throw new Error("Specify the migration connection, storage root, mode and expected database");
  }
  assertMigrationTarget(mode === "--local" ? "local-full" : "apply-safe", connectionString, process.env.NODE_ENV);
  if (decodeURIComponent(new URL(connectionString).pathname.slice(1)) !== database || !(await stat(root)).isDirectory()) {
    throw new Error("PDF detachment target does not match the verified database and storage");
  }
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 5000 });
  try {
    console.log(JSON.stringify(await detachUploadedPdfs(pool, new LocalPrivateContentStorage(root), database)));
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  run(process.argv.slice(2)).catch(() => {
    console.error("PDF detachment stopped. Verify the target and source files before retrying.");
    process.exitCode = 1;
  });
}
