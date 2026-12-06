import type { Pool, PoolClient } from "pg";
import type { PrivateContentStorage } from "../private-notes/content-storage.js";
import type { DeletionLedgerEntry, DeletionRestoreEntry, OrganizationDeletionLedger } from "./organization-deletion-ledger.js";

type PurgeEnvironment = "development" | "test" | "staging" | "production";
type Claim = DeletionLedgerEntry & { leaseId: string; stage: "FENCE" | "FILES" | "FINALIZE" };
type PurgeFailure = "RESTORE_LEDGER" | "AI_CLEANUP" | "FILE_CLEANUP" | "DATABASE_CLEANUP";

export class OrganizationAiPurgeClient {
  private readonly endpoint: URL;

  constructor(url: string, private readonly token: string, private readonly environment: PurgeEnvironment) {
    this.endpoint = new URL("/v1/organization-purge", url);
  }

  private async request(body?: object): Promise<Record<string, unknown>> {
    const response = await fetch(this.endpoint, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
      redirect: "error", signal: AbortSignal.timeout(body ? 60_000 : 2_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("AI purge request failed");
    }
    const result = await response.json() as Record<string, unknown>;
    if (result.contractVersion !== 1 || result.environment !== this.environment) {
      throw new Error("AI purge contract mismatch");
    }
    return result;
  }

  async check(): Promise<boolean> {
    await this.request();
    return true;
  }

  async erase({ organizationId, operationId }: DeletionLedgerEntry): Promise<void> {
    const response = await this.request({ contractVersion: 1, environment: this.environment, organizationId, operationId });
    if (response.result !== "FENCED_AND_EMPTY" || response.organizationId !== organizationId
      || response.operationId !== operationId) throw new Error("AI purge acknowledgement does not match the operation");
  }
}

export class PgOrganizationPurgeStore {
  constructor(private readonly pool: Pool) {}

  private async transaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL ROLE arden_organization_purge_worker");
      await client.query("SET LOCAL lock_timeout TO '2s'");
      await client.query("SET LOCAL statement_timeout TO '2min'");
      const result = await run(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally { client.release(); }
  }

  async check(): Promise<void> {
    await this.transaction(async client => {
      const { rows } = await client.query<{ ready: boolean }>(`
        SELECT has_function_privilege(current_user, 'arden_system.claim_organization_purge()', 'EXECUTE')
           AND has_function_privilege(current_user, 'arden_system.finalize_organization_purge(uuid,uuid,uuid)', 'EXECUTE')
           AND has_function_privilege(current_user, 'arden_system.expire_organization_deletion_receipts()', 'EXECUTE') AS ready`);
      if (!rows[0]?.ready) throw new Error("Organization purge database is unavailable");
    });
  }

  async checkRestore(entries: DeletionRestoreEntry[]): Promise<void> {
    for (let i = 0; i < entries.length; i += 256) {
      const batch = entries.slice(i, i + 256).map(entry => ({
        organization: entry.organizationId, operation: entry.operationId, outcome: entry.outcome,
      }));
      await this.transaction(async client => {
        const { rows } = await client.query<{ matched: boolean }>(
          "SELECT arden_system.organization_restore_matches_ledger($1::jsonb) AS matched", [JSON.stringify(batch)]);
        if (!rows[0]?.matched) throw new Error("Resolve the protected organization deletion ledger before opening Core");
      });
    }
  }

  async claim(): Promise<Claim | null> {
    const row = await this.transaction(async client => (await client.query<{
      organization_id: string; operation_id: string; lease_id: string; stage: Claim["stage"];
      requested_at: Date; delete_after: Date; root_id: string;
    }>("SELECT * FROM arden_system.claim_organization_purge()")).rows[0]);
    return row ? {
      organizationId: row.organization_id, operationId: row.operation_id, leaseId: row.lease_id,
      stage: row.stage, requestedAt: row.requested_at.toISOString(), deleteAfter: row.delete_after.toISOString(),
      rootId: row.root_id,
    } : null;
  }

  async files(claim: Claim): Promise<string[]> {
    return this.transaction(async client => (await client.query<{ files: string[] }>(
      "SELECT arden_system.prepare_organization_purge_files($1, $2, $3) AS files",
      [claim.organizationId, claim.operationId, claim.leaseId])).rows[0].files);
  }

  async advance(claim: Claim, failure: PurgeFailure | null): Promise<void> {
    await this.transaction(client => client.query("SELECT arden_system.advance_organization_purge($1, $2, $3, $4)",
      [claim.organizationId, claim.operationId, claim.leaseId, failure]));
  }

  async finalize(claim: Claim): Promise<void> {
    await this.transaction(client => client.query("SELECT arden_system.finalize_organization_purge($1, $2, $3)",
      [claim.organizationId, claim.operationId, claim.leaseId]));
  }

  async expireReceipts(): Promise<void> {
    await this.transaction(client => client.query("SELECT arden_system.expire_organization_deletion_receipts()"));
  }
}

export class OrganizationPurgeWorker {
  constructor(
    private readonly store: PgOrganizationPurgeStore,
    private readonly ledger: OrganizationDeletionLedger,
    private readonly ai: Pick<OrganizationAiPurgeClient, "erase">,
    private readonly storage: Pick<PrivateContentStorage, "remove">,
    private readonly onFailure: (failure: PurgeFailure) => void,
  ) {}

  async runOnce(): Promise<boolean> {
    const claim = await this.store.claim();
    if (!claim) return false;
    let failure: PurgeFailure = "RESTORE_LEDGER";
    try {
      const { organizationId, operationId, requestedAt, deleteAfter, rootId } = claim;
      await this.ledger.record("PURGING", { organizationId, operationId, requestedAt, deleteAfter, rootId });
      switch (claim.stage) {
        case "FENCE":
          failure = "AI_CLEANUP";
          await this.ai.erase(claim);
          break;
        case "FILES":
          failure = "FILE_CLEANUP";
          for (const uri of await this.store.files(claim)) await this.storage.remove(uri);
          break;
        case "FINALIZE":
          failure = "DATABASE_CLEANUP";
          await this.store.finalize(claim);
          return true;
        default:
          throw new Error("Unknown organization purge stage");
      }
      await this.store.advance(claim, null);
    } catch {
      this.onFailure(failure);
      await this.store.advance(claim, failure);
    }
    return true;
  }
}
