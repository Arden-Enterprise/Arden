import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { accountPasswordMaximumLength } from "@arden/domain";
import type { PoolClient } from "pg";
import type { SystemAuthDatabase } from "../system-auth/database.js";
import type { SystemPasswordConfirmer } from "../system-auth/confirmation.js";
import type { SystemActor, SystemActorResolver } from "../system-auth/routes.js";
import type { DeletionLedgerEntry, OrganizationDeletionLedger } from "./organization-deletion-ledger.js";
import { recordSystemAdministrationEvent } from "../system-auth/store.js";

/**
 * ADR 0044 / F02-DEL slice 1: Root previews, schedules and cancels organization deletion through reviewed
 * `arden_system` routines (migration 0111). These routes authenticate the isolated Root session directly; they never
 * pass through the active-organization forward, which cannot serve an organization that is no longer active.
 */

export const organizationDeletionRecoveryWindowHours = 720;
export const organizationDeletionReasonMaxLength = 500;

export type OrganizationLifecycleStatus = "ACTIVE" | "SUSPENDED" | "ARCHIVED" | "PENDING_DELETION" | "PURGING";
const lifecycleStatuses: readonly string[] = ["ACTIVE", "SUSPENDED", "ARCHIVED", "PENDING_DELETION", "PURGING"];

export type OrganizationDeletionImpact = {
  memberCount: number; departmentCount: number; documentCount: number; publishedVersionCount: number;
  privateItemCount: number; pendingReviewCount: number; activeIndexJobCount: number;
  conversationCount: number; pendingInvitationCount: number;
};

export type OrganizationDeletionPreview = {
  organization: { id: string; name: string; status: OrganizationLifecycleStatus };
  revision: string;
  impact: OrganizationDeletionImpact;
};

export type OrganizationDeletionState = {
  organization: { id: string; name: string; status: OrganizationLifecycleStatus };
  revision: string;
  operation: null | {
    id: string; requestedAt: Date; deleteAfter: Date; previousStatus: OrganizationLifecycleStatus;
    stage: string | null; canCancel: boolean;
  };
  /**
   * Delivery of the scheduling notices for the current operation (migration 0113): queued, accepted by the mail
   * transport, or failed (including superseded and no longer applicable). Aggregate counts only.
   */
  notices: null | { queued: number; accepted: number; failed: number };
  checkedAt: Date;
};

export type ScheduledOrganizationDeletion = {
  operationId: string; status: OrganizationLifecycleStatus | "CANCELLED" | "DELETED"; requestedAt: Date;
  deleteAfter: Date; replayed: boolean;
};

export type OrganizationDeletionErrorCode = "ORGANIZATION_UNAVAILABLE" | "ROOT_UNAVAILABLE" | "SESSION_ENDED"
  | "INVALID_CONFIRMATION"
  | "STALE_REVISION" | "DELETION_CONFLICT" | "IDEMPOTENCY_KEY_REUSED" | "RECOVERY_WINDOW_ENDED";

export class OrganizationDeletionError extends Error {
  constructor(readonly code: OrganizationDeletionErrorCode, readonly detail?: string) { super(code); }
}

/** The Root administrator and the server-side session a lifecycle change is made under. */
export type RootSessionActor = { adminId: string; sessionId: string };

export type OrganizationDeletionReceipt = {
  organizationId: string; operationId: string; completedAt: Date; backupExpiresAt: Date;
};

export interface OrganizationDeletionStore {
  receipts?(adminId: string, operationId: string | null): Promise<OrganizationDeletionReceipt[]>;
  retry?(actor: RootSessionActor, organizationId: string, operationId: string, requestId: string): Promise<void>;
  preview(adminId: string, organizationId: string, requestId: string): Promise<OrganizationDeletionPreview>;
  state(adminId: string, organizationId: string): Promise<OrganizationDeletionState>;
  schedule(actor: RootSessionActor, organizationId: string, input: { confirmationName: string; reason: string;
    expectedRevision: string; idempotencyKey: string }, requestId: string): Promise<ScheduledOrganizationDeletion>;
  cancel(actor: RootSessionActor, organizationId: string, operationId: string, requestId: string):
    Promise<{ status: OrganizationLifecycleStatus; replayed: boolean }>;
}

