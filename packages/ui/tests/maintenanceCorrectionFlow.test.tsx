// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement, useEffect, useRef, useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArdenShell } from "../src/app/ArdenShell";
import { ServerKnowledgeFeaturePage } from "../src/knowledge/ServerKnowledgeFeaturePage";
import { NotificationBell } from "../src/notifications/NotificationBell";
import * as api from "../src/shared/api-client";
import * as maintenance from "../src/maintenance/maintenance-client";
import * as directShareApi from "../src/shared/direct-share-api";
import * as privateApi from "../src/shared/private-workspace-api";
import { installTestDialogs } from "./dialogTestSupport";

const editorSpy = vi.hoisted(() => ({
  mounts: 0,
  unmounts: 0,
  lastActive: undefined as boolean | undefined,
  onSave: null as null | ((file: File) => Promise<boolean>),
}));

vi.mock("../src/maintenance/localPdfCorrectionAvailability", () => ({
  localPdfCorrectionAvailable: true,
}));

vi.mock("../src/maintenance/CorrectionPdfEditor", () => ({
  default: function StubCorrectionPdfEditor({ title, active = true, onDirtyChange, onSave, onClose }: {
    title: string;
    base64: string;
    active?: boolean;
    onDirtyChange?: (dirty: boolean) => void;
    onSave: (file: File) => Promise<boolean>;
    onClose: () => void;
  }) {
    const [note, setNote] = useState("");
    const dialogRef = useRef<HTMLDialogElement>(null);
    editorSpy.lastActive = active;
    editorSpy.onSave = onSave;
    useEffect(() => {
      editorSpy.mounts += 1;
      return () => {
        editorSpy.unmounts += 1;
        onDirtyChange?.(false);
      };
    }, [onDirtyChange]);
    useEffect(() => {
      const node = dialogRef.current;
      if (!node) return;
      if (active) {
        if (!node.open) node.showModal();
      } else if (node.open) {
        node.close();
      }
    }, [active]);
    return <dialog ref={dialogRef} aria-label={`Stub PDF editor for ${title}`}>
      <p data-testid="stub-pdf-note">{note || "clean"}</p>
      <button type="button" onClick={() => { setNote("unsaved edit"); onDirtyChange?.(true); }}>Make PDF edit</button>
      <button type="button" onClick={onClose}>Close stub editor</button>
    </dialog>;
  },
}));

vi.mock("../src/knowledge/ArdenRichTextEditor", () => import("./richEditorStub"));
vi.mock("../src/knowledge/PdfReader", () => ({
  PdfReader: () => <div data-testid="mock-pdf-reader">PDF viewer</div>,
}));
vi.mock("../src/organization/OrganizationAdminPage", () => ({
  OrganizationAdminPage: ({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void }) => (
    <div>
      <h1>Mock Organization Admin</h1>
      <NotificationBell />
      <button type="button" onClick={() => onDirtyChange?.(true)}>Dirty admin</button>
    </div>
  ),
}));

const pdfDraft: api.KnowledgeDraftRecord = {
  id: "draft-pdf-1",
  title: "Safety Handbook",
  body: "",
  classification: "INTERNAL",
  responsibleDepartmentId: "dept-1",
  hasPublishedVersion: true,
  canDiscardUpdate: true,
  hasPendingSubmission: false,
  targetReaders: { mode: "ORGANIZATION", departmentId: null },
  management: { type: "Guide", version: "1.1", expirationDate: null, changeNote: "Fix step 3" },
  pdfBase64: btoa("%PDF-1.4\n%%EOF\n"),
  currentVersion: {
    id: "draft-ver-1",
    version: 2,
    mimeType: "application/pdf",
    contentHash: "hash-pdf-1",
    body: "",
    createdAt: "2026-12-05T00:00:00Z",
  },
  updatedAt: "2026-12-05T00:00:00Z",
} as unknown as api.KnowledgeDraftRecord;

let restoreDialogs: (() => void) | null = null;

