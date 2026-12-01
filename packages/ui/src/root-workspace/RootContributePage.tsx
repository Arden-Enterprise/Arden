import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { KnowledgeRouteRequest } from "../knowledge/knowledgeRoute";
import { ServerKnowledgeFeaturePage } from "../knowledge/ServerKnowledgeFeaturePage";
import { ApiError, createNewKnowledgeDraft, loadOrganizationAdministration, type RootOrganization } from "../shared/api-client";
import type { Platform } from "../shared/types";
import type { ContributeTab } from "./rootRoute";
import { moveBetweenTabs, useRootUnsavedChanges } from "./rootUnsaved";

type Props = { platform: Platform; organization: RootOrganization; tab: ContributeTab;
  onTab: (tab: ContributeTab) => void; onOpenAdministration: () => void };
type NewMode = { kind: "choose" } | { kind: "pdf" } | { kind: "draft"; draftId: string };

/**
 * RW-AC6 and RW-AC11: Root writes a rich-text document or uploads a PDF under a responsible department it chooses,
 * and manages its own drafts, submissions and publications. Both reuse the member contribution screens through
 * Root's forward.
 */
export function RootContributePage({ platform, organization, tab, onTab, onOpenAdministration }: Props) {
  const unsaved = useRootUnsavedChanges();
  const [contextOpen, setContextOpen] = useState(false);
  const [memberCounts, setMemberCounts] = useState<Record<string, number> | undefined>(undefined);
  const [mode, setMode] = useState<NewMode>({ kind: "choose" });
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    loadOrganizationAdministration(platform, organization.id).then((administration) => {
      if (!current) return;
      const counts: Record<string, number> = {};
      for (const member of administration.members) {
        if (member.status === "ACTIVE" && member.departmentId) counts[member.departmentId] = (counts[member.departmentId] ?? 0) + 1;
      }
      setMemberCounts(counts);
    }).catch(() => { /* Counts are a hint; the picker still lists every department. */ });
    return () => { current = false; };
  }, [platform, organization.id]);
  useEffect(() => { if (tab === "new") setMode({ kind: "choose" }); }, [tab]);

  const routeRequest = useMemo<KnowledgeRouteRequest | null>(() => {
    const location = tab === "mine" ? { kind: "my-contributions" as const }
      : mode.kind === "pdf" ? { kind: "create" as const }
      : mode.kind === "draft" ? { kind: "draft" as const, id: mode.draftId } : null;
    return location ? { location, navigationId: `root-contribute:${tab}:${mode.kind}:${Date.now()}` } : null;
  }, [tab, mode]);

  const write = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) { setError("Enter a title for the document."); return; }
    setCreating(true); setError(null);
    try {
      const draft = await createNewKnowledgeDraft(platform, organization.id, { title: trimmed, body: "" }, crypto.randomUUID());
      setTitle("");
      setMode({ kind: "draft", draftId: draft.id });
    } catch (cause) {
      setError(cause instanceof ApiError && cause.message ? cause.message : "Couldn’t create the draft.");
    } finally { setCreating(false); }
  };

  return <section className="root-contribute" aria-label="Contribute">
    <div role="tablist" aria-label="Contribute" className="system-console-report-tabs" onKeyDown={moveBetweenTabs}>
      {([["new", "New contribution"], ["mine", "My contributions"]] as const).map(([id, label]) =>
        <button type="button" role="tab" key={id} aria-selected={tab === id} className={tab === id ? "is-active" : ""}
          onClick={() => onTab(id)}>{label}</button>)}
    </div>
    {tab === "new" && mode.kind === "choose" ? <div className="root-contribute-choices">
      <form className="root-contribute-choice" onSubmit={(event) => void write(event)} aria-label="Write a document">
        <h2>Write a document</h2>
        <p>Start a rich-text draft. You choose its responsible department in the draft details.</p>
        <label className="island-field">Title<input value={title} maxLength={160} disabled={creating}
          onChange={(event) => setTitle(event.target.value)} /></label>
        {error && <p role="alert" className="system-console-error">{error}</p>}
        <button type="submit" className="root-primary" disabled={creating}>{creating ? "Creating…" : "Start writing"}</button>
      </form>
      <div className="root-contribute-choice">
        <h2>Upload a PDF</h2>
        <p>Submit an existing PDF for review under a responsible department you choose.</p>
        <button type="button" className="root-primary" onClick={() => setMode({ kind: "pdf" })}>Upload a PDF</button>
      </div>
    </div> : routeRequest && <ServerKnowledgeFeaturePage platform={platform} organizationId={organization.id}
      organizationName={organization.name} view="knowledge" active createdDraftId={null} authorName="Root" isAdmin embedded
      routeRequest={routeRequest} chooseResponsibleDepartment departmentMemberCounts={memberCounts}
      onOpenAdministration={onOpenAdministration}
      contextOpen={contextOpen} onToggleContext={() => setContextOpen((open) => !open)}
      onDirtyChange={(dirty) => unsaved.setDirty("contribute", dirty)} />}
  </section>;
}
