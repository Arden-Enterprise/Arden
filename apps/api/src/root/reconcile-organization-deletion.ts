import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool, type PoolClient } from "pg";
import { OrganizationAiPurgeClient } from "./organization-purge-worker.js";
import { OrganizationDeletionLedger } from "./organization-deletion-ledger.js";

/** Run against an offline restored database before starting Core or indexing. */
export async function reconcileOrganizationDeletionRestore(client: PoolClient, ledger: OrganizationDeletionLedger,
  expectedDatabase: string): Promise<number> {
  const entries = await ledger.outstanding();
  await client.query("BEGIN");
  try {
    const identity = (await client.query<{ name: string; owner: string }>(
      "SELECT current_database() AS name, current_user AS owner")).rows[0];
    if (identity?.name !== expectedDatabase || identity.owner !== "postgres") {
      throw new Error("Refusing to reconcile an unexpected restore target");
    }
    await client.query("SELECT pg_advisory_xact_lock(hashtext('arden:organization-deletion-restore'))");
    for (const entry of entries) {
      const row = (await client.query<{ deletion_operation_id: string | null }>(
        "SELECT deletion_operation_id FROM arden.organization WHERE id=$1 FOR UPDATE",
        [entry.organizationId])).rows[0];
      if (!row) continue;
      if (entry.outcome === "CANCELLED") {
        await client.query(`UPDATE arden.invitation SET status='REVOKED', revoked_at=now()
          WHERE organization_id=$1 AND status='PENDING' AND created_at <= $2`,
        [entry.organizationId, entry.requestedAt]);
        if (row.deletion_operation_id !== entry.operationId) continue;
        await client.query("SELECT set_config('arden.restoring_organization', $1, true)", [entry.organizationId]);
        const reopened = await client.query(`UPDATE arden.organization SET status=deletion_previous_status,
          deletion_operation_id=NULL, deletion_requested_at=NULL, delete_after=NULL, deletion_previous_status=NULL,
          deletion_requested_by_id=NULL, deletion_reason=NULL, deletion_progress=NULL
          WHERE id=$1 AND status='PENDING_DELETION'`, [entry.organizationId]);
        if (!reopened.rowCount) throw new Error(`Cancellation conflicts with restore for operation ${entry.operationId}`);
        continue;
      }
      if (entry.outcome === "AMBIGUOUS") throw new Error(`Restore needs reconciliation for operation ${entry.operationId}`);
      if (row.deletion_operation_id && row.deletion_operation_id !== entry.operationId) {
        throw new Error(`The restored deletion and ledger disagree for operation ${entry.operationId}`);
      }
      await client.query("SELECT set_config('arden.restoring_organization', $1, true)", [entry.organizationId]);
      if (row.deletion_operation_id) {
        // External stores may be older than the DB journal. Repeat every erasure stage.
        await client.query(`UPDATE arden.organization SET deletion_progress = jsonb_build_object(
          'version',1,'stage',CASE status WHEN 'PURGING' THEN 'FENCE' ELSE 'WAITING' END) WHERE id=$1`,
        [entry.organizationId]);
      } else {
        await client.query(`UPDATE arden.organization SET status='PENDING_DELETION', deletion_operation_id=$2,
          deletion_requested_at=$3, delete_after=$4, deletion_previous_status=status, deletion_requested_by_id=$5,
          deletion_reason='Reconciled from deletion ledger', deletion_progress='{"version":1,"stage":"WAITING"}'
          WHERE id=$1`, [entry.organizationId, entry.operationId, entry.requestedAt, entry.deleteAfter, entry.rootId]);
      }
      await client.query(`UPDATE arden.invitation SET status='REVOKED', revoked_at=now()
        WHERE organization_id=$1 AND status='PENDING'`, [entry.organizationId]);
    }
    await client.query("COMMIT");
    return entries.length;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

async function main() {
  const [expectedDatabase] = process.argv.slice(2);
  const { ARDEN_RESTORE_DATABASE_URL: url, ARDEN_ORGANIZATION_DELETION_INSTALLATION_ID: installationId,
    ARDEN_ORGANIZATION_DELETION_LEDGER_DIRECTORY: directory } = process.env;
  if (!expectedDatabase || !url || !installationId || !directory) {
    throw new Error("A named offline restore target and its independently protected deletion ledger are required");
  }
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    const client = await pool.connect();
    try {
      const ledger = new OrganizationDeletionLedger(directory, installationId);
      const due = (await ledger.outstanding()).filter(entry =>
        entry.outcome === "REAPPLY" && Date.parse(entry.deleteAfter) <= Date.now());
      const environment = process.env.ARDEN_ORGANIZATION_PURGE_ENVIRONMENT;
      const aiUrl = process.env.ARDEN_AI_URL;
      const token = process.env.ARDEN_AI_SERVICE_TOKEN;
      if (due.length && (!aiUrl || !token || (environment !== "development" && environment !== "test"
        && environment !== "staging" && environment !== "production"))) {
        throw new Error("The isolated restore Chroma service and fence volume are required");
      }
      const checked = await reconcileOrganizationDeletionRestore(client, ledger, expectedDatabase);
      if (due.length && aiUrl && token && environment && (environment === "test" || environment === "development"
        || environment === "staging" || environment === "production")) {
        const ai = new OrganizationAiPurgeClient(aiUrl, token, environment);
        for (const entry of due) await ai.erase(entry);
      }
      console.log(`Reconciled ${checked} outstanding organization deletion operations`);
    } finally { client.release(); }
  } finally { await pool.end(); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main().catch(error => {
    console.error(error instanceof Error ? error.message : "Organization deletion restore reconciliation failed");
    process.exitCode = 1;
  });
}
