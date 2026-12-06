import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { NOTE_ORGANIZATION_LIMITS, NOTE_ORGANIZATION_GUIDED_LIMIT, NOTE_ORGANIZATION_SOURCE_PATTERN, noteOrganizationWithinBudget,
  parseNoteOrganizationResult, type NoteOrganizationRequest, REWRITE_INSTRUCTION_LIMIT, REWRITE_TEXT_LIMIT,
  isInlineRewriteText, NOTE_REWRITE_LIMITS, NOTE_REWRITE_SEGMENT_PATTERN, noteRewriteWithinBudget,
  parseNoteRewriteResult, type NoteRewriteInput } from "@arden/domain";
import { ArdenAiAnswerError, watchRequestDisconnect, type AskArdenClient } from "../answers/ai-client.js";
import type { ArdenDataRepository } from "../db/repository.js";
import { ReaderAdmission } from "../reader-ai/admission.js";
import { ReaderSummaryError } from "../reader-ai/summary-contracts.js";

type Action = "IMPROVE" | "REFORMAT" | "EXPLAIN";
type Scope = "SELECTION" | "PAGE";
type Body = { requestId: string; action: Action; scope: Scope; text: string }
  | { requestId: string; action: "REWRITE"; scope: "SELECTION"; text: string; instruction: string };
type Result = { contractVersion: 1; requestId: string; action: Body["action"];
  status: "CHANGED" | "UNCHANGED" | "EXPLAINED"; text: string; sourceQuote: string };

