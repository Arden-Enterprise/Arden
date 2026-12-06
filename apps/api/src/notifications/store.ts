import type { PoolClient } from "pg";
import { encodeNotificationCursor, type MaintenanceCorrectionLocation, type NotificationCursor,
  type NotificationPage, type NotificationRecord } from "./contracts.js";

type ActorTransaction = <T>(userId: string, organizationId: string,
  work: (client: PoolClient) => Promise<T>) => Promise<T>;

type NotificationRow = {
  notification_id: string;
  event_type: NotificationRecord["type"];
  resource_type: NotificationRecord["resourceType"];
  resource_id: string;
  publication_title: string | null;
  shared_by_name: string | null;
  expires_on: string | null;
  request_reason: string | null;
  case_message: string | null;
  case_reporter: boolean;
  event_key: string;
  handoff_version_id: string | null;
  handoff_content_hash: string | null;
  active_handoff: boolean;
  correction_request_id: string | null;
  submission_title: string | null;
  submission_document_id: string | null;
  readers_narrowed: boolean;
  created_at: Date;
  read_at: Date | null;
};

function correctionLocation(row: NotificationRow): MaintenanceCorrectionLocation | undefined {
  if (row.resource_type !== "DOCUMENT" || !row.case_message || !row.handoff_content_hash) return;
  const match = /^maintenance:handoff:[\da-f-]{36}:r\d+(?::c[\da-f-]{36})?:v([\da-f-]{36}):p(\d{1,3}):o(\d{1,6}):n(\d{1,3})$/i.exec(row.event_key);
  if (!match || !row.handoff_version_id || match[1]?.toLowerCase() !== row.handoff_version_id) return;
  const [, , page, offset, length] = match;
  return { page: Number(page), offset: Number(offset), length: Number(length), contentHash: row.handoff_content_hash };
}

export interface NotificationStore {
  /** Resource candidates from this member's inbox; authorization is checked by Core for these IDs. */
  listReviewRequestResourceIds(userId: string, organizationId: string, unreadOnly: boolean): Promise<string[] | null>;
  list(userId: string, organizationId: string, input: {
    cursor: NotificationCursor | null; unreadOnly: boolean; limit: number; visibleReviewIds: string[];
  }): Promise<NotificationPage | null>;
  markRead(userId: string, organizationId: string, notificationId: string): Promise<boolean | null>;
  markAllRead(userId: string, organizationId: string): Promise<number | null>;
}

export class PgNotificationStore implements NotificationStore {
  constructor(private readonly withActor: ActorTransaction) {}

  async listReviewRequestResourceIds(userId: string, organizationId: string, unreadOnly: boolean): Promise<string[] | null> {
    return this.withActor(userId, organizationId, async (client) => {
      if (!await this.hasActiveMembership(client, userId, organizationId)) return null;
      const result = await client.query<{ resource_id: string }>(`SELECT DISTINCT n.resource_id
        FROM notification n
        WHERE n.organization_id = $1 AND n.event_type = 'REVIEW_REQUESTED'
          AND ($2::boolean = false OR n.read_at IS NULL)`, [organizationId, unreadOnly]);
      return result.rows.map(row => row.resource_id);
    });
  }

