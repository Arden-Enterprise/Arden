import { jsx as _jsx } from "react/jsx-runtime";
import { ServerKnowledgeFeaturePage } from "./ServerKnowledgeFeaturePage";
export function KnowledgeFeaturePage(props) {
    if (props.platform && props.organizationId && (props.view === "knowledge" || props.view === "review-queue")) {
        return _jsx(ServerKnowledgeFeaturePage, { platform: props.platform, organizationId: props.organizationId, organizationName: props.organizationName ?? "Organization", view: props.view, active: props.active ?? true, createdDraftId: props.createdDraft?.id ?? null, onAssignedReviewCount: props.onAssignedReviewCount, onDirtyChange: props.onDirtyChange, citationTarget: props.citationTarget, requestedReviewId: props.requestedReviewId, onReviewTargetHandled: props.onReviewTargetHandled, routeRequest: props.routeRequest, onRouteChange: props.onRouteChange, onRouteSettled: props.onRouteSettled, awaitingAssignment: props.awaitingAssignment, isAdmin: props.isAdmin, authorName: props.authorName, authorEmail: props.authorEmail, onOpenReviews: props.onNavigate ? () => props.onNavigate("review-queue") : undefined, contextOpen: props.contextOpen, onToggleContext: props.onToggleContext });
    }
    // Knowledge needs an organization the member has entered; there is no sample workspace.
    return null;
}
