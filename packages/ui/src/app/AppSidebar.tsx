import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Icon, type IconName } from "../shared/Icon";
import type { Platform, WorkspaceView } from "../shared/types";
import type { PrivateNotesController } from "../personal-workspace/usePrivateNotes";
import { PrivateNotesNavSection } from "../personal-workspace/PrivateNotesTree";
import { SharedWorkspaceTree, type SharedWorkspaceLocation } from "../personal-workspace/SharedWorkspaceTree";

type AppSidebarProps = {
  activeView: WorkspaceView;
  platform: Platform;
  organizationLabel?: string;
  authenticated?: boolean;
  showAdmin?: boolean;
  /** False for members without review authority: the REVIEW section is not shown. */
  showReviews?: boolean;
  isUnassigned?: boolean;
  memberName?: string;
  memberRole?: string;
  environmentLabel?: string;
  assignedReviewCount?: number;
  canSwitchWorkspace?: boolean;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  onSwitchWorkspace?: () => void;
  onCloseNavigation?: () => void;
  knowledgeSection?: KnowledgeSection;
  onNavigate: (view: WorkspaceView, section?: KnowledgeSection) => void;
  onSignOut: () => void;
  onOpenSettings?: () => void;
  /** Private tree inside the main navigation (ADR 0029); omitted when the private workspace is unavailable. */
  privateNotes?: { controller: PrivateNotesController; pageVisible: boolean; onOpen: () => void };
  sharedItems?: {
    organizationId: string;
    departmentId?: string | null;
    selected?: SharedWorkspaceLocation;
    onOpen: (location: SharedWorkspaceLocation) => void;
  };
  /** Private trash, reached from the account menu. */
  trashCount?: number;
  onOpenTrash?: () => void;
  /** Archived private notes (spec F03-ARR), reached from the account menu. */
  onOpenArchive?: () => void;
};

export type KnowledgeSection = "home" | "master-list" | "shared-list" | "reports" | "drafts" | "submissions" | "create";

export type NavigationItem = {
  label: string;
  shortLabel: string;
  icon: IconName;
  view?: WorkspaceView;
  knowledgeSection?: KnowledgeSection;
};

/** Home is the discovery start page and Knowledge Base is the full organization register; Ask Arden lives in the Topbar. */
export const workNavigation: NavigationItem[] = [
  { label: "Home", shortLabel: "Home", icon: "home", view: "knowledge", knowledgeSection: "home" },
  { label: "Knowledge Base", shortLabel: "Knowledge", icon: "book-open", view: "knowledge", knowledgeSection: "master-list" },
  { label: "Workspace", shortLabel: "Workspace", icon: "folder", view: "personal-workspace" },
  { label: "Publishing", shortLabel: "Publish", icon: "paper-plane", view: "knowledge", knowledgeSection: "drafts" },
  { label: "Graph", shortLabel: "Graph", icon: "graph", view: "graph" },
];

export const knowledgeNavigation: NavigationItem[] = [
  { label: "Reviews", shortLabel: "Reviews", icon: "review", view: "review-queue" },
];

export const adminNavigation: NavigationItem = { label: "Administration", shortLabel: "Admin", icon: "organization", view: "organization-access" };

export function isNavigationItemActive(item: NavigationItem, view: WorkspaceView, knowledgeSection: KnowledgeSection): boolean {
  if (item.knowledgeSection === "drafts") return view === "knowledge" && ["drafts", "submissions", "create"].includes(knowledgeSection);
  if (item.view === "personal-workspace" && view === "knowledge" && knowledgeSection === "shared-list") return true;
  return item.view === view && (!item.knowledgeSection || item.knowledgeSection === knowledgeSection);
}

/** Server-backed sessions expose Ask Arden through the authenticated Core API and restrict destinations with connected server workflows. */
export function navigationDisabled(item: NavigationItem, _authenticated: boolean, isUnassigned?: boolean): boolean {
  if (isUnassigned && item.view === "review-queue") {
    return true;
  }
  return false;
}

