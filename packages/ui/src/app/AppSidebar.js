import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "../shared/Icon";
import { PrivateNotesNavSection } from "../personal-workspace/PrivateNotesTree";
import { ReleaseDocumentNavigation } from "./ReleaseDocumentNavigation";
/** Home is the published-knowledge start page (requested 15 Nov 2026); it replaced the sample My Work dashboard. */
export const releaseNavigation = { label: "Release Document", shortLabel: "Release", icon: "document", view: "knowledge" };
export const workNavigation = [
    { label: "Home", shortLabel: "Home", icon: "home", view: "knowledge", knowledgeSection: "home" },
    { label: "Master List", shortLabel: "Master", icon: "rectangle-list", view: "knowledge", knowledgeSection: "master-list" },
    releaseNavigation,
    { label: "Graph", shortLabel: "Graph", icon: "graph", view: "graph" },
    { label: "Ask Arden", shortLabel: "Ask", icon: "chat", view: "ask-arden" },
    { label: "Private", shortLabel: "Private", icon: "lock", view: "personal-workspace" },
];
export const knowledgeNavigation = [
    { label: "Reviews", shortLabel: "Reviews", icon: "review", view: "review-queue" },
];
export const adminNavigation = { label: "Administration", shortLabel: "Admin", icon: "organization", view: "organization-access" };
export function isNavigationItemActive(item, view, knowledgeSection) {
    return item.view === view && (!item.knowledgeSection || item.knowledgeSection === knowledgeSection);
}
export function activeReleaseSection(view, section) {
    return view === "knowledge" && (section === "create" || section === "my-documents" || section === "my-contributions") ? section : undefined;
}
/** Server-backed sessions expose Ask Arden through the authenticated Core API and restrict destinations with connected server workflows. */
export function navigationDisabled(item, _authenticated, isUnassigned) {
    if (isUnassigned && (item.view === "personal-workspace" || item.view === "review-queue")) {
        return true;
    }
    return false;
}
export function initialsOf(label) {
    return label.split(/[\s.@]+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join("").toUpperCase();
}
/** Notion-style account menu: identity, Settings, Private Archived and Trash, and sign-out. */
function SidebarAccountMenu({ memberName, memberRole, organizationName, trashCount, onSignOut, onOpenSettings, onOpenTrash, onOpenArchive }) {
    const [open, setOpen] = useState(false);
    const menuId = useId();
    const rootRef = useRef(null);
    const triggerRef = useRef(null);
    useEffect(() => {
        if (!open)
            return;
        rootRef.current?.querySelector(".sidebar-account-menu [role=menuitem]:not(:disabled)")?.focus();
        const onPointer = (event) => {
            if (rootRef.current?.contains(event.target))
                return;
            setOpen(false);
            requestAnimationFrame(() => {
                if (!document.activeElement || document.activeElement === document.body)
                    triggerRef.current?.focus();
            });
        };
        const onKey = (event) => {
            if (event.key !== "Escape")
                return;
            setOpen(false);
            triggerRef.current?.focus();
        };
        document.addEventListener("pointerdown", onPointer);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("pointerdown", onPointer);
            document.removeEventListener("keydown", onKey);
        };
    }, [open]);
    const moveFocus = (event) => {
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key))
            return;
        event.preventDefault();
        const items = [...event.currentTarget.querySelectorAll("[role=menuitem]:not(:disabled)")];
        const index = items.indexOf(document.activeElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
            : event.key === "ArrowDown" ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
        items[next]?.focus();
    };
    const choose = (run) => { setOpen(false); triggerRef.current?.focus(); run?.(); };
    return (_jsxs("div", { className: "sidebar-account", ref: rootRef, children: [_jsxs("button", { type: "button", className: "sidebar-member", "data-tooltip": `${memberName} · ${memberRole}`, ref: triggerRef, "aria-label": "Account menu", "aria-expanded": open, "aria-haspopup": "menu", "aria-controls": open ? menuId : undefined, onClick: () => setOpen((current) => !current), children: [_jsx("span", { className: "sidebar-avatar", "aria-hidden": "true", children: initialsOf(memberName) }), _jsx("div", { children: _jsx("strong", { children: memberName }) }), _jsx("i", { className: "sidebar-account-chevron", "aria-hidden": "true", children: _jsx(Icon, { name: "chevron", size: 12 }) })] }), open && _jsxs("div", { className: "sidebar-account-menu", id: menuId, role: "menu", "aria-label": "Account", onKeyDown: moveFocus, children: [_jsxs("div", { className: "sidebar-account-identity", children: [_jsx("i", { className: "sidebar-avatar", "aria-hidden": "true", children: initialsOf(memberName) }), _jsxs("div", { children: [_jsx("strong", { children: memberName }), _jsxs("small", { children: [memberRole, " \u00B7 ", organizationName] })] })] }), _jsx("div", { className: "sidebar-account-separator", role: "separator" }), _jsxs("button", { type: "button", role: "menuitem", onClick: () => choose(onOpenSettings), children: [_jsx(Icon, { name: "settings", size: 15 }), _jsx("b", { children: "Settings" })] }), onOpenArchive && _jsxs("button", { type: "button", role: "menuitem", onClick: () => choose(onOpenArchive), children: [_jsx(Icon, { name: "archive", size: 15 }), _jsx("b", { children: "Archived" })] }), onOpenTrash && _jsxs("button", { type: "button", role: "menuitem", onClick: () => choose(onOpenTrash), children: [_jsx(Icon, { name: "trash", size: 15 }), _jsx("b", { children: "Trash" }), trashCount ? _jsx("small", { className: "sidebar-account-count", "data-count": trashCount, "aria-hidden": "true" }) : null] }), _jsx("div", { className: "sidebar-account-separator", role: "separator" }), _jsx("button", { type: "button", role: "menuitem", className: "sidebar-account-signout", onClick: () => { setOpen(false); onSignOut(); }, children: _jsx("b", { children: "Log out" }) })] })] }));
}
export function AppSidebar({ activeView, platform, organizationLabel, authenticated = false, showAdmin = false, showReviews = true, isUnassigned = false, memberName = "Lan Nguyen", memberRole = "Member", environmentLabel, assignedReviewCount, canSwitchWorkspace = false, collapsed = false, onToggleCollapsed, onSwitchWorkspace, onCloseNavigation, knowledgeSection = "home", onNavigate, onSignOut, onOpenSettings, privateNotes, trashCount, onOpenTrash, onOpenArchive, }) {
    const organizationName = organizationLabel ?? "Organization";
    const sessionLabel = environmentLabel ?? "Signed in";
    const navButton = (item) => {
        const active = isNavigationItemActive(item, activeView, knowledgeSection);
        const reviewCount = item.view === "review-queue" ? assignedReviewCount : undefined;
        const disabled = navigationDisabled(item, authenticated, isUnassigned);
        const unassignedNotice = isUnassigned && (item.view === "personal-workspace" || item.view === "review-queue")
            ? "Available once assigned to a department" : undefined;
        return (_jsxs("button", { type: "button", className: `sidebar-nav-item${active ? " is-active" : ""}`, onClick: () => { if (item.view)
                onNavigate(item.view, item.knowledgeSection); }, disabled: disabled, "aria-label": reviewCount !== undefined ? `${item.label}, ${reviewCount} assigned` : item.label, "aria-current": active ? "page" : undefined, "data-tooltip": unassignedNotice ?? item.label, children: [_jsx(Icon, { name: item.icon, size: 18 }), _jsxs("span", { className: "sidebar-nav-label", children: [_jsx("span", { className: "nav-label-full", children: item.label }), _jsx("span", { className: "nav-label-short", "aria-hidden": "true", children: item.shortLabel })] }), reviewCount !== undefined && reviewCount > 0 && _jsx("small", { className: "sidebar-review-count", children: reviewCount })] }, item.label));
    };
    return (_jsxs("aside", { id: "arden-primary-navigation", className: `app-sidebar${collapsed ? " is-collapsed" : ""}`, "aria-label": "Main navigation", children: [_jsxs("div", { className: "sidebar-brand", children: [_jsx("span", { className: "sidebar-brand-mark", "aria-hidden": "true", children: _jsx(Icon, { name: "knowledge", size: 20 }) }), _jsx("span", { children: "ARDEN" }), _jsx("small", { children: sessionLabel.toUpperCase() }), _jsx("button", { type: "button", className: "sidebar-mobile-close", "aria-label": "Close navigation", onClick: onCloseNavigation, children: _jsx(Icon, { name: "close", size: 18 }) })] }), _jsxs("div", { className: "sidebar-workspace-row", children: [_jsxs("button", { type: "button", className: "access-card", disabled: !canSwitchWorkspace, tabIndex: collapsed && canSwitchWorkspace ? -1 : undefined, onClick: onSwitchWorkspace, "aria-label": `Workspace: ${organizationName}${canSwitchWorkspace ? ". Switch or create workspace" : ""}`, "data-tooltip": organizationName, children: [_jsx("span", { className: "access-card-mark", "aria-hidden": "true", children: initialsOf(organizationName) }), _jsxs("span", { className: "access-card-copy", children: [_jsx("strong", { id: "access-card-title", children: organizationName }), _jsxs("span", { children: [canSwitchWorkspace ? "Switch or create workspace" : "Organization workspace", " \u00B7 ", sessionLabel] })] }), canSwitchWorkspace && _jsx("span", { className: "access-card-switch", "aria-hidden": "true", children: _jsx(Icon, { name: "expand", size: 14 }) })] }), onToggleCollapsed && _jsxs("button", { type: "button", className: "sidebar-nav-item sidebar-collapse", onClick: onToggleCollapsed, "aria-label": collapsed ? "Expand navigation" : "Collapse navigation", "aria-expanded": !collapsed, "aria-controls": "arden-primary-navigation", "data-tooltip": collapsed ? "Expand navigation" : "Collapse navigation", children: [_jsx(Icon, { name: "sidebar", size: 18 }), _jsx("span", { className: "sidebar-nav-label", children: "Collapse" })] })] }), _jsxs("nav", { className: "sidebar-navigation", "aria-label": "Workspace", children: [_jsx("span", { className: "meta-label navigation-label", children: "WORK" }), workNavigation.map(item => {
                        if (item === releaseNavigation)
                            return _jsx(ReleaseDocumentNavigation, { label: item.label, variant: "sidebar", current: activeReleaseSection(activeView, knowledgeSection), onSelect: section => onNavigate("knowledge", section) }, item.label);
                        if (item.view === "personal-workspace" && privateNotes && !navigationDisabled(item, authenticated, isUnassigned)) {
                            return _jsx(PrivateNotesNavSection, { controller: privateNotes.controller, navItem: navButton(item), pageVisible: privateNotes.pageVisible, collapsed: collapsed, onOpen: privateNotes.onOpen }, item.label);
                        }
                        return navButton(item);
                    }), showReviews && _jsxs(_Fragment, { children: [_jsx("span", { className: "meta-label navigation-label", children: "REVIEW" }), knowledgeNavigation.map(navButton)] }), showAdmin && _jsxs(_Fragment, { children: [_jsx("span", { className: "meta-label navigation-label", children: "MANAGE ORGANIZATION" }), navButton(adminNavigation)] })] }), _jsxs("div", { className: "sidebar-session", children: [_jsx(SidebarAccountMenu, { memberName: memberName, memberRole: memberRole, organizationName: organizationName, trashCount: trashCount, onSignOut: onSignOut, onOpenSettings: onOpenSettings, onOpenTrash: onOpenTrash, onOpenArchive: onOpenArchive }), _jsxs("span", { className: "sidebar-platform", children: [platform === "desktop" ? "WINDOWS" : "WEB", " \u00B7 SIGNED IN"] })] })] }));
}
