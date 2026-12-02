import type { Pool, PoolClient } from "pg";
import type { OrganizationLifecycleMailer } from "../email/organization-lifecycle-email.js";
import type { NotificationWorkerLogger } from "./outbox.js";

type LeasedLifecycleNotice = {
  outbox_id: string; event_type: "ORGANIZATION_DELETION_SCHEDULED" | "ORGANIZATION_DELETION_CANCELLED";
  operation_id: string; organization_name: string; delete_after: Date | null; recipient_email: string;
  recipient_name: string; attempt_count: number;
};

/**
 * ADR 0044 lifecycle notices: emails the scheduling and cancellation envelopes that migration 0113 enqueues with each
 * transition. It runs as `arden_notification_worker` but reaches the envelopes only through the reviewed routines,
 * which serve lifecycle notices for locked organizations and nothing else. Delivery is at least once: a transport
 * failure, or a crash after the transport accepted the message, retries it. `SENT` means the mail transport accepted
 * the message, not that it reached a mailbox.
 */
export class OrganizationLifecycleNoticeWorker {
  constructor(private readonly workerId: string, private readonly pool: Pool,
    private readonly mailer: OrganizationLifecycleMailer, private readonly signInUrl: string,
    private readonly logger: NotificationWorkerLogger) {}

  /**
   * Leases and sends one notice. One at a time keeps each send well inside its lease (SMTP times out within about a
   * minute), so a slow batch cannot outlive its leases and be sent twice; the caller polls again at once after work.
   */
  async runOnce(): Promise<boolean> {
    const leased = await this.withWorkerRole((client) => client.query<LeasedLifecycleNotice>(
      "SELECT * FROM arden.claim_organization_lifecycle_notices($1, $2, $3)", [this.workerId, 180, 1]));
    if (!leased.rows.length) return false;
    for (const notice of leased.rows) {
      try {
        const common = { to: notice.recipient_email, recipientName: notice.recipient_name,
          organizationName: notice.organization_name, signInUrl: this.signInUrl };
        if (notice.event_type === "ORGANIZATION_DELETION_SCHEDULED") {
          if (!notice.delete_after) throw new Error("Lifecycle notice is missing its deadline");
          await this.mailer.sendOrganizationLifecycleNotice({ kind: "SCHEDULED", ...common,
            deleteAfter: notice.delete_after });
        } else {
          await this.mailer.sendOrganizationLifecycleNotice({ kind: "CANCELLED", ...common });
        }
        const completed = await this.withWorkerRole((client) => client.query<{ completed: boolean }>(
          "SELECT arden.complete_organization_lifecycle_notice($1, $2) AS completed", [notice.outbox_id, this.workerId]));
        this.logger.info({ operationId: notice.operation_id, eventType: notice.event_type,
          recorded: completed.rows[0]?.completed === true }, "Organization lifecycle notice accepted by mail transport");
      } catch (error) {
        const errorCode = safeMailErrorCode(error);
        const status = await this.withWorkerRole((client) => client.query<{ status: string | null }>(
          "SELECT arden.fail_organization_lifecycle_notice($1, $2, $3) AS status",
          [notice.outbox_id, this.workerId, errorCode]));
        this.logger.warn({ operationId: notice.operation_id, eventType: notice.event_type, attempt: notice.attempt_count,
          errorCode, status: status.rows[0]?.status ?? null }, "Organization lifecycle notice was not delivered");
      }
    }
    return true;
  }

  private async withWorkerRole<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL ROLE arden_notification_worker");
      await client.query("SET LOCAL search_path TO arden, public");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally { client.release(); }
  }
}

/** A bounded code for the outbox; never the transport's message, which can echo addresses. */
export function safeMailErrorCode(error: unknown): string {
  const code = typeof error === "object" && error !== null && "code" in error
    ? String((error as { code: unknown }).code) : "";
  const responseCode = typeof error === "object" && error !== null && "responseCode" in error
    ? Number((error as { responseCode: unknown }).responseCode) : NaN;
  if (Number.isInteger(responseCode) && responseCode >= 400 && responseCode <= 599) return `SMTP_${responseCode}`;
  if (/^E[A-Z]{2,20}$/.test(code)) return `MAIL_${code.slice(1)}`.slice(0, 40);
  return "MAIL_DELIVERY_FAILED";
}
