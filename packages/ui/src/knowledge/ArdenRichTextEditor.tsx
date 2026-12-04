import { createExtension, docToBlocks, type BlockNoteEditor } from "@blocknote/core";
import { en } from "@blocknote/core/locales";
import { BlockNoteView } from "@blocknote/ariakit";
import { useCreateBlockNote } from "@blocknote/react";
import { closeHistory } from "@tiptap/pm/history";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { isInlineRewriteText, markdownToSemanticDocument, semanticBodyText, serializeSemanticDocument } from "@arden/domain";
import { parseArdenDocument, serializeArdenDocument } from "./ardenDocumentModel";
import { ardenDocumentSchema } from "./ardenDocumentSchema";
import type { Platform } from "../shared/types";
import { WritingActionPanel, type InlineFormat } from "../shared/WritingActionPanel";
import { ApiError } from "../shared/api-client";
import { useAppearance } from "../shared/appearance";
import { runWritingAction } from "../shared/writing-action-api";
import { pointAnchor, type EditorActionAnchor } from "../shared/editor-action-anchor";
import { runEditorClipboard, type EditorClipboardAction } from "../shared/editor-clipboard";
import { Icon } from "../shared/Icon";
import { NoteToolsDock } from "../personal-workspace/NoteToolsDock";
import { uniformSelectionMarks } from "./writingSelectionMarks";
import { applyImprovedSelection, captureImproveSelection, parseImproveSelection, previewImprovedSelection,
  type ImproveWritingSelection } from "./improveWritingSelection";
import { OrganizeNotePreview } from "./OrganizeNotePreview";
import { ImproveNoteTools, type ImproveNoteResult } from "./ImproveNoteTools";
import { RewriteSelectionTools } from "./RewriteSelectionTools";
import { noteLayoutDiff } from "./noteLayoutDiff";
import type { ArdenPartialDocumentBlock } from "./ardenDocumentSchema";

type ArdenEditor = BlockNoteEditor<
  typeof ardenDocumentSchema.blockSchema,
  typeof ardenDocumentSchema.inlineContentSchema,
  typeof ardenDocumentSchema.styleSchema
>;

type Props = {
  body: string;
  instanceKey: string;
  disabled?: boolean;
  maxLength?: number;
  onChange?: (body: string) => void;
  platform?: Platform;
  organizationId?: string;
  /** Size of an encoded body against `maxLength`; characters by default, bytes for Private notes. */
  measure?: (body: string) => number;
  /** Private notes: AI writing without a selection works on the whole page. */
  pageWriting?: boolean;
  /** Private notes: the selection menu also toggles Bold, Italic, Strikethrough and Inline code. */
  selectionFormatting?: boolean;
  /** Private Note controls rendered alongside the writing action below the body. */
  noteActions?: { content: ReactNode; dialogOpen: boolean };
};

const selectionFormats: InlineFormat[] = ["bold", "italic", "strike", "code"];

const writingLimit = 12_000;
const staleImprovementMessage = "The note changed. Start Improve Writing again.";
const characterLength = (value: string) => value.length;

type TextSize = "paragraph" | "heading-3" | "heading-2";
type BlockKind = "bulletListItem" | "numberedListItem" | "quote";
type TextStyle = "bold" | "italic" | "underline" | "strike" | "code";

function currentTextSize(editor: ArdenEditor): TextSize {
  const block = editor.getTextCursorPosition().block;
  if (block.type !== "heading") return "paragraph";
  return block.props.level === 2 ? "heading-2" : "heading-3";
}

function selectedBlocks(editor: ArdenEditor) {
  return editor.getSelection()?.blocks ?? [editor.getTextCursorPosition().block];
}

function setTextSize(editor: ArdenEditor, size: TextSize) {
  for (const block of selectedBlocks(editor)) {
    if (size === "paragraph") editor.updateBlock(block, { type: "paragraph", props: {} });
    else editor.updateBlock(block, { type: "heading", props: { level: size === "heading-2" ? 2 : 3 } });
  }
  editor.focus();
}

function toggleBlock(editor: ArdenEditor, type: BlockKind) {
  for (const block of selectedBlocks(editor)) {
    editor.updateBlock(block, block.type === type ? { type: "paragraph", props: {} } : { type, props: {} });
  }
  editor.focus();
}

function ToolbarButton({ label, active, disabled, className, children, onActivate }: {
  label: string;
  active: boolean;
  disabled: boolean;
  className?: string;
  children: string;
  onActivate: () => void;
}) {
  return <button type="button" aria-label={label} data-tooltip={label} aria-pressed={active} disabled={disabled}
    className={[className, active ? "is-active" : ""].filter(Boolean).join(" ") || undefined}
    onMouseDown={(event) => event.preventDefault()} onClick={onActivate}>
    {children}
  </button>;
}

