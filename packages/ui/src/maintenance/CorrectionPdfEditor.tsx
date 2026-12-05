import { useEffect, useId, useRef, useState } from "react";
import { pdfFileName } from "../knowledge/PdfDocument";
import { validatePdfFile } from "../knowledge/knowledgeStatus";
import type { MaintenanceCorrectionLocation } from "../shared/api-client";
import { loadPdfEditorLicenseKey } from "./pdfCorrectionRuntime";

const contentEditIdleMs = 300;

type Viewer = {
  Core: { setCustomFontURL: (url: string) => void; Tools: { ToolNames: { CONTENT_EDIT: string } }; documentViewer: {
    addEventListener: (event: string, callback: () => void, options?: { once: boolean }) => void;
    setCurrentPage: (page: number) => void;
    getPageCount: () => number;
    getDocument: () => { getFileData: () => Promise<ArrayBuffer> };
    getScrollViewElement: () => HTMLElement;
    getContentEditHistoryManager: () => { canUndo: () => boolean };
    getContentEditManager: () => {
      addEventListener: (event: string, callback: () => void) => void;
      startContentEditMode: () => Promise<void>;
      endContentEditMode: () => Promise<void>;
      isInContentEditMode: () => boolean;
      getActiveEditingContentBox: () => { getPlaceholderAnnotation: () => unknown } | null;
      stopEditingContentBox: (annotation: unknown) => Promise<void>;
    };
  } };
  UI: {
    Feature: { ContentEdit: string };
    enableFeatures: (features: string[]) => void;
    disableElements: (elements: string[]) => void;
    setToolbarGroup: (group: string, pickTool?: boolean) => void;
    setToolMode: (tool: string) => void;
    loadDocument: (data: Blob, options: { filename: string }) => Promise<void>;
    dispose: (options: { shouldClearConsole: boolean }) => Promise<void>;
  };
};

type PdfEditorSdk = {
  default: {
    Iframe: (options: { path: string; fullAPI: boolean; licenseKey?: string }, element: HTMLElement) => Promise<Viewer>;
  };
};

const defaultLoadSdk = (): Promise<PdfEditorSdk> => {
  const sdk = "/_arden-pdf-editor/webviewer.esm.js";
  return import(/* @vite-ignore */ sdk) as Promise<PdfEditorSdk>;
};

async function enterContentEditMode({ Core, UI }: Viewer) {
  const manager = Core.documentViewer.getContentEditManager();
  await manager.startContentEditMode();
  if (!manager.isInContentEditMode()) throw new Error("The PDF content editor is unavailable.");
  UI.setToolMode(Core.Tools.ToolNames.CONTENT_EDIT);
}

