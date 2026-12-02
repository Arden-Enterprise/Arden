import type { PoolClient } from "pg";

/**
 * ADR 0044 / migration 0111: holds FOR KEY SHARE on the organization row for the rest of the transaction. Scheduling
 * deletion takes FOR UPDATE, so it waits for requests already in progress, and requests that start later see the
 * locked state. Denial itself comes from the restrictive membership policy, so callers keep their ordinary
 * not-available responses and nothing about the deletion is disclosed.
 */
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function holdOrganizationLifecycleLock(client: PoolClient, organizationId: string): Promise<void> {
  // A malformed id names no organization; the caller's own authorization refuses it as before.
  if (!uuidPattern.test(organizationId)) return;
  await client.query("SELECT share_organization_lifecycle_lock($1::uuid)", [organizationId]);
}
