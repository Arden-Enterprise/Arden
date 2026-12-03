import type { PoolClient } from "pg";

/**
 * View-only sharing with named members of the organization. Private items follow their latest saved
 * version (F03-SHR). Release Document PDFs keep the version shared by the owner (F07-AC9).
 */
export type DirectShareSettings = { enabled: boolean; recipientLimit: number };
export type DirectShareRecipient = { shareId: string; membershipId: string; name: string; email: string | null;
  /** False when the recipient is no longer an active member; the share then gives no access. */
  active: boolean; sharedAt: Date; pinned?: true };
export type OwnerShares = { settings: DirectShareSettings; recipients: DirectShareRecipient[] };
export type SharedItemSummary = { id: string; title: string; kind: "note" | "pdf"; ownerName: string; sharedAt: Date; updatedAt: Date };
export type SharedItem = SharedItemSummary & { version: number; sourceUri: string; mimeType: string; contentHash: string };
export type ShareResult = { kind: "not-found" } | { kind: "disabled" } | { kind: "invalid-recipients" }
  | { kind: "limit"; limit: number } | { kind: "shared"; shares: OwnerShares; added: number };
export type DirectShareSource = "private" | "company" | "upload";

export interface DirectShareStore {
  settings(userId: string, organizationId: string): Promise<DirectShareSettings | null>;
  /** Organization Admin only; null when the actor is not one. */
  updateSettings(userId: string, organizationId: string, input: DirectShareSettings, requestId: string): Promise<DirectShareSettings | null>;
  /** The owner's view of one item's shares; null when the actor does not own an active item with this id. */
  listShares(userId: string, organizationId: string, draftId: string, source?: DirectShareSource): Promise<OwnerShares | null>;
  share(userId: string, organizationId: string, draftId: string, recipientMembershipIds: string[], requestId: string, source?: DirectShareSource): Promise<ShareResult>;
  /** Revokes one share, or every share of the item when `shareId` is null. */
  revoke(userId: string, organizationId: string, draftId: string, shareId: string | null, requestId: string, source?: DirectShareSource): Promise<OwnerShares | null>;
  listSharedWithMe(userId: string, organizationId: string): Promise<SharedItemSummary[] | null>;
  getSharedItem(userId: string, organizationId: string, draftId: string): Promise<SharedItem | null>;
}

type Transaction = <T>(userId: string, organizationId: string, work: (client: PoolClient) => Promise<T>) => Promise<T>;
type AdminTransaction = <T>(userId: string, organizationId: string, work: (client: PoolClient, membershipId: string) => Promise<T>) => Promise<T | null>;

export const defaultDirectShareSettings: DirectShareSettings = { enabled: true, recipientLimit: 10 };
/** Shared-with-me lists show at most this many items, newest share first. */
export const maxListedSharedItems = 200;
const shareDocumentColumn = { private: "document_id", company: "COALESCE(document_id, company_document_id)",
  upload: "document_id" } as const;
const shareEvent = {
  private: { grant: "PRIVATE_ITEM_SHARED", revoke: "PRIVATE_ITEM_SHARE_REVOKED" },
  company: { grant: "COMPANY_FILE_SHARED", revoke: "COMPANY_FILE_SHARE_REVOKED" },
  upload: { grant: "COMPANY_FILE_SHARED", revoke: "COMPANY_FILE_SHARE_REVOKED" },
} as const;

export class PgDirectShareStore implements DirectShareStore {
  constructor(private readonly withActor: Transaction, private readonly withAdmin: AdminTransaction) {}

  async settings(userId: string, organizationId: string): Promise<DirectShareSettings | null> {
    return this.withActor(userId, organizationId, async (client) =>
      await activeMembership(client, userId, organizationId) ? readSettings(client, organizationId) : null);
  }

  async updateSettings(userId: string, organizationId: string, input: DirectShareSettings, requestId: string): Promise<DirectShareSettings | null> {
    return this.withAdmin(userId, organizationId, async (client) => {
      const result = await client.query<{ updated: boolean }>(
        "SELECT update_organization_direct_share_settings($1, $2, $3, $4) AS updated",
        [organizationId, input.enabled, input.recipientLimit, requestId]);
      return result.rows[0]?.updated ? readSettings(client, organizationId) : null;
    });
  }

  async listShares(userId: string, organizationId: string, draftId: string, source: DirectShareSource = "private"): Promise<OwnerShares | null> {
    return this.withActor(userId, organizationId, async (client) => {
      const owner = await ownedItem(client, userId, organizationId, draftId, source, false);
      return owner ? ownerShares(client, organizationId, draftId, source) : null;
    });
  }

