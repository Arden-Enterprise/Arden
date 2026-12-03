// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyKnowledgeMetadata, MAX_DOCUMENT_SUMMARY_LENGTH } from "@arden/domain";
import { KnowledgeDocumentDetail } from "../src/knowledge/KnowledgeDocumentDetail";
import { KnowledgeMetadataFields } from "../src/knowledge/KnowledgeMetadataFields";
import { RootPdfSubmissionForm } from "../src/knowledge/RootPdfSubmissionForm";
import { ReportIssueDialog } from "../src/maintenance/ReportIssueDialog";
import * as apiClient from "../src/shared/api-client";
import { installTestDialogs } from "./dialogTestSupport";

vi.mock("../src/knowledge/PdfReader", () => ({
  PdfReader: () => createElement("div", { "data-testid": "pdf-reader-stub" }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("T-24 document summary authoring & reader presentation", () => {
  it("renders optional 600-char Summary field with AI trigger and inline fallback error", () => {
    const onChange = vi.fn();
    const onSummarize = vi.fn();
    render(createElement(KnowledgeMetadataFields, {
      value: { ...emptyKnowledgeMetadata(), version: "1.0", summary: "Short overview." },
      readers: { mode: "ORGANIZATION", departmentId: null },
      departments: [{ id: "dept-1", name: "Engineering" }],
      busy: false,
      isUpdate: false,
      platform: "web",
      organizationId: "org-1",
      onChange,
      onReaders: vi.fn(),
      onSummarize,
      summaryError: "AI summary temporarily unavailable.",
    }));

    const field = screen.getByLabelText("Summary") as HTMLTextAreaElement;
    expect(field.getAttribute("maxlength")).toBeNull();
    expect(field.value).toBe("Short overview.");
    expect(screen.getByText(`15 / ${MAX_DOCUMENT_SUMMARY_LENGTH}`)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("AI summary temporarily unavailable.");

    fireEvent.click(screen.getByRole("button", { name: "Summarize with AI" }));
    expect(onSummarize).toHaveBeenCalledTimes(1);

    // Enforces 600 Unicode code points (accepting 599 ASCII + 1 emoji, clamping 601 code points to 600).
    const atLimitWithEmoji = `${"a".repeat(MAX_DOCUMENT_SUMMARY_LENGTH - 1)}😀`;
    fireEvent.change(field, { target: { value: atLimitWithEmoji } });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ summary: atLimitWithEmoji }));

    fireEvent.change(field, { target: { value: `${atLimitWithEmoji}x` } });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ summary: atLimitWithEmoji }));
  });

  it("persists PDF draft before Summarize with AI, supports Cancel -> Discard cleanup, and allows Change PDF", async () => {
    const draftRecord: apiClient.KnowledgeDraftRecord = {
      id: "draft-99",
      organizationId: "org-1",
      title: "Safety Manual",
      classification: "INTERNAL",
      responsibleDepartmentId: "dept-1",
      targetScopeType: null,
      hasPendingSubmission: false,
      status: "ACTIVE",
      body: "",
      management: { ...emptyKnowledgeMetadata(), version: "1.0" },
      currentVersion: { id: "ver-1", version: 1, mimeType: "application/pdf", contentHash: "abc" },
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
    };
    const upload = vi.spyOn(apiClient, "uploadPdf").mockResolvedValue({
      id: "upload-99", name: "Safety Manual.pdf", sizeBytes: 120, contentHash: "abc",
      pageCount: 2, mimeType: "application/pdf", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
    });
    const createDraft = vi.spyOn(apiClient, "createPdfKnowledgeDraft").mockResolvedValue(draftRecord);
    const saveDraft = vi.spyOn(apiClient, "saveKnowledgeDraft").mockResolvedValue(draftRecord);
    const summarize = vi.spyOn(apiClient, "generateDraftSummary").mockResolvedValue({
      summary: "Concise safety rules for laboratory personnel.",
      source: "ai",
    });
    const deleteDraft = vi.spyOn(apiClient, "deleteKnowledgeDraft").mockResolvedValue(undefined);
    const deleteUpload = vi.spyOn(apiClient, "deleteUploadedPdf").mockResolvedValue(undefined);
    const onCancel = vi.fn();

    render(createElement(RootPdfSubmissionForm, {
      platform: "web",
      organizationId: "org-1",
      authorName: "Alice",
      authorEmail: "alice@example.com",
      options: { departments: [{ id: "dept-1", name: "Operations" }], audiences: [], primaryDepartmentId: "dept-1" },
      optionsError: false,
      onRetryOptions: vi.fn(),
      busy: false,
      onBusy: vi.fn(),
      onDirty: vi.fn(),
      onCancel,
      onSaved: vi.fn(),
      onOpenSaved: vi.fn(),
      uploads: { data: [], loading: false, error: null, refresh: vi.fn().mockResolvedValue(undefined) },
    }));

    fireEvent.change(screen.getByLabelText("Choose PDF file"), {
      target: { files: [new File(["%PDF-1.7"], "Safety Manual.pdf", { type: "application/pdf" })] },
    });

    fireEvent.click(screen.getByRole("button", { name: "Summarize with AI" }));
    await waitFor(() => expect(summarize).toHaveBeenCalledWith("web", "org-1", "draft-99"));
    expect(upload).toHaveBeenCalledTimes(1);
    expect(createDraft).toHaveBeenCalledTimes(1);
    expect(saveDraft).toHaveBeenCalledTimes(1);
    expect((screen.getByLabelText("Summary") as HTMLTextAreaElement).value).toBe("Concise safety rules for laboratory personnel.");

    // Change PDF remains enabled after persisting a working draft for summary generation.
    expect((screen.getByRole("button", { name: "Change PDF" }) as HTMLButtonElement).disabled).toBe(false);

    // Cancel after summary persistence offers Save draft vs Discard (which cleans up draft + uploaded PDF).
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText(/A draft was already created for this PDF/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(deleteDraft).toHaveBeenCalledWith("web", "org-1", "draft-99", 1));
    expect(deleteUpload).toHaveBeenCalledWith("web", "org-1", "upload-99");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("displays document Summary and Edit summary action in KnowledgeDocumentDetail", () => {
    const onEditSummary = vi.fn();
    render(createElement(KnowledgeDocumentDetail, {
      metadata: {
        title: "Security Policy",
        ownerDepartment: "Security",
        summary: "Mandatory workstation locking and password rotation requirements.",
        activeVersionId: "ver-1",
        versions: [{ id: "ver-1", label: "1.0", status: "EFFECTIVE" }],
      },
      content: createElement("p", null, "Body"),
      onBack: vi.fn(),
      onEditSummary,
    }));

    expect(screen.getByText("Mandatory workstation locking and password rotation requirements.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit summary" }));
    expect(onEditSummary).toHaveBeenCalledTimes(1);
  });
});

