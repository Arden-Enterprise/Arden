import { readFileSync } from "node:fs";
import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import type { PublishedKnowledge } from "../db/repository.js";
import { registerReaderCitationRoutes, type ReaderCitationRequest } from "./citation-routes.js";
import type { IndexGenerationManifest } from "../indexing/contracts.js";
import type { ReaderSourceRequest } from "./contracts.js";
import type { ReaderSourceRecord } from "./source-store.js";

const golden = JSON.parse(readFileSync(new URL("./fixtures/reader-source-v1.json", import.meta.url), "utf8")) as {
  request: ReaderSourceRequest; manifest: IndexGenerationManifest;
};
const { snapshot, publishedVersionId } = golden.request;
const organizationId = snapshot.organizationId;
const userId = "10000000-0000-4000-8000-000000000001";
const departmentId = "10000000-0000-4000-8000-000000000002";
const documentId = "10000000-0000-4000-8000-000000000003";
const uri = "arden-private-object://source";
const route = `/api/v1/organizations/${organizationId}/knowledge/published/${publishedVersionId}/citation-anchors`;

describe("published Note citation anchors", () => {
  it.each(["authorized", "other department", "revoked during resolution", "wrong response version"] as const)("%s", async mode => {
    const app = Fastify();
    let departmentIds = mode === "other department" ? [] : [departmentId];
    const record: ReaderSourceRecord = { publishedVersionId, documentId,
      source: { ...snapshot, sourceUri: uri, mimeType: "text/plain" }, manifest: golden.manifest };
    const publication: PublishedKnowledge = { id: publishedVersionId, draftId: documentId,
      title: "Note", classification: "INTERNAL", responsibleDepartmentId: departmentId, responsibleDepartmentName: "Engineer",
      targetReaders: { mode: "DEPARTMENT", departmentId, memberIds: [] }, sourceUri: uri,
      contentHash: snapshot.snapshotContentHash, publishedAt: new Date(), validFrom: new Date(), validUntil: null };
    const read = vi.fn(async () => snapshot.snapshotContent!);
    const resolve = vi.fn(async (request: ReaderCitationRequest) => {
      if (mode === "revoked during resolution") departmentIds = [];
      return { requestId: request.requestId, organizationId,
        publishedVersionId: mode === "wrong response version" ? documentId : publishedVersionId,
        snapshotContentHash: snapshot.snapshotContentHash, markdownContentHash: golden.manifest.markdownContentHash,
        anchors: [{ blockId: "lesson", startOffset: 0, endOffset: 4, text: "Note" }] };
    });
    registerReaderCitationRoutes(app, {
      getTargetReaderActor: async () => ({ membershipId: userId, status: "ACTIVE", organizationId, departmentIds }),
      getPublishedKnowledge: async () => publication,
      readerSources: { resolve: async () => record },
    }, { read, readPdf: async () => Buffer.alloc(0) }, { resolveReaderCitation: resolve }, async () => ({ userId }), "^[0-9a-f-]+$");
    try {
      const response = await app.inject({ method: "POST", url: route, payload: { excerpt: "Note", startOffset: 0, endOffset: 4 } });
      if (mode === "authorized") {
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ anchors: [{ blockId: "lesson", startOffset: 0, endOffset: 4, text: "Note" }] });
      } else {
        expect(response.statusCode).toBe(mode === "wrong response version" ? 503 : 404);
        expect(response.json()).not.toHaveProperty("anchors");
      }
      expect(read).toHaveBeenCalledTimes(mode === "other department" ? 0 : 1);
      expect(resolve).toHaveBeenCalledTimes(mode === "other department" ? 0 : 1);
    } finally { await app.close(); }
  });
});