function lifecycleStatus(value: string): OrganizationLifecycleStatus {
  if (!lifecycleStatuses.includes(value)) throw new Error("Unexpected organization status");
  return value as OrganizationLifecycleStatus;
}

function translate(error: unknown): never {
  const state = typeof error === "object" && error !== null && "code" in error
    ? String((error as { code: unknown }).code) : undefined;
  const message = error instanceof Error ? error.message : undefined;
  if (state === "42704") throw new OrganizationDeletionError("ORGANIZATION_UNAVAILABLE");
  if (state === "42501") throw new OrganizationDeletionError("ROOT_UNAVAILABLE");
  if (state === "22023") throw new OrganizationDeletionError("INVALID_CONFIRMATION", message);
  if (state === "AD409") throw new OrganizationDeletionError("STALE_REVISION");
  if (state === "AD410") throw new OrganizationDeletionError("DELETION_CONFLICT");
  if (state === "AD411") throw new OrganizationDeletionError("IDEMPOTENCY_KEY_REUSED");
  if (state === "AD412") throw new OrganizationDeletionError("RECOVERY_WINDOW_ENDED");
  throw error;
}

export class PgOrganizationDeletionStore implements OrganizationDeletionStore {
  constructor(private readonly database: SystemAuthDatabase, private readonly ledger?: OrganizationDeletionLedger) {}

  private run<T>(adminId: string, work: Parameters<SystemAuthDatabase["transaction"]>[2]): Promise<T> {
    return this.database.transaction("session", { actorId: adminId }, work as never) as Promise<T>;
  }

  /**
   * Runs a lifecycle change only while the Root session is still live. The session is rechecked in the same
   * transaction as the routine, so a session revoked during password confirmation (for example by recovery) cannot
   * commit the change.
   */
  private runInSession<T>(actor: RootSessionActor, work: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.database.transaction<T>("session", { actorId: actor.adminId, sessionId: actor.sessionId },
      async (client: PoolClient) => {
        const active = await client.query(
          `SELECT 1 FROM arden_system.admin_session
            WHERE id = $1 AND admin_id = $2 AND revoked_at IS NULL AND expires_at > now() FOR SHARE`,
          [actor.sessionId, actor.adminId]);
        if (!active.rowCount) throw new OrganizationDeletionError("SESSION_ENDED");
        return work(client);
      });
  }

  async preview(adminId: string, organizationId: string, requestId: string) {
    try {
      return await this.run<OrganizationDeletionPreview>(adminId, async (client) => {
        const row = (await client.query<{ organization_id: string; name: string; status: string; revision: string;
          member_count: number; department_count: number; document_count: number; published_version_count: number;
          private_item_count: number; pending_review_count: number;
          active_index_job_count: number; conversation_count: number; pending_invitation_count: number }>(
          "SELECT * FROM arden_system.preview_organization_deletion($1, $2)", [adminId, organizationId])).rows[0];
        if (!row) throw new OrganizationDeletionError("ORGANIZATION_UNAVAILABLE");
        // Root actions are audited (decision 0041); the preview is recorded with the organization id only.
        await recordSystemAdministrationEvent(client, adminId, "ORGANIZATION_DELETION_PREVIEWED", null, requestId,
          { organizationId });
        return {
          organization: { id: row.organization_id, name: row.name, status: lifecycleStatus(row.status) },
          revision: row.revision,
          impact: {
            memberCount: row.member_count, departmentCount: row.department_count, documentCount: row.document_count,
            publishedVersionCount: row.published_version_count, privateItemCount: row.private_item_count,
            pendingReviewCount: row.pending_review_count,
            activeIndexJobCount: row.active_index_job_count, conversationCount: row.conversation_count,
            pendingInvitationCount: row.pending_invitation_count,
          },
        };
      });
    } catch (error) { return translate(error); }
  }

