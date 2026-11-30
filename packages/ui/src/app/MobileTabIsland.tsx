import { Icon } from "../shared/Icon";
import type { WorkspaceView } from "../shared/types";
import { activeReleaseSection, isNavigationItemActive, knowledgeNavigation, navigationDisabled, releaseNavigation, workNavigation, type KnowledgeSection, type NavigationItem } from "./AppSidebar";
import { ReleaseDocumentNavigation } from "./ReleaseDocumentNavigation";

/** Phone-width primary destinations. The menu drawer keeps every other destination. */
export function MobileTabIsland({ activeView, authenticated, showReviews = true, assignedReviewCount, knowledgeSection = "home", onNavigate }: {
  activeView: WorkspaceView;
  authenticated: boolean;
  showAdmin: boolean;
  /** False for members without review authority: the Reviews tab is not shown. */
  showReviews?: boolean;
  assignedReviewCount?: number;
  knowledgeSection?: KnowledgeSection;
  onNavigate: (view: WorkspaceView, section?: KnowledgeSection) => void;
}) {
  const items: NavigationItem[] = [
    ...workNavigation,
    ...(showReviews ? knowledgeNavigation.filter((item) => item.view === "review-queue") : []),
  ];
  return <nav className="mobile-tab-island" aria-label="Primary">
    {items.map((item) => {
      if (item === releaseNavigation) return <ReleaseDocumentNavigation key={item.label} label={item.label} variant="mobile"
        current={activeReleaseSection(activeView, knowledgeSection)}
        onSelect={section => onNavigate("knowledge", section)} />;
      const active = isNavigationItemActive(item, activeView, knowledgeSection);
      const count = item.view === "review-queue" ? assignedReviewCount : undefined;
      return <button key={item.label} type="button" className={active ? "is-active" : ""} aria-current={active ? "page" : undefined}
        disabled={navigationDisabled(item, authenticated)} onClick={() => { if (item.view) onNavigate(item.view, item.knowledgeSection); }}
        aria-label={count ? `${item.label}, ${count} assigned` : item.label}>
        <Icon name={item.icon} size={20} /><span aria-hidden="true">{item.shortLabel}</span>
        {count ? <small aria-hidden="true">{count}</small> : null}
      </button>;
    })}
  </nav>;
}
