// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, type OrganizationDeletionPreview, type RootOrganization } from "../src/shared/api-client";

const api = vi.hoisted(() => ({
  createRootOrganization: vi.fn(),
  getOrganizationDeletionPreview: vi.fn(),
  getOrganizationDeletionState: vi.fn(),
  scheduleOrganizationDeletion: vi.fn(),
  cancelOrganizationDeletion: vi.fn(),
  listOrganizationDeletionReceipts: vi.fn(),
  retryOrganizationDeletion: vi.fn(),
}));
vi.mock("../src/shared/api-client", async () => ({ ...(await vi.importActual("../src/shared/api-client")), ...api }));

const { OrganizationsPage } = await import("../src/root-workspace/OrganizationsPage");

const acmeId = "11111111-1111-4111-8111-111111111111";
const operationId = "33333333-3333-4333-8333-333333333333";
function org(id: string, name: string, status: string): RootOrganization {
  return { id, name, status, createdAt: "2026-11-30T00:00:00.000Z", memberCount: 3, departmentCount: 1,
    pendingReviewCount: 0, unreadNoticeCount: 0, iamAdminCount: 1 };
}
const acme = org(acmeId, "Acme", "ACTIVE");
const pending = org("22222222-2222-4222-8222-222222222222", "Pending Co", "PENDING_DELETION");

function preview(available = true, reason = "CLEANUP_NOT_AVAILABLE"): OrganizationDeletionPreview {
  return { organization: { id: acmeId, name: "Acme", status: "ACTIVE" }, revision: "rev-1", recoveryWindowHours: 720,
    scheduling: available ? { available: true } : { available: false, reason },
    impact: { memberCount: 3, departmentCount: 1, documentCount: 4, publishedVersionCount: 2, privateItemCount: 5,
      pendingReviewCount: 1, activeIndexJobCount: 0, conversationCount: 2, pendingInvitationCount: 1 } };
}

function renderPage(organizations: RootOrganization[] = [acme, pending]) {
  const onLifecycleChanged = vi.fn(async () => undefined);
  render(createElement(OrganizationsPage, { platform: "web", organizations, onOpen: vi.fn(), onCreated: vi.fn(),
    onLifecycleChanged }));
  return { onLifecycleChanged };
}

async function openDelete() {
  fireEvent.click(screen.getByRole("button", { name: "Actions for Acme" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Delete organization" }));
  return screen.findByRole("dialog", { name: "Delete organization" });
}

function fill(dialog: HTMLElement, values: { name?: string; reason?: string; acknowledge?: boolean; password?: string } = {}) {
  fireEvent.change(within(dialog).getByLabelText(/to confirm/), { target: { value: values.name ?? "Acme" } });
  fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: values.reason ?? "Retired client" } });
  if (values.acknowledge ?? true) fireEvent.click(within(dialog).getByRole("checkbox"));
  fireEvent.change(within(dialog).getByLabelText("Your Root password"), { target: { value: values.password ?? "secret" } });
}

