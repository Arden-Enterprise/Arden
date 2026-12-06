import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { runWritingAction, type WritingAction, type WritingResult } from "./writing-action-api";
import { ApiError } from "./api-client";
import type { EditorActionAnchor } from "./editor-action-anchor";
import type { EditorClipboardAction } from "./editor-clipboard";
import type { Platform } from "./types";
import { Icon } from "./Icon";

const clipboardActions = [{ action: "cut", label: "Cut" }, { action: "copy", label: "Copy" },
  { action: "paste", label: "Paste" }] as const;

export type InlineFormat = "bold" | "italic" | "strike" | "code";

const formatButtons: { format: InlineFormat; label: string; shortcut: string; glyph: string }[] = [
  { format: "bold", label: "Bold", shortcut: "Ctrl+B", glyph: "B" },
  { format: "italic", label: "Italic", shortcut: "Ctrl+I", glyph: "I" },
  { format: "strike", label: "Strikethrough", shortcut: "Ctrl+Shift+S", glyph: "S" },
  { format: "code", label: "Inline code", shortcut: "Ctrl+E", glyph: "</>" },
];

const aiIcons = {
  IMPROVE: "M8 1.5l1.4 3.6 3.6 1.4-3.6 1.4L8 11.5 6.6 7.9 3 6.5l3.6-1.4L8 1.5zM12.5 10l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8z",
  REFORMAT: "M2.5 4h11M2.5 8h7M2.5 12h9",
};

function AiIcon({ action }: { action: keyof typeof aiIcons }) {
  const filled = action === "IMPROVE";
  return <svg className="writing-action-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"
    fill={filled ? "currentColor" : "none"} stroke={filled ? "none" : "currentColor"} strokeWidth="1.4" strokeLinecap="round">
    <path d={aiIcons[action]} />
  </svg>;
}