const protectedContent = /```[\s\S]*?```|`[^`\n]+`|!?\[[^\]]*\]\([^\n)]*\)|https?:\/\/[^\s)]+/g;
const protectedSegments = (text: string) => text.match(protectedContent) ?? [];
const reformatSource = (text: string) => text.split(/\r\n|\n|\r/).filter(line => line.trim())
  .map(line => line.replace(/^#{1,3} +/, "").trim()).join(" ").replace(/\s+/g, " ").trim();

function validResult(value: unknown, input: Body): value is Result {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const result = value as Record<string, unknown>;
  return Object.keys(result).sort().join() === "action,contractVersion,requestId,sourceQuote,status,text"
    && result.contractVersion === 1 && result.requestId === input.requestId && result.action === input.action
    && typeof result.status === "string" && ["CHANGED", "UNCHANGED", "EXPLAINED"].includes(result.status)
    && (input.action === "EXPLAIN") === (result.status === "EXPLAINED")
    && typeof result.text === "string" && Boolean(result.text.trim()) && result.text.length <= 24_000
    && typeof result.sourceQuote === "string" && result.sourceQuote.length <= 300
    && (input.action !== "EXPLAIN" || result.text.length <= 1_200)
    && (result.status !== "UNCHANGED" || result.text.length <= 240)
    && (input.action !== "EXPLAIN" || input.scope !== "PAGE"
      || (Boolean(result.sourceQuote) && input.text.includes(result.sourceQuote as string)))
    && ((input.action === "EXPLAIN" && input.scope === "PAGE") || result.sourceQuote === "")
    && (result.status !== "CHANGED" || (result.text !== input.text
      && (input.action !== "REWRITE" || isInlineRewriteText(result.text as string))
      && JSON.stringify(protectedSegments(result.text as string)) === JSON.stringify(protectedSegments(input.text))
      && (input.action !== "REFORMAT" || reformatSource(result.text as string) === reformatSource(input.text))));
}

export function registerWritingRoutes(app: FastifyInstance,
  repository: Pick<ArdenDataRepository, "requireActiveMembership">, ai: Pick<AskArdenClient, "writing"> | null,
  actor: (request: FastifyRequest, reply: FastifyReply) => Promise<{ userId: string } | null>,
  uuidPattern: string, enabledOrganizations: ReadonlySet<string>) {
  const admission = new ReaderAdmission(Date.now, 10_000);
  const uuid = { type: "string", pattern: uuidPattern };
  app.post<{ Params: { organizationId: string }; Body: Body | NoteOrganizationRequest | NoteRewriteInput }>("/api/v1/organizations/:organizationId/ai/writing-actions", {
    bodyLimit: 512 * 1024,
    onRequest: async (_request, reply) => { reply.header("Cache-Control", "no-store"); },
    schema: {
      params: { type: "object", required: ["organizationId"], additionalProperties: false, properties: { organizationId: uuid } },
      querystring: { type: "object", additionalProperties: false, properties: {} },
      body: { type: "object", oneOf: [
        { type: "object", additionalProperties: false, required: ["requestId", "action", "scope", "text"], properties: {
          requestId: uuid, action: { type: "string", enum: ["IMPROVE", "REFORMAT", "EXPLAIN"] },
          scope: { type: "string", enum: ["SELECTION", "PAGE"] },
          text: { type: "string", minLength: 1, maxLength: 12_000, pattern: "\\S" },
        } },
        { type: "object", additionalProperties: false, required: ["requestId", "action", "scope", "text", "instruction"], properties: {
          requestId: uuid, action: { type: "string", const: "REWRITE" }, scope: { type: "string", const: "SELECTION" },
          text: { type: "string", minLength: 1, maxLength: REWRITE_TEXT_LIMIT, pattern: "\\S" },
          instruction: { type: "string", minLength: 1, maxLength: REWRITE_INSTRUCTION_LIMIT, pattern: "\\S" },
        } },
        { type: "object", additionalProperties: false, required: ["requestId", "action", "sources"], properties: {
          requestId: uuid, action: { type: "string", const: "ORGANIZE" },
          goal: { type: "string", enum: ["TOPICS", "STEPS", "TEMPLATE"] },
          title: { type: "string", maxLength: 200 },
          templateHeadings: { type: "array", minItems: 1, maxItems: 12, uniqueItems: true,
            items: { type: "string", minLength: 1, maxLength: NOTE_ORGANIZATION_LIMITS.heading, pattern: "\\S" } },
          sources: { type: "array", minItems: 1, maxItems: NOTE_ORGANIZATION_LIMITS.sources,
            items: { type: "object", additionalProperties: false, required: ["id", "text"], properties: {
              id: { type: "string", pattern: NOTE_ORGANIZATION_SOURCE_PATTERN },
              text: { type: "string", maxLength: NOTE_ORGANIZATION_GUIDED_LIMIT },
            } } },
        } },
        { type: "object", additionalProperties: false, required: ["requestId", "action", "scope", "instruction", "segments"], properties: {
          requestId: uuid, action: { type: "string", const: "REWRITE_NOTE" }, scope: { type: "string", enum: ["SELECTION", "PAGE"] },
          instruction: { type: "string", minLength: 1, maxLength: REWRITE_INSTRUCTION_LIMIT, pattern: "\\S" },
          title: { type: "string", maxLength: 200 }, context: { type: "string", maxLength: NOTE_REWRITE_LIMITS.context },
          segments: { type: "array", minItems: 1, maxItems: NOTE_REWRITE_LIMITS.segments,
            items: { type: "object", additionalProperties: false, required: ["id", "text", "editable"], properties: {
              id: { type: "string", pattern: NOTE_REWRITE_SEGMENT_PATTERN },
              text: { type: "string", minLength: 1, maxLength: NOTE_REWRITE_LIMITS.segment }, editable: { type: "boolean" },
            } } },
        } },
      ] },
    },
  }, async (request, reply) => {
    const context = await actor(request, reply);
    if (!context) return;
    const { organizationId } = request.params;
    const fail = (status: number, code: string, message: string) =>
      reply.code(status).send({ error: { code, message, requestId: request.id } });
    const transport = request.body.action === "REWRITE_NOTE" || request.body.action === "ORGANIZE" && request.body.goal
      ? watchRequestDisconnect(reply.raw) : undefined;
    try {
      if (!await repository.requireActiveMembership(context.userId, organizationId)) {
        return fail(404, "RESOURCE_NOT_AVAILABLE", "This organization is unavailable.");
      }
      // Client supplied text may come from a private note. Require the existing organization opt-in for every
      // writing request because Core cannot safely infer the provenance of arbitrary text from the renderer.
      if (!enabledOrganizations.has(organizationId)) {
        return fail(503, "WRITING_AI_DISABLED", "AI writing is not enabled for this organization.");
      }
      if (!ai?.writing) return fail(503, "WRITING_UNAVAILABLE", "Writing assistant is unavailable.");
      const input = request.body;
      if (input.action === "REWRITE_NOTE" && !noteRewriteWithinBudget(input.segments)) {
        return fail(422, "WRITING_UNSUPPORTED", "Select a smaller passage with editable text.");
      }
      if (input.action === "ORGANIZE" && (!noteOrganizationWithinBudget(input.sources, Boolean(input.goal))
        || (input.goal === "TEMPLATE") !== Boolean(input.templateHeadings))) {
        return fail(422, "WRITING_UNSUPPORTED", "This note cannot be organized within the writing limits.");
      }
      if (input.action === "REWRITE" && (!isInlineRewriteText(input.text) || input.instruction.length > REWRITE_INSTRUCTION_LIMIT)) {
        return fail(422, "WRITING_UNSUPPORTED", "Select a single passage and enter a shorter instruction.");
      }
      const lease = admission.reserve(context.userId, organizationId, "writing");
      try {
        lease.dispatch();
        const payload = { contractVersion: 1, ...input };
        const result = transport ? await ai.writing(payload, transport.signal) : await ai.writing(payload);
        if (transport?.signal.aborted) return reply.hijack();
        if (!await repository.requireActiveMembership(context.userId, organizationId)) {
          return fail(409, "ACCESS_CHANGED", "Your access changed. Try again.");
        }
        if (input.action === "ORGANIZE") {
          const sections = parseNoteOrganizationResult(result, input);
          if (!sections) throw new Error("InvalidWritingResponse");
          return { contractVersion: 1, requestId: input.requestId, action: input.action, sections };
        }
        if (input.action === "REWRITE_NOTE") {
          const changes = parseNoteRewriteResult(result, input);
          const originals = new Map(input.segments.map(segment => [segment.id, JSON.stringify(protectedSegments(segment.text))]));
          if (!changes || changes.some(change => originals.get(change.id) !== JSON.stringify(protectedSegments(change.text)))) {
            throw new Error("InvalidWritingResponse");
          }
          return { contractVersion: 1, requestId: input.requestId, action: input.action, changes };
        }
        if (!validResult(result, input)) throw new Error("InvalidWritingResponse");
        return result;
      } finally { lease.release(); }
    } catch (error) {
      if (transport?.signal.aborted) return reply.hijack();
      if (error instanceof ReaderSummaryError && error.code === "BUSY") {
        reply.header("Retry-After", String(error.retryAfterSeconds ?? 10));
        return fail(429, "WRITING_BUSY", "Please wait before trying again.");
      }
      if (error instanceof ArdenAiAnswerError && error.code === "AI_SERVICE_HTTP_422") {
        return fail(422, "WRITING_UNSUPPORTED", "This text cannot be processed here.");
      }
      request.log.warn({ requestId: request.id, errorType: error instanceof Error ? error.name : "Unknown" }, "Writing action failed");
      return fail(503, "WRITING_UNAVAILABLE", "Writing assistant is unavailable.");
    } finally { transport?.dispose(); }
  });
}
