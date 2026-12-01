import { useEffect, useMemo, useState } from "react";
import type { KnowledgeRouteRequest } from "../knowledge/knowledgeRoute";
import { ServerKnowledgeFeaturePage } from "../knowledge/ServerKnowledgeFeaturePage";
import { loadOrganizationAdministration, type RootOrganization } from "../shared/api-client";
import type { Platform } from "../shared/types";
import type { ContributeTab } from "./rootRoute";
import { useRootUnsavedChanges } from "./rootUnsaved";

type Props = { platform: Platform; organization: RootOrganization; tab: ContributeTab;
  onTab: (tab: ContributeTab) => void; onOpenAdministration: () => void };

/**
 * RW-AC6 and RW-AC11: Root drafts (rich text or PDF) under a responsible department it chooses, and manages its own
 * drafts, submissions and publications. Both reuse the member contribution screens through Root's forward.
 */
export function RootContributePage({ platform, organization, tab, onTab, onOpenAdministration }: Props) {
  const unsaved = useRootUnsavedChanges();
  const [contextOpen, setContextOpen] = useState(false);
  const [memberCounts, setMemberCounts] = useState<Record<string, number> | undefined>(undefined);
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
  const routeRequest = useMemo<KnowledgeRouteRequest>(() => ({
    location: tab === "mine" ? { kind: "my-contributions" } : { kind: "create" },
    navigationId: `root-contribute:${tab}:${Date.now()}`,
  }), [tab]);
  return <section className="root-contribute" aria-label="Contribute">
    <div role="tablist" aria-label="Contribute" className="system-console-report-tabs">
      {([["new", "New contribution"], ["mine", "My contributions"]] as const).map(([id, label]) =>
        <button type="button" role="tab" key={id} aria-selected={tab === id} className={tab === id ? "is-active" : ""}
          onClick={() => onTab(id)}>{label}</button>)}
    </div>
    <ServerKnowledgeFeaturePage platform={platform} organizationId={organization.id} organizationName={organization.name}
      view="knowledge" active createdDraftId={null} authorName="Root" isAdmin routeRequest={routeRequest}
      chooseResponsibleDepartment departmentMemberCounts={memberCounts} onOpenAdministration={onOpenAdministration}
      contextOpen={contextOpen} onToggleContext={() => setContextOpen((open) => !open)}
      onDirtyChange={(dirty) => unsaved.setDirty("contribute", dirty)} />
  </section>;
}