export default function CorrectionPdfEditor({ title, base64, location, active = true, onDirtyChange, onSave, onClose, loadSdk = defaultLoadSdk, loadLicenseKey }: {
  title: string;
  base64: string;
  location?: MaintenanceCorrectionLocation;
  active?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onSave: (file: File) => Promise<boolean>;
  onClose: () => void;
  loadSdk?: () => Promise<PdfEditorSdk>;
  loadLicenseKey?: () => Promise<string | undefined>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer | null>(null);
  const pending = useRef(false);
  const lastEditActivity = useRef(0);
  const editRevision = useRef(0);
  const initialDocument = useRef({ base64, title, location, loadSdk, loadLicenseKey });
  const latestTitle = useRef(title);
  latestTitle.current = title;
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [edited, setEdited] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [excerpt, setExcerpt] = useState("");
  const label = useId();
  const page = initialDocument.current.location?.page;

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (active) {
      if (!node.open) node.showModal();
    } else if (node.open) {
      node.close();
    }
  }, [active]);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => () => {
    onDirtyChange?.(false);
  }, [onDirtyChange]);

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    if (saving) container.setAttribute("inert", "");
    else container.removeAttribute("inert");
  }, [saving]);

  useEffect(() => {
    if (!host.current) return;
    const snapshot = initialDocument.current;
    const mount = document.createElement("div");
    mount.style.height = "100%";
    host.current.append(mount);
    let cancelled = false;
    let openedReady = false;
    let instance: Viewer | null = null;
    let editorDocument: Document | undefined;
    let inputStarted = false;
    const blockDuringSave = (event: Event) => {
      if (!pending.current) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const recordInput = (event: Event) => {
      if (!(event.target as HTMLElement | null)?.isContentEditable) return;
      if (pending.current) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      inputStarted = true;
      editRevision.current += 1;
      lastEditActivity.current = performance.now();
      setDirty(true);
    };
    const timeout = window.setTimeout(() => {
      if (cancelled || openedReady) return;
      cancelled = true;
      setError("The PDF editor took too long to open. You can close it and use Replace PDF.");
      if (instance) {
        const stale = instance;
        instance = null;
        void stale.UI.dispose({ shouldClearConsole: false }).catch(() => undefined);
      }
    }, 30_000);

    void (async () => {
      const resolveLicenseKey = snapshot.loadLicenseKey ?? (snapshot.loadSdk === defaultLoadSdk ? loadPdfEditorLicenseKey : undefined);
      const [{ default: sdkModule }, licenseKey] = await Promise.all([
        snapshot.loadSdk(),
        resolveLicenseKey ? resolveLicenseKey().catch(() => undefined) : Promise.resolve(undefined),
      ]);
      if (cancelled) return;
      const iframeOptions = licenseKey
        ? { path: "/_arden-pdf-editor", fullAPI: true, licenseKey }
        : { path: "/_arden-pdf-editor", fullAPI: true };
      const opened = await sdkModule.Iframe(iframeOptions, mount);
      if (cancelled) { await opened.UI.dispose({ shouldClearConsole: false }); return; }
      instance = opened;
      const { UI, Core } = instance;
      const { documentViewer } = Core;
      Core.setCustomFontURL(new URL("/_arden-pdf-editor/ui/assets/fonts/webfonts/", window.location.origin).href);
      UI.enableFeatures([UI.Feature.ContentEdit]);
      // Hide the other tool groups in both WebViewer headers. Switching groups can end an active text edit.
      UI.disableElements([
        "default-ribbon-group", "ribbons", "panToolButton", "annotationEditToolButton", "annotationPopup",
        "menuButton", "downloadButton", "printButton", "searchButton", "searchPanelToggle", "notesPanelToggle", "textEditingPanel",
      ]);
      UI.setToolbarGroup("toolbarGroup-EditText", false);
      const binary = atob(snapshot.base64);
      const bytes = Uint8Array.from(binary, byte => byte.charCodeAt(0));
      if (snapshot.location?.length) {
        void loadExcerpt(bytes.slice(), snapshot.location).then(value => { if (!cancelled) setExcerpt(value); });
      }
      const loaded = new Promise<void>(resolve => documentViewer.addEventListener("documentLoaded", resolve, { once: true }));
      await UI.loadDocument(new Blob([bytes], { type: "application/pdf" }), { filename: pdfFileName(snapshot.title) });
      await loaded;
      if (cancelled) return;
      if (snapshot.location?.page && snapshot.location.page <= documentViewer.getPageCount()) {
        documentViewer.setCurrentPage(snapshot.location.page);
      }
      const manager = documentViewer.getContentEditManager();
      await enterContentEditMode(instance);
      if (cancelled) return;
      editorDocument = documentViewer.getScrollViewElement().ownerDocument;
      editorDocument.addEventListener("beforeinput", recordInput, true);
      editorDocument.addEventListener("keydown", blockDuringSave, true);
      manager.addEventListener("undoRedoStatusChanged", () => {
        if (cancelled) return;
        const canUndo = documentViewer.getContentEditHistoryManager().canUndo();
        if (inputStarted || pending.current || canUndo) {
          editRevision.current += 1;
          lastEditActivity.current = performance.now();
        }
        if (canUndo) {
          setEdited(true);
          setDirty(true);
        }
      });
      manager.addEventListener("textContentUpdated", () => {
        if (cancelled) return;
        editRevision.current += 1;
        lastEditActivity.current = performance.now();
        setEdited(true);
        setDirty(true);
      });
      openedReady = true;
      viewer.current = instance;
      setError("");
      setReady(true);
    })().catch(() => {
      if (!cancelled) setError("This PDF couldn’t be edited in place. Close the editor and use Replace PDF.");
    }).finally(() => window.clearTimeout(timeout));

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      editorDocument?.removeEventListener("beforeinput", recordInput, true);
      editorDocument?.removeEventListener("keydown", blockDuringSave, true);
      viewer.current = null;
      if (instance) void instance.UI.dispose({ shouldClearConsole: false }).catch(() => undefined);
      mount.remove();
    };
  }, []);

  async function save() {
    const instance = viewer.current;
    if (!instance || pending.current || !edited) return;
    pending.current = true;
    setSaving(true);
    setError("");
    const documentViewer = instance.Core.documentViewer;
    const manager = documentViewer.getContentEditManager();
    let saved = false;
    try {
      // Apryse queues keystrokes on a worker. Let the last input and history updates settle before closing the text block.
      let wait = lastEditActivity.current + contentEditIdleMs - performance.now();
      while (lastEditActivity.current > 0 && wait > 0) {
        await new Promise<void>(resolve => window.setTimeout(resolve, wait));
        if (viewer.current !== instance) return;
        wait = lastEditActivity.current + contentEditIdleMs - performance.now();
      }
      const activeBlock = manager.getActiveEditingContentBox();
      if (activeBlock) await manager.stopEditingContentBox(activeBlock.getPlaceholderAnnotation());
      if (manager.isInContentEditMode()) await manager.endContentEditMode();
      const exportedRevision = editRevision.current;
      const bytes = await documentViewer.getDocument().getFileData();
      const file = new File([bytes], pdfFileName(latestTitle.current), { type: "application/pdf" });
      const invalid = validatePdfFile(file);
      if (invalid) {
        setError(invalid);
      } else if (await onSave(file)) {
        if (editRevision.current !== exportedRevision) {
          setEdited(true);
          setDirty(true);
          setError("Your earlier PDF edits were saved, but newer changes were detected. Review them and click Save to draft again.");
        } else {
          saved = true;
          lastEditActivity.current = 0;
          setEdited(false);
          setDirty(false);
          onDirtyChange?.(false);
          onClose();
          return;
        }
      } else {
        setError("The draft couldn’t be saved. The editor is still open so you can retry.");
      }
    } catch {
      setError("Couldn’t save the edited PDF. Try again or use Replace PDF.");
    } finally {
      if (!saved && viewer.current === instance && !manager.isInContentEditMode()) {
        await enterContentEditMode(instance).catch(() => undefined);
      }
      pending.current = false;
      setSaving(false);
    }
  }

  function close() {
    const hasUnsavedChanges = dirty || edited || lastEditActivity.current > 0;
    if (!pending.current && (!hasUnsavedChanges || window.confirm("Close the PDF editor and discard unsaved PDF edits?"))) onClose();
  }

  return <dialog ref={dialog} className="maintenance-pdf-editor" aria-labelledby={label}
    onCancel={event => { event.preventDefault(); close(); }}>
    <header className="maintenance-pdf-editor-header">
      <div><h2 id={label}>Edit PDF</h2><p>{title}</p></div>
      <div className="maintenance-card-actions">
        <button type="button" className="secondary-button" disabled={saving} onClick={close}>Close</button>
        {/* Keep the active PDF text block open until save commits it. */}
        <button type="button" className="primary-button" disabled={!ready || !edited || saving} aria-busy={saving || undefined}
          onMouseDown={event => event.preventDefault()}
          onClick={() => void save()}>
          {saving ? "Saving…" : "Save to draft"}
        </button>
      </div>
    </header>
    {error ? <p className="field-error" role="alert">{error}</p>
      : <p className="maintenance-pdf-editor-note" role="status">{ready
        ? "Double-click an outlined text block and type directly on the page."
        : "Opening PDF editor…"}</p>}
    {page && <aside className="maintenance-pdf-editor-source" aria-label="Reported passage">
      <strong>Page {page}</strong>{excerpt && <span>“{excerpt}”</span>}
    </aside>}
    <div ref={host} className="maintenance-pdf-editor-viewer" aria-busy={saving || undefined}
      style={saving ? { pointerEvents: "none" } : undefined} />
  </dialog>;
}

async function loadExcerpt(data: Uint8Array<ArrayBuffer>, location: MaintenanceCorrectionLocation): Promise<string> {
  try {
    const { getDocument } = await import("../knowledge/pdfRuntime");
    const task = getDocument({ data, isEvalSupported: false, useSystemFonts: false, verbosity: 0 });
    try {
      const pdf = await task.promise;
      const page = await pdf.getPage(location.page);
      const content = await page.getTextContent();
      const text = content.items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "")
        .join("").normalize("NFKC").replace(/\s+/g, " ").trim();
      const end = location.offset + location.length;
      return end <= text.length ? text.slice(location.offset, end) : "";
    } finally { await task.destroy(); }
  } catch { return ""; }
}