  async list(userId: string, organizationId: string, input: {
    cursor: NotificationCursor | null; unreadOnly: boolean; limit: number; visibleReviewIds: string[];
  }): Promise<NotificationPage | null> {
    return this.withActor(userId, organizationId, async (client) => {
      if (!await this.hasActiveMembership(client, userId, organizationId)) return null;
      const visibleReviewIds = input.visibleReviewIds;
      const count = await client.query<{ unread_count: string }>(`SELECT count(*)::text AS unread_count
        FROM notification n
        WHERE n.organization_id = $1 AND n.read_at IS NULL
          AND n.event_type NOT IN ('ORGANIZATION_DELETION_SCHEDULED', 'ORGANIZATION_DELETION_CANCELLED')
          AND (n.event_type <> 'REVIEW_REQUESTED' OR n.resource_id = ANY($2::uuid[]))`,
      [organizationId, visibleReviewIds]);
      const rows = await client.query<NotificationRow>(`SELECT n.notification_id, n.event_type,
          n.resource_type, n.resource_id, n.publication_title, n.shared_by_name, n.event_key,
          to_char(n.expires_on, 'YYYY-MM-DD') AS expires_on, n.request_reason, n.created_at, n.read_at,
          CASE
            WHEN document_notice.active_handoff THEN n.message
            WHEN cd.id IS NOT NULL AND n.event_key LIKE 'maintenance:correction-%'
              AND actor_can_maintain_published_document(cd.id) THEN n.message
            WHEN c.id IS NOT NULL AND (n.event_key NOT LIKE 'maintenance:correction:%'
              OR (c.reporter_status = 'In Progress' AND c.assignee_id = n.recipient_membership_id
                AND c.correction_request_id::text = split_part(n.event_key, ':', 3)
                AND maintenance_actor_can_review_version(c.published_version_id))) THEN n.message
          END AS case_message,
          document_notice.active_handoff, handoff.ids[2] AS correction_request_id,
          cp.published_version_id AS handoff_version_id, pv.content_hash AS handoff_content_hash,
          COALESCE(c.reporter_id = n.recipient_membership_id, false) AS case_reporter,
          s.title AS submission_title, s.document_id AS submission_document_id,
          (proposed.id IS NOT NULL AND approved.id IS NOT NULL AND (
            proposed.mode IS DISTINCT FROM approved.mode
            OR proposed.department_id IS DISTINCT FROM approved.department_id
            OR ARRAY(SELECT pr.membership_id FROM policy_reader pr
              WHERE pr.reader_policy_id = proposed.id ORDER BY pr.membership_id)
              IS DISTINCT FROM ARRAY(SELECT ar.membership_id FROM policy_reader ar
              WHERE ar.reader_policy_id = approved.id ORDER BY ar.membership_id)
          )) AS readers_narrowed
        FROM (
          SELECT n.id AS notification_id, n.event_type, n.resource_type, n.resource_id, n.publication_title,
                 n.shared_by_name, n.expires_on, n.request_reason, n.created_at, n.read_at,
                 n.organization_id, n.recipient_id AS recipient_membership_id, n.message, n.event_key
            FROM notification n
           WHERE n.organization_id = $1
             -- ADR 0044 lifecycle envelopes are delivered by email only and never listed in the inbox.
             AND n.event_type NOT IN ('ORGANIZATION_DELETION_SCHEDULED', 'ORGANIZATION_DELETION_CANCELLED')
             AND ($2::boolean = false OR n.read_at IS NULL)
             AND (n.event_type <> 'REVIEW_REQUESTED' OR n.resource_id = ANY($3::uuid[]))
             AND ($4::timestamptz IS NULL OR (n.created_at, n.id) < ($4::timestamptz, $5::uuid))
           ORDER BY n.created_at DESC, n.id DESC LIMIT $6
        ) n
        LEFT JOIN maintenance_case c ON n.event_type = 'MAINTENANCE_CASE_UPDATED'
          AND n.resource_type = 'MAINTENANCE_CASE'
          AND c.id = n.resource_id AND c.organization_id = n.organization_id
        LEFT JOIN company_document cd ON n.event_type = 'MAINTENANCE_CASE_UPDATED'
          AND n.resource_type = 'DOCUMENT'
          AND cd.id = n.resource_id AND cd.organization_id = n.organization_id AND cd.status = 'ACTIVE'
        LEFT JOIN LATERAL (
          SELECT regexp_match(n.event_key, '^maintenance:handoff:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):r[0-9]+(?::c([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))?(?::v|$)') AS ids
        ) handoff ON cd.id IS NOT NULL
        LEFT JOIN LATERAL (
          SELECT maintenance_handoff_open(cd.id, handoff.ids[1]::uuid, handoff.ids[2]::uuid) AS active_handoff
        ) document_notice ON handoff.ids IS NOT NULL
        LEFT JOIN current_publication cp ON cp.document_id = cd.id AND cp.organization_id = cd.organization_id
        LEFT JOIN published_version pv ON pv.id = cp.published_version_id AND pv.document_id = cp.document_id
        LEFT JOIN review_submission s ON n.event_type = 'REVIEW_APPROVED'
          AND s.id = n.resource_id AND s.organization_id = n.organization_id
        LEFT JOIN reader_policy proposed ON proposed.id = s.proposed_reader_policy_id
        LEFT JOIN reader_policy approved ON approved.id = s.approved_reader_policy_id
        ORDER BY n.created_at DESC, n.notification_id DESC`,
      [organizationId, input.unreadOnly, visibleReviewIds, input.cursor?.createdAt ?? null,
        input.cursor?.id ?? null, input.limit + 1]);
      const hasMore = rows.rows.length > input.limit;
      const pageRows = rows.rows.slice(0, input.limit);
      const last = pageRows.at(-1);
      const items: NotificationRecord[] = pageRows.map(row => {
        const correction = correctionLocation(row);
        return {
        id: row.notification_id, type: row.event_type, resourceType: row.resource_type,
        resourceId: row.resource_id, createdAt: row.created_at.toISOString(), readAt: row.read_at?.toISOString() ?? null,
        ...(row.event_type === "REVIEW_APPROVED" && row.submission_title && row.submission_document_id
          ? { approval: { title: row.submission_title, documentId: row.submission_document_id,
            readersNarrowed: row.readers_narrowed } } : {}),
        ...(row.event_type === "DOCUMENT_SHARED_PERSONAL" || row.event_type === "DOCUMENT_SHARED_GROUP"
          || row.event_type === "DOCUMENT_SHARED_DIRECT" ? {
          publicationTitle: row.publication_title ?? undefined, sharedByName: row.shared_by_name ?? undefined,
        } : {}),
        ...(row.event_type === "PUBLICATION_EXPIRING" ? {
          publicationTitle: row.publication_title ?? undefined, expiresOn: row.expires_on ?? undefined,
        } : {}),
        ...(row.event_type === "PUBLICATION_RENEWAL_ON_BEHALF" ? {
          publicationTitle: row.publication_title ?? undefined, sharedByName: row.shared_by_name ?? undefined,
          requestReason: row.request_reason ?? undefined,
        } : {}),
        ...(row.event_type === "DOCUMENT_INSPECTED" || row.event_type === "PUBLICATION_WITHDRAWN" ? {
          publicationTitle: row.publication_title ?? undefined, sharedByName: row.shared_by_name ?? undefined,
          requestReason: row.request_reason ?? undefined,
        } : {}),
        ...(row.event_type === "ADMIN_DEPARTMENT_CHANGED" ? { sharedByName: row.shared_by_name ?? undefined } : {}),
        // Decision 0050: the removed member's name is stored as the notice subject.
        ...(row.event_type === "MEMBER_REMOVED" ? {
          publicationTitle: row.publication_title ?? undefined, sharedByName: row.shared_by_name ?? undefined,
          requestReason: row.request_reason ?? undefined,
        } : {}),
        ...(row.event_type === "MAINTENANCE_CASE_UPDATED" && row.case_message !== null
          ? {
            maintenance: {
              message: row.case_message,
              reporter: row.case_reporter,
              ...(row.active_handoff ? { documentHandoff: true,
                ...(row.correction_request_id ? { correctionRequestId: row.correction_request_id } : {}) } : {}),
              ...(correction ? { correction } : {}),
            },
          }
          : {}),
        };
      });
      return { items, unreadCount: Number(count.rows[0]?.unread_count ?? 0),
        nextCursor: hasMore && last ? encodeNotificationCursor({ createdAt: last.created_at, id: last.notification_id }) : null };
    });
  }

