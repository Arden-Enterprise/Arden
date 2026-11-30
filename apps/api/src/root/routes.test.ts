import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SystemActorResolver } from "../system-auth/routes.js";
import { createRootGateway, registerRootRoutes, type RootGateway } from "./routes.js";
import { RootAccessError, rootAccountEmail, type IamAdmin, type RootAccessStore } from "./store.js";

const adminId = "11111111-1111-4111-8111-111111111111";
const organizationId = "22222222-2222-4222-8222-222222222222";
const memberId = "33333333-3333-4333-8333-333333333333";

class FakeRootStore implements RootAccessStore {
  provisioned: Array<string | null> = [];
  actions: Array<{ organizationId: string; method: string; route: string; status: number }> = [];
  permissionWrites: Array<{ membershipId: string; permissions: readonly string[] }> = [];
  missing = new Set<string>();
  async provision(_admin: string, organization: string | null) {
    if (organization && this.missing.has(organization)) throw new RootAccessError("ORGANIZATION_UNAVAILABLE");
    this.provisioned.push(organization);
    return organization ? "root-membership" : null;
  }
  async listOrganizations() { return [{ id: organizationId, name: "Acme", status: "ACTIVE", createdAt: new Date("2026-11-30T00:00:00Z") }]; }
  async listIamAdmins(): Promise<IamAdmin[]> {
    return [{ membershipId: memberId, fullName: "Ivy", email: "ivy@example.test", permissions: ["MEMBERS"] }];
  }
  async setIamAdminPermissions(_admin: string, _org: string, membershipId: string, permissions: readonly string[]) {
    this.permissionWrites.push({ membershipId, permissions });
    return membershipId === memberId;
  }
  async recordAction(_admin: string, organization: string, method: string, route: string, status: number) {
    this.actions.push({ organizationId: organization, method, route, status });
  }
}

describe("Root route group (decision 0041)", () => {
  let app: FastifyInstance;
  let store: FakeRootStore;
  let gateway: RootGateway;
  let signedIn: boolean;
  const created: unknown[] = [];

  beforeEach(async () => {
    app = Fastify();
    store = new FakeRootStore();
    gateway = createRootGateway();
    signedIn = true;
    created.length = 0;
    const systemActor: SystemActorResolver = async (_request, reply) => {
      if (signedIn) return { adminId, sessionId: "session", canManageSystemAdmins: true };
      reply.code(404).send({ error: { code: "SYSTEM_CONSOLE_UNAVAILABLE" } });
      return null;
    };
    registerRootRoutes(app, { store, systemActor, gateway, createOrganization: async (...args) => {
      created.push(args);
      return { organizationId };
    } });
    // A stand-in member route: it trusts only the in-process gateway, like requestActor in app.ts.
    app.route({ method: ["GET", "POST"], url: "/api/v1/organizations/:organizationId/echo", handler: async (request, reply) => {
      const actor = gateway.matches(request.headers[gateway.header]) ? request.headers[gateway.actorHeader] : null;
      if (!actor) return reply.code(401).send({ error: { code: "UNAUTHENTICATED" } });
      reply.header("etag", "\"v1\"").header("set-cookie", "member=1");
      return reply.code(request.method === "POST" ? 201 : 200).send({ actor, query: request.query, body: request.body ?? null });
    } });
    await app.ready();
  });
  afterEach(async () => { await app.close(); });

  it("refuses requests without a live Root session", async () => {
    signedIn = false;
    for (const [method, url] of [["GET", "/api/v1/root/organizations"],
      ["GET", `/api/v1/root/organizations/${organizationId}/echo`]] as const) {
      expect((await app.inject({ method, url })).statusCode).toBe(404);
    }
    expect(store.provisioned).toEqual([]);
  });

  it("lists every organization and creates one with Root as a department-less creator", async () => {
    expect((await app.inject({ method: "GET", url: "/api/v1/root/organizations" })).json().items)
      .toEqual([{ id: organizationId, name: "Acme", status: "ACTIVE", createdAt: "2026-11-30T00:00:00.000Z" }]);
    const response = await app.inject({ method: "POST", url: "/api/v1/root/organizations",
      payload: { name: " Acme ", departmentName: "Operations" } });
    expect(response.statusCode).toBe(201);
    expect(created).toEqual([[adminId, rootAccountEmail(adminId), null, { name: "Acme", departmentName: "Operations" },
      expect.any(String), { rootCreator: true }]]);
    expect(store.provisioned).toEqual([null, organizationId]);
    expect(store.actions).toEqual([expect.objectContaining({ organizationId, method: "POST", status: 201 })]);
  });

  it("forwards organization requests as Root's account and audits each one", async () => {
    const response = await app.inject({ method: "POST", url: `/api/v1/root/organizations/${organizationId}/echo?x=1`,
      payload: { hello: "root" } });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({ actor: adminId, query: { x: "1" }, body: { hello: "root" } });
    expect(response.headers.etag).toBe("\"v1\"");
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(store.provisioned).toEqual([organizationId]);
    expect(store.actions).toEqual([{ organizationId, method: "POST", route: "/echo", status: 201 }]);
  });

  it("answers 404 for an unknown organization without forwarding", async () => {
    store.missing.add(organizationId);
    const response = await app.inject({ method: "GET", url: `/api/v1/root/organizations/${organizationId}/echo` });
    expect(response.statusCode).toBe(404);
    expect(store.actions).toEqual([]);
  });

  it("never treats a forged gateway header from a client as Root", async () => {
    const response = await app.inject({ method: "GET", url: `/api/v1/organizations/${organizationId}/echo`,
      headers: { [gateway.header]: "forged", [gateway.actorHeader]: adminId } });
    expect(response.statusCode).toBe(401);
  });

  it("lists IAM admins and sets their permissions, validating the permission list", async () => {
    const base = `/api/v1/root/organizations/${organizationId}/iam-admins`;
    expect((await app.inject({ method: "GET", url: base })).json().items).toHaveLength(1);
    expect((await app.inject({ method: "PUT", url: `${base}/${memberId}`,
      payload: { permissions: ["MEMBERS", "SHARING"] } })).statusCode).toBe(204);
    expect((await app.inject({ method: "PUT", url: `${base}/${memberId}`, payload: { permissions: ["ROOT"] } })).statusCode)
      .toBe(400);
    expect((await app.inject({ method: "PUT", url: `${base}/${organizationId}`, payload: { permissions: [] } })).statusCode)
      .toBe(404);
    expect(store.permissionWrites).toEqual([{ membershipId: memberId, permissions: ["MEMBERS", "SHARING"] },
      { membershipId: organizationId, permissions: [] }]);
  });
});
