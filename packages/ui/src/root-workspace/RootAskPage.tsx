import { AskArdenPage } from "../ask-arden/AskArdenPage";
import { HiddenSurfaceActionsContext } from "../ask-arden/surface/ActionBar";
import type { RootOrganization } from "../shared/api-client";
import type { Platform } from "../shared/types";

const rootHiddenActions = new Set(["graph_action", "workflow_handoff"] as const);

/** RW-AC7: Ask Arden through Root's forward, answering from every current publication (B5: citations notify nobody). */
export function RootAskPage({ platform, organization, onOpenDocument }: { platform: Platform;
  organization: RootOrganization; onOpenDocument: (publishedVersionId: string) => void }) {
  return <section className="root-ask" aria-label="Ask Arden">
    <div className="root-scope-bar">
      <span>Answering from every current publication in {organization.name}.</span>
      <span className="root-status-tag tone-muted">Requests audited · authors aren’t notified when cited</span>
    </div>
    <p className="root-notice-info">Opening a source’s full text notifies another author once per document per UTC day.</p>
    <HiddenSurfaceActionsContext.Provider value={rootHiddenActions}>
      <AskArdenPage platform={platform} organizationId={organization.id} active embedded
        onOpenCitation={(citation) => onOpenDocument(citation.versionId)} />
    </HiddenSurfaceActionsContext.Provider>
  </section>;
}
