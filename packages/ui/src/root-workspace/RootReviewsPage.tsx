import { useEffect, useRef, useState } from "react";
import type { KnowledgeRouteRequest } from "../knowledge/knowledgeRoute";
import { ServerKnowledgeFeaturePage } from "../knowledge/ServerKnowledgeFeaturePage";
import type { RootOrganization } from "../shared/api-client";
import type { Platform } from "../shared/types";
import { useRootUnsavedChanges } from "./rootUnsaved";

/**
 * RW-AC5 & RW-AC12: the member review & Maintenance queue through Root's audited forward. Root needs no reviewer grant,
 * the queue includes Root's own submissions (ADR 0043) and Flow 4 Maintenance cases (ADR 0045), and pending submissions
 * are grouped by department.
 */
export function RootReviewsPage({ platform, organization, maintenanceCaseId, onMaintenanceCaseChange }: {
  platform: Platform;
  organization: RootOrganization;
  maintenanceCaseId?: string;
  onMaintenanceCaseChange?: (caseId: string | null) => void;
}) {
  const unsaved = useRootUnsavedChanges();
  const [contextOpen, setContextOpen] = useState(false);
  const [routeRequest, setRouteRequest] = useState<KnowledgeRouteRequest | null>(() => (
    maintenanceCaseId
      ? { location: { kind: "maintenance-case", caseId: maintenanceCaseId }, navigationId: `root-maintenance:${maintenanceCaseId}` }
      : null
  ));
  const pendingCaseId = useRef<string | null>(maintenanceCaseId ?? null);
  const prevCaseId = useRef<string | undefined>(maintenanceCaseId);
  const clearSeq = useRef(0);
  const clearedByChild = useRef(false);
  useEffect(() => {
    const previous = prevCaseId.current;
    prevCaseId.current = maintenanceCaseId;
    if (maintenanceCaseId) {
      clearedByChild.current = false;
      pendingCaseId.current = maintenanceCaseId;
      setRouteRequest((current) => (
        current?.location.kind === "maintenance-case" && current.location.caseId === maintenanceCaseId
          ? current
          : { location: { kind: "maintenance-case", caseId: maintenanceCaseId }, navigationId: `root-maintenance:${maintenanceCaseId}` }
      ));
      return;
    }
    pendingCaseId.current = null;
    if (previous && !clearedByChild.current) {
      setRouteRequest({ location: { kind: "reviews" }, navigationId: `root-reviews-reset:${++clearSeq.current}` });
      return;
    }
    clearedByChild.current = false;
    setRouteRequest(null);
  }, [maintenanceCaseId]);
  return <section className="root-reviews" aria-label="Reviews">
    <p className="root-lead">Submissions and maintenance cases from every department wait here, your own included: you
      decide them like any other item.</p>
    <ServerKnowledgeFeaturePage platform={platform} organizationId={organization.id} organizationName={organization.name}
      view="review-queue" active isAdmin groupReviewsByDepartment embedded
      routeRequest={routeRequest}
      onRouteSettled={() => { pendingCaseId.current = null; }}
      onRouteChange={(next) => {
        if (next.reviews.kind === "maintenance-case") {
          pendingCaseId.current = null;
          if (next.reviews.caseId !== maintenanceCaseId) onMaintenanceCaseChange?.(next.reviews.caseId);
        } else if (maintenanceCaseId && pendingCaseId.current !== maintenanceCaseId) {
          clearedByChild.current = true;
          onMaintenanceCaseChange?.(null);
        }
      }}
      contextOpen={contextOpen} onToggleContext={() => setContextOpen((open) => !open)}
      onDirtyChange={(dirty) => unsaved.setDirty("reviews", dirty)} />
  </section>;
}