beforeEach(() => {
  restoreDialogs = installTestDialogs();
  editorSpy.mounts = 0;
  editorSpy.unmounts = 0;
  editorSpy.lastActive = undefined;
  editorSpy.onSave = null;
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
  window.sessionStorage.clear();
  window.localStorage.clear();
  vi.spyOn(api, "restoreSession").mockResolvedValue({
    actor: { id: "user-1", email: "admin@example.com", fullName: "Admin" },
    account: { passwordSetupRequired: false },
    memberships: [
      { organization: { id: "org-1", name: "Test Org" }, status: "active", departmentId: "dept-1", roleCodes: ["ORG_ADMIN"], canUsePrivateWorkspace: true },
      { organization: { id: "org-2", name: "Second Org" }, status: "active", departmentId: "dept-1", roleCodes: ["MEMBER"], canUsePrivateWorkspace: true },
    ],
  } as unknown as api.CurrentSession);
  vi.spyOn(api, "apiRequest").mockResolvedValue({ items: [], nextCursor: null });
  vi.spyOn(api, "listKnowledgeDrafts").mockResolvedValue([]);
  vi.spyOn(api, "listUploadedPdfs").mockResolvedValue([]);
  vi.spyOn(api, "listKnowledgeSubmissions").mockResolvedValue([]);
  vi.spyOn(api, "listPublishedKnowledge").mockResolvedValue([]);
  vi.spyOn(api, "listKnowledgeReviewBoard").mockResolvedValue({ items: [], decided: [] });
  vi.spyOn(api, "loadKnowledgeOptions").mockResolvedValue({ departments: [{ id: "dept-1", name: "Operations" }], audiences: [], primaryDepartmentId: "dept-1" });
  vi.spyOn(api, "loadKnowledgeCatalog").mockResolvedValue({ canManage: false, collections: [] });
  vi.spyOn(api, "listPublishedVersions").mockResolvedValue({ items: [] } as never);
  vi.spyOn(api, "loadKnowledgeDraft").mockResolvedValue(pdfDraft);
  vi.spyOn(api, "listNotifications").mockResolvedValue({ items: [], unreadCount: 0, nextCursor: null });
  vi.spyOn(api, "markNotificationRead").mockResolvedValue(undefined as never);
  vi.spyOn(directShareApi, "listSharedWithMe").mockResolvedValue([]);
  vi.spyOn(privateApi, "listPrivateNotes").mockResolvedValue({ items: [], nextCursor: null });
  vi.spyOn(privateApi, "listPrivateCollections").mockResolvedValue([]);
  vi.spyOn(privateApi, "listPrivateTrash").mockResolvedValue([]);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("scrollTo", vi.fn());
  Object.defineProperty(document, "fonts", { configurable: true, value: { ready: Promise.resolve() } });
});