export function WritingActionPanel({
  platform, organizationId, text, scope, onApply, onClose, canApply = true,
  anchor, source, focusOnOpen, clipboard, formatting, aiEnabled = true, emptyMessage, onOrganize, onRewrite,
  dock = false, structuredImprove, legacyWriting = true,
}: {
  platform: Platform; organizationId: string; text: string; scope: "SELECTION" | "PAGE";
  onApply: (replacement: string, action: WritingAction) => boolean | void; onClose: (restoreFocus: boolean) => void;
  canApply?: boolean | ((action: WritingAction) => boolean);
  anchor: EditorActionAnchor;
  source: HTMLElement;
  focusOnOpen?: boolean;
  clipboard?: { hasSelection: boolean; run: (action: EditorClipboardAction, signal: AbortSignal) => Promise<void> };
  /** Formatting for the selected text, shown above the AI actions. */
  formatting?: { active: Record<InlineFormat, boolean>; onToggle: (format: InlineFormat) => void };
  aiEnabled?: boolean;
  emptyMessage?: string;
  onOrganize?: () => void;
  onRewrite?: () => void;
  dock?: boolean;
  structuredImprove?: { input: string; preview: (result: string) => string | null };
  legacyWriting?: boolean;
}) {
  const [pending, setPending] = useState<WritingAction | null>(null);
  const [result, setResult] = useState<(WritingResult & { action: WritingAction; preview?: string }) | null>(null);
  const [error, setError] = useState("");
  const [clipboardPending, setClipboardPending] = useState(false);
  const editable = (action: WritingAction) => typeof canApply === "function" ? canApply(action) : canApply;
  const controller = useRef<AbortController | null>(null);
  const panel = useRef<HTMLElement>(null);
  const expanded = Boolean(pending || result || error);
  const canWrite = aiEnabled && Boolean(text.trim()) && text.length <= 12_000;
  const showImprove = legacyWriting && canWrite && (!dock || editable("IMPROVE"));
  const showReformat = legacyWriting && canWrite && (!dock || editable("REFORMAT"));
  const showRewrite = aiEnabled && onRewrite;
  const close = (restoreFocus: boolean) => {
    controller.current?.abort();
    onClose(restoreFocus);
  };

  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) return;
    if (element.showPopover && !element.matches(":popover-open")) element.showPopover();
    const place = () => {
      const margin = 8;
      const gap = 6;
      const below = Math.max(0, window.innerHeight - anchor.bottom - gap - margin);
      const above = Math.max(0, anchor.top - gap - margin);
      const fullHeight = element.scrollHeight + element.offsetHeight - element.clientHeight;
      const openAbove = fullHeight > below && above > below;
      element.dataset.placement = openAbove ? "above" : "below";
      element.style.maxHeight = `${Math.min(openAbove ? above : below, 440)}px`;
      const rightLimit = window.innerWidth - margin - element.offsetWidth;
      const left = dock ? (anchor.left + source.getBoundingClientRect().right - element.offsetWidth) / 2 : anchor.left;
      element.style.left = `${Math.max(margin, Math.min(left, rightLimit))}px`;
      element.style.top = `${Math.max(margin, openAbove
        ? anchor.top - gap - element.offsetHeight : anchor.bottom + gap)}px`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    return () => observer.disconnect();
  }, [anchor, dock, source, expanded, pending, result, error]);

  useLayoutEffect(() => {
    if (!focusOnOpen) return;
    (panel.current?.querySelector<HTMLButtonElement>("[data-writing-result]:not(:disabled)")
      ?? panel.current?.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? panel.current)?.focus({ preventScroll: true });
  }, [focusOnOpen, pending, result]);

  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && (source.contains(event.target as Node) || panel.current?.contains(event.target as Node))) {
        event.preventDefault();
        close(true);
      }
    };
    const onOutside = (event: Event) => {
      if (event.type === "pointerdown" && source instanceof HTMLButtonElement && source.contains(event.target as Node)) return;
      if (!panel.current?.contains(event.target as Node)) close(false);
    };
    const onResize = () => close(false);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onOutside, true);
    window.addEventListener("scroll", onOutside, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onOutside, true);
      window.removeEventListener("scroll", onOutside, true);
      window.removeEventListener("resize", onResize);
    };
  }, [onClose, source]);

  const run = async (action: keyof typeof aiIcons) => {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    setPending(action); setResult(null); setError("");
    try {
      const structured = action === "IMPROVE" ? structuredImprove : undefined;
      const output = await runWritingAction(platform, organizationId, action, structured?.input ?? text, scope, next.signal);
      if (next.signal.aborted) return;
      if (structured && output.status === "CHANGED") {
        const preview = structured.preview(output.text);
        if (preview === null) {
          setError("The suggestion changed the structure of your selection. Try again.");
          return;
        }
        setResult({ ...output, action, preview });
      } else setResult({ ...output, action });
    } catch (cause) {
      if (!next.signal.aborted) setError(cause instanceof ApiError && cause.code === "WRITING_AI_DISABLED"
        ? "AI writing is not enabled for this organization."
        : cause instanceof ApiError && cause.code === "WRITING_BUSY"
          ? "Please wait a moment before trying again."
          : "Writing assistant is unavailable. Try again.");
    } finally { if (controller.current === next) { controller.current = null; setPending(null); } }
  };

  const runClipboard = async (action: EditorClipboardAction) => {
    if (!clipboard || controller.current) return;
    const next = new AbortController();
    controller.current = next;
    setClipboardPending(true);
    try {
      await clipboard.run(action, next.signal);
      if (!next.signal.aborted) onClose(true);
    } catch {
      if (!next.signal.aborted) setError(`Use the keyboard shortcut to ${action}.`);
    } finally {
      if (controller.current === next) { controller.current = null; setClipboardPending(false); }
    }
  };

  return <section ref={panel} popover={typeof source.showPopover === "function" ? "manual" : undefined}
    className={`writing-action-panel${dock ? " is-note-dock" : ""}${expanded ? " is-expanded" : ""}`}
    aria-label="Writing assistant" tabIndex={focusOnOpen ? -1 : undefined}
    onMouseDown={event => { if ((event.target as Element).closest("button")) event.preventDefault(); }}
    onKeyDown={event => {
      if (!dock || !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
      const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".writing-action-ai button:not(:disabled)"));
      if (!buttons.length) return;
      event.preventDefault();
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
        : index < 0 ? (event.key === "ArrowUp" ? buttons.length - 1 : 0)
          : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    }}>
    {dock && !expanded && <div className="writing-dock-heading"><strong>More with AI</strong>
      {canWrite && <span>{scope === "SELECTION" ? "Selected text" : "Current note"}</span>}</div>}
    {expanded && <div className="writing-action-head"><strong>Writing assistant</strong><button type="button" aria-label="Close writing assistant"
      onClick={() => close(true)}>×</button></div>}
    {clipboard && <div className="writing-action-options writing-action-clipboard" role="group" aria-label="Clipboard">
      {clipboardActions.map(({ action, label }) => <button key={action} type="button"
        disabled={Boolean(pending) || clipboardPending || (action !== "paste" && !clipboard.hasSelection)}
        onClick={() => void runClipboard(action)}>{label}</button>)}
    </div>}
    {formatting && !expanded && <div className="writing-action-format" role="toolbar" aria-label="Text formatting">
      {formatButtons.map(({ format, label, shortcut, glyph }) => <button key={format} type="button"
        className={`writing-format-${format}${formatting.active[format] ? " is-active" : ""}`}
        aria-label={label} aria-pressed={formatting.active[format]} data-tooltip={`${label} (${shortcut})`}
        disabled={Boolean(pending) || clipboardPending} onClick={() => formatting.onToggle(format)}>{glyph}</button>)}
    </div>}
    {emptyMessage && (!text.trim() || dock && !showImprove && !showReformat && !showRewrite) && <p className="writing-action-hint">{emptyMessage}</p>}
    {(showImprove || showReformat || showRewrite || onOrganize) && !pending && !result && <div className="writing-action-options writing-action-ai" role="group" aria-label="Writing actions">
      {!expanded && !dock && <span className="writing-action-label" aria-hidden="true">Arden AI</span>}
      {onOrganize && <button type="button" aria-label="Organize note" disabled={clipboardPending} onClick={onOrganize}>
        {dock ? <Icon name="layers" size={16} /> : <AiIcon action="REFORMAT" />}
        <span>Organize note{dock && <small>Group the note into clearer sections</small>}</span>
      </button>}
      {showImprove && <button type="button" aria-label="Improve Writing" disabled={clipboardPending || !editable("IMPROVE")}
        onClick={() => void run("IMPROVE")}>
        <AiIcon action="IMPROVE" /><span>Improve Writing{dock && <small>Polish wording and grammar</small>}</span></button>}
      {showRewrite && <button type="button" aria-label="Rewrite…" disabled={clipboardPending} onClick={onRewrite}>
        {dock ? <Icon name="edit" size={16} /> : <AiIcon action="IMPROVE" />}
        <span>Rewrite…{dock && <small>Give Arden a writing instruction</small>}</span></button>}
      {showReformat && <button type="button" aria-label="Reformat" disabled={clipboardPending || !editable("REFORMAT")} onClick={() => void run("REFORMAT")}>
        <AiIcon action="REFORMAT" /><span>Reformat{dock && <small>Adjust layout and keep the wording</small>}</span></button>}
    </div>}
    {legacyWriting && !dock && canWrite && scope === "PAGE" && !editable("IMPROVE") && !editable("REFORMAT")
      && <p role="status">Select the passage you want to improve.</p>}
    {aiEnabled && text.length > 12_000 && <p role="status">Select up to 12,000 characters to use AI writing.</p>}
    {pending && <p className="writing-action-progress" role="status"><span className="knowledge-loading-spinner" aria-hidden="true" />Preparing suggestion…</p>}
    {error && <p role="alert">{error}</p>}
    {result?.status === "UNCHANGED" && <><p role="status">{result.text}</p>
      <button type="button" data-writing-result className="secondary-button" onClick={() => setResult(null)}>Back</button></>}
    {result?.status === "CHANGED" && <div className="writing-action-suggestion"><span>Suggested text</span>
      <pre>{result.preview ?? result.text}</pre><div className="writing-action-result-actions">
        <button type="button" data-writing-result className="primary-button" disabled={!editable(result.action)}
          onClick={() => {
            if (onApply(result.text, result.action) === false) setError("The suggestion couldn’t be applied to this document.");
          }}>Replace {scope === "SELECTION" ? "selection" : "page"}</button>
        <button type="button" className="secondary-button" onClick={() => setResult(null)}>Dismiss</button>
      </div>{!editable(result.action)
        && <p role="status">This selection cannot be replaced safely. Select text in one paragraph with a single style and no links, then try again.</p>}</div>}
  </section>;
}
