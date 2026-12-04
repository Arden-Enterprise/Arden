import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { MAX_DOCUMENT_SUMMARY_LENGTH, plainTextToSemanticDocument, serializeSemanticDocument } from "@arden/domain";
import { ArdenAiAnswerError } from "../answers/ai-client.js";
import { registerDraftSummaryRoutes } from "./draft-summary-routes.js";
import * as pdfText from "./pdf-text.js";
import { comparisonPdf } from "./pdf-text.test-support.js";
import type { SharedKnowledgeDraft } from "../db/repository.js";

const orgId = "11111111-1111-4111-8111-111111111111";
const draftId = "22222222-2222-4222-8222-222222222222";
const userId = "33333333-3333-4333-8333-333333333333";
const uuidPattern = "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$";
const contentHash = "a".repeat(64);
const fixture = JSON.parse(
  readFileSync(resolve(process.cwd(), "src/knowledge/fixtures/draft-summary-v1.json"), "utf8"),
) as {
  request: { contractVersion: 1; requestId: string; title: string; documentType: string | null; text: string };
  response: { contractVersion: 1; requestId: string; summary: string; usageContractVersion: 1; usageEvents: unknown[] };
};

function makeDraft(overrides: Partial<SharedKnowledgeDraft> = {}): SharedKnowledgeDraft {
  return {
    id: draftId,
    organizationId: orgId,
    sourcePrivateVersionId: null,
    title: "Incident Response Runbook",
    classification: "INTERNAL",
    responsibleDepartmentId: "44444444-4444-4444-8444-444444444444",
    targetScopeType: "ORGANIZATION",
    targetReaders: { mode: "ORGANIZATION", departmentId: null, memberIds: [] },
    management: { type: "Procedure", version: "1.0", expirationDate: null, changeNote: "" },
    hasPublishedVersion: false,
    hasPendingSubmission: false,
    currentVersion: 1,
    versionId: "55555555-5555-4555-8555-555555555555",
    sourceUri: "arden-private-object://draft-1",
    mimeType: "text/plain",
    contentHash,
    createdAt: new Date("2026-12-01T00:00:00Z"),
    updatedAt: new Date("2026-12-01T00:00:00Z"),
    ...overrides,
  };
}

function buildTestServer(options: {
  draft?: SharedKnowledgeDraft | null;
  text?: string;
  pdfBytes?: Buffer;
  enabledOrgs?: ReadonlySet<string>;
  summarizeDraft?: (request: unknown) => Promise<unknown>;
}) {
  const app = Fastify({ ajv: { customOptions: { removeAdditional: false } } });
  const recordAiUsageEvents = vi.fn(async (_u: string, _o: string, _r: string, _events: ReadonlyArray<{ operation: string }>) => true);
  const getKnowledgeDraft = vi.fn(async () => (options.draft === undefined ? makeDraft() : options.draft));
  const read = vi.fn(async () => options.text ?? serializeSemanticDocument(
    plainTextToSemanticDocument(fixture.request.text, () => "b1"),
  ));
  const readPdf = vi.fn(async () => options.pdfBytes ?? Buffer.from("%PDF-1.4\n"));
  const summarizeDraft = vi.fn(
    options.summarizeDraft ?? (async (req: unknown) => {
      const payload = req as { requestId: string };
      return {
        ...fixture.response,
        requestId: payload.requestId,
      };
    }),
  );
  registerDraftSummaryRoutes(
    app,
    { getKnowledgeDraft, recordAiUsageEvents },
    { read, readPdf },
    options.summarizeDraft === undefined ? { summarizeDraft } : { summarizeDraft },
    async () => ({ userId }),
    uuidPattern,
    options.enabledOrgs ?? new Set([orgId]),
  );
  return { app, getKnowledgeDraft, recordAiUsageEvents, summarizeDraft, read, readPdf };
}

