// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RootOrganization } from "../src/shared/api-client";

const seen = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>> }));
const api = vi.hoisted(() => ({ loadOrganizationAdministration: vi.fn(), createNewKnowledgeDraft: vi.fn() }));
vi.mock("../src/shared/api-client", async () => ({ ...(await vi.importActual("../src/shared/api-client")), ...api }));
vi.mock("../src/knowledge/ServerKnowledgeFeaturePage", () => ({
  ServerKnowledgeFeaturePage: (props: Record<string, unknown>) => {
    seen.props.push(props);
    return createElement("button", { type: "button", onClick: () => (props.onOpenAdministration as () => void)() },
      "Open Administration from the form");
  },
}));

const { RootContributePage } = await import("../src/root-workspace/RootContributePage");

const organization: RootOrganization = { id: "11111111-1111-4111-8111-111111111111", name: "NorthStar Corp", status: "ACTIVE",
  createdAt: "2026-11-30T00:00:00.000Z", memberCount: 3, departmentCount: 2, pendingReviewCount: 0, unreadNoticeCount: 0,
  iamAdminCount: 1 };
const member = (id: string, departmentId: string | null, status = "ACTIVE") => ({ id, email: `${id}@example.test`, name: id,
  status, departmentId, isOrganizationAdmin: false, roleIds: [], roleNames: [] });

beforeEach(() => {
  seen.props = [];
  api.loadOrganizationAdministration.mockResolvedValue({ members: [member("a", "eng"), member("b", "eng"),
    member("c", "sec"), member("d", "sec", "INACTIVE"), member("e", null)], invitations: [], departments: [] });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const last = () => seen.props[seen.props.length - 1]!;

describe("Root Contribute (RW-AC6, RW-AC11)", () => {
  it("opens a new contribution where Root names the responsible department", async () => {
    const onOpenAdministration = vi.fn();
    const onTab = vi.fn();
    render(createElement(RootContributePage, { platform: "web", organization, tab: "new", onTab, onOpenAdministration }));
    expect(seen.props).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Upload a PDF" }));
    await waitFor(() => expect(last().departmentMemberCounts).toEqual({ eng: 2, sec: 1 }));
    expect(last()).toMatchObject({ view: "knowledge", organizationId: organization.id, chooseResponsibleDepartment: true,
      authorName: "Root" });
    expect((last().routeRequest as { location: { kind: string } }).location.kind).toBe("create");
    fireEvent.click(screen.getByRole("button", { name: "Open Administration from the form" }));
    expect(onOpenAdministration).toHaveBeenCalled();
  });

  it("writes a new rich-text document and opens its draft editor (RW-AC6)", async () => {
    api.createNewKnowledgeDraft.mockResolvedValue({ id: "55555555-5555-4555-8555-555555555555" });
    render(createElement(RootContributePage, { platform: "web", organization, tab: "new", onTab: vi.fn(),
      onOpenAdministration: vi.fn() }));
    const form = screen.getByRole("form", { name: "Write a document" });
    fireEvent.change(within(form).getByLabelText("Title"), { target: { value: " Root Recovery Procedure " } });
    fireEvent.click(within(form).getByRole("button", { name: "Start writing" }));
    await waitFor(() => expect((last().routeRequest as { location: { kind: string; id?: string } }).location)
      .toEqual({ kind: "draft", id: "55555555-5555-4555-8555-555555555555" }));
    expect(api.createNewKnowledgeDraft).toHaveBeenCalledWith("web", organization.id,
      { title: "Root Recovery Procedure", body: "" }, expect.any(String));
    expect(last().chooseResponsibleDepartment).toBe(true);
  });

  it("shows Root's own drafts and submissions under My contributions", () => {
    const onTab = vi.fn();
    render(createElement(RootContributePage, { platform: "web", organization, tab: "mine", onTab,
      onOpenAdministration: vi.fn() }));
    expect((last().routeRequest as { location: { kind: string } }).location.kind).toBe("my-contributions");
    fireEvent.click(screen.getByRole("tab", { name: "New contribution" }));
    expect(onTab).toHaveBeenCalledWith("new");
    expect(screen.getByRole("tab", { name: "My contributions" }).getAttribute("aria-selected")).toBe("true");
  });
});