  async state(adminId: string, organizationId: string) {
    try {
      return await this.run<OrganizationDeletionState>(adminId, async (client) => {
        const row = (await client.query<{ organization_id: string; name: string; status: string; revision: string;
          operation_id: string | null; requested_at: Date | null; delete_after: Date | null;
          previous_status: string | null; stage: string | null; can_cancel: boolean; checked_at: Date }>(
          "SELECT * FROM arden_system.organization_deletion_state($1, $2)", [adminId, organizationId])).rows[0];
        if (!row) throw new OrganizationDeletionError("ORGANIZATION_UNAVAILABLE");
        const notices = row.operation_id ? (await client.query<{ queued: number; accepted: number; failed: number }>(
          "SELECT * FROM arden_system.organization_deletion_notice_summary($1, $2)", [adminId, organizationId])).rows[0]
          ?? null : null;
        return {
          organization: { id: row.organization_id, name: row.name, status: lifecycleStatus(row.status) },
          revision: row.revision,
          operation: row.operation_id && row.requested_at && row.delete_after && row.previous_status ? {
            id: row.operation_id, requestedAt: row.requested_at, deleteAfter: row.delete_after,
            previousStatus: lifecycleStatus(row.previous_status), stage: row.stage, canCancel: row.can_cancel,
          } : null,
          notices: notices && row.operation_id
            ? { queued: notices.queued, accepted: notices.accepted, failed: notices.failed } : null,
          checkedAt: row.checked_at,
        };
      });
    } catch (error) { return translate(error); }
  }

  async receipts(adminId: string, operationId: string | null): Promise<OrganizationDeletionReceipt[]> {
    try {
      return await this.run<OrganizationDeletionReceipt[]>(adminId, async client => {
        const { rows } = await client.query<{ organization_id: string; operation_id: string;
          completed_at: Date; backup_expires_at: Date }>(
          "SELECT * FROM arden_system.organization_deletion_receipts($1, $2)", [adminId, operationId]);
        return rows.map(row => ({
          organizationId: row.organization_id, operationId: row.operation_id,
          completedAt: row.completed_at, backupExpiresAt: row.backup_expires_at,
        }));
      });
    } catch (error) { return translate(error); }
  }

  async retry(actor: RootSessionActor, organizationId: string, operationId: string, requestId: string): Promise<void> {
    try {
      await this.runInSession(actor, client => client.query(
        "SELECT arden_system.retry_organization_purge($1, $2, $3, $4)",
        [actor.adminId, organizationId, operationId, requestId]));
    } catch (error) { return translate(error); }
  }

  async schedule(actor: RootSessionActor, organizationId: string, input: { confirmationName: string; reason: string;
    expectedRevision: string; idempotencyKey: string }, requestId: string) {
    const { adminId } = actor;
    try {
      let entry: DeletionLedgerEntry | undefined;
      const result = await this.runInSession<ScheduledOrganizationDeletion>(actor, async (client) => {
        const row = (await client.query<{ operation_id: string; organization_status: string; requested_at: Date;
          delete_after: Date; replayed: boolean }>(
          "SELECT * FROM arden_system.schedule_organization_deletion($1, $2, $3, $4, $5, $6, $7)",
          [adminId, organizationId, input.confirmationName, input.reason, input.expectedRevision,
            input.idempotencyKey, requestId])).rows[0];
        if (!row) throw new Error("Scheduling returned no operation");
        const status = row.organization_status === "CANCELLED" || row.organization_status === "DELETED"
          ? row.organization_status : lifecycleStatus(row.organization_status);
        if (this.ledger && (status === "PENDING_DELETION" || status === "PURGING")) {
          entry = {
            organizationId: organizationId.toLowerCase(), operationId: row.operation_id, rootId: adminId,
            requestedAt: row.requested_at.toISOString(), deleteAfter: row.delete_after.toISOString(),
          };
          await this.ledger.record("SCHEDULED", entry);
        }
        return { operationId: row.operation_id, status, requestedAt: row.requested_at, deleteAfter: row.delete_after,
          replayed: row.replayed };
      });
      if (entry) await this.ledger?.record("CONFIRMED", entry);
      return result;
    } catch (error) { return translate(error); }
  }

  async cancel(actor: RootSessionActor, organizationId: string, operationId: string, requestId: string) {
    const { adminId } = actor;
    try {
      const result = await this.runInSession(actor, async (client) => {
        let entry: DeletionLedgerEntry | undefined;
        if (this.ledger) {
          const record = (await client.query<{ root_id: string; requested_at: Date; delete_after: Date }>(
            "SELECT * FROM arden_system.organization_deletion_ledger_entry($1, $2, $3)",
            [adminId, organizationId, operationId])).rows[0];
          if (record) entry = {
            organizationId: organizationId.toLowerCase(), operationId: operationId.toLowerCase(), rootId: record.root_id,
            requestedAt: record.requested_at.toISOString(), deleteAfter: record.delete_after.toISOString(),
          };
        }
        const row = (await client.query<{ organization_status: string; replayed: boolean }>(
          "SELECT * FROM arden_system.cancel_organization_deletion($1, $2, $3, $4)",
          [adminId, organizationId, operationId, requestId])).rows[0];
        if (!row) throw new Error("Cancellation returned no state");
        if (entry) await this.ledger?.record("CANCELLING", entry);
        return { entry, status: lifecycleStatus(row.organization_status), replayed: row.replayed };
      });
      if (result.entry) await this.ledger?.record("CANCELLED", result.entry);
      return { status: result.status, replayed: result.replayed };
    } catch (error) { return translate(error); }
  }
}

