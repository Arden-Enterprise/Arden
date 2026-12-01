import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Icon } from "../shared/Icon";
import { activeReleaseSection, isNavigationItemActive, knowledgeNavigation, navigationDisabled, releaseNavigation, workNavigation } from "./AppSidebar";
import { ReleaseDocumentNavigation } from "./ReleaseDocumentNavigation";
/** Phone-width primary destinations. The menu drawer keeps every other destination. */
export function MobileTabIsland({ activeView, authenticated, showReviews = true, assignedReviewCount, knowledgeSection = "home", onNavigate }) {
    const items = [
        ...workNavigation,
        ...(showReviews ? knowledgeNavigation.filter((item) => item.view === "review-queue") : []),
    ];
    return _jsx("nav", { className: "mobile-tab-island", "aria-label": "Primary", children: items.map((item) => {
            if (item === releaseNavigation)
                return _jsx(ReleaseDocumentNavigation, { label: item.label, variant: "mobile", current: activeReleaseSection(activeView, knowledgeSection), onSelect: section => onNavigate("knowledge", section) }, item.label);
            const active = isNavigationItemActive(item, activeView, knowledgeSection);
            const count = item.view === "review-queue" ? assignedReviewCount : undefined;
            return _jsxs("button", { type: "button", className: active ? "is-active" : "", "aria-current": active ? "page" : undefined, disabled: navigationDisabled(item, authenticated), onClick: () => { if (item.view)
                    onNavigate(item.view, item.knowledgeSection); }, "aria-label": count ? `${item.label}, ${count} assigned` : item.label, children: [_jsx(Icon, { name: item.icon, size: 20 }), _jsx("span", { "aria-hidden": "true", children: item.shortLabel }), count ? _jsx("small", { "aria-hidden": "true", children: count }) : null] }, item.label);
        }) });
}