  async markRead(userId: string, organizationId: string, notificationId: string): Promise<boolean | null> {
    return this.withActor(userId, organizationId, async client => {
      const result = await client.query(`UPDATE notification SET read_at = COALESCE(read_at, now())
        WHERE id = $1 AND organization_id = $2`, [notificationId, organizationId]);
      if (result.rowCount) return true;
      const membership = await client.query(`SELECT 1 FROM membership
        WHERE account_id = $1 AND organization_id = $2 AND status = 'ACTIVE'`, [userId, organizationId]);
      return membership.rowCount ? false : null;
    });
  }

  async markAllRead(userId: string, organizationId: string): Promise<number | null> {
    return this.withActor(userId, organizationId, async client => {
      const membership = await client.query(`SELECT 1 FROM membership
        WHERE account_id = $1 AND organization_id = $2 AND status = 'ACTIVE'`, [userId, organizationId]);
      if (!membership.rowCount) return null;
      const result = await client.query(`UPDATE notification SET read_at = now()
        WHERE organization_id = $1 AND read_at IS NULL`, [organizationId]);
      return result.rowCount ?? 0;
    });
  }

  private async hasActiveMembership(client: PoolClient, userId: string, organizationId: string): Promise<boolean> {
    const result = await client.query(`SELECT 1 FROM membership om
      JOIN account ua ON ua.id = om.account_id AND ua.status = 'ACTIVE'
      JOIN organization o ON o.id = om.organization_id AND o.status = 'ACTIVE'
      WHERE om.account_id = $1 AND om.organization_id = $2 AND om.status = 'ACTIVE'`, [userId, organizationId]);
    return Boolean(result.rowCount);
  }
}