/**
 * Scheduling requires cleanup readiness and an external lifecycle mail worker.
 */
export type OrganizationDeletionCapability = {
  schedulingEnabled: boolean; lifecycleMailAvailable: boolean; checkCleanup?: () => Promise<boolean>;
};

async function schedulingAvailability(capability: OrganizationDeletionCapability): Promise<
  { available: true } | { available: false; reason: "CLEANUP_NOT_AVAILABLE" | "MAIL_NOT_CONFIGURED" }> {
  if (!capability.schedulingEnabled) return { available: false, reason: "CLEANUP_NOT_AVAILABLE" };
  if (!capability.lifecycleMailAvailable) return { available: false, reason: "MAIL_NOT_CONFIGURED" };
  if (capability.checkCleanup && !await capability.checkCleanup().catch(() => false)) {
    return { available: false, reason: "CLEANUP_NOT_AVAILABLE" };
  }
  return { available: true };
}

const uuid = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$";
const idempotencyKeyPattern = /^[A-Za-z0-9_-]{16,128}$/;
const organizationParams = { type: "object", required: ["organizationId"],
  properties: { organizationId: { type: "string", pattern: uuid } } } as const;

function safeError(code: string, message: string, requestId: string) {
  return { error: { code, message, requestId } };
}

export function registerOrganizationDeletionRoutes(app: FastifyInstance, options: {
  store: OrganizationDeletionStore | undefined;
  systemActor: SystemActorResolver;
  confirmPassword: SystemPasswordConfirmer;
  capability: OrganizationDeletionCapability;
}) {
  const { store, systemActor, confirmPassword, capability } = options;

  async function rootActor(request: FastifyRequest, reply: FastifyReply):
    Promise<{ actor: SystemActor; store: OrganizationDeletionStore } | null> {
    reply.header("Cache-Control", "no-store");
    const actor = await systemActor(request, reply);
    if (!actor) return null;
    if (!store) {
      reply.code(503).send(safeError("ROOT_UNAVAILABLE", "Root access is unavailable.", request.id));
      return null;
    }
    return { actor, store };
  }

  /** Sends the refusal for a password that did not confirm, or returns true when it did. */
  async function passwordConfirmed(actor: SystemActor, password: string, request: FastifyRequest,
    reply: FastifyReply): Promise<boolean> {
    const checked = await confirmPassword(actor, password);
    if (checked.result === "CONFIRMED") return true;
    if (checked.result === "THROTTLED" || checked.result === "BUSY") {
      reply.header("Retry-After", String(checked.result === "THROTTLED" ? Math.max(1, Math.ceil(checked.retryAfterSeconds)) : 1));
      reply.code(429).send(safeError("TOO_MANY_ATTEMPTS", "Too many attempts. Wait a moment and try again.", request.id));
    } else if (checked.result === "SESSION_ENDED") {
      reply.code(401).send(safeError("UNAUTHENTICATED", "Your Root session has ended. Sign in again.", request.id));
    } else {
      reply.code(400).send(safeError("INCORRECT_PASSWORD", "The password is incorrect.", request.id));
    }
    return false;
  }

  function failure(error: unknown, request: FastifyRequest, reply: FastifyReply) {
    if (error instanceof OrganizationDeletionError) {
      switch (error.code) {
        case "ORGANIZATION_UNAVAILABLE":
          return reply.code(404).send(safeError("RESOURCE_NOT_AVAILABLE", "This resource is not available.", request.id));
        case "SESSION_ENDED":
          return reply.code(401).send(safeError("UNAUTHENTICATED", "Your Root session has ended. Sign in again.", request.id));
        case "ROOT_UNAVAILABLE":
          return reply.code(403).send(safeError("ROOT_UNAVAILABLE", "Root access is not available for this account.", request.id));
        case "INVALID_CONFIRMATION":
          return reply.code(400).send(safeError("INVALID_CONFIRMATION",
            error.detail === "Confirmation name does not match"
              ? "Type the organization name exactly as shown." : "Check the confirmation and try again.", request.id));
        case "STALE_REVISION":
          return reply.code(409).send(safeError("STALE_REVISION",
            "This organization changed after you opened the preview. Review it again.", request.id));
        case "DELETION_CONFLICT":
          return reply.code(409).send(safeError("DELETION_CONFLICT",
            "This organization's deletion state changed. Refresh to see it.", request.id));
        case "IDEMPOTENCY_KEY_REUSED":
          return reply.code(409).send(safeError("IDEMPOTENCY_KEY_REUSED", "This request was already used.", request.id));
        case "RECOVERY_WINDOW_ENDED":
          return reply.code(409).send(safeError("RECOVERY_WINDOW_ENDED",
            "The 30-day recovery window has ended. Deletion can no longer be cancelled.", request.id));
      }
    }
    request.log.error({ requestId: request.id, errorType: error instanceof Error ? error.name : typeof error },
      "Organization deletion request failed");
    return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
  }

  function stateBody(state: OrganizationDeletionState) {
    return {
      organization: state.organization,
      revision: state.revision,
      operation: state.operation ? {
        id: state.operation.id, requestedAt: state.operation.requestedAt.toISOString(),
        deleteAfter: state.operation.deleteAfter.toISOString(), previousStatus: state.operation.previousStatus,
        stage: state.operation.stage, canCancel: state.operation.canCancel,
      } : null,
      notices: state.notices,
      checkedAt: state.checkedAt.toISOString(),
    };
  }

  app.get<{ Params: { organizationId: string } }>("/api/v1/root/organizations/:organizationId/deletion-preview", {
    schema: { params: organizationParams },
  }, async (request, reply) => {
    const root = await rootActor(request, reply);
    if (!root) return;
    try {
      const preview = await root.store.preview(root.actor.adminId, request.params.organizationId, request.id);
      return reply.send({ ...preview, recoveryWindowHours: organizationDeletionRecoveryWindowHours,
        scheduling: await schedulingAvailability(capability) });
    } catch (error) { return failure(error, request, reply); }
  });

  app.get<{ Params: { organizationId: string } }>("/api/v1/root/organizations/:organizationId/deletion", {
    schema: { params: organizationParams },
  }, async (request, reply) => {
    const root = await rootActor(request, reply);
    if (!root) return;
    try {
      return reply.send(stateBody(await root.store.state(root.actor.adminId, request.params.organizationId)));
    } catch (error) { return failure(error, request, reply); }
  });

  app.post<{ Params: { organizationId: string }; Body: { confirmationName: string; reason: string; password: string;
    acknowledgePrivateItems: boolean; expectedRevision: string } }>(
    "/api/v1/root/organizations/:organizationId/deletion", {
      schema: {
        params: organizationParams,
        body: { type: "object", additionalProperties: false,
          required: ["confirmationName", "reason", "password", "acknowledgePrivateItems", "expectedRevision"],
          properties: {
            confirmationName: { type: "string", minLength: 1, maxLength: 200 },
            reason: { type: "string", minLength: 1, maxLength: organizationDeletionReasonMaxLength + 100 },
            password: { type: "string", minLength: 1, maxLength: accountPasswordMaximumLength },
            acknowledgePrivateItems: { type: "boolean" },
            expectedRevision: { type: "string", minLength: 1, maxLength: 64 },
          } },
      },
    }, async (request, reply) => {
      const root = await rootActor(request, reply);
      if (!root) return;
      const idempotencyKey = request.headers["idempotency-key"];
      if (typeof idempotencyKey !== "string" || !idempotencyKeyPattern.test(idempotencyKey)) {
        return reply.code(400).send(safeError("INVALID_IDEMPOTENCY_KEY", "The request is missing a valid Idempotency-Key.",
          request.id));
      }
      if (request.body.acknowledgePrivateItems !== true) {
        return reply.code(400).send(safeError("INVALID_CONFIRMATION",
          "Confirm that private items in this organization are deleted too.", request.id));
      }
      const reason = request.body.reason.trim();
      if (!reason || reason.length > organizationDeletionReasonMaxLength) {
        return reply.code(400).send(safeError("INVALID_CONFIRMATION",
          `Enter a reason of up to ${organizationDeletionReasonMaxLength} characters.`, request.id));
      }
      const availability = await schedulingAvailability(capability);
      if (!availability.available) {
        return reply.code(503).send(safeError("DELETION_SCHEDULING_UNAVAILABLE",
          availability.reason === "MAIL_NOT_CONFIGURED"
            ? "Organization deletion needs email delivery, which isn’t configured on this installation."
            : "Organization deletion cannot be scheduled on this installation yet.", request.id));
      }
      if (!await passwordConfirmed(root.actor, request.body.password, request, reply)) return;
      try {
        const scheduled = await root.store.schedule(root.actor, request.params.organizationId, {
          confirmationName: request.body.confirmationName, reason, expectedRevision: request.body.expectedRevision,
          idempotencyKey }, request.id);
        return reply.code(scheduled.replayed ? 200 : 202).send({ operation: {
          id: scheduled.operationId, status: scheduled.status, requestedAt: scheduled.requestedAt.toISOString(),
          deleteAfter: scheduled.deleteAfter.toISOString(), replayed: scheduled.replayed } });
      } catch (error) { return failure(error, request, reply); }
    });

  app.post<{ Params: { organizationId: string }; Body: { operationId: string; password: string } }>(
    "/api/v1/root/organizations/:organizationId/deletion/cancel", {
      schema: {
        params: organizationParams,
        body: { type: "object", additionalProperties: false, required: ["operationId", "password"], properties: {
          operationId: { type: "string", pattern: uuid },
          password: { type: "string", minLength: 1, maxLength: accountPasswordMaximumLength },
        } },
      },
    }, async (request, reply) => {
      const root = await rootActor(request, reply);
      if (!root) return;
      if (!await passwordConfirmed(root.actor, request.body.password, request, reply)) return;
      try {
        const cancelled = await root.store.cancel(root.actor, request.params.organizationId,
          request.body.operationId, request.id);
        return reply.send({ organization: { id: request.params.organizationId, status: cancelled.status },
          replayed: cancelled.replayed });
      } catch (error) { return failure(error, request, reply); }
    });

  app.post<{ Params: { organizationId: string }; Body: { operationId: string; password: string } }>(
    "/api/v1/root/organizations/:organizationId/deletion/retry", {
      schema: {
        params: organizationParams,
        body: { type: "object", additionalProperties: false, required: ["operationId", "password"], properties: {
          operationId: { type: "string", pattern: uuid },
          password: { type: "string", minLength: 1, maxLength: accountPasswordMaximumLength },
        } },
      },
    }, async (request, reply) => {
      const root = await rootActor(request, reply);
      if (!root) return;
      if (!root.store.retry) return reply.code(503).send(safeError("CLEANUP_NOT_AVAILABLE",
        "Organization cleanup is unavailable.", request.id));
      if (!await passwordConfirmed(root.actor, request.body.password, request, reply)) return;
      try {
        await root.store.retry(root.actor, request.params.organizationId, request.body.operationId, request.id);
        return reply.code(202).send({ operationId: request.body.operationId });
      } catch (error) { return failure(error, request, reply); }
    });

  app.get("/api/v1/root/organization-deletion-receipts", async (request, reply) => {
    const root = await rootActor(request, reply);
    if (!root) return;
    try {
      return reply.send({ receipts: await root.store.receipts?.(root.actor.adminId, null) ?? [] });
    } catch (error) { return failure(error, request, reply); }
  });

  app.get<{ Params: { operationId: string } }>("/api/v1/root/organization-deletion-receipts/:operationId", {
    schema: { params: { type: "object", required: ["operationId"], properties: {
      operationId: { type: "string", pattern: uuid },
    } } },
  }, async (request, reply) => {
    const root = await rootActor(request, reply);
    if (!root) return;
    try {
      const [receipt] = await root.store.receipts?.(root.actor.adminId, request.params.operationId.toLowerCase()) ?? [];
      if (!receipt) return reply.code(404).send(safeError("RESOURCE_NOT_AVAILABLE", "This receipt is unavailable.", request.id));
      return reply.send({ receipt });
    } catch (error) { return failure(error, request, reply); }
  });
}
