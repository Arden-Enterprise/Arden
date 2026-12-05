// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublishedKnowledge, RootOrganization } from "../src/shared/api-client";

const api = vi.hoisted(() => ({ listPublishedKnowledge: vi.fn(), loadPublishedKnowledge: vi.fn(), listPublishedVersions: vi.fn(),
  listPublicationRenewals: vi.fn(), loadKnowledgeOptions: vi.fn() }));
vi.mock("../src/shared/api-client", async () => ({ ...(await vi.importActual("../src/shared/api-client")), ...api }));

const { RootLibraryPage } = await import("../src/root-workspace/RootLibraryPage");

const organization: RootOrganization = { id: "11111111-1111-4111-8111-111111111111", name: "NorthStar Corp", status: "ACTIVE",
  createdAt: "2026-11-30T00:00:00.000Z", memberCount: 3, departmentCount: 2, pendingReviewCount: 0, unreadNoticeCount: 0,
  iamAdminCount: 1 };
function publication(id: string, title: string, department: [string, string], readers: PublishedKnowledge["targetReaders"],
  authorName = "Minh Tran"): PublishedKnowledge {
  return { id: `${id}${id}${id}${id}${id}${id}${id}${id}-2222-4222-8222-222222222222`, draftId: `${id}-draft`, title,
    classification: "INTERNAL", responsibleDepartmentId: department[0], responsibleDepartmentName: department[1],
    management: null, targetReaders: readers, contentHash: "a".repeat(64), publishedAt: "2026-11-20T00:00:00.000Z",
    validFrom: "2026-11-20T00:00:00.000Z", validUntil: null, authorName } as PublishedKnowledge;
}
const security: [string, string] = ["dept-security", "Security"];
const engineering: [string, string] = ["dept-engineering", "Engineering"];
const items = [
  publication("1", "Incident Response", security, { mode: "ORGANIZATION", departmentId: null }),
  publication("2", "Password Rotation Standard", security, { mode: "SELECTED_MEMBERS", departmentId: null }),
  publication("3", "Staging Release Playbook", engineering, { mode: "DEPARTMENT", departmentId: "dept-engineering" }),
  publication("4", "Legacy VPN Notes", engineering, null),
];

