import { useState } from "react";
import { ServerKnowledgeFeaturePage } from "../knowledge/ServerKnowledgeFeaturePage";
import type { RootOrganization } from "../shared/api-client";
import type { Platform } from "../shared/types";
import { useRootUnsavedChanges } from "./rootUnsaved";

/**
 * RW-AC5: the member review queue through Root's audited forward. Root needs no reviewer grant, the queue includes
 * Root's own submissions (ADR 0043), and pending submissions are grouped by department.
 */
export function RootReviewsPage({ platform, organization }: { platform: Platform; organization: RootOrganization }) {
  const unsaved = useRootUnsavedChanges();
  const [contextOpen, setContextOpen] = useState(false);
  return <section className="root-reviews" aria-label="Reviews">
    <p className="root-lead">Submissions from every department wait here, your own included: you decide them like any
      other submission.</p>
    <ServerKnowledgeFeaturePage platform={platform} organizationId={organization.id} organizationName={organization.name}
      view="review-queue" active createdDraftId={null} isAdmin groupReviewsByDepartment embedded
      contextOpen={contextOpen} onToggleContext={() => setContextOpen((open) => !open)}
      onDirtyChange={(dirty) => unsaved.setDirty("reviews", dirty)} />
  </section>;
}
