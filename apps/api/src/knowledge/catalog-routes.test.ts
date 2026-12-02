import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CatalogError, type KnowledgeCatalogStore } from "./catalog-store.js";
import { registerKnowledgeCatalogRoutes } from "./catalog-routes.js";

const org = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const input = { name: "Engineering", description: "", status: "ACTIVE" };
const entry = { ...input, id, version: 1, status: "ACTIVE" as const };
const applications: ReturnType<typeof Fastify>[] = [];
afterEach(async () => { await Promise.all(applications.map(app => app.close())); applications.length = 0; });
function setup(authenticated = true, available = true) {
  const app = Fastify({ ajv: { customOptions: { removeAdditional: false } } }); applications.push(app);
  const reviewDepartment = vi.fn().mockResolvedValue(null);
  const store: KnowledgeCatalogStore = { list: vi.fn().mockResolvedValue({ canManage: true, collections: [] }),
    readers: vi.fn().mockResolvedValue([{ id, name: "Reader" }]), write: vi.fn().mockResolvedValue(entry),
    getPlacement: vi.fn().mockResolvedValue({ documentId: id, collectionId: null, revision: 0 }),
    place: vi.fn().mockResolvedValue({ documentId: id, collectionId: null, revision: 1 }) };
  registerKnowledgeCatalogRoutes(app, available ? store : undefined, async (_request, reply) => {
    if (!authenticated) { reply.code(401).send({ error: { code: "UNAUTHENTICATED" } }); return null; }
    return { userId: "actor" };
  }, "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", reviewDepartment);
  return { app, store, reviewDepartment, path: `/api/v1/organizations/${org}/knowledge/catalog` };
}
describe("knowledge catalog HTTP contract", () => {
  it("filters by the assigned review's proposed department only after authorization", async () => {
    const { app, path, store, reviewDepartment } = setup();
    const url = `${path}/readers?q=Re&reviewId=${id}`;
    expect((await app.inject(url)).statusCode).toBe(404);
    expect(store.readers).not.toHaveBeenCalled();
    reviewDepartment.mockResolvedValue("department");
    expect((await app.inject(url)).statusCode).toBe(200);
    expect(reviewDepartment).toHaveBeenLastCalledWith("actor", org, id);
    expect(store.readers).toHaveBeenLastCalledWith("actor", org, "Re", [], "department");
  });
  it("requires authentication and fails safely when the service is absent", async () => {
    const unauthenticated = setup(false); expect((await unauthenticated.app.inject(unauthenticated.path)).statusCode).toBe(401);
    const unavailable = setup(true, false); expect((await unavailable.app.inject(unavailable.path)).statusCode).toBe(503);
  });
  it("keeps responses private and requires a version for edits", async () => {
    const { app, path, store } = setup();
    const list = await app.inject(path); expect(list.headers["cache-control"]).toBe("no-store");
    expect((await app.inject({ method: "POST", url: `${path}/collections`, payload: input })).statusCode).toBe(201);
    expect((await app.inject({ method: "PATCH", url: `${path}/collections/${id}`, payload: input })).statusCode).toBe(428);
    expect((await app.inject({ method: "PATCH", url: `${path}/collections/${id}`, headers: { "if-match": '"catalog-1"' }, payload: input })).statusCode).toBe(200);
    expect(store.write).toHaveBeenLastCalledWith("actor", org, "collections", id, 1, input, expect.any(String));
  });
  it.each([["UNAVAILABLE", 404], ["INVALID", 400], ["CONFLICT", 412], ["DUPLICATE", 409], ["UPGRADE_REQUIRED", 409]] as const)("maps %s without internal details", async (code, status) => {
    const { app, path, store } = setup(); vi.mocked(store.write).mockRejectedValue(new CatalogError(code));
    const result = await app.inject({ method: "POST", url: `${path}/collections`, payload: input });
    expect(result.statusCode).toBe(status); expect(result.body).not.toMatch(/stack|SELECT|postgres/);
  });
  it("returns an uncached placement revision and accepts an explicit unassign", async () => {
    const { app, path, store } = setup();
    const read = await app.inject(`${path}/placements/${id}`);
    expect((await app.inject(`${path}/placements/${id}?all=true`)).statusCode).toBe(400);
    expect(read.headers["etag"]).toBe('"placement-0"');
    expect(read.headers["cache-control"]).toBe("no-store");
    const saved = await app.inject({ method: "PATCH", url: `${path}/placements/${id}`,
      headers: { "if-match": '"placement-0"' }, payload: { collectionId: null } });
    expect(saved.statusCode).toBe(200); expect(saved.headers["etag"]).toBe('"placement-1"');
    expect(store.place).toHaveBeenCalledWith("actor", org, id, 0, null, expect.any(String));
  });
  it.each([undefined, '*', '"catalog-1"', '"placement-01"', '"placement-9007199254740992"'])(
    "rejects invalid placement precondition %s without mutation", async match => {
      const { app, path, store } = setup();
      const result = await app.inject({ method: "PATCH", url: `${path}/placements/${id}`,
        headers: match ? { "if-match": match } : {}, payload: { collectionId: id } });
      expect(result.statusCode).toBe(428); expect(store.place).not.toHaveBeenCalled();
    });
  it.each([{}, { collectionId: "bad" }, { collectionId: null, actor: "forged" }])("rejects malformed placement payload %j", async payload => {
    const { app, path, store } = setup();
    expect((await app.inject({ method: "PATCH", url: `${path}/placements/${id}`,
      headers: { "if-match": '"placement-0"' }, payload })).statusCode).toBe(400);
    expect(store.place).not.toHaveBeenCalled();
  });
  it("maps unavailable and stale placement without SQL details", async () => {
    const { app, path, store } = setup();
    vi.mocked(store.getPlacement).mockRejectedValue(new CatalogError("UNAVAILABLE"));
    expect((await app.inject(`${path}/placements/${id}`)).statusCode).toBe(404);
    vi.mocked(store.place).mockRejectedValue(new CatalogError("CONFLICT"));
    expect((await app.inject({ method: "PATCH", url: `${path}/placements/${id}`,
      headers: { "if-match": '"placement-0"' }, payload: { collectionId: id } })).statusCode).toBe(412);
  });
  it("rejects unsupported keys, kinds and oversized/invalid member requests", async () => {
    const { app, path, store } = setup();
    expect((await app.inject({ method: "POST", url: `${path}/roles`, payload: input })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: `${path}/collections`, payload: { ...input, permission: "read-all" } })).statusCode).toBe(400);
    // Decision0027: Topics are gone from the catalog API.
    expect((await app.inject({ method: "POST", url: `${path}/topics`, payload: input })).statusCode).toBe(400);
    expect((await app.inject(`${path}/readers?ids=abc`)).statusCode).toBe(400);
    expect((await app.inject(`${path}/readers?q=Re&ids=${id}`)).statusCode).toBe(200);
    expect(store.readers).toHaveBeenCalledWith("actor", org, "Re", [id]);
  });
});