beforeEach(() => {
  api.listPublishedKnowledge.mockResolvedValue(items);
  api.listPublicationRenewals.mockResolvedValue([]);
  api.loadKnowledgeOptions.mockResolvedValue({ departments: [{ id: "dept-security", name: "Security" },
    { id: "dept-engineering", name: "Engineering" }, { id: "dept-legal", name: "Legal" }], primaryDepartmentId: null });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

async function renderLibrary() {
  render(createElement(RootLibraryPage, { platform: "web", organization }));
  await screen.findByRole("button", { name: "Read Incident Response" });
}
const titles = () => screen.getAllByRole("button", { name: /^Read / }).map((button) => button.getAttribute("aria-label"));

describe("Root Library (RW-AC3)", () => {
  it("lists every current publication without narrowing the reader scope", async () => {
    await renderLibrary();
    expect(api.listPublishedKnowledge).toHaveBeenCalledWith("web", organization.id);
    expect(screen.getByText(/All 4 current publications in NorthStar Corp/)).toBeTruthy();
    expect(titles()).toHaveLength(4);
  });

  it("filters by department with counts", async () => {
    await renderLibrary();
    expect(screen.getByRole("button", { name: "All departments 4" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Engineering 2" }));
    expect([...titles()].sort()).toEqual(["Read Legacy VPN Notes", "Read Staging Release Playbook"]);
    expect(screen.getByRole("button", { name: "Engineering 2" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("labels every reader mode and filters by readers", async () => {
    await renderLibrary();
    const row = (title: string) => screen.getByRole("button", { name: `Read ${title}` });
    expect(row("Incident Response").textContent).toContain("Whole organization");
    expect(row("Password Rotation Standard").textContent).toContain("Selected readers");
    expect(row("Staging Release Playbook").textContent).toContain("Department readers");
    expect(row("Legacy VPN Notes").textContent).toContain("Readers not recorded");
    fireEvent.change(screen.getByLabelText("Readers"), { target: { value: "SELECTED_MEMBERS" } });
    expect(titles()).toEqual(["Read Password Rotation Standard"]);
  });

  it("says who is told before Root opens a document (B4)", async () => {
    await renderLibrary();
    fireEvent.click(screen.getByRole("button", { name: "Read Password Rotation Standard" }));
    const island = screen.getByRole("complementary", { name: "Password Rotation Standard" });
    expect(within(island).getByText("Minh Tran will be told you opened this.")).toBeTruthy();
    expect(within(island).getByText(/one notice per document per UTC day/)).toBeTruthy();
    expect(within(island).getByText(/Your own documents send no notice/)).toBeTruthy();
    expect(within(island).getByText("Outside the chosen readers. Root reads every publication.")).toBeTruthy();
  });

  it("opens the selected document and returns to the Library with the same selection", async () => {
    api.loadPublishedKnowledge.mockReturnValue(new Promise(() => undefined));
    await renderLibrary();
    fireEvent.click(screen.getByRole("button", { name: "Read Password Rotation Standard" }));
    fireEvent.click(within(screen.getByRole("complementary", { name: "Password Rotation Standard" }))
      .getByRole("button", { name: "Open document" }));
    expect(api.loadPublishedKnowledge).toHaveBeenCalledWith("web", organization.id, items[1]!.id);
    expect(screen.getByRole("status").textContent).toContain("Opening the document");
  });

  it("lists expired publications and offers renewal on behalf only when allowed (RW-AC10)", async () => {
    const expired = (id: string, title: string, canRenew: boolean) => ({ documentId: `doc-${id}`, publishedVersionId: `pv-${id}`,
      title, responsibleDepartmentId: "dept-security", expirationDate: "2026-01-31", renewalPending: false, authorActive: true,
      isAuthor: false, canRenew, authorName: "Minh Tran", pending: null });
    api.listPublicationRenewals.mockResolvedValue([expired("1", "Old VPN Guide", true), expired("2", "Old Badge Policy", false)]);
    await renderLibrary();
    const section = await screen.findByRole("region", { name: "Expired publications" });
    const vpn = within(section).getByRole("listitem", { name: "Old VPN Guide" });
    expect(within(vpn).getByText("Expired Jan 31, 2026")).toBeTruthy();
    expect(within(vpn).getByText("Security")).toBeTruthy();
    expect(within(vpn).getByRole("button", { name: "Request renewal" })).toBeTruthy();
    const badge = within(section).getByRole("listitem", { name: "Old Badge Policy" });
    expect(within(badge).queryByRole("button", { name: "Request renewal" })).toBeNull();
    expect(within(badge).getByText("An Organization admin with Document governance renews this.")).toBeTruthy();
  });

  it("filters expired publications too, names departments from the directory, and warns when they fail to load", async () => {
    const expiredRow = (id: string, title: string, departmentId: string) => ({ documentId: `doc-${id}`,
      publishedVersionId: `pv-${id}`, title, responsibleDepartmentId: departmentId, expirationDate: "2026-01-31",
      renewalPending: false, authorActive: true, isAuthor: false, canRenew: true, authorName: "Minh Tran", pending: null });
    api.listPublicationRenewals.mockResolvedValue([expiredRow("1", "Old VPN Guide", "dept-security"),
      expiredRow("2", "Old Contract Template", "dept-legal")]);
    await renderLibrary();
    const section = await screen.findByRole("region", { name: "Expired publications" });
    await waitFor(() => expect(within(section).getByRole("listitem", { name: "Old Contract Template" }).textContent)
      .toContain("Legal"));
    fireEvent.click(screen.getByRole("button", { name: "Security 2" }));
    expect(within(screen.getByRole("region", { name: "Expired publications" })).queryByText("Old Contract Template")).toBeNull();
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "EXPIRED" } });
    expect(screen.queryByRole("button", { name: /^Read / })).toBeNull();
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "CURRENT" } });
    expect(screen.queryByRole("region", { name: "Expired publications" })).toBeNull();
  });

  it("says the Library may be incomplete when expired publications fail to load", async () => {
    api.listPublicationRenewals.mockRejectedValueOnce(new Error("offline"));
    await renderLibrary();
    expect(await screen.findByText(/Couldn’t load expired/)).toBeTruthy();
  });

  it("focuses search with the slash key and searches titles, authors and departments (G4)", async () => {
    await renderLibrary();
    fireEvent.keyDown(window, { key: "/" });
    const search = screen.getByRole("searchbox", { name: "Search the Library" });
    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: "playbook" } });
    expect(titles()).toEqual(["Read Staging Release Playbook"]);
  });

  it("shows an error with a retry", async () => {
    api.listPublishedKnowledge.mockRejectedValueOnce(new Error("offline"));
    render(createElement(RootLibraryPage, { platform: "web", organization }));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(titles()).toHaveLength(4));
  });
});