  async share(userId: string, organizationId: string, draftId: string, recipientMembershipIds: string[], requestId: string, source: DirectShareSource = "private"): Promise<ShareResult> {
    return this.withActor(userId, organizationId, async (client) => {
      // Locking the item serializes concurrent shares of it, so the limit holds.
      const owner = await ownedItem(client, userId, organizationId, draftId, source, true);
      if (!owner) return { kind: "not-found" };
      const settings = await readSettings(client, organizationId);
      if (!settings.enabled) return { kind: "disabled" };
      const requested = [...new Set(recipientMembershipIds)];
      if (requested.length === 0 || requested.includes(owner.membershipId)) return { kind: "invalid-recipients" };
      // The reviewed reader directory lists only active members of this organization.
      const known = await client.query<{ membership_id: string }>(
        "SELECT membership_id FROM knowledge_reader_directory('', $1::uuid[])", [requested]);
      if (known.rowCount !== requested.length) return { kind: "invalid-recipients" };
      const existing = new Set((await client.query<{ recipient_membership_id: string }>(`SELECT recipient_id AS recipient_membership_id
        FROM direct_share WHERE ${shareDocumentColumn[source]} = $1 AND owner_id = $2 AND revoked_at IS NULL`,
      [draftId, owner.membershipId])).rows.map((row) => row.recipient_membership_id));
      const added = requested.filter((id) => !existing.has(id));
      if (existing.size + added.length > settings.recipientLimit) return { kind: "limit", limit: settings.recipientLimit };
      if (owner.pdf && added.length) {
        await client.query("UPDATE working_version SET sealed_at = now() WHERE id = $1 AND sealed_at IS NULL", [owner.pdf.versionId]);
      }
      if (owner.upload && added.length) {
        await client.query("UPDATE private_version SET sealed_at = now() WHERE id = $1 AND sealed_at IS NULL", [owner.upload.versionId]);
      }
      for (const recipient of added) {
        const inserted = owner.upload ? await client.query<{ share_id: string }>(`INSERT INTO direct_share
            (organization_id, document_id, owner_id, recipient_id, private_version_id, shared_title)
          VALUES ($1, $2, $3, $4, $5, $6)
          RETURNING id AS share_id`, [organizationId, draftId, owner.membershipId, recipient, owner.upload.versionId, owner.upload.title])
          : owner.pdf ? await client.query<{ share_id: string }>(`INSERT INTO direct_share
            (organization_id, company_document_id, owner_id, recipient_id, working_version_id, shared_title, document_id)
          VALUES ($1, $2, $3, $4, $5, $6, $7)
          RETURNING id AS share_id`, [organizationId, draftId, owner.membershipId, recipient, owner.pdf.versionId,
            owner.pdf.title, owner.workspaceDocumentId ?? null])
          : await client.query<{ share_id: string }>(`INSERT INTO direct_share
            (organization_id, document_id, owner_id, recipient_id)
          VALUES ($1, $2, $3, $4)
          ON CONFLICT (document_id, recipient_id) WHERE revoked_at IS NULL DO NOTHING
          RETURNING id AS share_id`, [organizationId, draftId, owner.membershipId, recipient]);
        const shareId = inserted.rows[0]?.share_id;
        if (shareId) {
          await audit(client, organizationId, owner.membershipId, shareEvent[source].grant,
            { draftId, shareId, recipientMembershipId: recipient, requestId });
        }
      }
      return { kind: "shared", shares: await ownerShares(client, organizationId, draftId, source), added: added.length };
    });
  }

  async revoke(userId: string, organizationId: string, draftId: string, shareId: string | null, requestId: string, source: DirectShareSource = "private"): Promise<OwnerShares | null> {
    return this.withActor(userId, organizationId, async (client) => {
      const owner = await ownedItem(client, userId, organizationId, draftId, source, true);
      if (!owner) return null;
      const revoked = await client.query<{ share_id: string }>(`UPDATE direct_share
          SET revoked_at = now(), revoked_by_id = $2
        WHERE ${shareDocumentColumn[source]} = $1 AND owner_id = $2 AND revoked_at IS NULL AND ($3::uuid IS NULL OR id = $3)
        RETURNING id AS share_id`, [draftId, owner.membershipId, shareId]);
      if (shareId && !revoked.rowCount) return null;
      if (revoked.rowCount) {
        await audit(client, organizationId, owner.membershipId, shareEvent[source].revoke,
          { draftId, revokedCount: revoked.rowCount, ...(shareId ? { shareId } : {}), requestId });
      }
      return ownerShares(client, organizationId, draftId, source);
    });
  }

