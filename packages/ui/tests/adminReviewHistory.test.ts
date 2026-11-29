// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../src/shared/api-client";
import { OrganizationAdminPage } from "../src/organization/OrganizationAdminPage";
import { ServerKnowledgeFeaturePage } from "../src/knowledge/ServerKnowledgeFeaturePage";
import { installTestDialogs } from "./dialogTestSupport";

vi.mock("../src/shared/api-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/shared/api-client")>(),
  loadOrganizationAdministration: vi.fn(), listReviewerGrants: vi.fn(),
  createReviewerGrant: vi.fn(), listKnowledgeDrafts: vi.fn(), listKnowledgeSubmissions: vi.fn(),
  listPublishedKnowledge: vi.fn(), listKnowledgeReviewBoard: vi.fn(), loadKnowledgeOptions: vi.fn(),
  listKnowledgeDraftVersions: vi.fn(), loadKnowledgeDraftVersion: vi.fn(),
}));
vi.mock("../src/knowledge/ArdenRichTextEditor", () => ({
  ArdenDocumentView: ({ body }: { body: string }) => createElement("div", null, body),
}));

const grant: api.ReviewerGrant = {
  id: "grant", reviewerMembershipId: "reviewer", scope: "DEPARTMENT", departmentId: "department",
  classifications: ["INTERNAL", "CONFIDENTIAL", "RESTRICTED"], level: "STANDARD",
  teamTag: null, projectTag: null, validFrom: "2026-11-01T00:00:00.000Z", validUntil: null, status: "ACTIVE",
};
let restoreDialogs: () => void;
let previousScroll: PropertyDescriptor | undefined;
beforeEach(() => {
  restoreDialogs = installTestDialogs();
  previousScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
  vi.clearAllMocks();
  vi.mocked(api.loadOrganizationAdministration).mockResolvedValue({
    departments: [{ id: "department", name: "General", defaultRoleId: "role", defaultRoleName: "Member" }],
    roles: [], members: [{ id: "reviewer", email: "reviewer@example.test", name: "Reviewer", status: "ACTIVE",
      departmentId: "department", departmentIds: ["department"], isOrganizationAdmin: false, roleIds: [], roleNames: [] }],
    invitations: [{ id: "invite", email: "person@example.test", departmentId: null, status: "PENDING",
      expiresAt: "2099-01-01T00:00:00.000Z" }],
  });
  vi.mocked(api.listReviewerGrants).mockResolvedValue([grant]);
});
afterEach(() => {
  cleanup(); restoreDialogs(); vi.restoreAllMocks();
  if (previousScroll) Object.defineProperty(HTMLElement.prototype, "scrollTo", previousScroll);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});

describe("organization administration fixes", () => {
  it("shows invitation email without an attached Member label", async () => {
    render(createElement(OrganizationAdminPage, { platform: "web", organizationId: "org",
      organizationName: "Example", contextOpen: false, onToggleContext: vi.fn() }));
    fireEvent.click(await screen.findByRole("tab", { name: /Invitations/ }));
    const table = screen.getByRole("table", { name: "Invitations" });
    expect(within(table).getByText("person@example.test")).toBeTruthy();
    expect(within(table).queryByText("Member")).toBeNull();
  });

  it("blocks a duplicate reviewer scope and permits another scope", async () => {
    render(createElement(OrganizationAdminPage, { platform: "web", organizationId: "org",
      organizationName: "Example", contextOpen: false, onToggleContext: vi.fn() }));
    fireEvent.click(await screen.findByRole("tab", { name: /Review permissions/ }));
    fireEvent.change(screen.getByLabelText("Reviewer"), { target: { value: "reviewer" } });
    fireEvent.change(screen.getByLabelText("Department"), { target: { value: "department" } });
    expect((screen.getByRole("button", { name: "Assign reviewer" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Review permission already assigned for this scope.")).toBeTruthy();
    fireEvent.submit(document.getElementById("admin-grant-form")!);
    expect(api.createReviewerGrant).not.toHaveBeenCalled();
    expect(screen.queryByLabelText(/team tag|project tag/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Whole organization" }));
    expect((screen.getByRole("button", { name: "Assign reviewer" }) as HTMLButtonElement).disabled).toBe(false);
  });

});

describe("contribution version history", () => {
  it("lists versions by the author's label and opens one read-only", async () => {
    vi.mocked(api.listKnowledgeDrafts).mockResolvedValue([{
      id: "draft", organizationId: "org", title: "Runbook", classification: "INTERNAL",
      responsibleDepartmentId: "department", targetScopeType: "DEPARTMENT", teamTag: null, projectTag: null,
      audienceIds: [], versionId: "v3", mimeType: "text/plain", contentHash: "hash", currentVersion: 3,
      hasPendingSubmission: false, createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-02T00:00:00.000Z",
    }]);
    const submission = (id: string, snapshotVersionId: string, version: string, status: api.KnowledgeSubmission["status"],
      publicationState: api.KnowledgeSubmission["publicationState"], submittedAt: string): api.KnowledgeSubmission => ({
      id, draftId: "draft", snapshotVersionId, title: "Runbook", classification: "INTERNAL", responsibleDepartmentId: "department",
      targetScopeType: "DEPARTMENT", targetDepartmentId: "department", audienceIds: [], contentHash: "hash", status, publicationState,
      submittedAt, publishedVersionId: null, decisionComment: null,
      management: { type: "Guide", version, expirationDate: null, changeNote: "" },
    });
    vi.mocked(api.listKnowledgeSubmissions).mockResolvedValue([
      submission("first", "v1", "1.0", "APPROVED", "ACTIVE", "2026-11-01T00:00:00.000Z"),
      submission("rejected", "v2", "1.1", "REJECTED", "NONE", "2026-11-02T00:00:00.000Z"),
    ]);
    vi.mocked(api.listPublishedKnowledge).mockResolvedValue([]);
    vi.mocked(api.listKnowledgeReviewBoard).mockResolvedValue({ items: [], decided: [] });
    vi.mocked(api.loadKnowledgeOptions).mockResolvedValue({ departments: [{ id: "department", name: "General" }],
      audiences: [], primaryDepartmentId: "department" });
    vi.mocked(api.loadKnowledgeDraftVersion).mockResolvedValue({ id: "v1", version: 1,
      mimeType: "text/plain", createdAt: "2026-11-01T00:00:00.000Z", body: "Previous content" });
    render(createElement(ServerKnowledgeFeaturePage, { platform: "web", organizationId: "org",
      organizationName: "Example", view: "knowledge", active: true, createdDraftId: null,
      contextOpen: false, onToggleContext: vi.fn() }));
    fireEvent.click(await screen.findByRole("tab", { name: /My Contributions/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Open details for Runbook" }));
    // Saves are not versions, and a rejected submission is not a version.
    expect(screen.queryByRole("button", { name: "View version 1.1" })).toBeNull();
    expect(screen.queryByText(/^v\d/)).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "View version 1.0" }));
    expect(await screen.findByRole("dialog", { name: "Version 1.0" })).toBeTruthy();
    expect(await screen.findByText("Previous content")).toBeTruthy();
    expect(api.loadKnowledgeDraftVersion).toHaveBeenCalledWith("web", "org", "draft", "v1");
    expect(api.listKnowledgeDraftVersions).not.toHaveBeenCalled();
  });
});