describe("POST /knowledge/drafts/:draftId/summary-draft (T-24)", () => {
  const url = `/api/v1/organizations/${orgId}/knowledge/drafts/${draftId}/summary-draft`;

  it("extracts bounded text, calls /v1/draft-summaries, records DRAFT_SUMMARY telemetry, and returns summary", async () => {
    const longText = "Incident guidance. ".repeat(1_500);
    const { app, summarizeDraft, recordAiUsageEvents } = buildTestServer({
      text: serializeSemanticDocument(plainTextToSemanticDocument(longText, () => "b1")),
    });
    const response = await app.inject({ method: "POST", url });
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.json()).toEqual({ summary: fixture.response.summary });

    expect(summarizeDraft).toHaveBeenCalledOnce();
    const sent = summarizeDraft.mock.calls[0]?.[0] as { contractVersion: number; title: string; documentType: string | null; text: string };
    expect(sent.contractVersion).toBe(1);
    expect(sent.title).toBe("Incident Response Runbook");
    expect(sent.documentType).toBe("Procedure");
    expect([...sent.text].length).toBeLessThanOrEqual(20_000);

    expect(recordAiUsageEvents).toHaveBeenCalledOnce();
    const recordedEvents = recordAiUsageEvents.mock.calls[0]?.[3];
    expect(recordedEvents?.[0]?.operation).toBe("DRAFT_SUMMARY");
    await app.close();
  });

  it("enforces draft authorization, pending-review refusal, active-editor lock, and per-org AI opt-in", async () => {
    const missing = buildTestServer({ draft: null });
    expect((await missing.app.inject({ method: "POST", url })).statusCode).toBe(404);
    await missing.app.close();

    const pending = buildTestServer({ draft: makeDraft({ hasPendingSubmission: true }) });
    const pendingRes = await pending.app.inject({ method: "POST", url });
    expect(pendingRes.statusCode).toBe(409);
    expect(pendingRes.json().error.code).toBe("DRAFT_PENDING_REVIEW");
    await pending.app.close();

    const locked = buildTestServer({
      draft: makeDraft({ activeEditor: { displayName: "Carol", updatedAt: "2026-12-01T00:00:00Z", isSelf: false, stale: false } }),
    });
    const lockedRes = await locked.app.inject({ method: "POST", url });
    expect(lockedRes.statusCode).toBe(409);
    expect(lockedRes.json().error.code).toBe("DRAFT_LOCKED");
    await locked.app.close();

    const disabled = buildTestServer({ enabledOrgs: new Set() });
    const disabledRes = await disabled.app.inject({ method: "POST", url });
    expect(disabledRes.statusCode).toBe(503);
    expect(disabledRes.json().error.code).toBe("DRAFT_SUMMARY_AI_DISABLED");
    expect(disabled.summarizeDraft).not.toHaveBeenCalled();
    await disabled.app.close();

    const nonAuthorUnpublished = buildTestServer({
      draft: makeDraft({ hasPublishedVersion: false, isOriginalAuthor: false }),
    });
    const nonAuthorRes = await nonAuthorUnpublished.app.inject({ method: "POST", url });
    expect(nonAuthorRes.statusCode).toBe(404);
    expect(nonAuthorRes.json().error.code).toBe("RESOURCE_NOT_AVAILABLE");
    expect(nonAuthorUnpublished.summarizeDraft).not.toHaveBeenCalled();
    await nonAuthorUnpublished.app.close();
  });

  it("returns safe 422 NO_TEXT / TOO_LARGE fallbacks for empty text, scanned PDFs, and oversized PDFs", async () => {
    const emptyText = buildTestServer({
      text: "   \n  ",
    });
    const emptyRes = await emptyText.app.inject({ method: "POST", url });
    expect(emptyRes.statusCode).toBe(422);
    expect(emptyRes.json().error.code).toBe("NO_TEXT");
    await emptyText.app.close();

    const scannedBytes = comparisonPdf("");
    const scannedPdf = buildTestServer({
      draft: makeDraft({ mimeType: "application/pdf", sourceUri: "arden-private-object://scan.pdf" }),
      pdfBytes: scannedBytes,
    });
    // The parser suite exercises the real worker. This route test verifies the HTTP contract for its result.
    const extract = vi.spyOn(pdfText, "extractPdfComparisonText").mockResolvedValueOnce({ reason: "NO_TEXT" });
    try {
      const scannedRes = await scannedPdf.app.inject({ method: "POST", url });
      expect(scannedRes.statusCode).toBe(422);
      expect(scannedRes.json().error.code).toBe("NO_TEXT");
      expect(extract).toHaveBeenCalledExactlyOnceWith(scannedBytes);
      expect(scannedPdf.summarizeDraft).not.toHaveBeenCalled();
    } finally {
      extract.mockRestore();
      await scannedPdf.app.close();
    }

    const oversizedPdf = buildTestServer({
      draft: makeDraft({ mimeType: "application/pdf", sourceUri: "arden-private-object://huge.pdf" }),
      pdfBytes: Buffer.alloc(5 * 1024 * 1024 + 10),
    });
    const hugeRes = await oversizedPdf.app.inject({ method: "POST", url });
    expect(hugeRes.statusCode).toBe(422);
    expect(hugeRes.json().error.code).toBe("TOO_LARGE");
    await oversizedPdf.app.close();
  });

  it("rejects provider responses exceeding 600 chars or carrying wrong requestId with 502 while preserving telemetry", async () => {
    const tooLong = buildTestServer({
      summarizeDraft: async (req) => ({
        ...fixture.response,
        requestId: (req as { requestId: string }).requestId,
        summary: "x".repeat(MAX_DOCUMENT_SUMMARY_LENGTH + 1),
      }),
    });
    const tooLongRes = await tooLong.app.inject({ method: "POST", url });
    expect(tooLongRes.statusCode).toBe(502);
    expect(tooLongRes.json().error.code).toBe("DRAFT_SUMMARY_INVALID_RESULT");
    expect(tooLong.recordAiUsageEvents).toHaveBeenCalledTimes(1);
    await tooLong.app.close();

    const wrongId = buildTestServer({
      summarizeDraft: async () => ({
        ...fixture.response,
        requestId: "99999999-9999-4999-8999-999999999999",
      }),
    });
    expect((await wrongId.app.inject({ method: "POST", url })).statusCode).toBe(502);
    expect(wrongId.recordAiUsageEvents).toHaveBeenCalledTimes(1);
    await wrongId.app.close();

    const rejected502 = buildTestServer({
      summarizeDraft: async () => {
        throw new ArdenAiAnswerError("AI_SERVICE_HTTP_502", {
          usageContractVersion: 1,
          usageEvents: fixture.response.usageEvents,
        });
      },
    });
    const rejectedRes = await rejected502.app.inject({ method: "POST", url });
    expect(rejectedRes.statusCode).toBe(503);
    expect(rejected502.recordAiUsageEvents).toHaveBeenCalledTimes(1);
    expect(rejected502.recordAiUsageEvents.mock.calls[0]?.[3]).toEqual(fixture.response.usageEvents);
    await rejected502.app.close();

    const crashedAfterDispatch = buildTestServer({
      summarizeDraft: async () => {
        throw new ArdenAiAnswerError("AI_SERVICE_UNAVAILABLE");
      },
    });
    expect((await crashedAfterDispatch.app.inject({ method: "POST", url })).statusCode).toBe(503);
    expect(crashedAfterDispatch.recordAiUsageEvents).toHaveBeenCalledTimes(1);
    expect(crashedAfterDispatch.recordAiUsageEvents.mock.calls[0]?.[3]?.[0]).toMatchObject({
      operation: "DRAFT_SUMMARY",
      usageComplete: false,
    });
    await crashedAfterDispatch.app.close();
  });

  it("rejects with 409 DRAFT_CHANGED when draft content changes during AI generation while still recording usage", async () => {
    let calls = 0;
    const baseDraft = makeDraft();
    const recordAiUsageEvents = vi.fn().mockResolvedValue(true);
    const app = Fastify();
    registerDraftSummaryRoutes(
      app,
      {
        getKnowledgeDraft: vi.fn().mockImplementation(async () => {
          calls += 1;
          return calls >= 3 ? { ...baseDraft, contentHash: "b".repeat(64) } : baseDraft;
        }),
        recordAiUsageEvents,
      },
      {
        read: vi.fn().mockResolvedValue("Incident procedure text."),
        readPdf: vi.fn(),
      },
      {
        summarizeDraft: vi.fn().mockImplementation(async (req: unknown) => ({
          ...fixture.response,
          requestId: (req as { requestId: string }).requestId,
        })),
      },
      async () => ({ userId }),
      uuidPattern,
      new Set([orgId]),
    );
    const res = await app.inject({ method: "POST", url });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("DRAFT_CHANGED");
    expect(recordAiUsageEvents).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it("rejects unexpected request body fields", async () => {
    const { app } = buildTestServer({});
    const res = await app.inject({
      method: "POST",
      url,
      payload: { text: "client injected text" },
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });
});
