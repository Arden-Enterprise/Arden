import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ArdenDataRepository } from "../db/repository.js";
import { erasePurgedContent } from "../private-notes/trash-retention.js";
import type { PrivateContentStorage, StoredContent } from "../private-notes/content-storage.js";

type Organization = { organizationId: string };
type PdfParams = Organization & { pdfId: string };
type Name = { name: string };
type Upload = Name & { pdfBase64: string };

export function registerUploadedPdfRoutes(app: FastifyInstance, input: {
  repository: ArdenDataRepository; storage: PrivateContentStorage;
  requestActor: (request: FastifyRequest, reply: FastifyReply) => Promise<{ userId: string } | null>;
  uuidPattern: string; maxPdfBase64Length: number; decodePdf: (encoded: string) => Buffer | null;
}) {
  const { repository, storage, requestActor, uuidPattern, maxPdfBase64Length, decodePdf } = input;
  const store = repository.uploadedPdfs;
  if (!store) return;
  const path = "/api/v1/organizations/:organizationId/knowledge/uploaded-pdfs";
  const uuid = { type: "string", pattern: uuidPattern };
  const orgParams = { type: "object", required: ["organizationId"], properties: { organizationId: uuid } };
  const pdfParams = { type: "object", required: ["organizationId", "pdfId"], properties: { organizationId: uuid, pdfId: uuid } };
  const name = { type: "string", minLength: 1, maxLength: 160 };
  const fail = (reply: FastifyReply, request: FastifyRequest, status: number, code: string, message: string) =>
    reply.code(status).send({ error: { code, message, requestId: request.id } });
  const missing = (reply: FastifyReply, request: FastifyRequest) =>
    fail(reply, request, 404, "RESOURCE_NOT_AVAILABLE", "This PDF is unavailable.");
  const noStore = (reply: FastifyReply) => reply.header("Cache-Control", "no-store");
  const cleanName = (value: string) => {
    const trimmed = value.trim();
    return trimmed && !/[\x00-\x1f\x7f]/.test(trimmed) ? trimmed : null;
  };
  const removeObject = async (sourceUri: string, request: FastifyRequest) => {
    try { await storage.remove(sourceUri); }
    catch (error) { request.log.error({ errorType: error instanceof Error ? error.name : "UnknownError" }, "Uploaded PDF cleanup failed"); }
  };

  app.get<{ Params: Organization }>(path, { schema: { params: orgParams } }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    if (!await repository.requireActiveMembership(context.userId, request.params.organizationId)) return missing(reply, request);
    return noStore(reply).send({ items: await store.list(context.userId, request.params.organizationId) });
  });

  app.post<{ Params: Organization; Body: Upload }>(path, {
    bodyLimit: maxPdfBase64Length + 4096,
    schema: {
      params: orgParams,
      headers: { type: "object", required: ["idempotency-key"], properties: { "idempotency-key": uuid } },
      body: { type: "object", additionalProperties: false, required: ["name", "pdfBase64"],
        properties: { name, pdfBase64: { type: "string", minLength: 8, maxLength: maxPdfBase64Length } } },
    },
  }, async (request, reply) => {
    const context = await requestActor(request, reply);
    if (!context) return;
    const actor = await repository.requireActiveMembership(context.userId, request.params.organizationId);
    if (!actor) return missing(reply, request);
    const title = cleanName(request.body.name);
    if (!title) return fail(reply, request, 400, "INVALID_NAME", "Enter a name for the PDF.");
    const bytes = decodePdf(request.body.pdfBase64);
    if (!bytes) return fail(reply, request, 400, "INVALID_PDF", "Choose a valid PDF file up to 5 MB.");
    const content: StoredContent = await storage.writePdf(bytes);
    // If commit acknowledgement fails, the new object may already be referenced.
    const result = await store.create(context.userId, request.params.organizationId, actor.membershipId, title,
      content, request.headers["idempotency-key"] as string);
    if (result.kind !== "created") await removeObject(content.sourceUri, request);
    if (result.kind === "unavailable") return missing(reply, request);
    if (result.kind === "conflict") return fail(reply, request, 409, "IDEMPOTENCY_CONFLICT", "This upload request has already been used.");
    return noStore(reply).code(result.kind === "created" ? 201 : 200).send(result.file);
  });

  app.get<{ Params: PdfParams }>(`${path}/:pdfId`, { schema: { params: pdfParams } }, async (request, reply) => {
    const actor = await requestActor(request, reply);
    if (!actor) return;
    const file = await store.read(actor.userId, request.params.organizationId, request.params.pdfId, async (summary, uri, hash) => ({
      ...summary, pdfBase64: (await storage.readPdf(uri, hash)).toString("base64"),
    }));
    return file ? noStore(reply).send(file) : missing(reply, request);
  });

  app.patch<{ Params: PdfParams; Body: Name }>(`${path}/:pdfId`, {
    schema: { params: pdfParams, body: { type: "object", additionalProperties: false, required: ["name"], properties: { name } } },
  }, async (request, reply) => {
    const actor = await requestActor(request, reply);
    if (!actor) return;
    const title = cleanName(request.body.name);
    if (!title) return fail(reply, request, 400, "INVALID_NAME", "Enter a name for the PDF.");
    const file = await store.rename(actor.userId, request.params.organizationId, request.params.pdfId, title);
    return file ? noStore(reply).send(file) : missing(reply, request);
  });

  app.post<{ Params: PdfParams }>(`${path}/:pdfId/delete`, { schema: { params: pdfParams } }, async (request, reply) => {
    const actor = await requestActor(request, reply);
    if (!actor) return;
    const result = await store.remove(actor.userId, request.params.organizationId, request.params.pdfId, request.id);
    if (!result) return missing(reply, request);
    const erased = await erasePurgedContent(storage, [{ draftId: request.params.pdfId, sourceUris: result.sourceUris }], request.log);
    if (!erased.length) return fail(reply, request, 503, "PDF_REMOVAL_PENDING", "Access ended. Try again to finish removing the PDF.");
    await repository.privateOrganization.markContentPurged(actor.userId, request.params.organizationId, erased);
    return noStore(reply).send({ deleted: true });
  });
}
