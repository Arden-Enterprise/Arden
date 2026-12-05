// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CorrectionPdfEditor from "../src/maintenance/CorrectionPdfEditor";
import { loadPdfEditorLicenseKey, probeServedPdfCorrection, resetPdfCorrectionProbeCache } from "../src/maintenance/pdfCorrectionRuntime";
import { installTestDialogs } from "./dialogTestSupport";

function createFakeViewer(options: { initialCanUndo?: boolean } = {}) {
  const docListeners = new Map<string, Array<() => void>>();
  const editListeners = new Map<string, Array<() => void>>();
  let inEditMode = false;
  let canUndo = options.initialCanUndo ?? false;
  const scrollView = document.createElement("div");
  document.body.append(scrollView);

  const dispose = vi.fn(async () => undefined);
  const startContentEditMode = vi.fn(async () => { inEditMode = true; });
  const endContentEditMode = vi.fn(async () => { inEditMode = false; });
  const getFileData = vi.fn(async () => new TextEncoder().encode("%PDF-1.4\n%%EOF\n").buffer);
  const loadDocument = vi.fn(async () => {
    for (const cb of [...(docListeners.get("documentLoaded") ?? [])]) cb();
    docListeners.delete("documentLoaded");
  });

  const viewer = {
    Core: {
      setCustomFontURL: vi.fn(),
      Tools: { ToolNames: { CONTENT_EDIT: "ContentEdit" } },
      documentViewer: {
        addEventListener: vi.fn((event: string, cb: () => void) => {
          docListeners.set(event, [...(docListeners.get(event) ?? []), cb]);
        }),
        setCurrentPage: vi.fn(),
        getPageCount: vi.fn(() => 5),
        getDocument: vi.fn(() => ({ getFileData })),
        getScrollViewElement: vi.fn(() => scrollView),
        getContentEditHistoryManager: vi.fn(() => ({ canUndo: () => canUndo })),
        getContentEditManager: vi.fn(() => ({
          addEventListener: vi.fn((event: string, cb: () => void) => {
            editListeners.set(event, [...(editListeners.get(event) ?? []), cb]);
          }),
          startContentEditMode,
          endContentEditMode,
          isInContentEditMode: () => inEditMode,
          getActiveEditingContentBox: () => null,
          stopEditingContentBox: vi.fn(async () => undefined),
        })),
      },
    },
    UI: {
      Feature: { ContentEdit: "ContentEdit" },
      enableFeatures: vi.fn(),
      disableElements: vi.fn(),
      setToolbarGroup: vi.fn(),
      setToolMode: vi.fn(),
      loadDocument,
      dispose,
    },
  };

  return {
    viewer,
    dispose,
    loadDocument,
    startContentEditMode,
    endContentEditMode,
    getFileData,
    scrollView,
    emitTextUpdated() {
      canUndo = true;
      for (const cb of editListeners.get("textContentUpdated") ?? []) cb();
    },
    emitUndoRedo(nextCanUndo: boolean) {
      canUndo = nextCanUndo;
      for (const cb of editListeners.get("undoRedoStatusChanged") ?? []) cb();
    },
    cleanup() { scrollView.remove(); },
  };
}

let restoreDialogs: (() => void) | null = null;
const cleanups: Array<() => void> = [];

beforeEach(() => {
  restoreDialogs = installTestDialogs();
});

