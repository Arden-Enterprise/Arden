import { createHmac, timingSafeEqual } from "node:crypto";
import type { GuidedFormTarget, GuidedFormValues } from "@arden/domain";

const confirmationLifetimeMs = 10 * 60_000;

type ProofContext = {
  userId: string;
  organizationId: string;
  target: GuidedFormTarget;
  contentHash: string;
  layoutHash: string;
  values: GuidedFormValues;
};

function signature(secret: Uint8Array, scope: ProofContext, expires: number): string {
  const target = scope.target;
  const orderedValues = Object.entries(scope.values).sort(([a], [b]) => a.localeCompare(b));
  return createHmac("sha256", secret).update(JSON.stringify([
    "arden-guided-form-confirmation-v2", expires, scope.userId, scope.organizationId,
    target.conversationId, target.sourceRequestId, target.documentId, target.publishedVersionId, scope.contentHash, scope.layoutHash, orderedValues,
  ])).digest("hex");
}

export function issueFormConfirmation(secret: Uint8Array, scope: ProofContext, now = Date.now()): string {
  const expires = now + confirmationLifetimeMs;
  return `${expires}.${signature(secret, scope, expires)}`;
}

export function validFormConfirmation(secret: Uint8Array, scope: ProofContext, token: string, now = Date.now()): boolean {
  const parts = /^(\d{13})\.([0-9a-f]{64})$/.exec(token);
  if (!parts) return false;
  const expires = Number(parts[1]);
  return expires > now && expires <= now + confirmationLifetimeMs
    && timingSafeEqual(Buffer.from(parts[2]!, "hex"), Buffer.from(signature(secret, scope, expires), "hex"));
}