const textSizes: { value: TextSize; label: string }[] = [
  { value: "paragraph", label: "Normal" },
  { value: "heading-3", label: "Large" },
  { value: "heading-2", label: "Heading" },
];

function TextSizeMenu({ value, disabled, onChange }: { value: TextSize; disabled: boolean; onChange: (size: TextSize) => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const focusListOnOpen = useRef(false);
  const menuId = useId();
  const current = textSizes.find((option) => option.value === value) ?? textSizes[0];

  const close = (restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    if (focusListOnOpen.current) {
      focusListOnOpen.current = false;
      const selected = rootRef.current?.querySelector<HTMLButtonElement>("[role='option'][aria-selected='true']")
        ?? rootRef.current?.querySelector<HTMLButtonElement>("[role='option']");
      selected?.focus();
    }
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") close(true); };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const moveOption = (currentOption: HTMLButtonElement, direction: 1 | -1) => {
    const items = [...rootRef.current?.querySelectorAll<HTMLButtonElement>("[role='option']") ?? []];
    const index = items.indexOf(currentOption);
    items[Math.min(items.length - 1, Math.max(0, index + direction))]?.focus();
  };

  return <div className={`arden-text-size${open ? " is-open" : ""}`} ref={rootRef}>
    <button type="button" className="arden-text-size-trigger" ref={triggerRef} aria-haspopup="listbox" aria-expanded={open} aria-controls={menuId}
      aria-label={`Text size: ${current.label}`}
      disabled={disabled} onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        const next = !open;
        focusListOnOpen.current = next && event.detail === 0;
        setOpen(next);
      }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        if (open) {
          const selected = rootRef.current?.querySelector<HTMLButtonElement>("[role='option'][aria-selected='true']")
            ?? rootRef.current?.querySelector<HTMLButtonElement>("[role='option']");
          selected?.focus();
          return;
        }
        focusListOnOpen.current = true;
        setOpen(true);
      }}>
      <span>{current.label}</span>
    </button>
    {open && <div className="arden-text-size-menu" id={menuId} role="listbox" aria-label="Text size">
      {textSizes.map((option) => <button type="button" key={option.value} role="option" aria-selected={option.value === value}
        className={option.value === value ? "is-selected" : undefined}
        onMouseDown={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") { event.preventDefault(); moveOption(event.currentTarget, 1); }
          if (event.key === "ArrowUp") { event.preventDefault(); moveOption(event.currentTarget, -1); }
          if (event.key === "Escape") { event.preventDefault(); close(true); }
        }}
        onClick={() => { onChange(option.value); close(true); }}>{option.label}</button>)}
    </div>}
  </div>;
}

function ArdenFormattingToolbar({ editor, disabled, revision, writingEnabled, pageWriting, onWriting }: {
  editor: ArdenEditor; disabled: boolean; revision: number; writingEnabled: boolean; pageWriting: boolean;
  onWriting: (source: HTMLButtonElement, keyboard: boolean) => void;
}) {
  void revision;
  const styles = editor.getActiveStyles();
  const block = editor.getTextCursorPosition().block;
  const toggleStyle = (style: TextStyle) => {
    editor.toggleStyles({ [style]: true });
    editor.focus();
  };

  return <div className="arden-format-toolbar" role="toolbar" aria-label="Document formatting">
    <TextSizeMenu value={currentTextSize(editor)} disabled={disabled} onChange={(size) => setTextSize(editor, size)} />
    <span className="arden-format-divider" aria-hidden="true" />
    <ToolbarButton label="Bold" active={styles.bold === true} disabled={disabled} onActivate={() => toggleStyle("bold")}>B</ToolbarButton>
    <ToolbarButton label="Italic" active={styles.italic === true} disabled={disabled} onActivate={() => toggleStyle("italic")}>I</ToolbarButton>
    <ToolbarButton label="Underline" active={styles.underline === true} disabled={disabled} onActivate={() => toggleStyle("underline")}>U</ToolbarButton>
    <ToolbarButton label="Strikethrough" active={styles.strike === true} disabled={disabled} onActivate={() => toggleStyle("strike")}>S</ToolbarButton>
    <ToolbarButton label="Inline code" active={styles.code === true} disabled={disabled} onActivate={() => toggleStyle("code")}>&lt;/&gt;</ToolbarButton>
    <span className="arden-format-divider" aria-hidden="true" />
    <div className="arden-format-group" role="group" aria-label="Lists and quote">
      <ToolbarButton className="arden-format-block" label="Bulleted list" active={block.type === "bulletListItem"} disabled={disabled} onActivate={() => toggleBlock(editor, "bulletListItem")}>•</ToolbarButton>
      <ToolbarButton className="arden-format-block" label="Numbered list" active={block.type === "numberedListItem"} disabled={disabled} onActivate={() => toggleBlock(editor, "numberedListItem")}>1.</ToolbarButton>
      <ToolbarButton className="arden-format-block" label="Quote" active={block.type === "quote"} disabled={disabled} onActivate={() => toggleBlock(editor, "quote")}>“</ToolbarButton>
    </div>
    {writingEnabled && <><span className="arden-format-divider" aria-hidden="true" />
      <button type="button" data-tooltip={pageWriting ? "Use AI writing on the selection, or on the whole note when nothing is selected"
        : "Select up to 12,000 characters to use AI writing"}
        disabled={disabled || !writingTarget(editor, pageWriting)}
        onMouseDown={event => event.preventDefault()} onClick={event => onWriting(event.currentTarget, event.detail === 0)}>AI writing</button></>}
  </div>;
}

