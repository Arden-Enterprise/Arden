import { useEffect, useRef, useState, type ReactNode } from "react";
import { applyPrivateNoteOrganization, knowledgeNoteTemplates, NOTE_ORGANIZATION_GUIDED_LIMIT,
  noteOrganizationContent, noteWritingTitle, parseSemanticDocument, preparePrivateNoteOrganization,
  semanticDocumentHasText, serializeSemanticDocument, type KnowledgeNoteTemplateId,
  type NoteOrganizationGoal } from "@arden/domain";
import type { Platform } from "../shared/types";
import { ApiError } from "../shared/api-client";
import { runNoteOrganization } from "../shared/writing-action-api";

type Result = { status: "idle" | "loading" | "unchanged" }
  | { status: "error"; message: string }
  | { status: "preview"; body: string };

const templates = Object.keys(knowledgeNoteTemplates) as KnowledgeNoteTemplateId[];

export function OrganizeNotePreview({ body, title, selectedIds, platform, organizationId, maxLength, measure,
  onClose, onApply, renderDiff }: {
  body: string; title?: string; selectedIds?: ReadonlySet<string>;
  platform: Platform; organizationId: string; maxLength: number; measure: (body: string) => number;
  onClose: () => void; onApply: (source: string, preview: string) => boolean;
  renderDiff: (before: string, after: string) => ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const active = useRef<AbortController | null>(null);
  const [source, setSource] = useState(body);
  const parsed = parseSemanticDocument(source);
  const original = parsed.ok ? noteOrganizationContent(parsed.document) : null;
  const [goal, setGoal] = useState<NoteOrganizationGoal>(() => original?.template ? "TEMPLATE" : "TOPICS");
  const [template, setTemplate] = useState<KnowledgeNoteTemplateId>(() => original?.template ?? "lesson-learned");
  const [result, setResult] = useState<Result>({ status: "idle" });
  const stale = source !== body;
  const preview = !stale && result.status === "preview" ? result.body : null;

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    return () => active.current?.abort();
  }, []);
  useEffect(() => { if (stale) active.current?.abort(); }, [stale]);

  const generate = async () => {
    if (active.current || stale || !parsed.ok || !original) return;
    const whole = preparePrivateNoteOrganization(parsed.document);
    const prepared = whole ?? (goal !== "TEMPLATE" && selectedIds?.size
      ? preparePrivateNoteOrganization(parsed.document, selectedIds) : null);
    if (!prepared) {
      setResult({ status: "error", message: semanticDocumentHasText(original.working)
        ? `Organize note supports ${NOTE_ORGANIZATION_GUIDED_LIMIT.toLocaleString()} characters at a time. Select a section and choose Group by topic or Turn into steps.`
        : "Add text to organize this note." });
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setResult({ status: "loading" });
    const templateHeadings = goal === "TEMPLATE" ? knowledgeNoteTemplates[template].sections.map(([label]) => label) : undefined;
    try {
      const sections = await runNoteOrganization(platform, organizationId, prepared.prepared.sources, controller.signal,
        { goal, title: noteWritingTitle(title), templateHeadings });
      if (controller.signal.aborted) return;
      const next = serializeSemanticDocument(applyPrivateNoteOrganization(prepared, sections, goal, template,
        () => crypto.randomUUID()));
      if (measure(next) > maxLength || !parseSemanticDocument(next).ok) {
        setResult({ status: "error", message: "The proposed layout exceeds this note’s size limit." });
        return;
      }
      setResult(next === source ? { status: "unchanged" } : { status: "preview", body: next });
    } catch (cause) {
      if (controller.signal.aborted) return;
      const code = cause instanceof ApiError ? cause.code : undefined;
      setResult({ status: "error", message: code === "WRITING_AI_DISABLED" ? "AI writing is not enabled for this organization."
        : code === "WRITING_BUSY" ? "Please wait a moment before trying again." : "Couldn’t prepare a layout. Try again." });
    } finally {
      if (active.current === controller) active.current = null;
    }
  };

  return <section className="organize-note-preview" data-showing-diff={Boolean(preview)} aria-label="Organize note"
    onKeyDown={event => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault(); event.stopPropagation(); onClose();
    }}>
    <div className="organize-note-bar">
      <div className="organize-note-summary">
        <h3 ref={heading} tabIndex={-1}>Organize note</h3>
        <div className="note-organization-options">
          <label>Organization goal
            <select aria-label="Organization goal" value={goal} disabled={result.status === "loading" || stale} onChange={event => {
              setGoal(event.target.value as NoteOrganizationGoal); setResult({ status: "idle" });
            }}>
              <option value="TOPICS">Group by topic</option>
              <option value="STEPS">Turn into steps</option>
              <option value="TEMPLATE">Use a template</option>
            </select>
          </label>
          {goal === "TEMPLATE" && <label>Template
            <select aria-label="Template" value={template} disabled={result.status === "loading" || stale} onChange={event => {
              setTemplate(event.target.value as KnowledgeNoteTemplateId); setResult({ status: "idle" });
            }}>
              {templates.map(id => <option key={id} value={id}>{knowledgeNoteTemplates[id].title}</option>)}
            </select>
          </label>}
        </div>
        {stale ? <p role="status">This note changed. Generate a new preview.</p>
          : result.status === "loading" ? <p role="status">Preparing changes…</p>
            : result.status === "preview" ? <p className="sr-only" role="status">Suggested edits ready for review.</p>
              : result.status === "error" ? <p role="alert">{result.message}</p>
                : result.status === "unchanged" ? <p role="status">No layout changes suggested.</p> : null}
      </div>
      <div className="organize-note-actions">
        <button type="button" className="secondary-button" onClick={onClose}>Cancel</button>
        {stale ? <button type="button" className="primary-button" onClick={() => {
          setSource(body); setResult({ status: "idle" });
        }}>Refresh note</button> : preview ? <button type="button" className="primary-button" onClick={() => {
          if (!onApply(source, preview)) setResult({ status: "error", message: "Couldn’t apply this preview. Try again." });
        }}>Apply</button> : <button type="button" className="primary-button" disabled={result.status === "loading"}
          onClick={() => void generate()}>Preview layout</button>}
      </div>
    </div>
    {preview && <div className="arden-editor-surface organize-note-diff" role="region" aria-label="Proposed changes">
      {renderDiff(source, preview)}
    </div>}
  </section>;
}
