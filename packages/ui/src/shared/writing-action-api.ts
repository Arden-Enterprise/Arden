import { parseNoteOrganizationResult, type NoteOrganizationRequest, type NoteOrganizationSection,
  type NoteOrganizationSource, isInlineRewriteText, parseNoteRewriteResult,
  type NoteRewriteInput, type NoteRewriteChange } from "@arden/domain";
import { ApiError, apiRequest } from "./api-client";
import type { Platform } from "./types";

export type WritingAction = "IMPROVE" | "REFORMAT" | "EXPLAIN";
export type WritingResult = { status: "CHANGED" | "UNCHANGED" | "EXPLAINED"; text: string; sourceQuote: string };

export async function runNoteOrganization(platform: Platform, organizationId: string,
  sources: NoteOrganizationSource[], signal: AbortSignal,
  options?: Pick<NoteOrganizationRequest, "goal" | "title" | "templateHeadings">): Promise<NoteOrganizationSection[]> {
  const input: NoteOrganizationRequest = { action: "ORGANIZE", requestId: crypto.randomUUID(), sources, ...options };
  const result = await apiRequest<unknown>(platform, `/api/v1/organizations/${organizationId}/ai/writing-actions`, {
    method: "POST", body: JSON.stringify(input), signal,
  });
  const sections = parseNoteOrganizationResult(result, input);
  if (!sections) throw new ApiError(502, "Writing assistant returned an invalid result.");
  return sections;
}

export async function runWritingAction(platform: Platform, organizationId: string, action: WritingAction, text: string,
  scope: "SELECTION" | "PAGE", signal: AbortSignal): Promise<WritingResult> {
  return requestWriting(platform, organizationId, { action, text, scope }, signal);
}

export function runRewrite(platform: Platform, organizationId: string, text: string, instruction: string,
  signal: AbortSignal): Promise<WritingResult> {
  return requestWriting(platform, organizationId, { action: "REWRITE", text, scope: "SELECTION", instruction }, signal);
}

export async function runNoteRewrite(platform: Platform, organizationId: string,
  input: Omit<NoteRewriteInput, "requestId" | "action">, signal: AbortSignal): Promise<NoteRewriteChange[]> {
  const request = { ...input, requestId: crypto.randomUUID(), action: "REWRITE_NOTE" as const };
  const result = await apiRequest<unknown>(platform, `/api/v1/organizations/${organizationId}/ai/writing-actions`, {
    method: "POST", body: JSON.stringify(request), signal,
  });
  const changes = parseNoteRewriteResult(result, request);
  if (!changes) throw new ApiError(502, "Writing assistant returned an invalid result.");
  return changes;
}

async function requestWriting(platform: Platform, organizationId: string,
  input: { action: WritingAction; text: string; scope: "SELECTION" | "PAGE" }
    | { action: "REWRITE"; text: string; scope: "SELECTION"; instruction: string },
  signal: AbortSignal): Promise<WritingResult> {
  const { action, scope, text } = input;
  const requestId = crypto.randomUUID();
  const response = await apiRequest<unknown>(platform, `/api/v1/organizations/${organizationId}/ai/writing-actions`, { method: "POST",
    body: JSON.stringify({ requestId, ...input }), signal });
  if (!response || typeof response !== "object") throw new ApiError(502, "Writing assistant returned an invalid result.");
  const value = response as Record<string, unknown>;
  if (value.contractVersion !== 1 || value.requestId !== requestId || value.action !== action
    || typeof value.status !== "string" || !["CHANGED", "UNCHANGED", "EXPLAINED"].includes(value.status)
    || (action === "EXPLAIN") !== (value.status === "EXPLAINED")
    || typeof value.text !== "string" || !value.text.trim() || value.text.length > 24_000
    || (action === "REWRITE" && value.status === "CHANGED" && (!isInlineRewriteText(value.text) || value.text === text))
    || typeof value.sourceQuote !== "string" || value.sourceQuote.length > 300
    || (action === "EXPLAIN" && scope === "PAGE" && (!value.sourceQuote || !text.includes(value.sourceQuote)))
    || ((action !== "EXPLAIN" || scope === "SELECTION") && value.sourceQuote !== "")) {
    throw new ApiError(502, "Writing assistant returned an invalid result.");
  }
  return { status: value.status as WritingResult["status"], text: value.text, sourceQuote: value.sourceQuote };
}
