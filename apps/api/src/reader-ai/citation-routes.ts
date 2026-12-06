import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { watchRequestDisconnect, type AskArdenClient } from "../answers/ai-client.js";
import type { ArdenDataRepository } from "../db/repository.js";
import { buildIndexGenerationRequest } from "../indexing/contracts.js";
import type { PrivateContentStorage } from "../private-notes/content-storage.js";
import { ReaderSourceError } from "./contracts.js";
import { ReaderSourcePreparation } from "./source-preparation.js";

type Quote = { excerpt: string; startOffset: number; endOffset: number };
export type ReaderCitationRequest = Quote & {
  requestId: string;
  publishedVersionId: string;
  snapshot: ReturnType<typeof buildIndexGenerationRequest>;
  compilerVersion: string;
  markdownContentHash: string;
};

function readAnchors(value: unknown, request: ReaderCitationRequest) {
  if (!value || typeof value !== "object") throw new ReaderSourceError("INVALID_SOURCE");
  const response = value as Record<string, unknown>;
  if (response.requestId !== request.requestId || response.organizationId !== request.snapshot.organizationId
    || response.publishedVersionId !== request.publishedVersionId || response.snapshotContentHash !== request.snapshot.snapshotContentHash
    || response.markdownContentHash !== request.markdownContentHash || !Array.isArray(response.anchors)
    || response.anchors.length > request.endOffset - request.startOffset) throw new ReaderSourceError("INVALID_SOURCE");
  const seen = new Set<string>();
  let remaining = request.endOffset - request.startOffset;
  return response.anchors.map((value: unknown) => {
    if (!value || typeof value !== "object") throw new ReaderSourceError("INVALID_SOURCE");
    const { blockId, startOffset, endOffset, text } = value as Partial<Quote> & { blockId?: string; text?: string };
    if (typeof blockId !== "string" || !blockId || blockId.length > 128 || seen.has(blockId)
      || typeof startOffset !== "number" || !Number.isSafeInteger(startOffset) || startOffset < 0
      || typeof endOffset !== "number" || !Number.isSafeInteger(endOffset) || endOffset <= startOffset
      || typeof text !== "string" || !text.trim() || Array.from(text).length !== endOffset - startOffset) {
      throw new ReaderSourceError("INVALID_SOURCE");
    }
    remaining -= endOffset - startOffset;
    if (remaining < 0) throw new ReaderSourceError("INVALID_SOURCE");
    seen.add(blockId);
    return { blockId, startOffset, endOffset, text };
  });
}

export function registerReaderCitationRoutes(app: FastifyInstance,
  repository: Pick<ArdenDataRepository, "getTargetReaderActor" | "getPublishedKnowledge" | "readerSources">,
  storage: Pick<PrivateContentStorage, "read" | "readPdf">, ai: Pick<AskArdenClient, "resolveReaderCitation"> | null,
  actor: (request: FastifyRequest, reply: FastifyReply) => Promise<{ userId: string } | null>, uuidPattern: string) {
  const sources = repository.readerSources ? new ReaderSourcePreparation(repository, repository.readerSources, storage, null) : null;
  app.post<{ Params: { organizationId: string; publishedVersionId: string }; Body: Quote }>(
    "/api/v1/organizations/:organizationId/knowledge/published/:publishedVersionId/citation-anchors", {
      onRequest: async (_request, reply) => { reply.header("Cache-Control", "no-store"); },
      schema: {
        params: { type: "object", additionalProperties: false, required: ["organizationId", "publishedVersionId"],
          properties: { organizationId: { type: "string", pattern: uuidPattern }, publishedVersionId: { type: "string", pattern: uuidPattern } } },
        body: { type: "object", additionalProperties: false, required: ["excerpt", "startOffset", "endOffset"],
          properties: { excerpt: { type: "string", minLength: 1, maxLength: 1200 }, startOffset: { type: "integer", minimum: 0 },
            endOffset: { type: "integer", minimum: 1 } } },
      },
    }, async (request, reply) => {
      const context = await actor(request, reply);
      if (!context) return;
      const { organizationId, publishedVersionId } = request.params;
      const transport = watchRequestDisconnect(reply.raw);
      try {
        if (!sources) throw new ReaderSourceError("SOURCE_UNAVAILABLE");
        const source = structuredClone((await sources.resolve(context.userId, organizationId, publishedVersionId)).record);
        const { startOffset, endOffset, excerpt } = request.body;
        if (source.source.mimeType !== "text/plain" || !Number.isSafeInteger(startOffset) || !Number.isSafeInteger(endOffset)
          || endOffset - startOffset !== Array.from(excerpt).length) return { anchors: [] };
        if (!ai?.resolveReaderCitation) throw new ReaderSourceError("SOURCE_UNAVAILABLE");
        const snapshot = await storage.read(source.source.sourceUri, source.source.snapshotContentHash);
        const revalidate = async () => {
          const current = (await sources.resolve(context.userId, organizationId, publishedVersionId)).record;
          if (JSON.stringify(current) !== JSON.stringify(source)) throw new ReaderSourceError("SOURCE_UNAVAILABLE");
        };
        await revalidate();
        if (transport.signal.aborted) return reply.hijack();
        const body: ReaderCitationRequest = {
          requestId: randomUUID(), publishedVersionId, excerpt, startOffset, endOffset,
          snapshot: buildIndexGenerationRequest(source.source, snapshot), compilerVersion: source.manifest.compilerVersion,
          markdownContentHash: source.manifest.markdownContentHash,
        };
        const anchors = readAnchors(await ai.resolveReaderCitation(body, transport.signal), body);
        await revalidate();
        if (transport.signal.aborted) return reply.hijack();
        return { anchors };
      } catch (error) {
        if (transport.signal.aborted) return reply.hijack();
        const missing = error instanceof ReaderSourceError && error.code === "NOT_FOUND";
        if (!missing) request.log.warn({ errorType: error instanceof Error ? error.name : "Unknown" }, "Citation anchor resolution failed");
        return reply.code(missing ? 404 : 503).send({ error: {
          code: missing ? "RESOURCE_NOT_AVAILABLE" : "CITATION_ANCHOR_UNAVAILABLE",
          message: missing ? "This document is unavailable." : "Couldn’t highlight the exact passage.", requestId: request.id,
        } });
      } finally { transport.dispose(); }
    });
}