  async listSharedWithMe(userId: string, organizationId: string): Promise<SharedItemSummary[] | null> {
    return this.withActor(userId, organizationId, async (client) => {
      if (!await activeMembership(client, userId, organizationId)) return null;
      return sharedItems(client, null);
    });
  }

  async getSharedItem(userId: string, organizationId: string, draftId: string): Promise<SharedItem | null> {
    return this.withActor(userId, organizationId, async (client) => {
      if (!await activeMembership(client, userId, organizationId)) return null;
      return (await sharedItems(client, draftId))[0] ?? null;
    });
  }
}

type SharedRow = { draft_id: string; title: string; mime_type: string; source_uri: string; content_hash: string;
  current_version_no: number; owner_membership_id: string; shared_at: Date; updated_at: Date };

/** Items shared with the actor, as RLS lets the recipient read them; titles and owners only, never other items. */
async function sharedItems(client: PoolClient, draftId: string | null): Promise<SharedItem[]> {
  const rows = (await client.query<SharedRow>(`
    (SELECT DISTINCT ON (d.id) d.id AS draft_id, d.title, v.mime_type, v.file_uri AS source_uri, v.content_hash, d.current_version_no,
           s.owner_id AS owner_membership_id, s.created_at AS shared_at, d.updated_at
      FROM direct_share s
      JOIN private_document d ON d.id = s.document_id AND d.status = 'ACTIVE' AND d.trashed_at IS NULL
      JOIN private_version v ON v.document_id = d.id AND v.version_no = d.current_version_no
     WHERE s.revoked_at IS NULL AND s.private_version_id IS NULL AND s.company_document_id IS NULL
       AND actor_owns_private_membership(s.recipient_id)
       AND actor_can_read_direct_share(d.id)
       AND ($1::uuid IS NULL OR d.id = $1)
     ORDER BY d.id, s.created_at DESC)
    UNION ALL SELECT * FROM list_shared_company_files($1)
    ORDER BY shared_at DESC, draft_id DESC LIMIT $2`, [draftId, maxListedSharedItems])).rows;
  const owners = await directory(client, [...new Set(rows.map((row) => row.owner_membership_id))]);
  return rows.flatMap((row) => {
    const owner = owners.get(row.owner_membership_id);
    // An owner who left is not listed by the directory; RLS has already hidden their items.
    return owner ? [{
      id: row.draft_id, title: row.title, kind: row.mime_type === "application/pdf" ? "pdf" as const : "note" as const,
      ownerName: owner.name, sharedAt: row.shared_at, updatedAt: row.updated_at,
      version: row.current_version_no, sourceUri: row.source_uri, mimeType: row.mime_type, contentHash: row.content_hash,
    }] : [];
  });
}

async function ownerShares(client: PoolClient, organizationId: string, draftId: string, source: DirectShareSource): Promise<OwnerShares> {
  const rows = (await client.query<{ share_id: string; recipient_membership_id: string; created_at: Date; pinned: boolean }>(`
    SELECT id AS share_id, recipient_id AS recipient_membership_id, created_at,
           (private_version_id IS NOT NULL OR working_version_id IS NOT NULL) AS pinned FROM direct_share
     WHERE ${shareDocumentColumn[source]} = $1 AND actor_owns_private_membership(owner_id) AND revoked_at IS NULL
     ORDER BY created_at, share_id`, [draftId])).rows;
  const people = await directory(client, rows.map((row) => row.recipient_membership_id));
  return {
    settings: await readSettings(client, organizationId),
    recipients: rows.map((row) => {
      const person = people.get(row.recipient_membership_id);
      return { shareId: row.share_id, membershipId: row.recipient_membership_id, name: person?.name ?? "Former member",
        email: person?.email ?? null, active: Boolean(person), sharedAt: row.created_at, ...(row.pinned ? { pinned: true as const } : {}) };
    }),
  };
}

async function directory(client: PoolClient, ids: string[]): Promise<Map<string, { name: string; email: string | null }>> {
  const people = new Map<string, { name: string; email: string | null }>();
  // The reader directory admits at most 100 IDs per call, and the inbox can show up to 200 owners.
  for (let offset = 0; offset < ids.length; offset += 100) {
    const { rows } = await client.query<{ membership_id: string; display_name: string; email: string | null }>(
      "SELECT membership_id, display_name, email FROM knowledge_reader_directory('', $1::uuid[])", [ids.slice(offset, offset + 100)]);
    for (const row of rows) people.set(row.membership_id, { name: row.display_name, email: row.email });
  }
  return people;
}

