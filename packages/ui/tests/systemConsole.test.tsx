// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArdenShell } from "../src/app/ArdenShell";
import { SystemConsolePage } from "../src/system-console/SystemConsolePage";
import type { CurrentSession } from "../src/shared/api-client";

const api = vi.hoisted(() => ({
  restoreSession: vi.fn(),
  getSystemSetupStatus: vi.fn(async () => ({ needsInitialSetup: false, hasOrganizations: true })),
  restoreSystemSession: vi.fn(async () => null),
  completeSystemSetup: vi.fn(),
  systemSignIn: vi.fn(),
  systemSignOut: vi.fn(async () => undefined),
  getSystemConsoleReport: vi.fn(),
  listRootOrganizations: vi.fn(async () => []),
  getSystemConsoleOrganization: vi.fn(),
}));

vi.mock("../src/shared/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/shared/api-client")>();
  return { ...actual, ...api };
});

const organizationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const systemSession = {
  administrator: { id: "44444444-4444-4444-8444-444444444444", email: "sysadmin@arden.local", fullName: "System Operator",
    canManageSystemAdmins: true },
  sessionExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
};

describe("System Console", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.restoreAllMocks();
    window.history.replaceState(null, "", "/");
  });

  it.each(["web", "desktop"] as const)("shows org reports and detail as read-only pages on %s", async platform => {
    api.getSystemConsoleReport.mockImplementation(async (_platform: string, report: string) => {
      if (report === "organizations") {
        return { items: [{ id: organizationId, name: "Northwind", status: "ACTIVE", drafts: 2, published: 4, openCases: 1 }], total: 1 };
      }
      return { organizations: { total: 1, active: 1 }, knowledge: { drafts: 2, publications: 4 } };
    });
    api.getSystemConsoleOrganization.mockResolvedValue({
      id: organizationId, name: "Northwind", status: "ACTIVE", storageBytes: 1024,
      contributions: { approved: 3 }, openCases: 1,
    });

    render(createElement(SystemConsolePage, { platform, onSignOut: vi.fn() }));
    expect(await screen.findByRole("heading", { name: "Overview" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Organizations$/ }));
    expect(await screen.findByText("Northwind")).toBeTruthy();
    expect(within(screen.getByRole("table")).getByRole("cell", { name: "Active" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(await screen.findByRole("heading", { name: "Organization details" })).toBeTruthy();
    expect(await screen.findByText("Referenced storage (bytes)")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Create organization|Edit organization|Suspend organization|Grant access/ })).toBeNull();
    expect(api.getSystemConsoleOrganization).toHaveBeenCalledWith(platform, organizationId, expect.objectContaining({
      from: expect.any(String), to: expect.any(String),
    }));
  });

  it("rejects overlong custom ranges while allowing a one-day report", async () => {
    api.getSystemConsoleReport.mockResolvedValue({ organizations: { total: 1 } });
    render(createElement(SystemConsolePage, { platform: "web", onSignOut: vi.fn() }));
    await screen.findByRole("heading", { name: "Overview" });
    const before = api.getSystemConsoleReport.mock.calls.length;
    fireEvent.change(screen.getByLabelText("Date range"), { target: { value: "custom" } });
    const from = screen.getByLabelText("From");
    const to = screen.getByLabelText("To");
    fireEvent.change(from, { target: { value: "2024-01-01" } });
    fireEvent.change(to, { target: { value: "2026-01-01" } });
    expect(await screen.findByRole("alert")).toBeTruthy();
    await waitFor(() => expect(api.getSystemConsoleReport).toHaveBeenCalledTimes(before));

    fireEvent.change(from, { target: { value: "2026-11-23" } });
    fireEvent.change(to, { target: { value: "2026-11-23" } });
    await waitFor(() => expect(api.getSystemConsoleReport).toHaveBeenCalledTimes(before + 1));
  });

  it("routes every report group through its matching read-only endpoint", async () => {
    api.getSystemConsoleReport.mockResolvedValue({});
    render(createElement(SystemConsolePage, { platform: "web", onSignOut: vi.fn() }));
    await screen.findByRole("heading", { name: "Overview" });
    const sections = [
      ["Knowledge", "knowledge"], ["AI usage", "ai-usage"],
      ["Contributions", "contributions"], ["Feedback & reports", "feedback"],
      ["Knowledge quality", "quality"], ["Service health", "health"],
      ["Private AI feedback", "private-feedback"],
    ] as const;
    for (const [label, endpoint] of sections) {
      fireEvent.click(screen.getByRole("button", { name: label, exact: true }));
      await waitFor(() => expect(api.getSystemConsoleReport).toHaveBeenLastCalledWith("web", endpoint, expect.objectContaining({
        from: expect.any(String), to: expect.any(String),
      })));
    }
  });

  it("opens the Console only from a restored isolated System Admin session", async () => {
    api.restoreSession.mockResolvedValue(null);
    api.restoreSystemSession.mockResolvedValue(systemSession);
    api.getSystemConsoleReport.mockResolvedValue({ organizations: { total: 0 } });

    render(createElement(ArdenShell, { platform: "web" }));
    // Decision 0041 and G1: Root lands on the Root workspace's organization list.
    expect(await screen.findByRole("heading", { name: "Organizations" })).toBeTruthy();
    expect(window.location.pathname).toBe("/root");
    await waitFor(() => expect(api.listRootOrganizations).toHaveBeenCalled());
  });

  it("keeps a member session out of the Console even when a System Admin cookie also exists", async () => {
    window.history.replaceState(null, "", "/workspaces");
    api.restoreSession.mockResolvedValue({
      actor: { id: "11111111-1111-4111-8111-111111111111", email: "member@example.test", emailVerified: true },
      account: { passwordSetupRequired: false },
      memberships: [{ organization: { id: organizationId, name: "Northwind" }, status: "active",
        roleCodes: ["MEMBER"], canUsePrivateWorkspace: true }],
    } satisfies CurrentSession);
    api.restoreSystemSession.mockResolvedValue(systemSession);

    render(createElement(ArdenShell, { platform: "web" }));
    expect(await screen.findByRole("heading", { name: /choose your workspace/i })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Overview" })).toBeNull();
  });

  it("keeps a password-recovery link on its page instead of restoring the System Console", async () => {
    window.history.replaceState(null, "", "/reset-password");
    api.restoreSession.mockResolvedValue(null);
    api.restoreSystemSession.mockResolvedValue(systemSession);

    render(createElement(ArdenShell, { platform: "web" }));
    await waitFor(() => expect(api.restoreSystemSession).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText(/Loading Arden/)).toBeNull());
    expect(screen.queryByRole("heading", { name: "Overview" })).toBeNull();
    expect(api.getSystemConsoleReport).not.toHaveBeenCalled();
  });

  it("pages contribution and quality rows like the organization list", async () => {
    api.getSystemConsoleReport.mockImplementation(async (_platform: string, report: string) => report === "contributions"
      ? { page: 1, pageSize: 25, total: 30, items: [{ organizationId, departmentId: null, submitted: 3, approved: 2, rejected: 0, pending: 1 }] }
      : {});
    render(createElement(SystemConsolePage, { platform: "web", onSignOut: vi.fn() }));
    await screen.findByRole("heading", { name: "Overview" });
    fireEvent.click(screen.getByRole("button", { name: /Contributions/ }));
    expect(await screen.findByText("30 rows")).toBeTruthy();
    expect(api.getSystemConsoleReport).toHaveBeenLastCalledWith("web", "contributions", expect.objectContaining({ page: 1, pageSize: 25 }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(api.getSystemConsoleReport).toHaveBeenLastCalledWith("web", "contributions",
      expect.objectContaining({ page: 2 })));
  });

  it("lays the Overview out as a dashboard with key figures and part-to-whole bars", async () => {
    api.getSystemConsoleReport.mockResolvedValue({
      organizations: { total: 10, active: 8, suspended: 1, archived: 1 },
      knowledge: { drafts: 45, archivedDrafts: 7 },
      publications: { current: 17, expired: 1 },
      contributions: { pending: 5, approved: 21, rejected: 1 },
      ai: { calls: 1284, inputTokens: null, outputTokens: null, estimatedCostMicroUsd: null, usageComplete: false },
      feedback: { positive: 0, negative: 0 },
    });
    render(createElement(SystemConsolePage, { platform: "web", embedded: "reports" }));
    const kpis = await screen.findByRole("region", { name: "Key figures" });
    const tile = (name: string) => within(kpis).getByRole("group", { name });
    expect(within(tile("Organizations")).getByText("10")).toBeTruthy();
    expect(within(tile("Organizations")).getByText("8 active")).toBeTruthy();
    expect(within(tile("Waiting for review")).getByText("5")).toBeTruthy();
    expect(within(tile("AI requests")).getByText("1,284")).toBeTruthy();
    expect(within(tile("AI requests")).getByText("Cost unavailable: usage data incomplete")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Organizations by status: Active 8 (80%), Suspended 1 (10%), Archived 1 (10%)" })).toBeTruthy();
    const outcomes = screen.getByRole("region", { name: "Contribution outcomes" });
    expect(within(outcomes).getByText("Last 30 days")).toBeTruthy();
    expect(within(outcomes).getByRole("meter", { name: "Approved" }).getAttribute("aria-valuenow")).toBe("21");
    expect(within(screen.getByRole("region", { name: "Answer feedback" })).getByText("No ratings in this period.")).toBeTruthy();
    expect(screen.queryByText(/Tổ chức|Kho tri thức|Insufficient data/)).toBeNull();
  });

  it("shows Service health as an overall verdict with service and queue cards, refreshed on demand", async () => {
    api.getSystemConsoleReport.mockResolvedValue({
      database: { status: "ok", latencyMs: 5 },
      indexing: { status: "degraded", pending: 2, running: 0, failed: 1, oldestPendingSeconds: 372 },
      notifications: { status: "ok", pending: 0, failed: 0, oldestPendingSeconds: null },
      auth: { status: "ok", latencyMs: 7 },
      ardenAi: { status: "unavailable", latencyMs: 1500 },
    });
    render(createElement(SystemConsolePage, { platform: "web", embedded: "health" }));
    expect(await screen.findByRole("heading", { name: "2 checks need attention" })).toBeTruthy();
    expect(screen.queryByLabelText("Date range")).toBeNull();
    const ai = screen.getByRole("region", { name: "Arden-AI" });
    expect(within(ai).getByText("Unavailable")).toBeTruthy();
    expect(within(ai).getByText("1,500 ms")).toBeTruthy();
    const indexing = screen.getByRole("region", { name: "Indexing queue" });
    expect(within(indexing).getByText("Degraded")).toBeTruthy();
    expect(within(indexing).getByText("6m 12s")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Notification queue" })).getByText("Nothing waiting")).toBeTruthy();
    const calls = api.getSystemConsoleReport.mock.calls.length;
    api.getSystemConsoleReport.mockResolvedValueOnce({
      database: { status: "ok", latencyMs: 4 }, auth: { status: "ok", latencyMs: 6 }, ardenAi: { status: "ok", latencyMs: 9 },
      indexing: { status: "ok", pending: 0, running: 0, failed: 0, oldestPendingSeconds: null },
      notifications: { status: "ok", pending: 0, failed: 0, oldestPendingSeconds: null },
    });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(api.getSystemConsoleReport).toHaveBeenCalledTimes(calls + 1));
    expect(await screen.findByRole("heading", { name: "All systems operational" })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Arden-AI" })).getByText("9 ms")).toBeTruthy();
  });

  it("checks health even when a hidden custom range is invalid, and offers Retry after a failure", async () => {
    api.getSystemConsoleReport.mockResolvedValue({ organizations: { total: 1 } });
    render(createElement(SystemConsolePage, { platform: "web", onSignOut: vi.fn() }));
    await screen.findByRole("heading", { name: "Overview" });
    fireEvent.change(screen.getByLabelText("Date range"), { target: { value: "custom" } });
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2024-01-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-01-01" } });
    expect(await screen.findByRole("alert")).toBeTruthy();

    api.getSystemConsoleReport.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(screen.getByRole("button", { name: "Service health", exact: true }));
    await waitFor(() => expect(api.getSystemConsoleReport).toHaveBeenLastCalledWith("web", "health", expect.objectContaining({
      from: expect.any(String), to: expect.any(String),
    })));
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn’t load the report.");

    api.getSystemConsoleReport.mockResolvedValueOnce({ database: { status: "ok", latencyMs: 3 } });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("region", { name: "Database" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the organization route for a member session", async () => {
    window.history.replaceState(null, "", "/workspaces");
    api.restoreSession.mockResolvedValue({
      actor: { id: "33333333-3333-4333-8333-333333333333", email: "member@example.test", emailVerified: true },
      account: { passwordSetupRequired: false },
      memberships: [{ organization: { id: organizationId, name: "Northwind" }, status: "active",
        roleCodes: ["MEMBER"], canUsePrivateWorkspace: true }],
    } satisfies CurrentSession);

    render(createElement(ArdenShell, { platform: "web" }));
    expect(await screen.findByRole("heading", { name: /choose your workspace/i })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Overview" })).toBeNull();
    expect(api.getSystemConsoleReport).not.toHaveBeenCalled();
  });

  it("tells an account without an organization to ask for an invitation (decision 0041)", async () => {
    api.restoreSession.mockResolvedValue({
      actor: { id: "22222222-2222-4222-8222-222222222222", email: "dedicated@example.test", emailVerified: true },
      account: { passwordSetupRequired: false },
      memberships: [],
    } satisfies CurrentSession);

    render(createElement(ArdenShell, { platform: "web" }));
    expect(await screen.findByRole("heading", { name: /account setup complete/i })).toBeTruthy();
    expect(screen.getByText(/ask your organization’s administrator to invite you/i)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /create your organization/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /create an organization instead/i })).toBeNull();
    expect(api.getSystemConsoleReport).not.toHaveBeenCalled();
  });

  it("opens First-Time System Admin Setup automatically on a fresh installation and enters the Console after setup", async () => {
    api.restoreSession.mockResolvedValue(null);
    api.getSystemSetupStatus.mockResolvedValue({ needsInitialSetup: true, hasOrganizations: false });
    api.restoreSystemSession.mockResolvedValue(null);
    api.completeSystemSetup.mockResolvedValue({
      administrator: {
        id: "44444444-4444-4444-8444-444444444444",
        email: "sysadmin@arden.local",
        fullName: "System Operator",
        canManageSystemAdmins: true,
      },
      sessionExpiresAt: "2026-11-27T00:00:00.000Z",
    });
    api.getSystemConsoleReport.mockResolvedValue({ organizations: { total: 0 } });

    render(createElement(ArdenShell, { platform: "web" }));
    expect(await screen.findByRole("heading", { name: /create root/i })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("One-time setup token"), { target: { value: "valid-setup-token-123456" } });
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "System Operator" } });
    fireEvent.change(screen.getByLabelText("Root email"), { target: { value: "sysadmin@arden.local" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "StrongPassword!1" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "StrongPassword!1" } });
    fireEvent.click(screen.getByRole("button", { name: "Create Root" }));

    expect(await screen.findByRole("heading", { name: "Organizations" })).toBeTruthy();
    expect(window.location.pathname).toBe("/root");
    expect(api.completeSystemSetup).toHaveBeenCalledWith("web", {
      setupToken: "valid-setup-token-123456",
      email: "sysadmin@arden.local",
      fullName: "System Operator",
      password: "StrongPassword!1",
    });
  });

  it("keeps member sign-in on / when organizations already exist while allowing /system/setup to initialize System Admin", async () => {
    api.restoreSession.mockResolvedValue(null);
    api.getSystemSetupStatus.mockResolvedValue({ needsInitialSetup: true, hasOrganizations: true });
    api.restoreSystemSession.mockResolvedValue(null);

    render(createElement(ArdenShell, { platform: "web" }));
    expect(await screen.findByRole("heading", { name: /sign in to your account/i })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /^create root$/i }));
    expect(await screen.findByRole("heading", { name: /create root/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /back to member sign in/i })).toBeTruthy();
  });

  it("accepts a setup token up to the API's 512-character limit", async () => {
    window.history.replaceState(null, "", "/system/setup");
    api.restoreSession.mockResolvedValue(null);
    api.getSystemSetupStatus.mockResolvedValue({ needsInitialSetup: true, hasOrganizations: true });
    api.restoreSystemSession.mockResolvedValue(null);
    render(createElement(ArdenShell, { platform: "web" }));
    const token = await screen.findByLabelText("One-time setup token");
    expect(token.getAttribute("maxlength")).toBe("512");
    expect(screen.getByLabelText("Password").getAttribute("maxlength")).toBe("100");
  });

  it("redirects /system/setup to System Admin sign-in when initial setup is already completed", async () => {
    window.history.replaceState(null, "", "/system/setup");
    api.restoreSession.mockResolvedValue(null);
    api.getSystemSetupStatus.mockResolvedValue({ needsInitialSetup: false, hasOrganizations: true });
    api.restoreSystemSession.mockResolvedValue(null);

    render(createElement(ArdenShell, { platform: "web" }));
    expect(await screen.findByRole("heading", { name: /root sign in/i })).toBeTruthy();
    expect(screen.getByText(/root has already been created/i)).toBeTruthy();
  });
});
