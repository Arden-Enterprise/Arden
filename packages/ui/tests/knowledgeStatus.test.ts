import { describe, expect, it } from "vitest";
import { submissionStatus, validatePdfFile } from "../src/knowledge/knowledgeStatus";
import type { KnowledgeSubmission } from "../src/shared/api-client";

const submission: KnowledgeSubmission = {
  id: "submission", draftId: "draft", snapshotVersionId: "version-2", title: "Guide",
  classification: "INTERNAL", responsibleDepartmentId: "dept", targetScopeType: "DEPARTMENT",
  targetDepartmentId: "dept", contentHash: "hash", status: "APPROVED",
  publicationState: "ACTIVE",
  submittedAt: "2026-10-02T00:00:00Z", publishedVersionId: "published", decisionComment: null,
};

describe("redesigned knowledge states", () => {
  it("rejects non-PDF, empty and oversized local files before upload", () => {
    expect(validatePdfFile(null)).toContain("Choose a PDF file");
    expect(validatePdfFile({ name: "notes.txt", type: "text/plain", size: 100 })).toContain("Other formats");
    expect(validatePdfFile({ name: "empty.pdf", type: "application/pdf", size: 0 })).toContain("empty");
    expect(validatePdfFile({ name: "large.pdf", type: "application/pdf", size: 5 * 1024 * 1024 + 1 })).toContain("limit is 5 MB");
    expect(validatePdfFile({ name: "guide.pdf", type: "application/pdf", size: 1024 })).toBe("");
  });

  it("distinguishes the review request outcome and the publication lifecycle", () => {
    expect(submissionStatus(submission).label).toBe("Published");
    expect(submissionStatus({ ...submission, status: "PENDING_REVIEW", publicationState: "NONE" }).label).toBe("Awaiting review");
    expect(submissionStatus({ ...submission, publicationState: "PREPARING" }).label).toBe("Preparing publication");
    expect(submissionStatus({ ...submission, publicationState: "SUPERSEDED" }).label).toBe("Replaced");
    expect(submissionStatus({ ...submission, publicationState: "FAILED" })).toEqual({ label: "Publication failed", tone: "is-danger" });
    expect(submissionStatus({ ...submission, status: "REJECTED" }).tone).toBe("is-danger");
    expect(submissionStatus({ ...submission, status: "WITHDRAWN", publicationState: "NONE" }).label).toBe("Request withdrawn");
    expect(submissionStatus({ ...submission, publicationState: "WITHDRAWN" }).label).toBe("Publication withdrawn");
    expect(submissionStatus({ ...submission, requestType: "WITHDRAWAL", publicationState: "NONE" }).label).toBe("Document withdrawn");
    expect(submissionStatus({ ...submission, requestType: "READER_CHANGE", publicationState: "NONE" }).label).toBe("Readers updated");
  });
});
