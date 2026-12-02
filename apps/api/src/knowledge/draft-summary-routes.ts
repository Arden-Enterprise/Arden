import { randomUUID } from "node:crypto";
import { MAX_DOCUMENT_SUMMARY_LENGTH } from "@arden/domain";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ArdenAiAnswerError, type AskArdenClient } from "../answers/ai-client.js";
import {
  incompleteUsageMarker,
  keysWithoutUsageEnvelope,
  readUsageEnvelope,
  recordUsageBestEffort,
} from "../answers/usage-contracts.js";
import type { ArdenDataRepository } from "../db/repository.js";
import { visibleVersionText } from "../maintenance/version-text.js";
import type { PrivateContentStorage } from "../private-notes/content-storage.js";
import { ReaderAdmission } from "../reader-ai/admission.js";
import { ReaderSummaryError } from "../reader-ai/summary-contracts.js";
import { extractPdfComparisonText } from "./pdf-text.js";

const maxDraftSummaryInputChars = 20_000;
const maxDraftTitleChars = 200;
type Params = { organizationId: string; draftId: string };

function capCodePoints(value: string, max: number): string {
  const chars = [...value];
  return chars.length <= max ? value : chars.slice(0, max).join("");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseDraftSummaryResponse(
  value: unknown,
  expectedRequestId: string,
): { summary: string; row: Record<string, unknown> } | null {
  if (!isRecord(value)) return null;
  if (keysWithoutUsageEnvelope(value).sort().join() !== "contractVersion,requestId,summary") {
    return null;
  }
  if (value.contractVersion !== 1 || value.requestId !== expectedRequestId || typeof value.summary !== "string") {
    return null;
  }
  const summary = value.summary.trim();
  if (!summary || [...summary].length > MAX_DOCUMENT_SUMMARY_LENGTH) return null;
  return { summary, row: value };
}

/**
 * Authoring-time AI Document summary generator (ADR 0046).
 * Enforces Flow 2 draft edit authorization, single-editor lock, per-org AI opt-in,
 * bounded text/PDF extraction, and `DRAFT_SUMMARY` usage telemetry without persisting
 * the generated text automatically — the author reviews, edits, and submits via Flow 2.
 */
export function registerDraftSummaryRoutes(
  app: FastifyInstance,
  repository: Pick<ArdenDataRepository, "getKnowledgeDraft" | "recordAiUsageEvents">,
  storage: Pick<PrivateContentStorage, "read" | "readPdf">,
  ai: Pick<AskArdenClient, "summarizeDraft"> | null,
  actor: (request: FastifyRequest, reply: FastifyReply) => Promise<{ userId: string } | null>,
  uuidPattern: string,
  enabledOrganizations: ReadonlySet<string>,
) {
  const admission = new ReaderAdmission(Date.now, 10_000);
  const uuid = { type: "string", pattern: uuidPattern };

  app.post<{ Params: Params; Body: Record<string, never> }>(
    "/api/v1/organizations/:organizationId/knowledge/drafts/:draftId/summary-draft",
    {
      onRequest: async (_request, reply) => {
        reply.header("Cache-Control", "no-store");
      },
      preValidation: async (request) => {
        if (request.body === undefined) request.body = {};
      },
      schema: {
        params: {
          type: "object",
          additionalProperties: false,
          required: ["organizationId", "draftId"],
          properties: { organizationId: uuid, draftId: uuid },
        },
        querystring: { type: "object", additionalProperties: false, properties: {} },
        body: { type: "object", additionalProperties: false, properties: {} },
      },
    },
    async (request, reply) => {
      const started = performance.now();
      const context = await actor(request, reply);
      if (!context) return;
      const { organizationId, draftId } = request.params;
      const fail = (status: number, code: string, message: string) =>
        reply.code(status).send({ error: { code, message, requestId: request.id } });
      const loadEditableDraft = async () => {
        const draft = await repository.getKnowledgeDraft(context.userId, organizationId, draftId);
        if (!draft) return { kind: "not-found" as const };
        if (!draft.hasPublishedVersion && draft.isOriginalAuthor === false) return { kind: "not-found" as const };
        if (draft.hasPendingSubmission) return { kind: "pending-review" as const };
        if (draft.activeEditor && !draft.activeEditor.isSelf) {
          return { kind: "locked" as const, activeEditor: draft.activeEditor };
        }
        return { kind: "editable" as const, draft };
      };

      try {
        const initial = await loadEditableDraft();
        if (initial.kind === "not-found") {
          return fail(404, "RESOURCE_NOT_AVAILABLE", "This draft is unavailable.");
        }
        if (initial.kind === "pending-review") {
          return fail(409, "DRAFT_PENDING_REVIEW", "Withdraw the pending submission before generating a summary.");
        }
        if (initial.kind === "locked") {
          return fail(
            409,
            "DRAFT_LOCKED",
            `Currently being edited by ${initial.activeEditor.displayName ?? "a teammate"}.`,
          );
        }
        if (!ai?.summarizeDraft || !enabledOrganizations.has(organizationId)) {
          return fail(
            503,
            "DRAFT_SUMMARY_AI_DISABLED",
            "AI summary is not enabled for this organization. You can still type a summary manually.",
          );
        }

        const { draft } = initial;
        const lease = admission.reserve(context.userId, organizationId, "draft-summary");
        const recordDraftUsage = async (operationId: string, envelope: Record<string, unknown> | null) => {
          const usageEvents = envelope
            ? readUsageEnvelope(envelope, {
              scopeId: operationId,
              allowed: ["DRAFT_SUMMARY"],
              fallback: "DRAFT_SUMMARY",
              providerCallRequired: true,
            })
            : [incompleteUsageMarker(operationId, "DRAFT_SUMMARY")];
          await recordUsageBestEffort(
            () => repository.recordAiUsageEvents(context.userId, organizationId, operationId, usageEvents),
            (usageError) => request.log.warn(
              { operationId, errorType: usageError instanceof Error ? usageError.name : "Unknown" },
              "Draft summary AI telemetry write failed",
            ),
          );
        };
        try {
          let boundedText: string;
          if (draft.mimeType === "application/pdf") {
            const pdfBytes = await storage.readPdf(draft.sourceUri, draft.contentHash);
            const extracted = await extractPdfComparisonText(pdfBytes);
            if (!("text" in extracted)) {
              return fail(
                422,
                extracted.reason,
                extracted.reason === "TOO_LARGE"
                  ? "This PDF is too large for AI summary. You can enter a summary manually."
                  : "This PDF has no extractable text for AI summary. You can enter a summary manually.",
              );
            }
            boundedText = capCodePoints(extracted.text.trim(), maxDraftSummaryInputChars);
          } else if (draft.mimeType === "text/plain") {
            const rawBody = await storage.read(draft.sourceUri, draft.contentHash);
            const visible = visibleVersionText(rawBody, draft.mimeType);
            if (!visible || !visible.trim()) {
              return fail(
                422,
                "NO_TEXT",
                "Add document text before generating a summary, or enter one manually.",
              );
            }
            boundedText = capCodePoints(visible.trim(), maxDraftSummaryInputChars);
          } else {
            return fail(
              422,
              "NO_TEXT",
              "AI summary cannot extract text from this document. You can enter a summary manually.",
            );
          }

          if (!boundedText) {
            return fail(
              422,
              "NO_TEXT",
              "Add document text before generating a summary, or enter one manually.",
            );
          }

          const beforeDispatch = await loadEditableDraft();
          if (beforeDispatch.kind !== "editable" || beforeDispatch.draft.contentHash !== draft.contentHash) {
            return beforeDispatch.kind === "locked"
              ? fail(409, "DRAFT_LOCKED", `Currently being edited by ${beforeDispatch.activeEditor.displayName ?? "a teammate"}.`)
              : beforeDispatch.kind === "pending-review"
                ? fail(409, "DRAFT_PENDING_REVIEW", "Withdraw the pending submission before generating a summary.")
                : fail(404, "RESOURCE_NOT_AVAILABLE", "This draft is unavailable.");
          }

          const requestId = randomUUID();
          const title = capCodePoints(draft.title.trim(), maxDraftTitleChars) || "Untitled document";
          lease.dispatch();
          const dispatched = performance.now();
          let rawResult: unknown;
          try {
            rawResult = await ai.summarizeDraft({
              contractVersion: 1,
              requestId,
              title,
              documentType: draft.management?.type ?? null,
              text: boundedText,
            });
          } catch (dispatchError) {
            if (!(dispatchError instanceof ArdenAiAnswerError && dispatchError.code === "AI_SERVICE_HTTP_422")) {
              const envelope = dispatchError instanceof ArdenAiAnswerError && dispatchError.usageEnvelope
                ? dispatchError.usageEnvelope
                : null;
              await recordDraftUsage(requestId, envelope);
            }
            throw dispatchError;
          }
          const completed = performance.now();

          // Always record provider usage after dispatch, even if the draft changed concurrently
          // or the provider response fails downstream contract validation.
          await recordDraftUsage(requestId, isRecord(rawResult) ? rawResult : null);

          const afterDispatch = await loadEditableDraft();
          if (afterDispatch.kind !== "editable") {
            return afterDispatch.kind === "locked"
              ? fail(409, "DRAFT_LOCKED", `Currently being edited by ${afterDispatch.activeEditor.displayName ?? "a teammate"}.`)
              : afterDispatch.kind === "pending-review"
                ? fail(409, "DRAFT_PENDING_REVIEW", "Withdraw the pending submission before generating a summary.")
                : fail(404, "RESOURCE_NOT_AVAILABLE", "This draft is unavailable.");
          }
          if (afterDispatch.draft.contentHash !== draft.contentHash
            || afterDispatch.draft.title.trim() !== draft.title.trim()
            || (afterDispatch.draft.management?.type ?? null) !== (draft.management?.type ?? null)) {
            return fail(
              409,
              "DRAFT_CHANGED",
              "This draft changed while the summary was generating. Try again.",
            );
          }

          const parsed = parseDraftSummaryResponse(rawResult, requestId);
          if (!parsed) {
            return fail(
              502,
              "DRAFT_SUMMARY_INVALID_RESULT",
              "Arden could not verify the AI summary. Try again or type one manually.",
            );
          }

          request.log.info(
            {
              requestId: request.id,
              operationId: requestId,
              preparationMs: Math.round(dispatched - started),
              serviceMs: Math.round(completed - dispatched),
              durationMs: Math.round(performance.now() - started),
            },
            "Draft AI summary generated",
          );
          return { summary: parsed.summary };
        } finally {
          lease.release();
        }
      } catch (error) {
        if (error instanceof ReaderSummaryError && error.code === "BUSY") {
          reply.header("Retry-After", String(error.retryAfterSeconds ?? 10));
          return fail(429, "DRAFT_SUMMARY_BUSY", "Please wait a moment before generating another summary.");
        }
        if (error instanceof ArdenAiAnswerError && error.code === "AI_SERVICE_HTTP_422") {
          return fail(
            422,
            "NO_TEXT",
            "AI summary needs extractable text within its size limit. You can enter a summary manually.",
          );
        }
        request.log.warn(
          { requestId: request.id, errorType: error instanceof Error ? error.name : "Unknown" },
          "Draft AI summary failed",
        );
        return fail(
          503,
          "DRAFT_SUMMARY_UNAVAILABLE",
          "AI summary is temporarily unavailable. You can still type a summary manually.",
        );
      }
    },
  );
}