export function initialsOf(label: string): string {
  return label.split(/[\s.@]+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join("").toUpperCase();
}

/**
 * Notion-style account menu: identity, Settings, Private Archived and Trash, and sign-out. The Root workspace
 * reuses it with only the identity and sign-out, so each optional item appears only with its handler.
 */
export function SidebarAccountMenu({ memberName, memberRole, organizationName, trashCount, onSignOut, onOpenSettings, onOpenTrash, onOpenArchive }: {
  memberName: string;
  memberRole: string;
  organizationName: string;
  trashCount?: number;
  onSignOut: () => void;
  onOpenSettings?: () => void;
  onOpenTrash?: () => void;
  onOpenArchive?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    rootRef.current?.querySelector<HTMLButtonElement>(".sidebar-account-menu [role=menuitem]:not(:disabled)")?.focus();
    const onPointer = (event: PointerEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return;
      setOpen(false);
      requestAnimationFrame(() => {
        if (!document.activeElement || document.activeElement === document.body) triggerRef.current?.focus();
      });
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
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

  const moveFocus = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)")];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : event.key === "ArrowDown" ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
    items[next]?.focus();
  };
  const choose = (run?: () => void) => { setOpen(false); triggerRef.current?.focus(); run?.(); };

  return (
    <div className="sidebar-account" ref={rootRef}>
      <button type="button" className="sidebar-member" data-tooltip={`${memberName} · ${memberRole}`} ref={triggerRef}
        aria-label="Account menu" aria-expanded={open} aria-haspopup="menu" aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((current) => !current)}>
        <span className="sidebar-avatar" aria-hidden="true">{initialsOf(memberName)}</span>
        <div><strong>{memberName}</strong></div>
        <i className="sidebar-account-chevron" aria-hidden="true"><Icon name="chevron" size={12} /></i>
      </button>
      {open && <div className="sidebar-account-menu" id={menuId} role="menu" aria-label="Account" onKeyDown={moveFocus}>
        <div className="sidebar-account-identity">
          <i className="sidebar-avatar" aria-hidden="true">{initialsOf(memberName)}</i>
          <div><strong>{memberName}</strong><small>{memberRole} · {organizationName}</small></div>
        </div>
        <div className="sidebar-account-separator" role="separator" />
        {onOpenSettings && <button type="button" role="menuitem" onClick={() => choose(onOpenSettings)}>
          <Icon name="settings" size={15} /><b>Settings</b>
        </button>}
        {onOpenArchive && <button type="button" role="menuitem" onClick={() => choose(onOpenArchive)}>
          <Icon name="archive" size={15} /><b>Archived</b>
        </button>}
        {onOpenTrash && <button type="button" role="menuitem" onClick={() => choose(onOpenTrash)}>
          <Icon name="trash" size={15} /><b>Trash</b>{trashCount ? <small className="sidebar-account-count" data-count={trashCount} aria-hidden="true" /> : null}
        </button>}
        {(onOpenSettings || onOpenArchive || onOpenTrash) && <div className="sidebar-account-separator" role="separator" />}
        <button type="button" role="menuitem" className="sidebar-account-signout" onClick={() => { setOpen(false); onSignOut(); }}><b>Log out</b></button>
      </div>}
    </div>
  );
}

