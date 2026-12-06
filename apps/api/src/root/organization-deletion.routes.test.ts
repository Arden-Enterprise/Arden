import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PasswordConfirmation } from "../system-auth/confirmation.js";
import type { SystemActorResolver } from "../system-auth/routes.js";
import {
  OrganizationDeletionError,
  registerOrganizationDeletionRoutes,
  type OrganizationDeletionStore,
  type RootSessionActor,
} from "./organization-deletion.js";
import { createRootGateway, registerRootRoutes } from "./routes.js";
import type { RootAccessStore } from "./store.js";

const adminId = "11111111-1111-4111-8111-111111111111";
const organizationId = "22222222-2222-4222-8222-222222222222";
const operationId = "33333333-3333-4333-8333-333333333333";
const idempotencyKey = "key-0123456789abcdef";
const requestedAt = new Date("2026-12-02T08:00:00.000Z");
const deleteAfter = new Date("2027-01-01T08:00:00.000Z");

class FakeDeletionStore implements OrganizationDeletionStore {
  scheduled: unknown[] = [];
  cancelled: unknown[] = [];
  failure: OrganizationDeletionError | null = null;
  replay = false;
  async preview() {
    if (this.failure) throw this.failure;
    return { organization: { id: organizationId, name: "Acme", status: "ACTIVE" as const }, revision: "rev-1",
      impact: { memberCount: 3, departmentCount: 1, documentCount: 4, publishedVersionCount: 2, privateItemCount: 5,
        pendingReviewCount: 1, activeIndexJobCount: 0, conversationCount: 2, pendingInvitationCount: 1 } };
  }
  async state() {
    return { organization: { id: organizationId, name: "Acme", status: "PENDING_DELETION" as const }, revision: "rev-2",
      operation: { id: operationId, requestedAt, deleteAfter, previousStatus: "ACTIVE" as const, stage: "WAITING",
        canCancel: true }, notices: { queued: 1, accepted: 2, failed: 0 }, checkedAt: requestedAt };
  }
  async schedule(_actor: RootSessionActor, organization: string, input: unknown) {
    if (this.failure) throw this.failure;
    this.scheduled.push({ organization, input });
    return { operationId, status: "PENDING_DELETION" as const, requestedAt, deleteAfter, replayed: this.replay };
  }
  async cancel(_actor: RootSessionActor, organization: string, operation: string) {
    if (this.failure) throw this.failure;
    this.cancelled.push({ organization, operation });
    return { status: "ACTIVE" as const, replayed: false };
  }
}

const unusedRootStore: RootAccessStore = {
  async provision() { throw new Error("The deletion routes must not provision a hidden membership"); },
  async listOrganizations() { return []; },
  async listIamAdmins() { return []; },
  async setIamAdminPermissions() { return false; },
  async recordAction() { throw new Error("The deletion routes must not forward"); },
  async recordInstallationAction() { return; },
};

