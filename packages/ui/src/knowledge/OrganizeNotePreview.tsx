import { useEffect, useRef, useState, type ReactNode } from "react";
import { buildOrganizedNote, NOTE_ORGANIZATION_LIMITS, parseSemanticDocument, prepareNoteOrganization,
  semanticDocumentHasText, serializeSemanticDocument } from "@arden/domain";
import type { Platform } from "../shared/types";
import { ApiError } from "../shared/api-client";
import { runNoteOrganization } from "../shared/writing-action-api";

type Result = { status: "loading" | "unchanged" }
  | { status: "error" | "unsupported"; message: string }
  | { status: "preview"; body: string };

export function OrganizeNotePreview({ body, platform, organizationId, maxLength, measure, onClose, onApply, renderDiff }: {
  body: string;
  platform: Platform;
  organizationId: string;
  maxLength: number;
  measure: (body: string) => number;
  onClose: () => void;
  onApply: (source: string, preview: string) => boolean;
  renderDiff: (before: string, after: string) => ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [request, setRequest] = useState(() => ({ body }));
  const [result, setResult] = useState<Result>({ status: "loading" });
  const stale = request.body !== body;
  const preview = !stale && result.status === "preview" ? result.body : null;

  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const generate = async () => {
      if (signal.aborted) return;
      const parsed = parseSemanticDocument(request.body);
      if (!parsed.ok || !semanticDocumentHasText(parsed.document)) {
        setResult({ status: "unsupported", message: "Add text to organize this note." });
        return;
      }
      const prepared = prepareNoteOrganization(parsed.document);
      if (!prepared) {
        const { text, sources } = NOTE_ORGANIZATION_LIMITS;
        setResult({ status: "unsupported",
          message: `Organize note supports up to ${text.toLocaleString()} characters and ${sources} source blocks or sentences.` });
        return;
      }
      try {
        const sections = await runNoteOrganization(platform, organizationId, prepared.sources, signal);
        if (signal.aborted) return;
        const next = sections.length
          ? serializeSemanticDocument(buildOrganizedNote(prepared, sections, () => crypto.randomUUID()))
          : request.body;
        if (measure(next) > maxLength || !parseSemanticDocument(next).ok) {
          setResult({ status: "unsupported", message: "The proposed layout exceeds this note’s size limit." });
          return;
        }
        setResult(next === request.body ? { status: "unchanged" } : { status: "preview", body: next });
      } catch (cause) {
        if (signal.aborted) return;
        const code = cause instanceof ApiError ? cause.code : undefined;
        setResult({ status: "error", message: code === "WRITING_AI_DISABLED"
          ? "AI writing is not enabled for this organization."
          : code === "WRITING_BUSY" ? "Please wait a moment before trying again."
          : "Couldn’t prepare a layout. Try again." });
      }
    };
    void Promise.resolve().then(generate);
    return () => controller.abort();
  }, [request, platform, organizationId, measure, maxLength]);

  const regenerate = () => {
    setResult({ status: "loading" });
    setRequest({ body });
  };

  return <section className="organize-note-preview" data-showing-diff={Boolean(preview)} aria-label="Organize note"
    onKeyDown={event => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }}>
    <div className="organize-note-bar">
      <div className="organize-note-summary">
        <h3 ref={heading} tabIndex={-1}>Organize note</h3>
        {stale ? <p role="status">This note changed. Generate a new preview.</p>
          : result.status === "loading" ? <p role="status">Preparing changes…</p>
          : result.status === "preview" ? <p className="sr-only" role="status">Suggested edits ready for review.</p>
          : result.status === "error" ? <p role="alert">{result.message}</p>
          : result.status === "unsupported" ? <p role="status">{result.message}</p>
          : <p role="status">No layout changes suggested.</p>}
      </div>
      <div className="organize-note-actions">
        <button type="button" className="secondary-button" onClick={onClose}>Cancel</button>
        {stale || result.status === "error" ? <button type="button" className="primary-button" onClick={regenerate}>
          {stale ? "Regenerate preview" : "Try again"}
        </button> : preview && <button type="button" className="primary-button"
          onClick={() => {
            if (onApply(request.body, preview)) return;
            setResult({ status: "error", message: "Couldn’t apply this preview. Try again." });
          }}>Apply</button>}
      </div>
    </div>
    {preview && <div className="arden-editor-surface organize-note-diff" role="region" aria-label="Proposed changes">
      {renderDiff(request.body, preview)}
    </div>}
  </section>;
}