export function AppSidebar({
  activeView,
  platform,
  organizationLabel,
  authenticated = false,
  showAdmin = false,
  showReviews = true,
  isUnassigned = false,
  memberName = "Lan Nguyen",
  memberRole = "Member",
  environmentLabel,
  assignedReviewCount,
  canSwitchWorkspace = false,
  collapsed = false,
  onToggleCollapsed,
  onSwitchWorkspace,
  onCloseNavigation,
  knowledgeSection = "home",
  onNavigate,
  onSignOut,
  onOpenSettings,
  privateNotes,
  sharedItems,
  trashCount,
  onOpenTrash,
  onOpenArchive,
}: AppSidebarProps) {
  const organizationName = organizationLabel ?? "Organization";
  const sessionLabel = environmentLabel ?? "Signed in";
  const [workspaceExpanded, setWorkspaceExpanded] = useState(true);
  const workspaceTreeId = useId();
  const navButton = (item: NavigationItem) => {
    const active = isNavigationItemActive(item, activeView, knowledgeSection);
    const reviewCount = item.view === "review-queue" ? assignedReviewCount : undefined;
    const disabled = navigationDisabled(item, authenticated, isUnassigned);
    const unassignedNotice = isUnassigned && item.view === "review-queue"
      ? "Available once assigned to a department" : undefined;
    return (
      <button
        key={item.label}
        type="button"
        className={`sidebar-nav-item${active ? " is-active" : ""}`}
        onClick={() => { if (item.view) onNavigate(item.view, item.knowledgeSection); }}
        disabled={disabled}
        aria-label={reviewCount !== undefined ? `${item.label}, ${reviewCount} assigned` : item.label}
        aria-current={active && !(item.view === "personal-workspace" && activeView === "knowledge") ? "page" : undefined}
        data-tooltip={unassignedNotice ?? item.label}
      >
        <Icon name={item.icon} size={18} />
        <span className="sidebar-nav-label"><span className="nav-label-full">{item.label}</span><span className="nav-label-short" aria-hidden="true">{item.shortLabel}</span></span>
        {reviewCount !== undefined && reviewCount > 0 && <small className="sidebar-review-count">{reviewCount}</small>}
      </button>
    );
  };

  return (
    <aside id="arden-primary-navigation" className={`app-sidebar${collapsed ? " is-collapsed" : ""}`} aria-label="Main navigation">
      <div className="sidebar-brand">
        <span className="sidebar-brand-mark" aria-hidden="true"><Icon name="knowledge" size={20} /></span>
        <span>ARDEN</span>
        <small>{sessionLabel.toUpperCase()}</small>
        <button type="button" className="sidebar-mobile-close" aria-label="Close navigation" onClick={onCloseNavigation}><Icon name="close" size={18} /></button>
      </div>

      <div className="sidebar-workspace-row">
        <button type="button" className="access-card" disabled={!canSwitchWorkspace} tabIndex={collapsed && canSwitchWorkspace ? -1 : undefined} onClick={onSwitchWorkspace}
          aria-label={`Workspace: ${organizationName}${canSwitchWorkspace ? ". Switch or create workspace" : ""}`} data-tooltip={organizationName}>
          <span className="access-card-mark" aria-hidden="true">{initialsOf(organizationName)}</span>
          <span className="access-card-copy"><strong id="access-card-title">{organizationName}</strong>
            <span>{canSwitchWorkspace ? "Switch or create workspace" : "Organization workspace"} · {sessionLabel}</span></span>
          {canSwitchWorkspace && <span className="access-card-switch" aria-hidden="true"><Icon name="expand" size={14} /></span>}
        </button>
        {onToggleCollapsed && <button type="button" className="sidebar-nav-item sidebar-collapse" onClick={onToggleCollapsed}
          aria-label={collapsed ? "Expand navigation" : "Collapse navigation"} aria-expanded={!collapsed} aria-controls="arden-primary-navigation" data-tooltip={collapsed ? "Expand navigation" : "Collapse navigation"}>
          <Icon name="sidebar" size={18} /><span className="sidebar-nav-label">Collapse</span>
        </button>}
      </div>

      <nav className="sidebar-navigation" aria-label="Workspace">
        <span className="meta-label navigation-label">WORK</span>
        {workNavigation.map(item => item.view === "personal-workspace"
          ? <div key={item.label} className="pn-nav-section">
            <div className="pn-nav-row">
              {navButton(item)}
              {!collapsed && <button type="button" className={`pn-icon-button pn-chevron${workspaceExpanded ? " is-open" : ""}`}
                aria-label={workspaceExpanded ? "Collapse Workspace" : "Expand Workspace"} aria-expanded={workspaceExpanded}
                aria-controls={workspaceTreeId} onClick={() => setWorkspaceExpanded(!workspaceExpanded)}><Icon name="chevron" size={13} /></button>}
            </div>
            {!collapsed && workspaceExpanded && <div id={workspaceTreeId} className="workspace-nav-branches" role="group" aria-label="Workspace sections">
              {sharedItems && <SharedWorkspaceTree key={sharedItems.organizationId} platform={platform} {...sharedItems} />}
              {privateNotes && <PrivateNotesNavSection controller={privateNotes.controller}
                navItem={<button type="button" className="pn-row-main workspace-private-nav" onClick={() => onNavigate("personal-workspace")}>Private</button>}
                pageVisible={privateNotes.pageVisible} collapsed={false} onOpen={privateNotes.onOpen} />}
            </div>}
          </div>
          : navButton(item))}
        {showReviews && <>
          <span className="meta-label navigation-label">REVIEW</span>
          {knowledgeNavigation.map(navButton)}
        </>}
        {showAdmin && <>
          <span className="meta-label navigation-label">MANAGE ORGANIZATION</span>
          {navButton(adminNavigation)}
        </>}
      </nav>

      <div className="sidebar-session">
        <SidebarAccountMenu memberName={memberName} memberRole={memberRole} organizationName={organizationName}
          trashCount={trashCount} onSignOut={onSignOut} onOpenSettings={onOpenSettings} onOpenTrash={onOpenTrash} onOpenArchive={onOpenArchive} />
        <span className="sidebar-platform">{platform === "desktop" ? "WINDOWS" : "WEB"} · SIGNED IN</span>
      </div>
    </aside>
  );
}