function useArdenEditor(body: string, instanceKey: string) {
  const [initialDocument] = useState(() => parseArdenDocument(body));
  const editor = useCreateBlockNote({
    schema: ardenDocumentSchema,
    initialContent: initialDocument.blocks,
    dictionary: {
      ...en,
      placeholders: { ...en.placeholders, default: "Enter content…", emptyDocument: "Enter content…" },
    },
    domAttributes: { editor: { "aria-label": "Document text", spellcheck: "true" } },
  }, [instanceKey]);
  return { editor, initialDocument };
}

const disabledBlockNoteUi = {
  formattingToolbar: false,
  linkToolbar: false,
  slashMenu: false,
  sideMenu: false,
  filePanel: false,
  tableHandles: false,
  emojiPicker: false,
  comments: false,
  attributionTooltip: false,
} as const;

type EditorMark = ArdenEditor["_tiptapEditor"]["state"]["doc"]["marks"][number];
/** `plain` means AI text can replace the selection safely; `marks` is the formatting the replacement keeps. */
type WritingSelection = { text: string; from: number; to: number; body: string; plain: boolean; wholeBlock: boolean;
  page?: boolean; marks?: readonly EditorMark[]; improvement?: ImproveWritingSelection | null };
const rewritePreviewKey = new PluginKey("rewriteSelectionPreview");

function richTextAnchor(editor: ArdenEditor): EditorActionAnchor {
  const { view, state } = editor._tiptapEditor;
  const { from, to } = state.selection;
  const selection = view.dom.ownerDocument.getSelection();
  if (selection?.anchorNode && selection.focusNode && view.dom.contains(selection.anchorNode) &&
    view.dom.contains(selection.focusNode) && selection.rangeCount) {
    const range = selection.getRangeAt(0);
    const lines = Array.from(range.getClientRects?.() ?? []).filter(rect => rect.height > 0);
    const first = lines[0];
    const last = lines.at(-1);
    if (first && last) return { left: last.right, top: first.top, bottom: last.bottom };
  }
  const start = view.coordsAtPos(from);
  const end = view.coordsAtPos(to, -1);
  return { left: end.right,
    top: Math.min(start.top, end.top), bottom: Math.max(start.bottom, end.bottom) };
}

function captureWritingSelection(editor: ArdenEditor): WritingSelection | null {
  const text = editor.getSelectedText();
  const state = editor._tiptapEditor.state;
  const { from, to, $from, $to } = state.selection;
  if (!text.trim() || from === to || text.length > writingLimit) return null;
  const sameBlock = $from.parent === $to.parent && $from.parent.isTextblock;
  const marks = sameBlock ? uniformSelectionMarks(state.doc, from, to) : null;
  const plain = marks !== null && !/[\r\n\u2028\u2029]/u.test(text)
    && !marks.some(mark => mark.type.name === "code");
  return { text, from, to, body: serializeArdenDocument(editor.document), plain, marks: marks ?? undefined,
    wholeBlock: sameBlock && from === $from.start() && to === $to.end(),
    improvement: plain ? undefined : captureImproveSelection(state.doc, from, to) };
}

/** The whole document as an AI writing target, for editors that allow page-scope actions. */
function capturePage(editor: ArdenEditor): WritingSelection | null {
  const body = serializeArdenDocument(editor.document);
  const text = semanticBodyText(body) ?? "";
  if (!text.trim() || text.length > writingLimit) return null;
  // A page rewrite starts from plain text, so it cannot preserve blocks, links, or inline formatting.
  const plain = editor.document.every(block => block.type === "paragraph" && !block.children.length
    && block.content.every(part => part.type === "text" && !Object.keys(part.styles).length));
  return { text, from: 0, to: editor._tiptapEditor.state.doc.content.size, body, plain, wholeBlock: false, page: true };
}