describe("T-25 unified Report an issue / Reviewer intake dialog", () => {
  it("switches cleanly between Reader report and Reviewer intake inside one dialog", async () => {
    const restoreDialogs = installTestDialogs();
    try {
      const onSubmit = vi.fn().mockResolvedValue("case-report");
      const onSubmitReview = vi.fn().mockResolvedValue("case-review");
      const onOpenMaintenance = vi.fn();

      render(createElement(ReportIssueDialog, {
        title: "Travel Policy",
        versionLabel: "2.0",
        busy: false,
        canStartReview: true,
        onClose: vi.fn(),
        onSubmit,
        onSubmitReview,
        onViewReports: vi.fn(),
        onOpenMaintenance,
      }));

      expect(screen.getByRole("heading", { name: "Report an issue", hidden: true })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Reader report", hidden: true }).getAttribute("aria-pressed")).toBe("true");

      fireEvent.click(screen.getByRole("button", { name: "Reviewer intake", hidden: true }));
      expect(screen.getByRole("button", { name: "Reviewer intake", hidden: true }).getAttribute("aria-pressed")).toBe("true");
      fireEvent.change(screen.getByLabelText("Review objective"), { target: { value: "Annual compliance check." } });
      fireEvent.click(screen.getByRole("button", { name: "Start review", hidden: true }));

      await waitFor(() => expect(onSubmitReview).toHaveBeenCalledWith(
        "Annual compliance check.",
        expect.any(String),
        { page: undefined, passage: undefined },
      ));
      expect(onSubmit).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: "Open in Maintenance", hidden: true }));
      expect(onOpenMaintenance).toHaveBeenCalledWith("case-review");
    } finally {
      cleanup();
      restoreDialogs();
    }
  });
});
