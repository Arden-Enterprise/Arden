// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { adminNavigation, AppSidebar, isNavigationItemActive, knowledgeNavigation, navigationDisabled, workNavigation } from "../src/app/AppSidebar";
import { MobileTabIsland } from "../src/app/MobileTabIsland";

afterEach(cleanup);

describe("workspace navigation with Knowledge Base sidebar page", () => {
  it.each([false, true])("shows Home, Knowledge Base, Workspace, Publishing, Graph, and governance destinations without Master List or Ask Arden (admin: %s)", (showAdmin) => {
    const sidebar = createElement(AppSidebar, {
      activeView: "knowledge", platform: "web", authenticated: true, showAdmin,
      onNavigate: () => undefined, onSignOut: () => undefined,
    });
    const markup = render(sidebar).container.innerHTML;
    expect(workNavigation.map((item) => item.label)).toEqual(["Home", "Knowledge Base", "Workspace", "Publishing", "Graph"]);
    for (const label of ["Home", "Knowledge Base", "Workspace", "Publishing", "Graph", "Reviews"]) {
      expect(markup).toContain(label);
    }
    expect(markup).not.toContain("Master List");
    expect(markup).not.toContain('"Ask Arden"');
    // Home replaced the sample My Work dashboard and the Library label (15 Nov 2026).
    expect(markup).not.toContain('"My Work"');
    expect(markup).not.toContain("Library");
    expect(markup).not.toContain("Handover");
  });

  it("highlights Home and Knowledge Base independently as distinct top-level destinations", () => {
    const home = workNavigation.find((item) => item.label === "Home")!;
    const knowledgeBase = workNavigation.find((item) => item.label === "Knowledge Base")!;
    expect(isNavigationItemActive(home, "knowledge", "home")).toBe(true);
    expect(isNavigationItemActive(knowledgeBase, "knowledge", "home")).toBe(false);
    expect(isNavigationItemActive(home, "knowledge", "master-list")).toBe(false);
    expect(isNavigationItemActive(knowledgeBase, "knowledge", "master-list")).toBe(true);
  });

  it("shows Administration only to organization admins", () => {
    const base = { activeView: "knowledge" as const, platform: "web" as const, authenticated: true, onNavigate: () => undefined, onSignOut: () => undefined };
    const view = render(createElement(AppSidebar, base));
    expect(view.container.innerHTML).not.toContain("Administration");
    view.rerender(createElement(AppSidebar, { ...base, showAdmin: true }));
    expect(view.container.innerHTML).toContain("Administration");
  });
});

describe("Reviews visibility", () => {
  it("hides the REVIEW section and the phone tab for members without review authority", () => {
    const base = { activeView: "knowledge" as const, platform: "web" as const, previewRole: "member" as const, organization: null,
      authenticated: true, onNavigate: () => undefined, onSignOut: () => undefined };
    const view = render(createElement(AppSidebar, { ...base, showReviews: false }));
    expect(view.container.innerHTML).not.toContain("Reviews");
    view.rerender(createElement(AppSidebar, { ...base, showReviews: true }));
    expect(view.container.innerHTML).toContain("Reviews");
    const tabs = (showReviews: boolean) => JSON.stringify(MobileTabIsland({ activeView: "knowledge", authenticated: true, showAdmin: false,
      showReviews, onNavigate: () => undefined }));
    expect(tabs(false)).not.toContain("Reviews");
    expect(tabs(true)).toContain("Reviews");
  });
});

describe("server-backed navigation availability", () => {
  it("keeps only connected destinations enabled for signed-in sessions", () => {
    const enabled = [...workNavigation, ...knowledgeNavigation, adminNavigation]
      .filter((item) => !navigationDisabled(item, true)).map((item) => item.label);
    expect(enabled).toEqual(["Home", "Knowledge Base", "Workspace", "Publishing", "Graph", "Reviews", "Administration"]);
  });

  it("shows no unavailable Integrations destination", () => {
    const items = [...workNavigation, ...knowledgeNavigation, adminNavigation];
    expect(items.map((item) => item.label)).not.toContain("Integrations");
    expect(items.filter((item) => navigationDisabled(item, false))).toEqual([]);
  });
});

describe("Home as the start page", () => {
  it("opens Home first and caps the phone tab bar to primary destinations (max 5 tabs)", () => {
    expect(workNavigation[0]).toEqual(expect.objectContaining({ label: "Home", view: "knowledge", icon: "home" }));
    expect([...workNavigation, ...knowledgeNavigation].map((item) => item.view)).not.toContain("my-work");
    const withReviews = render(createElement(MobileTabIsland, {
      activeView: "knowledge", knowledgeSection: "master-list", authenticated: true, showAdmin: true,
      showReviews: true, assignedReviewCount: 3, onNavigate: () => undefined,
    }));
    const buttons = Array.from(withReviews.container.querySelectorAll("button"));
    expect(buttons.map((button) => button.getAttribute("aria-label")))
      .toEqual(["Home", "Knowledge Base", "Workspace", "Publishing", "Reviews, 3 assigned"]);
    expect(buttons[0]?.getAttribute("aria-current")).toBeNull();
    expect(buttons[1]?.getAttribute("aria-current")).toBe("page");
    withReviews.rerender(createElement(MobileTabIsland, {
      activeView: "knowledge", knowledgeSection: "home", authenticated: true, showAdmin: false,
      showReviews: false, onNavigate: () => undefined,
    }));
    const memberButtons = Array.from(withReviews.container.querySelectorAll("button"));
    expect(memberButtons.map((button) => button.getAttribute("aria-label")))
      .toEqual(["Home", "Knowledge Base", "Workspace", "Publishing"]);
    expect(memberButtons[0]?.getAttribute("aria-current")).toBe("page");
    expect(memberButtons[1]?.getAttribute("aria-current")).toBeNull();
  });
});