describe("Root organization deletion routes (ADR 0044 slice 1)", () => {
  let app: FastifyInstance;
  let store: FakeDeletionStore;
  let signedIn: boolean;
  let schedulingEnabled: boolean;
  let lifecycleMailAvailable: boolean;
  let confirmation: PasswordConfirmation;
  const passwords: string[] = [];

  async function build() {
    app = Fastify();
    const systemActor: SystemActorResolver = async (_request, reply) => {
      if (signedIn) return { adminId, sessionId: "session", canManageSystemAdmins: true };
      reply.code(404).send({ error: { code: "SYSTEM_CONSOLE_UNAVAILABLE" } });
      return null;
    };
    registerOrganizationDeletionRoutes(app, { store, systemActor, capability: { schedulingEnabled, lifecycleMailAvailable },
      confirmPassword: async (_actor, password) => { passwords.push(password); return confirmation; } });
    // The Root wildcard forward is registered too: the explicit lifecycle routes must win over it.
    registerRootRoutes(app, { store: unusedRootStore, systemActor, gateway: createRootGateway(),
      createOrganization: async () => ({ organizationId }) });
    await app.ready();
  }

  const scheduleBody = { confirmationName: "Acme", reason: " Retired workspace ", password: "correct horse",
    acknowledgePrivateItems: true, expectedRevision: "rev-1" };

  beforeEach(async () => {
    store = new FakeDeletionStore();
    signedIn = true;
    schedulingEnabled = true;
    lifecycleMailAvailable = true;
    confirmation = { result: "CONFIRMED" };
    passwords.length = 0;
    await build();
  });
  afterEach(async () => { await app.close(); });

  it("refuses every lifecycle route without a live Root session", async () => {
    signedIn = false;
    const payloads: Record<string, object> = { deletion: scheduleBody,
      "deletion/cancel": { operationId, password: "correct horse" } };
    for (const [method, url] of [["GET", "deletion-preview"], ["GET", "deletion"], ["POST", "deletion"],
      ["POST", "deletion/cancel"]] as const) {
      const response = await app.inject({ method, url: `/api/v1/root/organizations/${organizationId}/${url}`,
        headers: { "idempotency-key": idempotencyKey }, ...(method === "POST" ? { payload: payloads[url] } : {}) });
      expect(response.statusCode).toBe(404);
    }
    expect(passwords).toEqual([]);
  });

  it("returns an aggregate preview and says when scheduling is unavailable", async () => {
    const preview = await app.inject({ method: "GET", url: `/api/v1/root/organizations/${organizationId}/deletion-preview` });
    expect(preview.statusCode).toBe(200);
    expect(preview.json()).toMatchObject({ revision: "rev-1", recoveryWindowHours: 720, scheduling: { available: true },
      impact: { privateItemCount: 5 } });
    await app.close();
    schedulingEnabled = false;
    await build();
    const unavailable = await app.inject({ method: "GET", url: `/api/v1/root/organizations/${organizationId}/deletion-preview` });
    expect(unavailable.json().scheduling).toEqual({ available: false, reason: "CLEANUP_NOT_AVAILABLE" });
    const refused = await app.inject({ method: "POST", url: `/api/v1/root/organizations/${organizationId}/deletion`,
      headers: { "idempotency-key": idempotencyKey }, payload: scheduleBody });
    expect(refused.statusCode).toBe(503);
    expect(refused.json().error.code).toBe("DELETION_SCHEDULING_UNAVAILABLE");
    // Scheduling is refused before any password work or state change.
    expect(passwords).toEqual([]);
    expect(store.scheduled).toEqual([]);
  });

  it("keeps scheduling unavailable without lifecycle mail, because members must be told outside the workspace", async () => {
    await app.close();
    lifecycleMailAvailable = false;
    await build();
    const preview = await app.inject({ method: "GET", url: `/api/v1/root/organizations/${organizationId}/deletion-preview` });
    expect(preview.json().scheduling).toEqual({ available: false, reason: "MAIL_NOT_CONFIGURED" });
    const refused = await app.inject({ method: "POST", url: `/api/v1/root/organizations/${organizationId}/deletion`,
      headers: { "idempotency-key": idempotencyKey }, payload: scheduleBody });
    expect(refused.statusCode).toBe(503);
    expect(refused.json().error).toMatchObject({ code: "DELETION_SCHEDULING_UNAVAILABLE",
      message: "Organization deletion needs email delivery, which isn’t configured on this installation." });
    expect(passwords).toEqual([]);
    expect(store.scheduled).toEqual([]);
  });

  it("returns the lifecycle state with exact UTC instants", async () => {
    const response = await app.inject({ method: "GET", url: `/api/v1/root/organizations/${organizationId}/deletion` });
    expect(response.json()).toEqual({ organization: { id: organizationId, name: "Acme", status: "PENDING_DELETION" },
      revision: "rev-2", operation: { id: operationId, requestedAt: requestedAt.toISOString(),
        deleteAfter: deleteAfter.toISOString(), previousStatus: "ACTIVE", stage: "WAITING", canCancel: true },
      notices: { queued: 1, accepted: 2, failed: 0 }, checkedAt: requestedAt.toISOString() });
  });

  it("schedules after the password confirms, with a trimmed reason and the idempotency key", async () => {
    const response = await app.inject({ method: "POST", url: `/api/v1/root/organizations/${organizationId}/deletion`,
      headers: { "idempotency-key": idempotencyKey }, payload: scheduleBody });
    expect(response.statusCode).toBe(202);
    expect(response.json().operation).toEqual({ id: operationId, status: "PENDING_DELETION",
      requestedAt: requestedAt.toISOString(), deleteAfter: deleteAfter.toISOString(), replayed: false });
    expect(store.scheduled).toEqual([{ organization: organizationId, input: { confirmationName: "Acme",
      reason: "Retired workspace", expectedRevision: "rev-1", idempotencyKey } }]);
    expect(passwords).toEqual(["correct horse"]);
    // The password never appears in the response.
    expect(response.body).not.toContain("correct horse");

    store.replay = true;
    const replayed = await app.inject({ method: "POST", url: `/api/v1/root/organizations/${organizationId}/deletion`,
      headers: { "idempotency-key": idempotencyKey }, payload: scheduleBody });
    expect(replayed.statusCode).toBe(200);
    expect(replayed.json().operation.replayed).toBe(true);
  });

  it("refuses incomplete confirmations before checking the password", async () => {
    const url = `/api/v1/root/organizations/${organizationId}/deletion`;
    const cases = [
      { headers: {}, payload: scheduleBody, code: "INVALID_IDEMPOTENCY_KEY" },
      { headers: { "idempotency-key": "short" }, payload: scheduleBody, code: "INVALID_IDEMPOTENCY_KEY" },
      { headers: { "idempotency-key": idempotencyKey }, payload: { ...scheduleBody, acknowledgePrivateItems: false },
        code: "INVALID_CONFIRMATION" },
      { headers: { "idempotency-key": idempotencyKey }, payload: { ...scheduleBody, reason: "   " }, code: "INVALID_CONFIRMATION" },
      { headers: { "idempotency-key": idempotencyKey }, payload: { ...scheduleBody, reason: "x".repeat(501) },
        code: "INVALID_CONFIRMATION" },
    ];
    for (const item of cases) {
      const response = await app.inject({ method: "POST", url, headers: item.headers, payload: item.payload });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe(item.code);
    }
    expect(passwords).toEqual([]);
    expect(store.scheduled).toEqual([]);
    // Unknown fields such as a "force" flag are stripped by the schema and never reach the store.
    const extra = await app.inject({ method: "POST", url, headers: { "idempotency-key": idempotencyKey },
      payload: { ...scheduleBody, force: true } });
    expect(extra.statusCode).toBe(202);
    expect(JSON.stringify(store.scheduled)).not.toContain("force");
  });

  it("maps password outcomes without changing anything", async () => {
    const url = `/api/v1/root/organizations/${organizationId}/deletion`;
    const outcomes: Array<[PasswordConfirmation, number, string]> = [
      [{ result: "INCORRECT" }, 400, "INCORRECT_PASSWORD"],
      [{ result: "THROTTLED", retryAfterSeconds: 42 }, 429, "TOO_MANY_ATTEMPTS"],
      [{ result: "BUSY" }, 429, "TOO_MANY_ATTEMPTS"],
      [{ result: "SESSION_ENDED" }, 401, "UNAUTHENTICATED"],
    ];
    for (const [outcome, status, code] of outcomes) {
      confirmation = outcome;
      const response = await app.inject({ method: "POST", url, headers: { "idempotency-key": idempotencyKey },
        payload: scheduleBody });
      expect(response.statusCode).toBe(status);
      expect(response.json().error.code).toBe(code);
      if (outcome.result === "THROTTLED") expect(response.headers["retry-after"]).toBe("42");
    }
    expect(store.scheduled).toEqual([]);
  });

  it("maps database refusals to safe responses", async () => {
    const url = `/api/v1/root/organizations/${organizationId}/deletion`;
    const cases: Array<[OrganizationDeletionError, number, string]> = [
      [new OrganizationDeletionError("ORGANIZATION_UNAVAILABLE"), 404, "RESOURCE_NOT_AVAILABLE"],
      [new OrganizationDeletionError("ROOT_UNAVAILABLE"), 403, "ROOT_UNAVAILABLE"],
      // The Root session ended between password confirmation and the commit.
      [new OrganizationDeletionError("SESSION_ENDED"), 401, "UNAUTHENTICATED"],
      [new OrganizationDeletionError("INVALID_CONFIRMATION", "Confirmation name does not match"), 400, "INVALID_CONFIRMATION"],
      [new OrganizationDeletionError("STALE_REVISION"), 409, "STALE_REVISION"],
      [new OrganizationDeletionError("DELETION_CONFLICT"), 409, "DELETION_CONFLICT"],
      [new OrganizationDeletionError("IDEMPOTENCY_KEY_REUSED"), 409, "IDEMPOTENCY_KEY_REUSED"],
    ];
    for (const [error, status, code] of cases) {
      store.failure = error;
      const response = await app.inject({ method: "POST", url, headers: { "idempotency-key": idempotencyKey },
        payload: scheduleBody });
      expect(response.statusCode).toBe(status);
      expect(response.json().error.code).toBe(code);
    }
    store.failure = new OrganizationDeletionError("INVALID_CONFIRMATION", "Confirmation name does not match");
    const named = await app.inject({ method: "POST", url, headers: { "idempotency-key": idempotencyKey }, payload: scheduleBody });
    expect(named.json().error.message).toBe("Type the organization name exactly as shown.");
  });

  it("cancels only with a confirmed password and refuses after the deadline", async () => {
    const url = `/api/v1/root/organizations/${organizationId}/deletion/cancel`;
    confirmation = { result: "INCORRECT" };
    expect((await app.inject({ method: "POST", url, payload: { operationId, password: "wrong" } })).statusCode).toBe(400);
    expect(store.cancelled).toEqual([]);
    confirmation = { result: "CONFIRMED" };
    const cancelled = await app.inject({ method: "POST", url, payload: { operationId, password: "correct horse" } });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toEqual({ organization: { id: organizationId, status: "ACTIVE" }, replayed: false });
    expect(store.cancelled).toEqual([{ organization: organizationId, operation: operationId }]);
    store.failure = new OrganizationDeletionError("RECOVERY_WINDOW_ENDED");
    const late = await app.inject({ method: "POST", url, payload: { operationId, password: "correct horse" } });
    expect(late.statusCode).toBe(409);
    expect(late.json().error.code).toBe("RECOVERY_WINDOW_ENDED");
    expect((await app.inject({ method: "POST", url, payload: { operationId: "not-a-uuid", password: "x" } })).statusCode).toBe(400);
  });
});
