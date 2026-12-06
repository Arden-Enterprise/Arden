import { createHash } from "node:crypto";
import {
  guidedFormFieldId, guidedFormValueCount, guidedFormValueLength,
  type GuidedFormTarget, type GuidedFormValues,
} from "@arden/domain";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ArdenDataRepository } from "../db/repository.js";
import type { PrivateContentStorage } from "../private-notes/content-storage.js";
import { canRead } from "../target-readers/policy.js";
import { issueFormConfirmation, validFormConfirmation } from "./form-confirmation.js";
import { FormLayoutError, generateFormPdf } from "./form-pdf.js";
import { normalizeFormValues, prefillForm } from "./form-templates.js";
import type { GovernedAnswering } from "./governed-answering.js";

type FormBody = GuidedFormTarget & { values?: GuidedFormValues; confirmation?: string };
type Actor = (request: FastifyRequest, reply: FastifyReply) => Promise<{ userId: string } | null>;

export function registerGuidedFormRoutes(
  app: FastifyInstance, engine: Pick<GovernedAnswering, "resolveGuidedFormResult" | "publishedVersionsAvailable">,
  repository: Pick<ArdenDataRepository, "getTargetReaderActor" | "getPublishedKnowledge">,
  storage: Pick<PrivateContentStorage, "readPdf">, actor: Actor, uuidPattern: string, secret: Uint8Array,
): void {
  const targetKeys = ["conversationId", "sourceRequestId", "documentId", "publishedVersionId"] as const;
  const id = { type: "string", pattern: uuidPattern };
  const fail = (reply: FastifyReply, status: number, code: string, message: string, requestId: string) =>
    reply.code(status).send({ error: { code, message, requestId } });

  for (const step of ["prepare", "review", "generate"] as const) {
    app.post<{ Params: { organizationId: string }; Body: FormBody }>(
      `/api/v1/organizations/:organizationId/ai/forms/${step}`, {
        bodyLimit: 16 * 1024,
        schema: {
          params: { type: "object", required: ["organizationId"], properties: { organizationId: id } },
          body: {
            type: "object", additionalProperties: false,
            required: [...targetKeys, ...(step !== "prepare" ? ["values"] : []), ...(step === "generate" ? ["confirmation"] : [])],
            properties: {
              ...Object.fromEntries(targetKeys.map((key) => [key, id])),
              ...(step !== "prepare" ? { values: {
                type: "object", maxProperties: guidedFormValueCount, propertyNames: { pattern: guidedFormFieldId },
                additionalProperties: { type: "string", maxLength: guidedFormValueLength },
              } } : {}),
              ...(step === "generate" ? { confirmation: { type: "string", pattern: "^[0-9]{13}\\.[0-9a-f]{64}$" } } : {}),
            },
          },
        },
      }, async (request, reply) => {
        const context = await actor(request, reply);
        if (!context) return;
        reply.header("Cache-Control", "no-store");
        const { organizationId } = request.params;
        const { userId } = context;
        const target = request.body;
        const unavailable = () => fail(reply, 404, "FORM_UNAVAILABLE",
          "This form version is unavailable. Find the current form in Ask Arden.", request.id);
        const getPublication = async () => {
          const member = await repository.getTargetReaderActor(userId, organizationId);
          if (!member) return null;
          const publication = await repository.getPublishedKnowledge(userId, organizationId, target.publishedVersionId);
          if (!publication || publication.id !== target.publishedVersionId || publication.draftId !== target.documentId
            || publication.earlier || publication.expired || publication.management?.type !== "Reference"
            || !publication.sourceUri.endsWith(".pdf")
            || !canRead(member, { organizationId, readers: publication.targetReaders })) return null;
          return publication;
        };
        try {
          const bound = await engine.resolveGuidedFormResult(userId, organizationId, target);
          if (!bound) return unavailable();
          const publication = await getPublication();
          if (!publication || publication.contentHash !== bound.contentHash) return unavailable();
          const layout = bound.layout;

          if (step === "prepare") return {
            title: publication.title,
            fields: layout.fields.map(({ id, label, kind, required, maxLength, options, when }) =>
              ({ id, label, kind, required, maxLength, options, when })),
            values: prefillForm(layout, bound.question),
          };

          const { values, invalid } = normalizeFormValues(layout, target.values!);
          if (invalid.length) {
            return fail(reply, 422, "FORM_FIELDS_INVALID", "Check these fields: " + invalid.join(", ") + ".", request.id);
          }
          const proof = { userId, organizationId, target, contentHash: publication.contentHash, layoutHash: createHash("sha256").update(JSON.stringify(layout)).digest("hex"), values };
          if (step === "review") return { values, confirmation: issueFormConfirmation(secret, proof) };
          if (!validFormConfirmation(secret, proof, target.confirmation!)) {
            return fail(reply, 409, "FORM_REVIEW_REQUIRED", "Review your current details again before creating the PDF.", request.id);
          }
          const source = await storage.readPdf(publication.sourceUri, publication.contentHash);
          const latest = await getPublication();
          if (!latest || latest.contentHash !== publication.contentHash || latest.sourceUri !== publication.sourceUri) return unavailable();
          const bytes = await generateFormPdf(layout, source, values);
          const final = await getPublication();
          if (!final || final.contentHash !== publication.contentHash || final.sourceUri !== publication.sourceUri
            || !await engine.publishedVersionsAvailable(userId, organizationId, [target.publishedVersionId])) return unavailable();
          const name = publication.title.replace(/[\\/:*?"<>|\p{Cc}]/gu, "_").trim().slice(0, 100) || "Form";
          return { filename: name + " - filled.pdf", pdfBase64: Buffer.from(bytes).toString("base64") };
        } catch (error) {
          if (error instanceof FormLayoutError) return fail(reply, 422, "FORM_VALUE_LAYOUT", error.message, request.id);
          request.log.warn({ requestId: request.id, errorType: error instanceof Error ? error.name : "Unknown" }, "Guided form unavailable");
          return fail(reply, 503, "FORM_TEMPORARILY_UNAVAILABLE", "This form is temporarily unavailable. Try again.", request.id);
        }
      },
    );
  }
}
