import { randomBytes, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { SystemActorResolver } from "../system-auth/routes.js";
import { iamPermissions, type IamPermission } from "../iam/permissions.js";
import { RootAccessError, rootAccountEmail, type RootAccessStore } from "./store.js";

/** The organization-creation step Root shares with the existing repository. */
export type RootOrganizationCreator = (userId: string, email: string, fullName: string | null,
  setup: { name: string; departmentName?: string }, requestId: string, options: { rootCreator: true }) =>
  Promise<{ organizationId: string }>;

/**
 * Decision 0041: Root's own route group. Member and IAM admin sessions never reach it, and a Root session never
 * reaches member routes. Organization work is forwarded in-process to the existing organization routes under
 * Root's linked account, so each permission rule stays defined once; every forwarded request is audited here.
 */
export type RootGateway = {
  /** Header proving an in-process forward from the Root route group; the secret never leaves the process. */
  readonly header: string;
  readonly actorHeader: string;
  readonly secret: string;
  matches(value: string | string[] | undefined): boolean;
};

export function createRootGateway(): RootGateway {
  const secret = randomBytes(32).toString("base64url");
  const expected = Buffer.from(secret);
  return {
    header: "x-arden-root-gateway",
    actorHeader: "x-arden-root-actor",
    secret,
    matches(value) {
      if (typeof value !== "string") return false;
      const actual = Buffer.from(value);
      return actual.length === expected.length && timingSafeEqual(actual, expected);
    },
  };
}

function safeError(code: string, message: string, requestId: string) {
  return { error: { code, message, requestId } };
}

const uuid = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$";
const forwardedRequestHeaders = ["content-type", "if-match", "idempotency-key", "origin", "accept"];
const droppedResponseHeaders = new Set(["set-cookie", "connection", "transfer-encoding", "content-length", "keep-alive"]);

export function registerRootRoutes(app: FastifyInstance, options: {
  store: RootAccessStore | undefined;
  systemActor: SystemActorResolver;
  gateway: RootGateway;
  createOrganization: RootOrganizationCreator;
}) {
  const { store, systemActor, gateway, createOrganization } = options;

  async function rootActor(request: FastifyRequest, reply: FastifyReply) {
    const actor = await systemActor(request, reply);
    if (!actor) return null;
    if (!store) {
      reply.code(503).send(safeError("ROOT_UNAVAILABLE", "Root access is unavailable.", request.id));
      return null;
    }
    return { adminId: actor.adminId, store };
  }

  function failure(error: unknown, request: FastifyRequest, reply: FastifyReply) {
    if (error instanceof RootAccessError) {
      if (error.code === "ORGANIZATION_UNAVAILABLE") return reply.code(404).send(safeError("RESOURCE_NOT_AVAILABLE",
        "This resource is not available.", request.id));
      if (error.code === "INVALID_PERMISSION") return reply.code(400).send(safeError("INVALID_PERMISSION",
        "Choose permissions from the IAM list.", request.id));
      return reply.code(403).send(safeError("ROOT_UNAVAILABLE", "Root access is not available for this account.", request.id));
    }
    request.log.error({ requestId: request.id, errorType: error instanceof Error ? error.name : typeof error },
      "Root request failed");
    return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
  }

  app.get("/api/v1/root/organizations", async (request, reply) => {
    const root = await rootActor(request, reply);
    if (!root) return;
    try {
      const organizations = await root.store.listOrganizations(root.adminId);
      return reply.send({ items: organizations.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() })) });
    } catch (error) { return failure(error, request, reply); }
  });

  app.post<{ Body: { name: string; departmentName?: string } }>("/api/v1/root/organizations", {
    schema: { body: { type: "object", additionalProperties: false, required: ["name"], properties: {
      name: { type: "string", minLength: 1, maxLength: 120 },
      departmentName: { type: "string", minLength: 1, maxLength: 80 },
    } } },
  }, async (request, reply) => {
    const root = await rootActor(request, reply);
    if (!root) return;
    const name = request.body.name.trim();
    const departmentName = request.body.departmentName?.trim();
    if (!name || departmentName === "") {
      return reply.code(400).send(safeError("INVALID_ORGANIZATION", "Enter a name for the organization.", request.id));
    }
    try {
      await root.store.provision(root.adminId, null);
      const created = await createOrganization(root.adminId, rootAccountEmail(root.adminId), null,
        { name, ...(departmentName ? { departmentName } : {}) }, request.id, { rootCreator: true });
      await root.store.provision(root.adminId, created.organizationId);
      await root.store.recordAction(root.adminId, created.organizationId, "POST", "/api/v1/root/organizations", 201,
        request.id);
      return reply.code(201).send({ organization: { id: created.organizationId, name } });
    } catch (error) { return failure(error, request, reply); }
  });

  const organizationParams = { type: "object", required: ["organizationId"],
    properties: { organizationId: { type: "string", pattern: uuid } } } as const;

  app.get<{ Params: { organizationId: string } }>("/api/v1/root/organizations/:organizationId/iam-admins", {
    schema: { params: organizationParams },
  }, async (request, reply) => {
    const root = await rootActor(request, reply);
    if (!root) return;
    try {
      const items = await root.store.listIamAdmins(root.adminId, request.params.organizationId);
      await root.store.recordAction(root.adminId, request.params.organizationId, "GET", "iam-admins", 200, request.id);
      return reply.send({ items });
    } catch (error) { return failure(error, request, reply); }
  });

  app.put<{ Params: { organizationId: string; membershipId: string }; Body: { permissions: IamPermission[] } }>(
    "/api/v1/root/organizations/:organizationId/iam-admins/:membershipId", {
      schema: {
        params: { type: "object", required: ["organizationId", "membershipId"], properties: {
          organizationId: { type: "string", pattern: uuid }, membershipId: { type: "string", pattern: uuid } } },
        body: { type: "object", additionalProperties: false, required: ["permissions"], properties: {
          permissions: { type: "array", maxItems: iamPermissions.length, uniqueItems: true,
            items: { type: "string", enum: [...iamPermissions] } } } },
      },
    }, async (request, reply) => {
      const root = await rootActor(request, reply);
      if (!root) return;
      try {
        const updated = await root.store.setIamAdminPermissions(root.adminId, request.params.organizationId,
          request.params.membershipId, request.body.permissions, request.id);
        if (!updated) return reply.code(404).send(safeError("RESOURCE_NOT_AVAILABLE", "This resource is not available.",
          request.id));
        return reply.code(204).send();
      } catch (error) { return failure(error, request, reply); }
    });

  // Everything else under an organization is the member route of the same path, run as Root's linked account.
  app.route<{ Params: { organizationId: string; "*": string } }>({
    method: ["GET", "POST", "PATCH", "PUT"],
    url: "/api/v1/root/organizations/:organizationId/*",
    schema: { params: { type: "object", required: ["organizationId"], properties: {
      organizationId: { type: "string", pattern: uuid }, "*": { type: "string" } } } },
    handler: async (request, reply) => {
      const root = await rootActor(request, reply);
      if (!root) return;
      const { organizationId } = request.params;
      try {
        await root.store.provision(root.adminId, organizationId);
      } catch (error) { return failure(error, request, reply); }
      const query = request.raw.url?.includes("?") ? request.raw.url.slice(request.raw.url.indexOf("?")) : "";
      const route = `/api/v1/organizations/${organizationId}/${request.params["*"]}`;
      const headers: Record<string, string> = { [gateway.header]: gateway.secret, [gateway.actorHeader]: root.adminId };
      for (const name of forwardedRequestHeaders) {
        const value = request.headers[name];
        if (typeof value === "string") headers[name] = value;
      }
      const body = request.body;
      const payload = body === undefined || body === null ? undefined
        : typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
      const forwarded = await app.inject({ method: request.method as "GET" | "POST" | "PATCH" | "PUT",
        url: `${route}${query}`, headers, ...(payload === undefined ? {} : { payload }) });
      try {
        await root.store.recordAction(root.adminId, organizationId, request.method, `/${request.params["*"]}`,
          forwarded.statusCode, request.id);
      } catch (error) { return failure(error, request, reply); }
      for (const [name, value] of Object.entries(forwarded.headers)) {
        if (value !== undefined && !droppedResponseHeaders.has(name.toLowerCase())) reply.header(name, value);
      }
      return reply.code(forwarded.statusCode).send(forwarded.rawPayload);
    },
  });
}