async function readSettings(client: PoolClient, organizationId: string): Promise<DirectShareSettings> {
  const row = (await client.query<{ enabled: boolean; recipient_limit: number }>(`
    SELECT direct_share_enabled AS enabled, direct_share_recipient_limit AS recipient_limit
      FROM organization WHERE id = $1`, [organizationId])).rows[0];
  return row ? { enabled: row.enabled, recipientLimit: row.recipient_limit } : { ...defaultDirectShareSettings };
}

async function activeMembership(client: PoolClient, userId: string, organizationId: string): Promise<string | null> {
  const row = (await client.query<{ membership_id: string }>(`SELECT om.id AS membership_id FROM membership om
    JOIN account ua ON ua.id = om.account_id AND ua.status = 'ACTIVE'
    JOIN organization o ON o.id = om.organization_id AND o.status = 'ACTIVE'
    WHERE om.account_id = $1 AND om.organization_id = $2 AND om.status = 'ACTIVE'`, [userId, organizationId])).rows[0];
  return row?.membership_id ?? null;
}

/** The actor's own active, untrashed item; optionally locked against concurrent shares and saves. */
async function ownedItem(client: PoolClient, userId: string, organizationId: string, draftId: string,
  source: DirectShareSource, lock: boolean): Promise<{ membershipId: string; workspaceDocumentId?: string;
    upload?: { versionId: string; title: string }; pdf?: { versionId: string; title: string } } | null> {
  const membershipId = await activeMembership(client, userId, organizationId);
  if (!membershipId) return null;
  if (source === "upload") {
    const item = (await client.query<{ title: string; current_version_no: number }>(`
      SELECT d.title, d.current_version_no FROM private_document d
      JOIN private_workspace w ON w.id = d.workspace_id
      WHERE d.id = $1 AND w.membership_id = $2 AND d.status = 'ACTIVE' AND d.trashed_at IS NULL
      ${lock ? "FOR UPDATE OF d" : ""}`, [draftId, membershipId])).rows[0];
    if (!item) return null;
    const versionId = (await client.query<{ id: string }>(`SELECT id FROM private_version
      WHERE document_id = $1 AND version_no = $2 AND mime_type = 'application/pdf'`,
    [draftId, item.current_version_no])).rows[0]?.id;
    return versionId ? { membershipId, upload: { title: item.title, versionId } } : null;
  }
  if (source === "company") {
    // A document backfilled by 0103 shares its original's recipient limit and revocation.
    const linked = (await client.query<{ status: string; trashed_at: Date | null }>(`
      SELECT d.status, d.trashed_at FROM private_document d JOIN private_workspace w ON w.id = d.workspace_id
      WHERE d.id = $1 AND w.membership_id = $2 ${lock ? "FOR UPDATE OF d" : ""}`, [draftId, membershipId])).rows[0];
    if (linked && (linked.status !== "ACTIVE" || linked.trashed_at)) return null;
    // Compare the current revision only after taking the same parent lock used by autosave.
    const document = (await client.query<{ title: string; current_version_no: number }>(`
      SELECT title, current_version_no FROM company_document
      WHERE id = $1 AND organization_id = $2 AND author_id = $3 AND status = 'ACTIVE'
      ${lock ? "FOR UPDATE" : ""}`, [draftId, organizationId, membershipId])).rows[0];
    if (!document) return null;
    const pdf = (await client.query<{ id: string }>(`SELECT id FROM working_version
      WHERE document_id = $1 AND version_no = $2 AND mime_type = 'application/pdf'`, [draftId, document.current_version_no])).rows[0];
    return pdf ? { membershipId, workspaceDocumentId: linked ? draftId : undefined,
      pdf: { versionId: pdf.id, title: document.title } } : null;
  }
  const row = await client.query(`SELECT d.id AS draft_id FROM private_document d
    JOIN private_workspace w ON w.id = d.workspace_id
    WHERE d.id = $1 AND w.membership_id = $2 AND w.status = 'ACTIVE' AND d.status = 'ACTIVE' AND d.trashed_at IS NULL
    ${lock ? "FOR UPDATE OF d" : ""}`, [draftId, membershipId]);
  return row.rowCount ? { membershipId } : null;
}

/** Audit details carry identifiers and counts only, never titles or content. */
async function audit(client: PoolClient, organizationId: string, membershipId: string, eventType: string,
  details: Record<string, string | number | boolean>): Promise<void> {
  await client.query(`INSERT INTO audit_event (organization_id, actor_id, event_type, outcome, details)
    VALUES ($1, $2, $3, 'SUCCESS', $4::jsonb)`, [organizationId, membershipId, eventType, JSON.stringify(details)]);
}
