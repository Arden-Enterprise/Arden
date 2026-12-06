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

/** An organization route whose body limit is above the app default; Root forwards it with the same limit. */
export type RootUploadRoute = { method: "POST" | "PATCH" | "PUT"; path: string; bodyLimit: number };

export function registerRootRoutes(app: FastifyInstance, options: {
  store: RootAccessStore | undefined;
  systemActor: SystemActorResolver;
  gateway: RootGateway;
  createOrganization: RootOrganizationCreator;
  onMembershipChanged?: (organizationId: string, membershipId: string) => void;
  /** Organization upload routes (path relative to `/api/v1/organizations/:organizationId/`). */
  uploadRoutes?: readonly RootUploadRoute[];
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
        "Choose permissions from the Organization admin list.", request.id));
      return reply.code(403).send(safeError("ROOT_UNAVAILABLE", "Root access is not available for this account.", request.id));
    }
    request.log.error({ requestId: request.id, errorType: error instanceof Error ? error.name : typeof error },
      "Root request failed");
    return reply.code(500).send(safeError("INTERNAL_ERROR", "The request could not be completed.", request.id));
  }

  /**
   * 0041 audits every Root action. The attempt is recorded before anything changes, so a failed audit stops the
   * request; the outcome is recorded afterwards and, if that write fails, is logged without turning a completed
   * change into an apparent failure that invites a blind retry.
   */
  async function recordOutcome(request: FastifyRequest, record: () => Promise<void>) {
    try { await record(); }
    catch (error) {
      request.log.error({ requestId: request.id, errorType: error instanceof Error ? error.name : typeof error },
        "Root action outcome could not be audited");
    }
  }

  app.get("/api/v1/root/organizations", async (request, reply) => {
    const root = await rootActor(request, reply);
    if (!root) return;
    try {
      await root.store.recordInstallationAction(root.adminId, "ROOT_ORGANIZATIONS_LISTED", request.id);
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
    let organizationId: string;
    try {
      await root.store.recordInstallationAction(root.adminId, "ROOT_ORGANIZATION_CREATE_STARTED", request.id);
      await root.store.provision(root.adminId, null);
      organizationId = (await createOrganization(root.adminId, rootAccountEmail(root.adminId), null,
        { name, ...(departmentName ? { departmentName } : {}) }, request.id, { rootCreator: true })).organizationId;
    } catch (error) { return failure(error, request, reply); }
    await recordOutcome(request, async () => {
      await root.store.provision(root.adminId, organizationId);
      await root.store.recordAction(root.adminId, organizationId, "POST", "/api/v1/root/organizations", 201, request.id);
    });
    return reply.code(201).send({ organization: { id: organizationId, name } });
  });

  const organizationParams = { type: "object", required: ["organizationId"],
    properties: { organizationId: { type: "string", pattern: uuid } } } as const;

  app.get<{ Params: { organizationId: string } }>("/api/v1/root/organizations/:organizationId/iam-admins", {
    schema: { params: organizationParams },
  }, async (request, reply) => {
    const root = await rootActor(request, reply);
    if (!root) return;
    try {
      await root.store.recordAction(root.adminId, request.params.organizationId, "GET", "/iam-admins", 0, request.id);
      const items = await root.store.listIamAdmins(root.adminId, request.params.organizationId);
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
        // The routine writes its own IAM_ADMIN_PERMISSIONS_SET audit in the same transaction as the change.
        const updated = await root.store.setIamAdminPermissions(root.adminId, request.params.organizationId,
          request.params.membershipId, request.body.permissions, request.id);
        if (!updated) return reply.code(404).send(safeError("RESOURCE_NOT_AVAILABLE", "This resource is not available.",
          request.id));
        options.onMembershipChanged?.(request.params.organizationId, request.params.membershipId);
        return reply.code(204).send();
      } catch (error) { return failure(error, request, reply); }
    });

  // Everything else under an organization is the member route of the same path, run as Root's linked account.
  async function forward(request: FastifyRequest, reply: FastifyReply, organizationId: string, rest: string) {
    const root = await rootActor(request, reply);
    if (!root) return;
    const route = `/${rest}`;
    try {
      await root.store.provision(root.adminId, organizationId);
      // Status 0 records the attempt before the forwarded request can change anything.
      await root.store.recordAction(root.adminId, organizationId, request.method, route, 0, request.id);
    } catch (error) { return failure(error, request, reply); }
    const query = request.raw.url?.includes("?") ? request.raw.url.slice(request.raw.url.indexOf("?")) : "";
    const headers: Record<string, string> = { [gateway.header]: gateway.secret, [gateway.actorHeader]: root.adminId };
    for (const name of forwardedRequestHeaders) {
      const value = request.headers[name];
      if (typeof value === "string") headers[name] = value;
    }
    const body = request.body;
    const payload = body === undefined || body === null ? undefined
      : typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    const forwarded = await app.inject({ method: request.method as "GET" | "POST" | "PATCH" | "PUT",
      url: `/api/v1/organizations/${organizationId}${route}${query}`, headers,
      ...(payload === undefined ? {} : { payload }) });
    await recordOutcome(request, () => root.store.recordAction(root.adminId, organizationId, request.method, route,
      forwarded.statusCode, request.id));
    for (const [name, value] of Object.entries(forwarded.headers)) {
      if (value !== undefined && !droppedResponseHeaders.has(name.toLowerCase())) reply.header(name, value);
    }
    return reply.code(forwarded.statusCode).send(forwarded.rawPayload);
  }

  // Upload destinations accept larger bodies than the app default; their Root forwards keep the same limit, while
  // every other Root request stays bounded by the default.
  for (const upload of options.uploadRoutes ?? []) {
    app.route<{ Params: { organizationId: string } }>({
      method: upload.method,
      url: `/api/v1/root/organizations/:organizationId/${upload.path}`,
      bodyLimit: upload.bodyLimit,
      handler: (request, reply) => {
        const { organizationId } = request.params;
        if (!new RegExp(uuid).test(organizationId)) {
          return reply.code(404).send(safeError("RESOURCE_NOT_AVAILABLE", "This resource is not available.", request.id));
        }
        const path = (request.raw.url ?? "").split("?", 1)[0] ?? "";
        return forward(request, reply, organizationId, path.slice(`/api/v1/root/organizations/${organizationId}/`.length));
      },
    });
  }

  app.route<{ Params: { organizationId: string; "*": string } }>({
    method: ["GET", "POST", "PATCH", "PUT"],
    url: "/api/v1/root/organizations/:organizationId/*",
    schema: { params: { type: "object", required: ["organizationId"], properties: {
      organizationId: { type: "string", pattern: uuid }, "*": { type: "string" } } } },
    handler: (request, reply) => forward(request, reply, request.params.organizationId, request.params["*"]),
  });
}