function writingTarget(editor: ArdenEditor, pageWriting: boolean): WritingSelection | null {
  const { from, to } = editor._tiptapEditor.state.selection;
  if (from !== to && editor.getSelectedText().trim()) return captureWritingSelection(editor);
  return pageWriting ? capturePage(editor) : null;
}

function improvementTransaction(editor: ArdenEditor, target: WritingSelection, value: string) {
  const { state } = editor._tiptapEditor;
  if (target.improvement) {
    const parsed = parseImproveSelection(value, target.improvement);
    return parsed ? applyImprovedSelection(state.tr, target.improvement, parsed) : null;
  }
  if (!target.plain || !value.trim() || /[\r\n\u2028\u2029]/u.test(value)) return null;
  const { from, to, marks } = target;
  return state.tr.replaceWith(from, to, state.schema.text(value, marks));
}

function transactionBody(transaction: NonNullable<ReturnType<typeof improvementTransaction>>) {
  return serializeArdenDocument(docToBlocks<typeof ardenDocumentSchema.blockSchema,
    typeof ardenDocumentSchema.inlineContentSchema, typeof ardenDocumentSchema.styleSchema>(transaction.doc));
}

export function ArdenRichTextEditor({ body, instanceKey, disabled = false, maxLength = 131_072, onChange, platform, organizationId,
  measure = characterLength, pageWriting = false, selectionFormatting = false, noteActions }: Props) {
  const appearance = useAppearance();
  const { editor, initialDocument } = useArdenEditor(body, instanceKey);
  const acceptedBody = useRef(body);
  const reverting = useRef(false);
  const [selectionRevision, setSelectionRevision] = useState(0);
  const [limitReached, setLimitReached] = useState(false);
  const [selectionTooLong, setSelectionTooLong] = useState(false);
  const [writingSelection, setWritingSelection] = useState<WritingSelection | null>(null);
  const [organizeOpen, setOrganizeOpen] = useState(false);
  const [improve, setImprove] = useState<{ target: WritingSelection; result: ImproveNoteResult } | null>(null);
  const improveRequest = useRef<AbortController | null>(null);
  const [rewrite, setRewrite] = useState<WritingSelection | null>(null);
  const [replacement, setReplacement] = useState<string | null>(null);
  const [undoWriting, setUndoWriting] = useState<{ body: string; action: "organize" | "rewrite" | "improve" } | null>(null);
  const moreAi = useRef<HTMLButtonElement>(null);
  const [popup, setPopup] = useState<{
    source: HTMLElement; anchor: EditorActionAnchor; keyboard?: boolean;
    clipboard?: { hasSelection: boolean; run: (action: EditorClipboardAction, signal: AbortSignal) => Promise<void> };
  } | null>(null);
  const suppressSelection = useRef(false);
  const formatting = useRef(false);

  useEffect(() => { acceptedBody.current = body; }, [body]);
  useEffect(() => () => improveRequest.current?.abort(), [editor, platform, organizationId]);

  const improveStale = Boolean(improve && (disabled || !platform || !organizationId
    || improve.target.body !== serializeArdenDocument(editor.document)));
  useEffect(() => {
    if (!improveStale) return;
    improveRequest.current?.abort();
    setImprove(current => current && { ...current, result: { status: "stale", message: staleImprovementMessage } });
  }, [improveStale]);

  const rewriteStale = rewrite !== null && (disabled || serializeArdenDocument(editor.document) !== rewrite.body);
  useLayoutEffect(() => {
    if (!rewrite || !replacement || rewriteStale) return;
    const tiptap = editor._tiptapEditor;
    const source = tiptap.state.doc;
    tiptap.registerPlugin(new Plugin({
      key: rewritePreviewKey,
      props: { decorations: ({ doc }) => {
        if (!source.eq(doc)) return DecorationSet.empty;
        return DecorationSet.create(doc, [
          Decoration.inline(rewrite.from, rewrite.to, { nodeName: "del", class: "rewrite-removed" }),
          Decoration.widget(rewrite.to, view => {
            const proposed = view.dom.ownerDocument.createElement("ins");
            proposed.className = "rewrite-inserted";
            proposed.textContent = replacement;
            return proposed;
          }, { marks: rewrite.marks ? [...rewrite.marks] : [], side: -1 }),
        ]);
      } },
    }));
    return () => { if (!tiptap.isDestroyed) tiptap.unregisterPlugin(rewritePreviewKey); };
  }, [editor, rewrite, replacement, rewriteStale]);

  if (initialDocument.status === "invalid") {
    return <p className="arden-document-error" role="alert">Couldn’t open document.</p>;
  }

  const handleChange = () => {
    if (reverting.current) return;
    const encoded = serializeArdenDocument(editor.document);
    if (measure(encoded) > maxLength) {
      const accepted = parseArdenDocument(acceptedBody.current);
      reverting.current = true;
      editor.replaceBlocks(editor.document, accepted.blocks);
      reverting.current = false;
      setLimitReached(true);
      return;
    }
    acceptedBody.current = encoded;
    if (undoWriting && undoWriting.body !== encoded) setUndoWriting(null);
    setLimitReached(false);
    setSelectionRevision((value) => value + 1);
    // A format toggled from the selection menu keeps the selection and its menu open.
    if (formatting.current) { onChange?.(encoded); return; }
    setPopup(null);
    setWritingSelection(null);
    onChange?.(encoded);
  };
  const closePopup = (restoreFocus: boolean) => {
    suppressSelection.current = true;
    setPopup(null);
    if (restoreFocus) {
      if (popup?.source instanceof HTMLButtonElement) popup.source.focus({ preventScroll: true });
      else editor.focus();
    }
  };
  const openContext = (point: EditorActionAnchor | undefined, keyboard: boolean) => {
    if (disabled || !platform || !organizationId) return;
    const { view, state } = editor._tiptapEditor;
    const { from, to } = state.selection;
    suppressSelection.current = true;
    setWritingSelection(from !== to ? captureWritingSelection(editor) : pageWriting ? capturePage(editor) : null);
    setPopup({ source: view.dom, anchor: from !== to || !point ? richTextAnchor(editor) : point, keyboard,
      clipboard: { hasSelection: from !== to, run: (action, signal) =>
        runEditorClipboard(action, platform, signal, () => {
          if (view.isDestroyed || !view.editable || !view.state.doc.eq(state.doc)) return false;
          suppressSelection.current = true;
          editor._tiptapEditor.commands.setTextSelection({ from, to });
          editor.focus();
          return true;
        }, text => { editor.pasteText(text); }) },
    });
  };

  const closeRewrite = () => {
    setRewrite(null);
    setReplacement(null);
    if (!rewriteStale && rewrite) editor._tiptapEditor.commands.setTextSelection({ from: rewrite.from, to: rewrite.to });
    editor.focus();
  };

  const closeImprove = (applied: boolean) => {
    improveRequest.current?.abort();
    setImprove(null);
    requestAnimationFrame(() => {
      if (!applied && moreAi.current && !moreAi.current.disabled) moreAi.current.focus({ preventScroll: true });
      else editor.focus();
    });
  };

  const runImprove = async (captured: WritingSelection) => {
    if (!platform || !organizationId || disabled || organizeOpen || captured.body !== serializeArdenDocument(editor.document)) return;
    improveRequest.current?.abort();
    const request = new AbortController();
    improveRequest.current = request;
    closePopup(false);
    // Page input uses the same boundaries when possible so its preview retains the original blocks.
    const target = captured.page && captured.plain && !captured.improvement
      ? { ...captured, improvement: captureImproveSelection(editor._tiptapEditor.state.doc, captured.from, captured.to) }
      : captured;
    const show = (result: ImproveNoteResult) => { if (!request.signal.aborted) setImprove({ target, result }); };
    show({ status: "working" });
    try {
      const response = await runWritingAction(platform, organizationId, "IMPROVE", target.improvement?.input ?? target.text,
        target.page ? "PAGE" : "SELECTION", request.signal);
      if (request.signal.aborted) return;
      if (response.status !== "CHANGED") {
        show({ status: "unchanged", message: response.text });
        return;
      }
      if (target.body !== serializeArdenDocument(editor.document)) {
        show({ status: "stale", message: staleImprovementMessage });
        return;
      }
      const replacePage = target.page && !target.improvement;
      const transaction = replacePage ? null : improvementTransaction(editor, target, response.text);
      const previewBody = replacePage
        ? serializeSemanticDocument(markdownToSemanticDocument(response.text, () => crypto.randomUUID()))
        : transaction && transactionBody(transaction);
      if (!previewBody || parseArdenDocument(previewBody).status !== "ok") {
        show({ status: "error", message: "The suggestion changed the structure of your selection. Try again." });
      } else if (measure(previewBody) > maxLength) {
        show({ status: "error", message: "The suggestion exceeds this note’s size limit." });
      } else if (previewBody === target.body) {
        show({ status: "unchanged", message: "No writing changes suggested." });
      } else {
        show({ status: "preview", body: previewBody, replacement: response.text });
      }
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.code : undefined;
      show({ status: "error", message: code === "WRITING_AI_DISABLED" ? "AI writing is not enabled for this organization."
        : code === "WRITING_BUSY" ? "Please wait a moment before trying again." : "Couldn’t improve the writing. Try again." });
    } finally {
      if (improveRequest.current === request) improveRequest.current = null;
    }
  };

  const applyNoteImprovement = () => {
    if (!improve || improve.result.status !== "preview" || improveStale || measure(improve.result.body) > maxLength) return;
    const { target, result } = improve;
    if (target.page && !target.improvement) {
      const parsed = parseArdenDocument(result.body);
      if (parsed.status !== "ok") return;
      editor.transact(transaction => {
        closeHistory(transaction);
        editor.replaceBlocks(editor.document, parsed.blocks);
      });
    } else {
      const transaction = improvementTransaction(editor, target, result.replacement);
      if (!transaction || !transaction.docChanged || transactionBody(transaction) !== result.body) return;
      editor._tiptapEditor.view.dispatch(closeHistory(transaction));
    }
    editor.transact(closeHistory);
    setUndoWriting({ body: serializeArdenDocument(editor.document), action: "improve" });
    closeImprove(true);
  };

  const dockMenu = Boolean(popup && popup.source === moreAi.current);
  const improvement = writingSelection?.improvement;
  const improvePreview = !improveStale && improve?.result.status === "preview" ? improve.result : null;
  const undoButton = undoWriting && <button type="button" className="secondary-button" onClick={() => {
    if (serializeArdenDocument(editor.document) === undoWriting.body) editor.undo();
    setUndoWriting(null);
    editor.focus();
  }}>{{ organize: "Undo organization", rewrite: "Undo rewrite", improve: "Undo improvement" }[undoWriting.action]}</button>;

  return <div className={`arden-rich-text-shell${disabled ? " is-disabled" : ""}`} onKeyDown={event => {
    if ((!rewrite && !improve) || event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    if (improve) closeImprove(false);
    else closeRewrite();
  }}>
    {rewrite && platform && organizationId && <RewriteSelectionTools
      platform={platform} organizationId={organizationId} text={rewrite.text} stale={rewriteStale}
      replacement={replacement} onReplacement={setReplacement} onCancel={closeRewrite}
      onApply={value => {
        if (disabled || rewrite.body !== serializeArdenDocument(editor.document) || !isInlineRewriteText(value)) return false;
        const { state, view } = editor._tiptapEditor;
        const transaction = state.tr.replaceWith(rewrite.from, rewrite.to, state.schema.text(value, rewrite.marks));
        const updated = serializeArdenDocument(docToBlocks<typeof ardenDocumentSchema.blockSchema,
          typeof ardenDocumentSchema.inlineContentSchema, typeof ardenDocumentSchema.styleSchema>(transaction.doc));
        if (measure(updated) > maxLength) return false;
        view.dispatch(closeHistory(transaction));
        editor.transact(closeHistory);
        setUndoWriting({ body: serializeArdenDocument(editor.document), action: "rewrite" });
        setRewrite(null);
        setReplacement(null);
        requestAnimationFrame(() => editor.focus());
        return true;
      }} />}
    {organizeOpen && platform && organizationId && !disabled && <OrganizeNotePreview
      platform={platform} organizationId={organizationId} body={serializeArdenDocument(editor.document)}
      maxLength={maxLength} measure={measure}
      onClose={() => { setOrganizeOpen(false); requestAnimationFrame(() => moreAi.current?.focus()); }}
      renderDiff={(before, after) => <ArdenNoteLayoutDiff key={after} before={before} after={after} />}
      onApply={(source, preview) => {
        if (disabled || source !== serializeArdenDocument(editor.document) || measure(preview) > maxLength) return false;
        const parsed = parseArdenDocument(preview);
        if (parsed.status !== "ok") return false;
        editor.transact(transaction => {
          closeHistory(transaction);
          editor.replaceBlocks(editor.document, parsed.blocks);
        });
        editor.transact(closeHistory);
        setUndoWriting({ body: serializeArdenDocument(editor.document), action: "organize" });
        setOrganizeOpen(false);
        requestAnimationFrame(() => editor.focus());
        return true;
      }} />}
    {improvePreview && improve && <div className="arden-editor-surface organize-note-diff improve-note-diff"
      role="region" aria-label="Proposed changes">
      <ArdenNoteLayoutDiff key={improvePreview.body} before={improve.target.body} after={improvePreview.body} focusFirstChange />
    </div>}
    <ArdenFormattingToolbar editor={editor} disabled={disabled} revision={selectionRevision}
      writingEnabled={!noteActions && Boolean(platform && organizationId)} pageWriting={pageWriting} onWriting={(source, keyboard) => {
        const captured = writingTarget(editor, pageWriting);
        if (!captured) return;
        suppressSelection.current = true;
        setWritingSelection(captured);
        setPopup({ source: keyboard ? source : editor._tiptapEditor.view.dom, anchor: richTextAnchor(editor), keyboard });
      }} />
    <div className="arden-editor-surface" onMouseDownCapture={() => { suppressSelection.current = false; }}
      onKeyDownCapture={(event) => {
        if (event.key === "Escape") return;
        if (!rewrite && !improve && !organizeOpen && !disabled && platform && organizationId && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
          event.preventDefault();
          openContext(undefined, true);
          return;
        }
        suppressSelection.current = false;
        if (popup?.clipboard) setPopup(null);
      }}
      onContextMenu={(event) => {
        if (rewrite || improve || organizeOpen || disabled || !platform || !organizationId || !editor._tiptapEditor.view.dom.contains(event.target as Node)) return;
        event.preventDefault();
        const keyboard = !event.clientX && !event.clientY && event.button === 0;
        openContext(keyboard ? undefined : pointAnchor(event.clientX, event.clientY), keyboard);
      }}><BlockNoteView editor={editor} theme={appearance} editable={!disabled} onChange={handleChange}
      onSelectionChange={() => {
        setSelectionRevision((value) => value + 1);
        setSelectionTooLong(editor.getSelectedText().length > writingLimit);
        if (rewrite || improve || organizeOpen || suppressSelection.current || !platform || !organizationId || disabled) return;
        const captured = captureWritingSelection(editor);
        setWritingSelection(captured);
        setPopup(captured ? { source: editor._tiptapEditor.view.dom, anchor: richTextAnchor(editor) } : null);
      }} className="arden-blocknote-editor"
      {...disabledBlockNoteUi} /></div>
    {limitReached && <p className="arden-document-limit" role="status">Edit not applied. Document limit: {maxLength.toLocaleString()} characters, including formatting.</p>}
    {selectionTooLong && <p className="arden-document-limit" role="status">Select up to 12,000 characters to use AI writing.</p>}
    {noteActions && <NoteToolsDock interactionOpen={noteActions.dialogOpen || organizeOpen || Boolean(rewrite || improve) || popup?.source instanceof HTMLButtonElement}>
      {improve ? <ImproveNoteTools result={improveStale ? { status: "stale", message: staleImprovementMessage } : improve.result}
        onClose={() => closeImprove(false)} onApply={applyNoteImprovement}
        onRetry={improveStale ? undefined : () => { void runImprove(improve.target); }} /> : <>
        {noteActions.content}
        <button ref={moreAi} type="button" className="secondary-button note-more-ai" aria-label="More with AI" data-tooltip="More with AI"
          aria-expanded={dockMenu} disabled={disabled || organizeOpen || Boolean(rewrite) || !platform || !organizationId}
          onMouseDown={event => event.preventDefault()}
          onClick={event => {
            const source = event.currentTarget;
            if (popup?.source === source) { closePopup(true); return; }
            suppressSelection.current = true;
            setWritingSelection(writingTarget(editor, pageWriting));
            setPopup({ source, anchor: source.getBoundingClientRect(), keyboard: true });
          }}><Icon name="more" size={17} /></button>
        {undoButton}
      </>}
    </NoteToolsDock>}
    {!noteActions && undoButton && <div className="rewrite-undo">{undoButton}</div>}
    {platform && organizationId && !disabled && !rewrite && !improve && !organizeOpen && popup && <WritingActionPanel
      key={`${dockMenu ? "dock" : popup.clipboard ? "context" : "selection"}:${writingSelection?.from}:${writingSelection?.to}`}
      platform={platform} organizationId={organizationId} text={writingSelection?.text ?? ""} scope={writingSelection?.page ? "PAGE" : "SELECTION"}
      anchor={popup.anchor} source={popup.source} focusOnOpen={popup.keyboard} clipboard={popup.clipboard}
      dock={dockMenu}
      onImprove={noteActions && writingSelection ? () => { void runImprove(writingSelection); } : undefined}
      structuredImprove={!noteActions && improvement ? { input: improvement.input, preview: output => {
        const parsed = parseImproveSelection(output, improvement);
        return parsed ? previewImprovedSelection(improvement, parsed) : null;
      } } : undefined}
      onOrganize={dockMenu && Boolean(semanticBodyText(acceptedBody.current)?.trim()) ? () => {
        closePopup(false);
        setOrganizeOpen(true);
      } : undefined}
      onRewrite={writingSelection?.plain && !writingSelection.page && isInlineRewriteText(writingSelection.text) ? () => {
          closePopup(false);
          setRewrite(writingSelection);
        } : undefined}
      emptyMessage={dockMenu
        ? (semanticBodyText(acceptedBody.current)?.trim() ? "Select a passage to use more writing actions." : "Add text to use AI writing.")
        : improvement === null ? "Select a shorter passage with editable text." : undefined}
      formatting={!dockMenu && selectionFormatting && writingSelection && !writingSelection.page ? {
        active: Object.fromEntries(selectionFormats.map(format => [format, editor.getActiveStyles()[format] === true])) as Record<InlineFormat, boolean>,
        onToggle: (format) => {
          formatting.current = true;
          try { editor.toggleStyles({ [format]: true }); } finally { formatting.current = false; }
          setWritingSelection(captureWritingSelection(editor));
        },
      } : undefined}
      canApply={action => {
        if (!writingSelection || writingSelection.body !== serializeArdenDocument(editor.document)) return false;
        if (action === "IMPROVE") return writingSelection.plain || Boolean(improvement);
        return writingSelection.plain && (writingSelection.page || writingSelection.wholeBlock);
      }}
      onClose={closePopup} onApply={(replacement, action) => {
        if (!writingSelection || writingSelection.body !== serializeArdenDocument(editor.document)) return false;
        if (writingSelection.page) {
          if (!writingSelection.plain) return false;
          // A whole-page result is Markdown; it replaces every block with the supported Arden blocks.
          const encoded = serializeSemanticDocument(markdownToSemanticDocument(replacement, () => crypto.randomUUID()));
          const parsed = parseArdenDocument(encoded);
          if (parsed.status !== "ok" || measure(encoded) > maxLength) return false;
          editor.replaceBlocks(editor.document, parsed.blocks);
        } else if (action === "REFORMAT") {
          if (!writingSelection.plain || !writingSelection.wholeBlock) return false;
          editor._tiptapEditor.commands.setTextSelection({ from: writingSelection.from, to: writingSelection.to });
          editor.pasteMarkdown(replacement);
        } else {
          const transaction = improvementTransaction(editor, writingSelection, replacement);
          if (!transaction?.docChanged || measure(transactionBody(transaction)) > maxLength) return false;
          editor._tiptapEditor.view.dispatch(closeHistory(transaction));
          editor.transact(closeHistory);
          setUndoWriting({ body: serializeArdenDocument(editor.document), action: "improve" });
        }
        suppressSelection.current = true;
        setPopup(null); setWritingSelection(null); editor.focus();
      }} />}
  </div>;
}

function ArdenNoteLayoutDiff({ before, after, focusFirstChange = false }: { before: string; after: string; focusFirstChange?: boolean }) {
  const appearance = useAppearance();
  const [options] = useState(() => {
    const rows = noteLayoutDiff(parseArdenDocument(before).blocks, parseArdenDocument(after).blocks);
    const changes = new Map<string, "added" | "removed">();
    const listNumbers = new Map<string, number>();
    let nextId = 0;
    // A moved block can appear twice in the diff. Give the preview its own IDs.
    const copyBlock = (block: ArdenPartialDocumentBlock): ArdenPartialDocumentBlock => ({
      ...block, id: `diff-${++nextId}`, children: block.children?.map(copyBlock),
    });
    const initialContent = rows.map(({ block, kind, listNumber }) => {
      const copy = copyBlock(block);
      if (kind !== "context") changes.set(copy.id!, kind);
      if (listNumber !== undefined) listNumbers.set(copy.id!, listNumber);
      return copy;
    });
    const marks = createExtension({
      key: "noteLayoutDiff",
      prosemirrorPlugins: [new Plugin({
        props: { decorations: ({ doc }) => {
          const decorations: Decoration[] = [];
          doc.descendants((node, pos) => {
            if (node.type.name !== "blockContainer") return;
            const kind = changes.get(node.attrs.id);
            if (kind) decorations.push(Decoration.node(pos, pos + node.nodeSize, {
              "data-note-change": kind, role: "group", "aria-label": kind === "added" ? "Added" : "Removed",
            }));
            const listNumber = listNumbers.get(node.attrs.id);
            if (listNumber !== undefined && node.firstChild) {
              decorations.push(Decoration.node(pos + 1, pos + 1 + node.firstChild.nodeSize,
                { "data-note-list-number": String(listNumber) }));
            }
            return false;
          });
          return DecorationSet.create(doc, decorations);
        } },
      })],
    });
    return { schema: ardenDocumentSchema, initialContent, extensions: [marks],
      domAttributes: { editor: { "aria-label": "Note differences", spellcheck: "false" } } };
  });
  const editor = useCreateBlockNote(options);
  const view = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (focusFirstChange) view.current?.querySelector("[data-note-change]")?.scrollIntoView({ block: "nearest" });
  }, [focusFirstChange]);
  return <BlockNoteView ref={view} editor={editor} theme={appearance} editable={false} className="arden-blocknote-document"
    {...disabledBlockNoteUi} />;
}

export function ArdenDocumentView({ body, instanceKey }: Pick<Props, "body" | "instanceKey">) {
  const appearance = useAppearance();
  const { editor, initialDocument } = useArdenEditor(body, instanceKey);
  if (initialDocument.status === "invalid") {
    return <p className="arden-document-error" role="alert">Couldn’t open document.</p>;
  }
  return <BlockNoteView editor={editor} theme={appearance} editable={false} className="arden-blocknote-document"
    {...disabledBlockNoteUi} />;
}