afterEach(() => {
  cleanup();
  restoreDialogs?.();
  restoreDialogs = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("maintenance PDF correction navigation and discard guards", () => {
  it("preserves maintenance correction instructions when discarding Administration edits from a notification", async () => {
    vi.mocked(api.restoreSession).mockResolvedValue({
      actor: { id: "user-1", email: "admin@example.com", fullName: "Admin" },
      account: { passwordSetupRequired: false },
      memberships: [
        { organization: { id: "org-1", name: "Test Org" }, status: "active", departmentId: "dept-1", roleCodes: ["ORG_ADMIN"], canUsePrivateWorkspace: true },
      ],
    } as unknown as api.CurrentSession);
    vi.mocked(api.listNotifications).mockResolvedValue({
      items: [{
        id: "notif-corr-1",
        type: "MAINTENANCE_CASE_UPDATED",
        message: "Update page 3 evacuation number.",
        createdAt: "2026-12-05T10:00:00Z",
        readAt: null,
        target: {
          view: "contribution",
          documentId: pdfDraft.id,
          openDraft: true,
          correction: { contentHash: "hash-pdf-1", page: 3, offset: 0, length: 10 },
        },
      }],
      unreadCount: 1,
      nextCursor: null,
    });
    window.history.replaceState(null, "", "/admin");
    render(createElement(ArdenShell, { platform: "web" }));
    await screen.findByRole("heading", { name: "Mock Organization Admin" });
    fireEvent.click(screen.getByRole("button", { name: "Dirty admin" }));

    fireEvent.click(screen.getByRole("button", { name: /Notifications/i }));
    fireEvent.click(await screen.findByText("Update page 3 evacuation number."));
    expect(await screen.findByRole("heading", { name: "Discard changes?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));

    expect(await screen.findByText("Update page 3 evacuation number.")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Edit PDF" })).toBeTruthy();
  });

  it("prompts before leaving Home or toggling active with unsaved PDF edits and keeps the editor on Keep working", async () => {
    const onDirtyChange = vi.fn();
    const baseProps = {
      platform: "web" as const,
      organizationId: "org-1",
      organizationName: "Test Org",
      view: "knowledge" as const,
      active: true,
      contextOpen: false,
      onToggleContext: vi.fn(),
      onDirtyChange,
    };
    const page = render(createElement(ServerKnowledgeFeaturePage, {
      ...baseProps,
      routeRequest: {
        location: { kind: "draft", id: pdfDraft.id },
        navigationId: "open-corr-1",
        maintenanceCorrection: {
          instruction: "Fix page 3",
          location: { contentHash: "hash-pdf-1", page: 3, offset: 0, length: 10 },
        },
      },
    }));

    fireEvent.click(await screen.findByRole("button", { name: "Edit PDF" }));
    fireEvent.click(await screen.findByRole("button", { name: "Make PDF edit" }));
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));

    // Navigating to Home prompts for confirmation; Keep working preserves the mounted editor and edits.
    page.rerender(createElement(ServerKnowledgeFeaturePage, {
      ...baseProps,
      routeRequest: { location: { kind: "home" }, navigationId: "nav-home-1" },
    }));
    expect(await screen.findByRole("heading", { name: "Discard changes?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep working" }));
    expect(screen.getByTestId("stub-pdf-note").textContent).toBe("unsaved edit");
    expect(editorSpy.mounts).toBe(1);
    expect(editorSpy.unmounts).toBe(0);

    // Toggling active=false -> active=true must not unmount or silently discard edits.
    page.rerender(createElement(ServerKnowledgeFeaturePage, { ...baseProps, active: false }));
    expect(editorSpy.unmounts).toBe(0);
    page.rerender(createElement(ServerKnowledgeFeaturePage, { ...baseProps, active: true }));
    expect(screen.getByTestId("stub-pdf-note").textContent).toBe("unsaved edit");
    expect(editorSpy.mounts).toBe(1);
  });

  it("prompts before switching workspaces or top-level views when PDF editor has unsaved edits in ArdenShell", async () => {
    vi.mocked(api.listNotifications).mockResolvedValue({
      items: [{
        id: "notif-corr-2",
        type: "MAINTENANCE_CASE_UPDATED",
        message: "Fix typo on page 2.",
        createdAt: "2026-12-05T10:00:00Z",
        readAt: null,
        target: {
          view: "contribution",
          documentId: pdfDraft.id,
          openDraft: true,
          correction: { contentHash: "hash-pdf-1", page: 2, offset: 0, length: 8 },
        },
      }],
      unreadCount: 1,
      nextCursor: null,
    });
    render(createElement(ArdenShell, { platform: "web" }));
    // Enter Test Org from the workspace selector (two memberships).
    fireEvent.click(await screen.findByRole("button", { name: /Test Org/i }));
    await screen.findByRole("button", { name: /Workspace: Test Org/i });

    fireEvent.click(screen.getByRole("button", { name: /Notifications/i }));
    fireEvent.click(await screen.findByText("Fix typo on page 2."));
    fireEvent.click(await screen.findByRole("button", { name: "Edit PDF" }));
    fireEvent.click(await screen.findByRole("button", { name: "Make PDF edit" }));

    // Switching workspaces prompts; Keep working preserves editor and edits.
    fireEvent.click(screen.getByRole("button", { name: /Workspace: Test Org/i }));
    expect(await screen.findByRole("heading", { name: "Discard changes?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep working" }));
    expect(screen.getByTestId("stub-pdf-note").textContent).toBe("unsaved edit");
    expect(editorSpy.unmounts).toBe(0);

    // Switching to another top-level view (Administration) prompts; Keep working keeps editor; Discard changes closes it and leaves.
    fireEvent.click(screen.getByRole("button", { name: "Administration" }));
    expect(await screen.findByRole("heading", { name: "Discard changes?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep working" }));
    expect(screen.getByTestId("stub-pdf-note").textContent).toBe("unsaved edit");
    expect(editorSpy.unmounts).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: "Administration" }));
    expect(await screen.findByRole("heading", { name: "Discard changes?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(editorSpy.unmounts).toBe(1));
    expect(await screen.findByRole("heading", { name: "Mock Organization Admin" })).toBeTruthy();
  });

  it("does not reopen the correction editor when a pending save resolves after discard", async () => {
    let resolveSave!: (draft: api.KnowledgeDraftRecord) => void;
    vi.spyOn(api, "replaceKnowledgePdf").mockImplementation(() => new Promise(resolve => { resolveSave = resolve; }));
    const baseProps = {
      platform: "web" as const,
      organizationId: "org-1",
      organizationName: "Test Org",
      view: "knowledge" as const,
      active: true,
      contextOpen: false,
      onToggleContext: vi.fn(),
      discardEpoch: 0,
    };
    const page = render(createElement(ServerKnowledgeFeaturePage, {
      ...baseProps,
      routeRequest: {
        location: { kind: "draft", id: pdfDraft.id },
        navigationId: "open-corr-stale-save",
        maintenanceCorrection: {
          instruction: "Fix page 1",
          location: { contentHash: "hash-pdf-1", page: 1, offset: 0, length: 8 },
        },
      },
    }));

    fireEvent.click(await screen.findByRole("button", { name: "Edit PDF" }));
    fireEvent.click(await screen.findByRole("button", { name: "Make PDF edit" }));
    expect(editorSpy.onSave).not.toBeNull();

    const savePromise = editorSpy.onSave!(new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "safety.pdf", { type: "application/pdf" }));
    page.rerender(createElement(ServerKnowledgeFeaturePage, { ...baseProps, discardEpoch: 1 }));
    await waitFor(() => expect(editorSpy.unmounts).toBe(1));

    resolveSave({ ...pdfDraft, currentVersion: { ...pdfDraft.currentVersion, version: 2 } });
    await savePromise;
    expect(editorSpy.mounts).toBe(1);
    expect(screen.queryByRole("dialog", { name: /Stub PDF editor/ })).toBeNull();
  });

  it("exposes Edit PDF and saves edits when a PDF draft is opened directly from Publishing Drafts without a notification", async () => {
    const unpublishedPdfDraft = { ...pdfDraft, hasPublishedVersion: false };
    vi.mocked(api.listKnowledgeDrafts).mockResolvedValue([{
      id: unpublishedPdfDraft.id,
      title: unpublishedPdfDraft.title,
      mimeType: "application/pdf",
      updatedAt: unpublishedPdfDraft.updatedAt,
      hasPublishedVersion: false,
      hasPendingSubmission: false,
      canDelete: true,
      activeEditor: { isSelf: true, displayName: "Admin", stale: false },
    } as unknown as api.KnowledgeDraftSummary]);
    vi.mocked(api.loadKnowledgeDraft).mockResolvedValue(unpublishedPdfDraft);
    const replaceSpy = vi.spyOn(api, "replaceKnowledgePdf").mockResolvedValue({
      ...unpublishedPdfDraft,
      currentVersion: { ...unpublishedPdfDraft.currentVersion, version: 3 },
    });

    render(createElement(ServerKnowledgeFeaturePage, {
      platform: "web",
      organizationId: "org-1",
      organizationName: "Test Org",
      view: "knowledge",
      active: true,
      contextOpen: false,
      onToggleContext: vi.fn(),
      routeRequest: { location: { kind: "drafts" }, navigationId: "open-drafts-direct" },
    }));

    expect(await screen.findByText("Editing: You")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Safety Handbook/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit PDF" }));
    expect(await screen.findByRole("dialog", { name: "Stub PDF editor for Safety Handbook" })).toBeTruthy();

    const editedFile = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "safety.pdf", { type: "application/pdf" });
    await expect(editorSpy.onSave!(editedFile)).resolves.toBe(true);
    expect(replaceSpy).toHaveBeenCalledTimes(1);
  });

  it("hides Edit PDF when a PDF draft has a pending submission or is locked by another editor", async () => {
    vi.mocked(api.loadKnowledgeDraft).mockResolvedValue({
      ...pdfDraft,
      activeEditor: { isSelf: false, displayName: "Teammate", stale: false },
    } as unknown as api.KnowledgeDraftRecord);

    const view = render(createElement(ServerKnowledgeFeaturePage, {
      platform: "web",
      organizationId: "org-1",
      organizationName: "Test Org",
      view: "knowledge",
      active: true,
      contextOpen: false,
      onToggleContext: vi.fn(),
      routeRequest: { location: { kind: "draft", id: pdfDraft.id }, navigationId: "open-locked-draft" },
    }));

    expect(await screen.findByText(/Currently being edited by Teammate/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit PDF" })).toBeNull();

    vi.mocked(api.loadKnowledgeDraft).mockResolvedValue({
      ...pdfDraft,
      hasPendingSubmission: true,
    } as unknown as api.KnowledgeDraftRecord);
    view.rerender(createElement(ServerKnowledgeFeaturePage, {
      platform: "web",
      organizationId: "org-1",
      organizationName: "Test Org",
      view: "knowledge",
      active: true,
      contextOpen: false,
      onToggleContext: vi.fn(),
      routeRequest: { location: { kind: "draft", id: pdfDraft.id }, navigationId: "open-pending-draft" },
    }));
    await waitFor(() => expect(vi.mocked(api.loadKnowledgeDraft)).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("button", { name: "Edit PDF" })).toBeNull();
  });

  it("requires the correction named in the notification instead of binding another owned task", async () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const owned = { requestId: "owned", instruction: "Clarify the warning.", page: null,
      contentHash: pdfDraft.currentVersion.contentHash, owned: true, canClaim: false };
    const requested = { ...owned, requestId: "requested", instruction: "Correct the procedure.", owned: false, canClaim: true };
    let submitted = false;
    const tasks = vi.spyOn(maintenance, "maintenanceCorrectionTasks").mockImplementation(async (_platform, _org, _draft, requestId) => ({
      items: submitted ? [owned] : [owned, requestId ? { ...requested, owned: true, canClaim: false } : requested],
    }));
    const submit = vi.spyOn(api, "submitKnowledgeDraft").mockImplementationOnce(async () => {
      submitted = true;
      throw new Error("Response lost after submit");
    }).mockResolvedValue({ id: "submission", status: "PENDING_REVIEW" } as api.KnowledgeSubmission);
    render(createElement(ServerKnowledgeFeaturePage, {
      platform: "web", organizationId: "org-1", organizationName: "Test Org", view: "knowledge",
      active: true, contextOpen: false, onToggleContext: vi.fn(),
      routeRequest: { location: { kind: "draft", id: pdfDraft.id }, navigationId: "requested-correction",
        maintenanceCorrection: { instruction: requested.instruction, requestId: requested.requestId } },
    }));
    expect(await screen.findByText(requested.instruction)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Take correction" }));
    await screen.findByText("This submission will link to the maintenance case.");
    expect(tasks).toHaveBeenCalledWith("web", "org-1", pdfDraft.id, requested.requestId);
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    await waitFor(() => expect(submit).toHaveBeenCalledWith("web", "org-1", pdfDraft.id,
      pdfDraft.currentVersion.version, expect.any(String), requested.requestId));
    const retry = await screen.findByRole("button", { name: "Retry submission" });
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByText(requested.instruction)).toBeNull());
    fireEvent.click(retry);
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
    expect(submit.mock.calls[1]).toEqual(submit.mock.calls[0]);
  });

  it("keeps status chips inside draft row buttons single-line instead of grid-stacked", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../src/styles/island-shell.css"), "utf8");
    expect(css).toContain(".island-row-name > span:last-child:not(.island-chip) { display: grid;");
    expect(css).toContain(".island-row-name > .island-chip { flex: none; }");
  });
});
