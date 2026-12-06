import type { ContextControlProps } from "../shared/WorkspaceTopbar";
import type { KnowledgeReaderTarget } from "./knowledgeCitation";
import type { KnowledgeRoute, KnowledgeRouteRequest } from "./knowledgeRoute";
import type { Platform, PrivateNote } from "../shared/types";
import { ServerKnowledgeFeaturePage } from "./ServerKnowledgeFeaturePage";

export type KnowledgeFeatureView = "knowledge" | "review-queue";
export type KnowledgeFeaturePageProps = ContextControlProps & {
  platform?: Platform;
  organizationId?: string | null;
  view: KnowledgeFeatureView;
  active?: boolean;
  organizationName?: string;
  departmentName?: string;
  workspaceNotes?: readonly PrivateNote[];
  workspaceNotesLoading?: boolean;
  onOpenMyWorkspace?: () => void;
  onAssignedReviewCount?: (count: number) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onBlockingDirtyChange?: (dirty: boolean) => void;
  discardEpoch?: number;
  citationTarget?: KnowledgeReaderTarget | null;
  requestedReviewId?: string | null;
  onReviewTargetHandled?: () => void;
  routeRequest?: KnowledgeRouteRequest | null;
  onRouteChange?: (route: KnowledgeRoute, options: { replace: boolean }) => void;
  onRouteSettled?: (history?: "push") => void;
  onNavigate?: (view: KnowledgeFeatureView) => void;
  /** Signed-in member who is waiting for a department: Home explains the limited reading scope. */
  awaitingAssignment?: boolean;
  isAdmin?: boolean;
  canReview?: boolean;
  /** Signed-in member, shown as the author of the drafts they edit. */
  authorName?: string;
  authorEmail?: string;
};

export function KnowledgeFeaturePage(props: KnowledgeFeaturePageProps) {
  if (props.platform && props.organizationId && (props.view === "knowledge" || props.view === "review-queue")) {
    return <ServerKnowledgeFeaturePage platform={props.platform} organizationId={props.organizationId}
      organizationName={props.organizationName ?? "Organization"} view={props.view} active={props.active ?? true}
      onAssignedReviewCount={props.onAssignedReviewCount}
      canReview={props.canReview}
      workspaceNotes={props.workspaceNotes} workspaceNotesLoading={props.workspaceNotesLoading}
      onOpenMyWorkspace={props.onOpenMyWorkspace}
      onDirtyChange={props.onDirtyChange}
      onBlockingDirtyChange={props.onBlockingDirtyChange}
      discardEpoch={props.discardEpoch}
      citationTarget={props.citationTarget} requestedReviewId={props.requestedReviewId}
      onReviewTargetHandled={props.onReviewTargetHandled} routeRequest={props.routeRequest} onRouteChange={props.onRouteChange} onRouteSettled={props.onRouteSettled}
      awaitingAssignment={props.awaitingAssignment}
      isAdmin={props.isAdmin} authorName={props.authorName} authorEmail={props.authorEmail}
      onOpenReviews={props.onNavigate ? () => props.onNavigate!("review-queue") : undefined}
      contextOpen={props.contextOpen} onToggleContext={props.onToggleContext} />;
  }
  // Knowledge needs an organization the member has entered; there is no sample workspace.
  return null;
}