afterEach(() => {
  cleanup();
  while (cleanups.length > 0) cleanups.pop()!();
  restoreDialogs?.();
  restoreDialogs = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("CorrectionPdfEditor", () => {
  it("does not dispose or reload WebViewer when parent re-renders with a fresh location or updated base64", async () => {
    const fake = createFakeViewer();
    cleanups.push(fake.cleanup);
    const iframeSpy = vi.fn(async () => fake.viewer);
    const loadSdk = vi.fn(async () => ({ default: { Iframe: iframeSpy } }));
    const onDirtyChange = vi.fn();

    const base64 = btoa("%PDF-1.4\n%%EOF\n");
    const view = render(<CorrectionPdfEditor
      title="Safety Handbook"
      base64={base64}
      location={{ contentHash: "h1", page: 2, offset: 0, length: 0 }}
      onSave={vi.fn(async () => true)}
      onClose={vi.fn()}
      onDirtyChange={onDirtyChange}
      loadSdk={loadSdk}
    />);

    await screen.findByText(/Double-click an outlined text block/);
    expect(iframeSpy).toHaveBeenCalledTimes(1);
    act(() => fake.emitTextUpdated());
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));

    // Parent re-renders with a new location object instance and a refreshed base64/title.
    view.rerender(<CorrectionPdfEditor
      title="Safety Handbook (updated)"
      base64={btoa("%PDF-1.4\n%new\n%%EOF\n")}
      location={{ contentHash: "h1", page: 2, offset: 0, length: 0 }}
      onSave={vi.fn(async () => true)}
      onClose={vi.fn()}
      onDirtyChange={onDirtyChange}
      loadSdk={loadSdk}
    />);

    expect(iframeSpy).toHaveBeenCalledTimes(1);
    expect(fake.dispose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save to draft" }).hasAttribute("disabled")).toBe(false);
  });

  it("keeps the editor open if viewer edits occur while onSave is pending and locks the viewer host while saving", async () => {
    const fake = createFakeViewer();
    cleanups.push(fake.cleanup);
    const loadSdk = vi.fn(async () => ({ default: { Iframe: vi.fn(async () => fake.viewer) } }));
    let resolveSave!: (ok: boolean) => void;
    const onSave = vi.fn(() => new Promise<boolean>(resolve => { resolveSave = resolve; }));
    const onClose = vi.fn();

    render(<CorrectionPdfEditor
      title="Safety Handbook"
      base64={btoa("%PDF-1.4\n%%EOF\n")}
      onSave={onSave}
      onClose={onClose}
      loadSdk={loadSdk}
    />);

    await screen.findByText(/Double-click an outlined text block/);
    act(() => fake.emitTextUpdated());
    fireEvent.click(screen.getByRole("button", { name: "Save to draft" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const viewerHost = document.querySelector<HTMLElement>(".maintenance-pdf-editor-viewer")!;
    expect(viewerHost.hasAttribute("inert") || viewerHost.style.pointerEvents === "none").toBe(true);

    // Simulate a late mutation arriving from WebViewer while onSave is still in flight.
    act(() => fake.emitTextUpdated());
    await act(async () => { resolveSave(true); });

    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/newer/i));
    expect(onClose).not.toHaveBeenCalled();
    expect(fake.startContentEditMode).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Save to draft" }).hasAttribute("disabled")).toBe(false);
  });

  it("cancels and disposes a late WebViewer open after the 30 second timeout expires", async () => {
    vi.useFakeTimers();
    const fake = createFakeViewer();
    cleanups.push(fake.cleanup);
    let resolveIframe!: (viewer: typeof fake.viewer) => void;
    const loadSdk = vi.fn(async () => ({
      default: {
        Iframe: () => new Promise<typeof fake.viewer>(resolve => { resolveIframe = resolve; }),
      },
    }));

    render(<CorrectionPdfEditor
      title="Safety Handbook"
      base64={btoa("%PDF-1.4\n%%EOF\n")}
      onSave={vi.fn(async () => true)}
      onClose={vi.fn()}
      loadSdk={loadSdk}
    />);

    await act(async () => { await Promise.resolve(); });
    await act(async () => { vi.advanceTimersByTime(30_000); });
    expect(screen.getByRole("alert").textContent).toContain("took too long to open");

    await act(async () => { resolveIframe(fake.viewer); await Promise.resolve(); });
    expect(fake.dispose).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert").textContent).toContain("took too long to open");
  });

  it("closes and reopens the dialog when active toggles without disposing WebViewer", async () => {
    const fake = createFakeViewer();
    cleanups.push(fake.cleanup);
    const loadSdk = vi.fn(async () => ({ default: { Iframe: vi.fn(async () => fake.viewer) } }));

    const view = render(<CorrectionPdfEditor
      title="Safety Handbook"
      base64={btoa("%PDF-1.4\n%%EOF\n")}
      active={true}
      onSave={vi.fn(async () => true)}
      onClose={vi.fn()}
      loadSdk={loadSdk}
    />);

    await screen.findByText(/Double-click an outlined text block/);
    const dialog = document.querySelector("dialog")!;
    expect(dialog.hasAttribute("open")).toBe(true);

    view.rerender(<CorrectionPdfEditor
      title="Safety Handbook"
      base64={btoa("%PDF-1.4\n%%EOF\n")}
      active={false}
      onSave={vi.fn(async () => true)}
      onClose={vi.fn()}
      loadSdk={loadSdk}
    />);
    expect(dialog.hasAttribute("open")).toBe(false);
    expect(fake.dispose).not.toHaveBeenCalled();

    view.rerender(<CorrectionPdfEditor
      title="Safety Handbook"
      base64={btoa("%PDF-1.4\n%%EOF\n")}
      active={true}
      onSave={vi.fn(async () => true)}
      onClose={vi.fn()}
      loadSdk={loadSdk}
    />);
    expect(dialog.hasAttribute("open")).toBe(true);
    expect(fake.dispose).not.toHaveBeenCalled();
  });

  it("passes an optional runtime licenseKey to WebViewer when provided", async () => {
    const fake = createFakeViewer();
    cleanups.push(fake.cleanup);
    const iframeSpy = vi.fn(async () => fake.viewer);
    const loadSdk = vi.fn(async () => ({ default: { Iframe: iframeSpy } }));

    render(<CorrectionPdfEditor
      title="Safety Handbook"
      base64={btoa("%PDF-1.4\n%%EOF\n")}
      onSave={vi.fn(async () => true)}
      onClose={vi.fn()}
      loadSdk={loadSdk}
      loadLicenseKey={async () => "demo-key-value"}
    />);

    await screen.findByText(/Double-click an outlined text block/);
    expect(iframeSpy).toHaveBeenCalledWith(
      { path: "/_arden-pdf-editor", fullAPI: true, licenseKey: "demo-key-value" },
      expect.any(HTMLElement),
    );
  });
});

describe("pdfCorrectionRuntime", () => {
  afterEach(() => {
    resetPdfCorrectionProbeCache();
  });

  it("enables served PDF correction only when HEAD returns 200 JavaScript and retries after network or 5xx errors", async () => {
    const networkFail = vi.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    expect(await probeServedPdfCorrection(networkFail)).toBe(false);

    const transient503 = vi.fn(async () => new Response(null, { status: 503 })) as unknown as typeof fetch;
    expect(await probeServedPdfCorrection(transient503)).toBe(false);

    const htmlFallback = vi.fn(async () => new Response("<!doctype html>", {
      status: 200, headers: { "content-type": "text/html; charset=utf-8" },
    })) as unknown as typeof fetch;
    expect(await probeServedPdfCorrection(htmlFallback)).toBe(false);

    resetPdfCorrectionProbeCache();
    const missing = vi.fn(async () => new Response(null, { status: 404 })) as unknown as typeof fetch;
    expect(await probeServedPdfCorrection(missing)).toBe(false);

    resetPdfCorrectionProbeCache();
    const jsOk = vi.fn(async () => new Response(null, {
      status: 200, headers: { "content-type": "text/javascript; charset=utf-8" },
    })) as unknown as typeof fetch;
    expect(await probeServedPdfCorrection(jsOk)).toBe(true);
    expect(await probeServedPdfCorrection(jsOk)).toBe(true);
    expect(jsOk).toHaveBeenCalledTimes(1);
  });

  it("reads an optional licenseKey from config.json and ignores missing or blank config", async () => {
    const missing = vi.fn(async () => new Response(null, { status: 404 })) as unknown as typeof fetch;
    expect(await loadPdfEditorLicenseKey(missing)).toBeUndefined();

    const blank = vi.fn(async () => new Response(JSON.stringify({ licenseKey: "   " }), { status: 200 })) as unknown as typeof fetch;
    expect(await loadPdfEditorLicenseKey(blank)).toBeUndefined();

    const configured = vi.fn(async () => new Response(JSON.stringify({ licenseKey: " trial-key " }), { status: 200 })) as unknown as typeof fetch;
    expect(await loadPdfEditorLicenseKey(configured)).toBe("trial-key");
  });
});
