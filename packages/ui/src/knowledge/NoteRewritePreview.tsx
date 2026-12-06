import { useEffect, useRef, useState, type ReactNode } from "react";
import { REWRITE_INSTRUCTION_LIMIT, type NoteRewriteChange } from "@arden/domain";
import { ApiError } from "../shared/api-client";
import type { Platform } from "../shared/types";
import { runNoteRewrite } from "../shared/writing-action-api";
import type { NoteRewriteTarget } from "./noteRewriteSelection";

type Result = { kind: "working" | "unchanged" } | { kind: "ready"; changes: NoteRewriteChange[]; body: string }
  | { kind: "error"; text: string };

export function NoteRewritePreview({ platform, organizationId, target, stale, onClose, buildPreview, onApply, renderDiff }: {
  platform: Platform; organizationId: string; target: NoteRewriteTarget; stale: boolean; onClose: () => void;
  buildPreview: (changes: NoteRewriteChange[]) => string | null;
  onApply: (changes: NoteRewriteChange[], preview: string) => boolean;
  renderDiff: (before: string, after: string) => ReactNode;
}) {
  const [instruction, setInstruction] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const request = useRef<AbortController | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const working = result?.kind === "working";
  const preview = !stale && result?.kind === "ready" ? result : null;
  const count = target.segments.reduce((length, segment) => length + (segment.editable ? segment.text.length : 0), 0);

  useEffect(() => {
    input.current?.focus({ preventScroll: true });
    return () => request.current?.abort();
  }, []);
  useEffect(() => { if (stale) request.current?.abort(); }, [stale]);

  const generate = async () => {
    if (!instruction.trim() || stale || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setResult({ kind: "working" });
    try {
      const { scope, title, context, segments } = target;
      const changes = await runNoteRewrite(platform, organizationId,
        { scope, title, context, segments, instruction: instruction.trim() }, controller.signal);
      if (controller.signal.aborted) return;
      const body = changes.length ? buildPreview(changes) : target.body;
      setResult(body === null ? { kind: "error", text: "This rewrite exceeds the note’s save limit." }
        : body === target.body ? { kind: "unchanged" } : { kind: "ready", changes, body });
    } catch (error) {
      if (controller.signal.aborted) return;
      const code = error instanceof ApiError ? error.code : undefined;
      setResult({ kind: "error", text: code === "WRITING_AI_DISABLED" ? "AI writing is not enabled for this organization."
        : code === "WRITING_BUSY" ? "Please wait a moment before trying again."
          : code === "WRITING_UNSUPPORTED" ? "Select a smaller passage and try again." : "Couldn’t prepare the rewrite. Try again." });
    } finally {
      if (request.current === controller) request.current = null;
    }
  };

  return <section className="organize-note-preview" data-showing-diff={Boolean(preview)} aria-label="Rewrite note">
    <form className="organize-note-bar rewrite-selection-tools" onSubmit={event => { event.preventDefault(); void generate(); }}>
      <label className="rewrite-instruction">
        <span>{target.scope === "SELECTION" ? "Selected text" : "Whole note"} · {count.toLocaleString()} characters</span>
        <textarea ref={input} aria-label="Rewrite instruction" rows={2} value={instruction}
          placeholder="Make it easier for a new employee to understand…"
          disabled={working || stale} maxLength={REWRITE_INSTRUCTION_LIMIT}
          onChange={event => { setInstruction(event.target.value); setResult(null); }} />
      </label>
      <div className="organize-note-actions">
        <button type="button" className="secondary-button" onClick={onClose}>Cancel</button>
        {preview ? <button type="button" className="primary-button" onClick={() => {
          if (!onApply(preview.changes, preview.body)) setResult({ kind: "error", text: "Couldn’t apply this rewrite. Try again." });
        }}>Apply</button> : <button type="submit" className="primary-button" disabled={stale || working || !instruction.trim()}>Preview rewrite</button>}
      </div>
      {stale ? <p role="status">The note changed. Open Rewrite again.</p>
        : working ? <p role="status">Preparing rewrite…</p>
          : result?.kind === "error" ? <p role="alert">{result.text}</p>
            : result?.kind === "unchanged" ? <p role="status">No writing changes suggested.</p> : null}
    </form>
    {preview && <div className="arden-editor-surface organize-note-diff" role="region" aria-label="Proposed changes">
      {renderDiff(target.body, preview.body)}
    </div>}
  </section>;
}
