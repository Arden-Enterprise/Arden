// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RootOrganization } from "../src/shared/api-client";

const api = vi.hoisted(() => ({ createRootOrganization: vi.fn() }));
vi.mock("../src/shared/api-client", async () => ({ ...(await vi.importActual("../src/shared/api-client")), ...api }));

const { OrganizationsPage } = await import("../src/root-workspace/OrganizationsPage");

function org(id: string, name: string, status: string, counts: Partial<RootOrganization> = {}): RootOrganization {
  return { id: `${id}${id}${id}${id}${id}${id}${id}${id}-1111-4111-8111-111111111111`, name, status,
    createdAt: "2026-11-30T00:00:00.000Z", memberCount: 10, departmentCount: 2, pendingReviewCount: 0,
    unreadNoticeCount: 0, iamAdminCount: 1, ...counts };
}
const northStar = org("1", "NorthStar Corp", "ACTIVE", { memberCount: 142, departmentCount: 6, pendingReviewCount: 7,
  unreadNoticeCount: 3, iamAdminCount: 2 });
const lumen = org("2", "Lumen Ventures", "ACTIVE", { iamAdminCount: 0 });
const meridian = org("3", "Meridian Bio", "ACTIVE");
const atlas = org("4", "Old Atlas", "SUSPENDED");
const archive = org("5", "Retired Labs", "ARCHIVED");
const all = [northStar, lumen, meridian, atlas, archive];

function renderPage(organizations: RootOrganization[] | null = all) {
  const onOpen = vi.fn();
  const onCreated = vi.fn(async () => undefined);
  render(createElement(OrganizationsPage, { platform: "web", organizations, onOpen, onCreated }));
  return { onOpen, onCreated };
}
const cardNames = () => screen.getAllByRole("listitem").map((item) => within(item).getByRole("heading").textContent);

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Root workspace organizations (RW-AC1)", () => {
  it("shows each organization's counts with labels", () => {
    renderPage();
    const card = screen.getByRole("listitem", { name: "NorthStar Corp" });
    expect(within(card).getByText("142 members · 6 departments")).toBeTruthy();
    expect(within(card).getByText("Pending reviews").previousElementSibling?.textContent).toBe("7");
    expect(within(card).getByText("Unread notices").previousElementSibling?.textContent).toBe("3");
    expect(within(card).getByText("Organization admins").previousElementSibling?.textContent).toBe("2");
    expect(within(card).getByText("Active")).toBeTruthy();
  });

  it("shows the organization ID and copies it", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderPage();
    const card = screen.getByRole("listitem", { name: "NorthStar Corp" });
    expect(within(card).getByText(northStar.id)).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "Copy organization ID" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(northStar.id));
    expect(await within(card).findByRole("button", { name: "Organization ID copied" })).toBeTruthy();
  });

  it("says when the organization ID could not be copied", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(async () => { throw new Error("denied"); }) },
      configurable: true });
    renderPage();
    const card = screen.getByRole("listitem", { name: "NorthStar Corp" });
    fireEvent.click(within(card).getByRole("button", { name: "Copy organization ID" }));
    expect(await within(card).findByRole("button", { name: "Couldn’t copy. Select the ID to copy it manually" })).toBeTruthy();
  });

  it("filters by what needs Root and hides archived organizations until asked (G3)", () => {
    renderPage();
    expect(cardNames()).toEqual(["NorthStar Corp", "Lumen Ventures", "Meridian Bio", "Old Atlas"]);
    fireEvent.click(screen.getByRole("button", { name: /^Needs Root/ }));
    expect(cardNames()).toEqual(["NorthStar Corp", "Lumen Ventures"]);
    fireEvent.click(screen.getByRole("button", { name: /^No Organization admin/ }));
    expect(cardNames()).toEqual(["Lumen Ventures"]);
    fireEvent.click(screen.getByRole("button", { name: /^Suspended/ }));
    expect(cardNames()).toEqual(["Old Atlas"]);
    fireEvent.click(screen.getByRole("button", { name: /^Archived/ }));
    expect(cardNames()).toEqual(["Retired Labs"]);
    expect(screen.getByRole("button", { name: /^Needs Root/ }).textContent).toContain("2");
  });

  it("opens active organizations only", () => {
    const { onOpen } = renderPage();
    fireEvent.click(within(screen.getByRole("listitem", { name: "NorthStar Corp" })).getByRole("button", { name: "Open" }));
    expect(onOpen).toHaveBeenCalledWith(northStar);
    expect((within(screen.getByRole("listitem", { name: "Old Atlas" })).getByRole("button", { name: "Open" }) as HTMLButtonElement)
      .disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /^Archived/ }));
    expect((within(screen.getByRole("listitem", { name: "Retired Labs" })).getByRole("button", { name: "Open" }) as HTMLButtonElement)
      .disabled).toBe(true);
  });

  it("moves between organizations with the arrow keys", () => {
    renderPage();
    const open = (name: string) => within(screen.getByRole("listitem", { name })).getByRole("button", { name: "Open" });
    open("NorthStar Corp").focus();
    fireEvent.keyDown(open("NorthStar Corp"), { key: "ArrowRight" });
    expect(document.activeElement).toBe(open("Lumen Ventures"));
    fireEvent.keyDown(open("Lumen Ventures"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(open("Meridian Bio"));
    fireEvent.keyDown(open("Meridian Bio"), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(open("Lumen Ventures"));
  });

  it("offers Create organization when there are none, and opens the new one", async () => {
    api.createRootOrganization.mockResolvedValue({ id: "99999999-9999-4999-8999-999999999999", name: "Acme" });
    const { onCreated } = renderPage([]);
    expect(screen.getByText("No organizations yet.")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Create organization" })[0]!);
    const dialog = screen.getByRole("dialog", { name: "Create organization" });
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: " Acme " } });
    fireEvent.change(within(dialog).getByLabelText("First department (optional)"), { target: { value: "Ops" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ id: "99999999-9999-4999-8999-999999999999", name: "Acme" }));
    expect(api.createRootOrganization).toHaveBeenCalledWith("web", { name: "Acme", departmentName: "Ops" });
  });

  it("shows a loading state while organizations load", () => {
    renderPage(null);
    expect(screen.getByRole("status").textContent).toContain("Loading organizations");
  });
});
