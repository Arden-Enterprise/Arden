import type { KnowledgeDraftSummary, KnowledgeSubmission } from "../shared/api-client";
import { reviewRequestPresentation } from "./reviewRequest";

export function statusLabel(status: KnowledgeSubmission["status"]): string {
  return ({ PENDING_REVIEW: "Awaiting review", APPROVED: "Approved", REJECTED: "Rejected",
    WITHDRAWN: "Withdrawn" })[status];
}

export function validatePdfFile(file: Pick<File, "name" | "type" | "size"> | null): string {
  if (!file) return "Choose a PDF file from your computer.";
  if (!/\.pdf$/i.test(file.name) || (file.type && file.type !== "application/pdf")) return "Choose a PDF file. Other formats aren't accepted.";
  if (!file.size) return "Choose a PDF file that isn't empty.";
  if (file.size > 5 * 1024 * 1024) return `This file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 5 MB.`;
  return "";
}

export function draftStatus(item: Pick<KnowledgeDraftSummary, "hasPendingSubmission" | "responsibleDepartmentId" | "targetReaders" | "versionId">, latest?: KnowledgeSubmission): { label: string; tone: string } {
  if (item.hasPendingSubmission) return { label: "Awaiting review", tone: "is-info" };
  if (!latest) return { label: item.responsibleDepartmentId && item.targetReaders ? "Draft" : "Draft · Details needed", tone: "" };
  const status = submissionStatus(latest);
  if (status.label === "Published" && latest.snapshotVersionId !== item.versionId) {
    return { label: "Edited after publication", tone: "is-info" };
  }
  return status;
}

export function submissionStatus(submission: KnowledgeSubmission): { label: string; tone: string } {
  if (submission.status !== "APPROVED") {
    const tone = submission.status === "PENDING_REVIEW" ? "is-info" : submission.status === "REJECTED" ? "is-danger" : "";
    return { label: statusLabel(submission.status), tone };
  }
  if (submission.publicationState === "WITHDRAWN") return { label: "Withdrawn", tone: "" };
  if (submission.requestType && submission.requestType !== "CONTENT") {
    return { label: reviewRequestPresentation(submission.requestType).success, tone: "is-info" };
  }
  switch (submission.publicationState) {
    case "SUPERSEDED": return { label: "Newer version published", tone: "is-info" };
    case "FAILED": return { label: "Publication failed", tone: "is-danger" };
    case "ACTIVE": return { label: "Published", tone: "is-success" };
    default: return { label: "Preparing publication", tone: "is-info" };
  }
}

const statusChipTone: Record<string, string> = { "is-info": "tone-info", "is-success": "tone-success", "is-danger": "tone-danger", "is-attention": "tone-warning" };
export function chipTone(tone: string): string { return statusChipTone[tone] ?? ""; }
