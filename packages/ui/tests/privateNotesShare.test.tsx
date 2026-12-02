// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../src/shared/api-client";
import { PersonalWorkspacePage } from "../src/personal-workspace/PersonalWorkspacePage";
import { usePrivateNotes, type PrivateNotesController } from "../src/personal-workspace/usePrivateNotes";
import { installTestDialogs } from "./dialogTestSupport";

vi.mock("../src/shared/useAutosizeTextarea", () => ({ useAutosizeTextarea: () => ({ current: null }) }));

/** Sharing and creating a review copy are separate actions on an owned item. */
let controllerRef: PrivateNotesController;
const onCreated = vi.fn();
function Workspace() {
  const controller = usePrivateNotes([], []);
  controllerRef = controller;
  return createElement("div", { className: "arden-app-shell" }, createElement(PersonalWorkspacePage, {
    controller, platform: "web", organizationId: "org", canUseNotes: true, authorEmail: "", onCreateReviewDraft: onCreated, contextOpen: false, onToggleContext: vi.fn(),
  }));
}

const note = { id: "n1", organizationId: "org", title: "Onboarding checklist", body: "Step one", collectionId: null,
  createdAt: "2026-11-26T00:00:00Z", updatedAt: "2026-11-26T00:00:00Z", currentVersion: { id: "v1", version: 1 },
  favoritedAt: null, position: null };

let restoreDialogs: () => void;
beforeEach(() => {
  restoreDialogs = installTestDialogs();
  onCreated.mockReset();
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => { callback(0); return 0; });
  vi.spyOn(api, "apiRequest").mockImplementation(async (_platform, path, init) => {
    const method = init?.method ?? "GET";
    if (method === "GET" && path.includes("/drafts?")) return { items: [note], nextCursor: null };
    if (method === "GET" && path.endsWith("/collections")) return { items: [] };
    if (method === "GET" && path.endsWith("/trash")) return { items: [] };
    if (method === "GET" && path.endsWith("/drafts/n1")) return note;
    throw new Error(`Unexpected ${method} ${path}`);
  });
});
afterEach(() => {
  cleanup();
  restoreDialogs();
  vi.restoreAllMocks();
});

async function openNote() {
  render(createElement(Workspace));
  await act(() => controllerRef.connectServer("web", "org"));
  await act(async () => { controllerRef.openNote("n1"); });
  await waitFor(() => expect(controllerRef.selectedNote?.sourceVersionId).toBe("v1"));
}

describe("My Workspace item actions", () => {
  it("opens people sharing directly", async () => {
    await openNote();
    fireEvent.click(screen.getByRole("button", { name: "Share with people" }));
    const panel = screen.getByRole("dialog", { name: "Share with people" });
    expect(panel.textContent).toContain("Onboarding checklist");
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("preselects the saved version in Publishing without creating a draft on navigation", async () => {
    await openNote();
    fireEvent.click(screen.getByRole("button", { name: "Create review draft" }));
    expect(onCreated).toHaveBeenCalledExactlyOnceWith("workspace:v1");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("requires a saved note before creating a review draft", async () => {
    await openNote();
    act(() => controllerRef.editBody("Step one, edited"));
    const contribute = screen.getByRole("button", { name: "Create review draft" });
    expect((contribute as HTMLButtonElement).disabled).toBe(true);
    expect(onCreated).not.toHaveBeenCalled();
  });
});
