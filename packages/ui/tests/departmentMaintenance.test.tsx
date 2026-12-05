// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KnowledgeDocumentDetail } from "../src/knowledge/KnowledgeDocumentDetail";
import { CaseDecision } from "../src/maintenance/CaseDecision";
import { CaseRail } from "../src/maintenance/CaseRail";
import { GovernanceDocumentsPanel } from "../src/knowledge/PublicationGovernance";
import * as apiClient from "../src/shared/api-client";
import { installTestDialogs } from "./dialogTestSupport";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ADR 0044 department maintenance & provenance UI", () => {
  it("renders Original author, Updated by (including Root and departed '—'), active-editor notice, and version selector authors", () => {
    render(createElement(KnowledgeDocumentDetail, {
      onBack: vi.fn(),
      onVersionChange: vi.fn(),
      metadata: {
        title: "Engineering Runbook",
        ownerDepartment: "Engineering",
        summary: "",
        showProvenance: true,
        originalAuthorDisplayName: "Alice Original",
        contributors: [
          { memberId: "m-bob", displayName: "Bob Teammate", latestPublishedAt: "2026-12-01T00:00:00Z" },
          { memberId: "m-root", displayName: "Root", latestPublishedAt: "2026-12-02T00:00:00Z" },
          { memberId: null, displayName: null, latestPublishedAt: "2026-11-30T00:00:00Z" },
        ],
        activeEditor: {
          isSelf: false,
          displayName: "Carol Secondary",
          updatedAt: "2026-12-01T10:00:00Z",
          stale: false,
        },
        activeVersionId: "v-2",
        versions: [
          { id: "v-2", label: "1.1", status: "EFFECTIVE", publishedAt: "2026-12-01T00:00:00Z", authorDisplayName: "Bob Teammate" },
          { id: "v-1", label: "1.0", status: "EARLIER", publishedAt: "2026-11-01T00:00:00Z", authorDisplayName: null },
        ],
      },
      content: createElement("p", null, "Body content"),
    }));

    expect(screen.getByText("Original author")).toBeTruthy();
    expect(screen.getByText("Alice Original")).toBeTruthy();
    expect(screen.getByText("Updated by")).toBeTruthy();
    expect(screen.getByText("Bob Teammate, Root, —")).toBeTruthy();
    expect(screen.getByText(/Currently being edited by Carol Secondary\./)).toBeTruthy();

    const options = screen.getAllByRole("option").map((node) => node.textContent);
    expect(options[0]).toContain("Bob Teammate");
    expect(options[1]).toContain("—");
  });

  it("replaces bare UUID linking in CaseDecision with a searchable publication-request picker and supports Owner Department handoff in CaseRail", async () => {
    const onLinkPublicationRequest = vi.fn();
    const onHandoff = vi.fn().mockResolvedValue(undefined);
    const handoffAnchor = { versionId: "33333333-3333-4333-8333-333333333333", page: 3, passage: "Old escalation flow" };
    const baseCase = {
      kind: "assigned" as const,
      caseId: "case-1",
      reporterStatus: "In Progress" as const,
      revision: 2,
      canDecide: true,
      publicationProof: { state: "pending" as const, outcome: null, publishedVersionId: null },
    };

    const requests = [
      {
        submissionId: "11111111-1111-4111-8111-111111111111",
        requestType: "CONTENT" as const,
        status: "PENDING_REVIEW" as const,
        publicationState: "NONE",
        versionLabel: "2.1",
        title: "Eng Runbook fix",
        submittedAt: "2026-12-01T00:00:00Z",
      },
      {
        submissionId: "22222222-2222-4222-8222-222222222222",
        requestType: "WITHDRAWAL" as const,
        status: "APPROVED" as const,
        publicationState: "WITHDRAWN",
        versionLabel: null,
        title: "Retire old runbook",
        submittedAt: "2026-12-02T00:00:00Z",
      },
    ];

    const { rerender } = render(createElement(CaseDecision, {
      action: "publication",
      item: baseCase,
      publicationRequests: requests,
      busy: false,
      onResolve: vi.fn(),
      onLinkPublicationRequest,
    }));

    const search = screen.getByLabelText("Find a request from Publishing");
    fireEvent.change(search, { target: { value: "Retire" } });
    expect(screen.queryByText("Eng Runbook fix")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Retire old runbook/i }));
    expect(onLinkPublicationRequest).toHaveBeenCalledWith("22222222-2222-4222-8222-222222222222");

    rerender(createElement(CaseRail, {
      item: baseCase,
      history: { items: [], nextCursor: null },
      busy: false,
      reviewers: [],
      relatedCases: [],
      publicationRequests: requests,
      onClaim: vi.fn(),
      onResolve: vi.fn(),
      onReassign: vi.fn(),
      onMoreHistory: vi.fn(),
      onRetry: vi.fn(),
      onHandoffToOwnerDepartment: onHandoff,
      handoffAnchor,
      onLinkPublicationRequest,
    }));

    fireEvent.click(screen.getByRole("button", { name: "Request a correction" }));
    fireEvent.change(screen.getByLabelText("What needs to change?"), {
      target: { value: "Please update step 3." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send correction request" }));
    await waitFor(() => expect(onHandoff).toHaveBeenCalledWith("Please update step 3."));
    const include = screen.getByRole("checkbox", { name: /Include selected passage on page 3/ });
    fireEvent.click(include);
    fireEvent.change(screen.getByLabelText("What needs to change?"), {
      target: { value: "Correct the flagged passage." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send correction request" }));
    await waitFor(() => expect(onHandoff).toHaveBeenLastCalledWith("Correct the flagged passage.", handoffAnchor));
  });

  it("opens Transfer owner department dialog from GovernanceDocumentsPanel and calls transferDocumentOwnerDepartment", async () => {
    installTestDialogs();
    vi.spyOn(apiClient, "listGovernancePublications").mockResolvedValue([{
      documentId: "doc-1",
      publishedVersionId: "ver-1",
      title: "Eng Runbook",
      responsibleDepartmentId: "dept-eng",
      readerMode: "ORGANIZATION",
      readerDepartmentId: null,
      versionLabel: "1.0",
      snapshotVersionNo: 1,
      publishedAt: "2026-12-01T00:00:00Z",
      openReports: 0,
      readable: true,
    }]);
    vi.spyOn(apiClient, "listPublicationRenewals").mockResolvedValue([]);
    const transferSpy = vi.spyOn(apiClient, "transferDocumentOwnerDepartment").mockResolvedValue({ transferred: true });

    render(createElement(GovernanceDocumentsPanel, {
      platform: "web",
      organizationId: "org-1",
      departmentName: (id) => id === "dept-eng" ? "Engineering" : id === "dept-ops" ? "Operations" : "Unassigned",
      departments: [
        { id: "dept-eng", name: "Engineering" },
        { id: "dept-ops", name: "Operations" },
      ],
    }));

    await waitFor(() => expect(screen.getByText("Eng Runbook")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Transfer department" }));
    fireEvent.change(screen.getByLabelText(/Reason/i), { target: { value: "Moved to Operations" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Transfer department" }).at(-1)!);

    await waitFor(() => expect(transferSpy).toHaveBeenCalledWith(
      "web", "org-1", "doc-1", "dept-ops", "Moved to Operations",
    ));
  });
});
