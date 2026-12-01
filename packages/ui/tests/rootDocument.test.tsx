// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublishedKnowledge, RootOrganization } from "../src/shared/api-client";

const api = vi.hoisted(() => ({ loadPublishedKnowledge: vi.fn(), listPublishedVersions: vi.fn() }));
vi.mock("../src/shared/api-client", async () => ({ ...(await vi.importActual("../src/shared/api-client")), ...api }));
vi.mock("../src/knowledge/ArdenRichTextEditor", () => ({
  ArdenDocumentView: ({ body }: { body: string }) => createElement("div", { "data-testid": "document-body" }, body),
  ArdenRichTextEditor: () => null,
}));

const { ApiError } = await import("../src/shared/api-client");
const { RootDocumentReader } = await import("../src/root-workspace/RootDocumentReader");

const organization: RootOrganization = { id: "11111111-1111-4111-8111-111111111111", name: "NorthStar Corp", status: "ACTIVE",
  createdAt: "2026-11-30T00:00:00.000Z", memberCount: 3, departmentCount: 2, pendingReviewCount: 0, unreadNoticeCount: 0,
  iamAdminCount: 1 };
const currentId = "22222222-2222-4222-8222-222222222222";
const earlierId = "33333333-3333-4333-8333-333333333333";
const current = { id: currentId, draftId: "44444444-4444-4444-8444-444444444444", title: "Password Rotation Standard",
  classification: "INTERNAL", responsibleDepartmentId: "dept", responsibleDepartmentName: "Security", management: null,
  targetReaders: { mode: "SELECTED_MEMBERS", departmentId: null }, contentHash: "a".repeat(64),
  publishedAt: "2026-11-20T00:00:00.000Z", validFrom: "2026-11-20T00:00:00.000Z", validUntil: null,
  mimeType: "text/plain", body: "Rotate every 90 days.", earlier: false, currentPublishedVersionId: currentId,
} as unknown as PublishedKnowledge;
const earlier = { ...current, id: earlierId, body: "Rotate every 180 days.", earlier: true } as PublishedKnowledge;

beforeEach(() => {
  api.loadPublishedKnowledge.mockImplementation(async (_platform: string, _org: string, id: string) =>
    id === earlierId ? earlier : current);
  api.listPublishedVersions.mockResolvedValue({ items: [
    { publishedVersionId: currentId, label: "1.8", publishedAt: "2026-11-20T00:00:00.000Z", current: true },
    { publishedVersionId: earlierId, label: "1.7", publishedAt: "2026-09-02T00:00:00.000Z", current: false }] });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function renderReader() {
  const onBack = vi.fn();
  render(createElement(RootDocumentReader, { platform: "web", organization, publicationId: currentId, onBack }));
  return { onBack };
}

describe("Root document reader (RW-AC4)", () => {
  it("opens the document through the forwarded detail route and says the author was told", async () => {
    renderReader();
    expect((await screen.findByTestId("document-body")).textContent).toBe("Rotate every 90 days.");
    expect(api.loadPublishedKnowledge).toHaveBeenCalledWith("web", organization.id, currentId);
    expect(screen.getByText(/its author is told once per document per UTC day/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Report an issue|Start review|Manage links/ })).toBeNull();
  });

  it("shows no content when the open could not be recorded", async () => {
    api.loadPublishedKnowledge.mockRejectedValueOnce(new ApiError(500, "The request could not be completed."));
    renderReader();
    expect(await screen.findByText("Couldn’t open the document.")).toBeTruthy();
    expect(screen.queryByTestId("document-body")).toBeNull();
  });

  it("explains an expired publication instead of showing it", async () => {
    api.loadPublishedKnowledge.mockRejectedValueOnce(new ApiError(410, "This document expired on 2026-11-30. Contact Security."));
    renderReader();
    expect(await screen.findByText("This document expired on 2026-11-30. Contact Security.")).toBeTruthy();
    expect(screen.queryByTestId("document-body")).toBeNull();
  });

  it("opens an earlier version view only", async () => {
    renderReader();
    await screen.findByTestId("document-body");
    await waitFor(() => expect(api.listPublishedVersions).toHaveBeenCalledWith("web", organization.id, current.draftId));
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: earlierId } });
    await waitFor(() => expect(screen.getByTestId("document-body").textContent).toBe("Rotate every 180 days."));
    expect(api.loadPublishedKnowledge).toHaveBeenLastCalledWith("web", organization.id, earlierId);
  });

  it("goes back to the Library", async () => {
    const { onBack } = renderReader();
    await screen.findByTestId("document-body");
    fireEvent.click(screen.getByRole("button", { name: /Library/ }));
    expect(onBack).toHaveBeenCalled();
  });
});