beforeEach(() => {
  api.getOrganizationDeletionPreview.mockResolvedValue(preview());
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Root organization deletion (ADR 0044 slice 1)", () => {
  it("retries a failed purge without offering cancellation and clears the password", async () => {
    const purging = org(pending.id, "Pending Co", "PURGING");
    const state = { organization: { id: pending.id, name: pending.name, status: "PURGING" }, revision: "rev",
      operation: { id: operationId, requestedAt: "2026-11-30T00:00:00.000Z", deleteAfter: "2026-12-30T00:00:00.000Z",
        previousStatus: "ACTIVE", stage: "FAILED", canCancel: false }, checkedAt: "2026-12-31T00:00:00.000Z" };
    api.getOrganizationDeletionState.mockResolvedValueOnce(state).mockResolvedValueOnce({
      ...state, operation: { ...state.operation, stage: "FILES" },
    });
    api.retryOrganizationDeletion.mockResolvedValue(undefined);
    renderPage([purging]);
    fireEvent.click(screen.getByRole("button", { name: "Actions for Pending Co" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "View deletion" }));
    const dialog = await screen.findByRole("dialog", { name: "Deletion of Pending Co" });
    expect(await within(dialog).findByText(/cleanup paused after several attempts/i)).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Cancel deletion" })).toBeNull();
    fireEvent.change(within(dialog).getByLabelText("Your Root password"), { target: { value: "synthetic" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry cleanup" }));
    expect(await within(dialog).findByText("Removing stored files")).toBeTruthy();
    expect(api.retryOrganizationDeletion).toHaveBeenCalledWith("web", pending.id, operationId, "synthetic");
    expect(within(dialog).queryByLabelText("Your Root password")).toBeNull();
  });

  it("shows a receipt after the last organization has gone", async () => {
    api.listOrganizationDeletionReceipts.mockResolvedValue([{
      organizationId: acmeId, operationId, completedAt: "2026-12-30T00:00:00.000Z",
      backupExpiresAt: "2027-06-30T00:00:00.000Z",
    }]);
    renderPage([]);
    fireEvent.click(screen.getByRole("button", { name: /^Deletion 0$/ }));
    fireEvent.click(screen.getByRole("button", { name: "Deletion receipts" }));
    const dialog = await screen.findByRole("dialog", { name: "Deletion receipts" });
    expect(await within(dialog).findByText("Last backup expires by")).toBeTruthy();
    expect(within(dialog).getByText(operationId)).toBeTruthy();
  });

  it("offers deletion from a labelled Actions menu and closes it with Escape", () => {
    renderPage();
    const trigger = screen.getByRole("button", { name: "Actions for Acme" });
    fireEvent.click(trigger);
    const menu = screen.getByRole("menu", { name: "Actions for Acme" });
    expect(within(menu).getByRole("menuitem", { name: "Delete organization" })).toBeTruthy();
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("keeps the open Actions menu outside any clipping box in the real stylesheet", () => {
    // The menu opens above its button; a `span` rule in the card footer once clipped it, so a click showed nothing.
    const style = document.createElement("style");
    style.textContent = readFileSync(resolve(__dirname, "../src/styles/system-console.css"), "utf8");
    document.head.append(style);
    try {
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Actions for Acme" }));
      const menu = screen.getByRole("menu", { name: "Actions for Acme" });
      const card = menu.closest("li")!;
      for (let element = menu.parentElement; element && element !== card; element = element.parentElement) {
        expect(getComputedStyle(element).overflow, element.className).not.toBe("hidden");
      }
    } finally {
      style.remove();
    }
  });

  it("shows pending organizations under the Deletion filter with a closed Open button", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /^Deletion/ }));
    const card = screen.getByRole("listitem", { name: "Pending Co" });
    expect(within(card).getByText("Deletion scheduled")).toBeTruthy();
    expect((within(card).getByRole("button", { name: "Open" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(card).getByRole("button", { name: "Actions for Pending Co" }));
    expect(screen.getByRole("menuitem", { name: "View deletion" })).toBeTruthy();
  });

  it("previews aggregate impact, warns about private items and keeps scheduling unavailable when the server says so", async () => {
    api.getOrganizationDeletionPreview.mockResolvedValue(preview(false));
    renderPage();
    const dialog = await openDelete();
    expect(await within(dialog).findByText("5 private items")).toBeTruthy();
    expect(within(dialog).getByText(/Organization ID 11111111/)).toBeTruthy();
    expect(within(dialog).getByText(/Private items are deleted too/)).toBeTruthy();
    expect(within(dialog).getByText(/can’t be scheduled on this installation yet/)).toBeTruthy();
    expect(within(dialog).getByLabelText("Your Root password").matches(":disabled")).toBe(true);
    expect((within(dialog).getByRole("button", { name: "Delete organization" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("enables scheduling only with the exact name, a reason, the acknowledgement and a password", async () => {
    api.scheduleOrganizationDeletion.mockResolvedValue({ id: operationId, status: "PENDING_DELETION",
      requestedAt: "2026-12-02T08:00:00.000Z", deleteAfter: "2027-01-01T08:00:00.000Z", replayed: false });
    const { onLifecycleChanged } = renderPage();
    const dialog = await openDelete();
    await within(dialog).findByText("5 private items");
    const submit = within(dialog).getByRole("button", { name: "Delete organization" }) as HTMLButtonElement;
    fill(dialog, { name: "acme" });
    expect(submit.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/to confirm/), { target: { value: " Acme " } });
    expect(submit.disabled).toBe(false);
    fireEvent.click(within(dialog).getByRole("checkbox"));
    expect(submit.disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("checkbox"));
    fireEvent.click(submit);
    await waitFor(() => expect(onLifecycleChanged).toHaveBeenCalled());
    expect(api.scheduleOrganizationDeletion).toHaveBeenCalledWith("web", acmeId, { confirmationName: "Acme",
      reason: "Retired client", password: "secret", acknowledgePrivateItems: true, expectedRevision: "rev-1" },
    expect.stringMatching(/^[0-9a-f-]{36}$/));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("reuses the idempotency key after an uncertain result and clears the password", async () => {
    api.scheduleOrganizationDeletion.mockRejectedValueOnce(new ApiError(0, "Couldn’t confirm this action."));
    renderPage();
    const dialog = await openDelete();
    await within(dialog).findByText("5 private items");
    fill(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete organization" }));
    expect(await within(dialog).findByText(/couldn’t confirm whether deletion was scheduled/)).toBeTruthy();
    expect((within(dialog).getByLabelText("Your Root password") as HTMLInputElement).value).toBe("");
    api.scheduleOrganizationDeletion.mockRejectedValueOnce(new ApiError(400, "The password is incorrect.", "INCORRECT_PASSWORD"));
    fireEvent.change(within(dialog).getByLabelText("Your Root password"), { target: { value: "again" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete organization" }));
    expect(await within(dialog).findByText("The password is incorrect.")).toBeTruthy();
    const keys = api.scheduleOrganizationDeletion.mock.calls.map((call) => call[3]);
    expect(keys[0]).toBe(keys[1]);
  });

  it("reloads the preview with a new key when the organization changed", async () => {
    api.scheduleOrganizationDeletion.mockRejectedValueOnce(new ApiError(409,
      "This organization changed after you opened the preview. Review it again.", "STALE_REVISION"));
    renderPage();
    const dialog = await openDelete();
    await within(dialog).findByText("5 private items");
    fill(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete organization" }));
    expect(await within(dialog).findByText(/changed after you opened the preview/)).toBeTruthy();
    await waitFor(() => expect(api.getOrganizationDeletionPreview).toHaveBeenCalledTimes(2));
    fireEvent.change(within(dialog).getByLabelText("Your Root password"), { target: { value: "secret" } });
    api.scheduleOrganizationDeletion.mockResolvedValueOnce({ id: operationId, status: "PENDING_DELETION",
      requestedAt: "2026-12-02T08:00:00.000Z", deleteAfter: "2027-01-01T08:00:00.000Z", replayed: false });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete organization" }));
    await waitFor(() => expect(api.scheduleOrganizationDeletion).toHaveBeenCalledTimes(2));
    const keys = api.scheduleOrganizationDeletion.mock.calls.map((call) => call[3]);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it("shows a preview failure with a retry and never a confirmation form", async () => {
    api.getOrganizationDeletionPreview.mockRejectedValueOnce(new ApiError(0, "Connection unavailable."));
    renderPage();
    const dialog = await openDelete();
    expect(await within(dialog).findByText("Connection unavailable.")).toBeTruthy();
    expect(within(dialog).queryByLabelText("Your Root password")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(await within(dialog).findByText("5 private items")).toBeTruthy();
  });

  it("shows the exact deadline and cancels with the Root password", async () => {
    api.getOrganizationDeletionState.mockResolvedValue({ organization: { id: pending.id, name: "Pending Co",
      status: "PENDING_DELETION" }, revision: "rev-2", checkedAt: "2026-12-02T09:00:00.000Z", operation: { id: operationId,
      requestedAt: "2026-12-02T08:00:00.000Z", deleteAfter: "2027-01-01T08:00:00.000Z", previousStatus: "ARCHIVED",
      stage: "WAITING", canCancel: true }, notices: { queued: 1, accepted: 2, failed: 1 } });
    api.cancelOrganizationDeletion.mockResolvedValue({ status: "ARCHIVED" });
    const { onLifecycleChanged } = renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Actions for Pending Co" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "View deletion" }));
    const dialog = await screen.findByRole("dialog", { name: "Deletion of Pending Co" });
    expect(await within(dialog).findByText(/Returns to archived/)).toBeTruthy();
    expect(within(dialog).getByText(/1 January 2027/)).toBeTruthy();
    expect(within(dialog).getByText("2 of 4 sent · 1 waiting · 1 not sent")).toBeTruthy();
    const cancel = within(dialog).getByRole("button", { name: "Cancel deletion" }) as HTMLButtonElement;
    expect(cancel.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Your Root password"), { target: { value: "secret" } });
    fireEvent.click(cancel);
    await waitFor(() => expect(onLifecycleChanged).toHaveBeenCalled());
    expect(api.cancelOrganizationDeletion).toHaveBeenCalledWith("web", pending.id, operationId, "secret");
  });

  it("says deletion is due without offering cancellation after the deadline", async () => {
    api.getOrganizationDeletionState.mockResolvedValue({ organization: { id: pending.id, name: "Pending Co",
      status: "PENDING_DELETION" }, revision: "rev-2", checkedAt: "2027-01-02T09:00:00.000Z", operation: { id: operationId,
      requestedAt: "2026-12-02T08:00:00.000Z", deleteAfter: "2027-01-01T08:00:00.000Z", previousStatus: "ACTIVE",
      stage: "WAITING", canCancel: false } });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Actions for Pending Co" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "View deletion" }));
    const dialog = await screen.findByRole("dialog", { name: "Deletion of Pending Co" });
    expect(await within(dialog).findByText(/Deletion due — cleanup hasn’t started yet/)).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Cancel deletion" })).toBeNull();
    expect(within(dialog).queryByLabelText("Your Root password")).toBeNull();
  });
  it("holds focus in the dialog while it loads, then moves to its controls and back to Actions on close", async () => {
    let resolveState: (value: unknown) => void = () => undefined;
    api.getOrganizationDeletionState.mockReturnValue(new Promise((resolve) => { resolveState = resolve; }));
    renderPage();
    const actions = screen.getByRole("button", { name: "Actions for Pending Co" });
    fireEvent.click(actions);
    fireEvent.click(screen.getByRole("menuitem", { name: "View deletion" }));
    const dialog = await screen.findByRole("dialog", { name: "Deletion of Pending Co" });
    expect(document.activeElement).toBe(dialog);
    resolveState({ organization: { id: pending.id, name: "Pending Co", status: "PENDING_DELETION" }, revision: "rev-2",
      checkedAt: "2026-12-02T09:00:00.000Z", operation: { id: operationId, requestedAt: "2026-12-02T08:00:00.000Z",
        deleteAfter: "2027-01-01T08:00:00.000Z", previousStatus: "ACTIVE", stage: "WAITING", canCancel: true } });
    await within(dialog).findByLabelText("Your Root password");
    await waitFor(() => expect(dialog.contains(document.activeElement) && document.activeElement !== dialog).toBe(true));
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(actions);
  });

  it("refreshes the list when a cancellation whose response was lost turns out to have committed", async () => {
    const waiting = { organization: { id: pending.id, name: "Pending Co", status: "PENDING_DELETION" }, revision: "rev-2",
      checkedAt: "2026-12-02T09:00:00.000Z", operation: { id: operationId, requestedAt: "2026-12-02T08:00:00.000Z",
        deleteAfter: "2027-01-01T08:00:00.000Z", previousStatus: "ACTIVE", stage: "WAITING", canCancel: true } };
    api.getOrganizationDeletionState.mockResolvedValueOnce(waiting).mockResolvedValueOnce({ ...waiting,
      organization: { ...waiting.organization, status: "ACTIVE" }, revision: "rev-3", operation: null });
    api.cancelOrganizationDeletion.mockRejectedValueOnce(new ApiError(0, "Couldn’t confirm this action."));
    const { onLifecycleChanged } = renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Actions for Pending Co" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "View deletion" }));
    const dialog = await screen.findByRole("dialog", { name: "Deletion of Pending Co" });
    fireEvent.change(await within(dialog).findByLabelText("Your Root password"), { target: { value: "secret" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel deletion" }));
    await waitFor(() => expect(onLifecycleChanged).toHaveBeenCalled());
    expect(api.getOrganizationDeletionState).toHaveBeenCalledTimes(2);
  });
  it("explains that scheduling needs email when the installation has none", async () => {
    api.getOrganizationDeletionPreview.mockResolvedValue(preview(false, "MAIL_NOT_CONFIGURED"));
    renderPage();
    const dialog = await openDelete();
    expect(await within(dialog).findByText(/members are told by email, and email isn’t configured/)).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "Delete organization" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
