import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { initialsOf, SidebarAccountMenu } from "../app/AppSidebar";
import { OrganizationAdminPage } from "../organization/OrganizationAdminPage";
import { Icon, type IconName } from "../shared/Icon";
import { listRootOrganizations, setOrganizationApiScope, type RootOrganization } from "../shared/api-client";
import type { Platform } from "../shared/types";
import { RootNoticesPanel } from "../system-console/RootOrganizations";
import { SystemConsolePage } from "../system-console/SystemConsolePage";
import { IamMatrix } from "./IamMatrix";
import { OrganizationsPage } from "./OrganizationsPage";
import { RootAskPage } from "./RootAskPage";
import { RootContributePage } from "./RootContributePage";
import { RootDocumentReader } from "./RootDocumentReader";
import { RootLibraryPage } from "./RootLibraryPage";
import { RootReviewsPage } from "./RootReviewsPage";
import { isRootPath, parseRootPath, rootPath, type RootRoute } from "./rootRoute";
import { RootUnsavedProvider, trapFocus, useRootUnsavedChanges } from "./rootUnsaved";

type Props = { platform: Platform; sessionExpiresAt: string; onSignOut: () => void;
  /** Root's full name for the account menu; "Root" when the session has none. */
  rootName?: string };
type OrganizationRoute = Extract<RootRoute, { organizationId: string }>;

const sessionWarningMs = 5 * 60 * 1000;
const titles: Record<RootRoute["view"], string> = {
  organizations: "Organizations", reports: "Overview & reports", health: "Service health", library: "Library",
  reviews: "Reviews", contribute: "Contribute", ask: "Ask Arden", notices: "Notices", iam: "Organization admins",
  administration: "Administration",
};
const ownHeader = new Set<RootRoute["view"]>(["administration", "reports", "health"]);
const navIcons: Record<RootRoute["view"], IconName> = {
  library: "book-open", reviews: "review", contribute: "paper-plane", ask: "chat", notices: "flag", iam: "shield",
  administration: "organization", organizations: "building", reports: "rectangle-list", health: "layers",
};
// Screens appear here as each one ships (docs/features/root-workspace/PLAN.md).
const organizationNav: Array<OrganizationRoute["view"]> = ["library", "reviews", "contribute", "ask", "notices"];
const governNav: Array<OrganizationRoute["view"]> = ["iam", "administration"];
const installationNav: Array<{ view: "organizations" | "reports" | "health"; label: string }> = [
  { view: "organizations", label: "All organizations" }, { view: "reports", label: "Overview & reports" },
  { view: "health", label: "Service health" },
];

function currentRoute(): RootRoute {
  return (typeof window !== "undefined" && parseRootPath(window.location.pathname)) || { view: "organizations" };
}

function useNarrowScreen(): boolean {
  const query = "(max-width: 767px)";
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && Boolean(window.matchMedia?.(query).matches));
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return;
    const update = () => setNarrow(media.matches);
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);
  return narrow;
}

/** Root's installation-wide workspace (decision 0041; docs/features/root-workspace/SPEC.md). */
export function RootWorkspace(props: Props) {
  const narrow = useNarrowScreen();
  const [organizations, setOrganizations] = useState<RootOrganization[] | null>(null);
  const [route, setRoute] = useState<RootRoute>(currentRoute);
  const organization = "organizationId" in route
    ? organizations?.find((item) => item.id === route.organizationId) ?? null : null;
  // The shell stays mounted (hidden) below 768px, so unsaved work survives a narrow window.
  return <>
    {narrow && <main className="system-console root-workspace root-narrow" id="arden-main">
      <p>Use a larger screen for the Root workspace.</p>
    </main>}
    <div hidden={narrow} className="root-workspace-frame">
      <RootUnsavedProvider organizationName={organization?.name ?? null}>
        <RootWorkspaceShell {...props} route={route} setRoute={setRoute} organizations={organizations}
          setOrganizations={setOrganizations} organization={organization} landmark={!narrow} />
      </RootUnsavedProvider>
    </div>
  </>;
}

function RootWorkspaceShell({ platform, sessionExpiresAt, onSignOut, rootName = "Root", route, setRoute, organizations, setOrganizations,
  organization, landmark }: Props & { route: RootRoute; setRoute: (route: RootRoute) => void; organizations: RootOrganization[] | null;
  setOrganizations: (items: RootOrganization[]) => void; organization: RootOrganization | null; landmark: boolean }) {
  const unsaved = useRootUnsavedChanges();
  const [notice, setNotice] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sessionEnding, setSessionEnding] = useState(false);
  const [sendingInvitations, setSendingInvitations] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [askDocumentId, setAskDocumentId] = useState<string | null>(null);
  // A cited document belongs to one organization; switching organization returns Ask to its chat.
  const organizationKey = organization?.id ?? null;
  useEffect(() => { setAskDocumentId(null); }, [organizationKey]);
  const switcher = useRef<HTMLButtonElement>(null);
  // The member sidebar's collapse toggle (ArdenShell keeps it in state the same way, not persisted).
  const [navCollapsed, setNavCollapsed] = useState(false);
  const collapseToggle = useRef<HTMLButtonElement>(null);
  // A collapsed sidebar hides the switcher card, so focus falls back to the collapse toggle instead.
  const switcherFallback = () => (navCollapsed ? collapseToggle.current : switcher.current);
  // The control that opened the chooser gets focus back on cancel; the switcher is the fallback.
  const paletteOpener = useRef<HTMLElement | null>(null);

  // Each Root history entry carries its position, so Back/Forward can be undone without rewriting an entry.
  const historyIndex = useRef(0);
  const ignorePop = useRef(false);
  // While the browser steps back to the current entry, a Discard waits for that step to finish.
  const restoring = useRef(false);
  const afterRestore = useRef<(() => void) | null>(null);
  useEffect(() => {
    try { window.history.replaceState({ rootIndex: 0 }, "", window.location.pathname + window.location.search); } catch { /* */ }
  }, []);
  const navigate = useCallback((next: RootRoute, replace = false) => {
    setRoute(next);
    const path = rootPath(next);
    try {
      if (replace) window.history.replaceState({ rootIndex: historyIndex.current }, "", path);
      else if (window.location.pathname !== path) {
        historyIndex.current += 1;
        window.history.pushState({ rootIndex: historyIndex.current }, "", path);
      }
    } catch { /* The address is a convenience; the screen still changes. */ }
  }, [setRoute]);

  // Summaries refresh whenever Root returns to the organization list, so counts follow Root's own changes.
  const [listFailed, setListFailed] = useState(false);
  const [listAttempt, setListAttempt] = useState(0);
  const onLanding = route.view === "organizations";
  // Every list request takes a sequence number; only the newest request's response may replace the list, so a slow
  // landing refresh cannot overwrite the result of a later create or cancellation.
  const listRequest = useRef(0);
  const loadOrganizations = useCallback(async (isCurrent: () => boolean = () => true) => {
    const request = ++listRequest.current;
    const items = await listRootOrganizations(platform);
    if (request === listRequest.current && isCurrent()) setOrganizations(items);
  }, [platform, setOrganizations]);
  useEffect(() => {
    let current = true;
    setListFailed(false);
    void loadOrganizations(() => current).catch(() => { if (current) setListFailed(true); });
    return () => { current = false; };
  }, [loadOrganizations, listAttempt, onLanding]);

  // Back and Forward pass the unsaved-changes guard too: the address is restored until Root chooses Discard.
  const routeRef = useRef(route);
  routeRef.current = route;
  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      if (ignorePop.current) {
        ignorePop.current = false;
        if (restoring.current) {
          restoring.current = false;
          const next = afterRestore.current;
          afterRestore.current = null;
          next?.();
        }
        return;
      }
      if (!isRootPath(window.location.pathname)) return;
      const target = currentRoute();
      const targetIndex = typeof event.state?.rootIndex === "number" ? event.state.rootIndex as number : null;
      if (!unsaved.hasUnsaved()) {
        if (targetIndex !== null) historyIndex.current = targetIndex;
        setNotice(null); setRoute(target); return;
      }
      if (targetIndex === null) {
        // An entry without a position (outside this workspace session): keep the address in place.
        try { window.history.replaceState({ rootIndex: historyIndex.current }, "", rootPath(routeRef.current)); } catch { /* */ }
        unsaved.requestLeave(() => { setNotice(null); navigate(target); });
        return;
      }
      // Step back to the entry Root is on, without rewriting the destination; Discard completes the original move.
      const delta = historyIndex.current - targetIndex;
      ignorePop.current = true;
      restoring.current = true;
      window.history.go(delta);
      unsaved.requestLeave(() => {
        const complete = () => {
          ignorePop.current = true;
          window.history.go(-delta);
          historyIndex.current = targetIndex;
          setNotice(null); setRoute(target);
        };
        if (restoring.current) afterRestore.current = complete; else complete();
      });
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [unsaved, navigate, setRoute]);

  // G13: an organization from a saved address that can no longer be opened sends Root to the list.
  useEffect(() => {
    if (!organizations || !("organizationId" in route)) return;
    const target = organizations.find((item) => item.id === route.organizationId);
    if (target && target.status === "ACTIVE") return;
    setNotice("That organization can't be opened right now, so you're back on the organization list.");
    navigate({ view: "organizations" }, true);
  }, [organizations, route, navigate]);

  // Organization screens call member paths; while one is open they go through Root's audited route group.
  // A layout effect runs before any child's passive effect starts its first request.
  const scopedToRoot = Boolean(organization);
  useLayoutEffect(() => {
    if (!scopedToRoot) return;
    setOrganizationApiScope("root");
    return () => setOrganizationApiScope("member");
  }, [scopedToRoot]);

  // G11 and G14: one warning five minutes before the session ends; the session cannot be extended.
  useEffect(() => {
    const remaining = Date.parse(sessionExpiresAt) - Date.now();
    if (!Number.isFinite(remaining)) return;
    if (remaining <= sessionWarningMs) { setSessionEnding(true); return; }
    const timer = window.setTimeout(() => setSessionEnding(true), remaining - sessionWarningMs);
    return () => window.clearTimeout(timer);
  }, [sessionExpiresAt]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && !sendingInvitations) {
        event.preventDefault();
        paletteOpener.current = null;
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sendingInvitations]);

  const leaveTo = (next: RootRoute) => {
    if (sendingInvitations) return;
    if (rootPath(next) === rootPath(route)) return;
    // Every screen change unmounts the current screen, so unsaved work is guarded within an organization too.
    unsaved.requestLeave(() => { setNotice(null); navigate(next); });
  };
  const openOrganization = (item: RootOrganization) => {
    if (item.status === "ACTIVE") leaveTo({ view: "administration", organizationId: item.id });
  };
  const openPalette = (opener: HTMLElement | null) => { paletteOpener.current = opener; setPaletteOpen(true); };
  const closePalette = () => {
    setPaletteOpen(false);
    const opener = paletteOpener.current;
    (opener?.isConnected ? opener : switcherFallback())?.focus();
  };

  const navItem = (view: RootRoute["view"], label: string, enabled: boolean, go: () => void) => {
    const active = route.view === view;
    // The icon rail (below 900px) hides the visible label, so the name comes from aria-label, as in AppSidebar.
    return <button type="button" key={view} className={`sidebar-nav-item${active ? " is-active" : ""}`} aria-label={label}
      aria-current={active ? "page" : undefined} aria-disabled={enabled ? undefined : true}
      aria-describedby={enabled ? undefined : "root-nav-hint"} data-tooltip={label}
      onClick={() => { if (enabled) go(); }}>
      <Icon name={navIcons[view]} size={18} /><span className="sidebar-nav-label">{label}</span>
    </button>;
  };
  const navButton = (view: OrganizationRoute["view"]) => navItem(view, titles[view], Boolean(organization),
    () => { if (organization) leaveTo({ view, organizationId: organization.id } as OrganizationRoute); });
  const organizationLabel = organization?.name ?? "All organizations";

  return <main className={`system-console root-workspace${navCollapsed ? " is-nav-collapsed" : ""}`}
    id={landmark ? "arden-main" : undefined}>
    {/* The member navigation island (AppSidebar) with Root's groups; its Island rules apply under `.arden-app-shell`. */}
    <div className="arden-app-shell root-sidebar-shell">
      <aside id="arden-primary-navigation" className={`app-sidebar${navCollapsed ? " is-collapsed" : ""}`}
        aria-label="Main navigation">
        <div className="sidebar-workspace-row">
          <button type="button" ref={switcher} className="access-card" aria-haspopup="dialog" tabIndex={navCollapsed ? -1 : undefined}
            aria-label={`Switch organization (current: ${organization?.name ?? "none"})`} disabled={sendingInvitations}
            data-tooltip={organizationLabel} onClick={() => openPalette(null)}>
            <span className="access-card-mark" aria-hidden="true">
              {organization ? initialsOf(organization.name) : <Icon name="building" size={15} />}</span>
            <span className="access-card-copy"><strong>{organizationLabel}</strong>
              <span><span className="root-chip">ROOT</span> Switch · Ctrl K</span></span>
            <span className="access-card-switch" aria-hidden="true"><Icon name="expand" size={14} /></span>
          </button>
          <button type="button" ref={collapseToggle} className="sidebar-nav-item sidebar-collapse"
            onClick={() => setNavCollapsed((collapsed) => !collapsed)}
            aria-label={navCollapsed ? "Expand navigation" : "Collapse navigation"} aria-expanded={!navCollapsed}
            aria-controls="arden-primary-navigation" data-tooltip={navCollapsed ? "Expand navigation" : "Collapse navigation"}>
            <Icon name="sidebar" size={18} /><span className="sidebar-nav-label">Collapse</span>
          </button>
        </div>
        <nav className="sidebar-navigation" aria-label="Root workspace">
          <span className="meta-label navigation-label">ORGANIZATION</span>
          {!organization && <p className="root-nav-hint" id="root-nav-hint">
            <button type="button" disabled={sendingInvitations}
              onClick={(event) => openPalette(event.currentTarget)}>Choose an organization</button>
            {" "}to use Library, Reviews, Organization admins and the other organization pages.</p>}
          {organizationNav.map(navButton)}
          <span className="meta-label navigation-label">GOVERN</span>
          {governNav.map(navButton)}
          <span className="meta-label navigation-label">INSTALLATION</span>
          {installationNav.map((item) => navItem(item.view, item.label, true, () => leaveTo({ view: item.view })))}
        </nav>
        <div className="sidebar-session">
          <SidebarAccountMenu memberName={rootName} memberRole="Root" organizationName={organizationLabel}
            onSignOut={() => { if (!sendingInvitations) unsaved.requestLeave(onSignOut); }} />
        </div>
      </aside>
    </div>
    {/* The member page column (WorkspaceTopbar + scrolling page): top bar with the status island, then the page. */}
    <div className="system-console-main">
      <header className="workspace-topbar root-topbar">
        <div className="topbar-leading" />
        <div className="status-island is-idle" role="region" aria-label="Status island">
          <div className="status-island-content">
            <span className="status-island-mark" aria-hidden="true">{organization ? initialsOf(organization.name) : "R"}</span>
            <nav aria-label="Breadcrumb"><ol className="topbar-breadcrumb">
              <li>{organization?.name ?? "Root"}</li><li aria-current="page">{titles[route.view]}</li>
            </ol></nav>
          </div>
        </div>
        <div className="topbar-actions">
          <p className="root-audit-note" role="status"><Icon name="lock" size={14} />
            <span title={organization ? `Root in ${organization.name} · Every action is audited` : undefined}>
              {organization ? `Root in ${organization.name} · Every action is audited` : "Root · installation scope"}</span></p>
        </div>
      </header>
      <div className="root-page-scroll">
      {/* Pages that bring their own member page header (Administration, Reports, Service health) show only that one, as
          the member app does; the Root h1 stays for screen readers. */}
      <header className={ownHeader.has(route.view) ? "sr-only" : "root-page-header"}>
        <h1>{titles[route.view]}</h1></header>
      {sessionEnding && <p className="root-session-warning" role="alert">Your session ends in 5 minutes. Save your work.</p>}
      {notice && <p className="root-notice">{notice}</p>}
      {listFailed && <p role="alert" className="system-console-error">Couldn’t load organizations.
        <button type="button" className="system-console-link" onClick={() => setListAttempt((value) => value + 1)}>Try again</button></p>}
      {route.view === "organizations" && !listFailed && <OrganizationsPage platform={platform} organizations={organizations}
        onOpen={openOrganization} onCreated={async (created) => {
          // The new organization must be in the list before its address passes the G13 check.
          try {
            await loadOrganizations();
            setNotice(null);
            navigate({ view: "administration", organizationId: created.id });
          } catch {
            setNotice(`${created.name} was created, but the organization list couldn't refresh.`);
            setListFailed(true);
          }
        }} onLifecycleChanged={async () => {
          try { await loadOrganizations(); setNotice(null); }
          catch { setListFailed(true); }
        }} />}
      {route.view === "reports" && <SystemConsolePage platform={platform} embedded="reports" />}
      {route.view === "health" && <SystemConsolePage platform={platform} embedded="health" />}
      {/* Member screens keep their Island styles inside the Root workspace without the member shell layout. */}
      {organization && route.view === "library" && <div className="arden-app-shell arden-island-embedded">
        <RootLibraryPage key={organization.id} platform={platform} organization={organization} /></div>}
      {organization && route.view === "reviews" && <div className="arden-app-shell arden-island-embedded">
        <RootReviewsPage key={organization.id} platform={platform} organization={organization}
          maintenanceCaseId={route.maintenanceCaseId}
          onMaintenanceCaseChange={(caseId) => navigate(caseId
            ? { view: "reviews", organizationId: organization.id, maintenanceCaseId: caseId }
            : { view: "reviews", organizationId: organization.id }, true)} /></div>}
      {organization && route.view === "contribute" && <div className="arden-app-shell arden-island-embedded">
        <RootContributePage key={organization.id} platform={platform} organization={organization} tab={route.tab ?? "new"}
          onTab={(tab) => leaveTo({ view: "contribute", organizationId: organization.id, tab })}
          onOpenAdministration={() => leaveTo({ view: "administration", organizationId: organization.id })} /></div>}
      {organization && route.view === "ask" && <div className="arden-app-shell arden-island-embedded">
        {askDocumentId ? <RootDocumentReader platform={platform} organization={organization} publicationId={askDocumentId}
          onBack={() => setAskDocumentId(null)} />
          : <RootAskPage key={organization.id} platform={platform} organization={organization} onOpenDocument={setAskDocumentId} />}
      </div>}
      {organization && route.view === "notices" && <RootNoticesPanel key={organization.id} platform={platform} organizationId={organization.id}
        onOpenTarget={(target) => {
          // RW-AC9 & RW-AC12: open what the workspace can show, including direct Maintenance case targets.
          const next: RootRoute | null = target.view === "review-queue" ? { view: "reviews", organizationId: organization.id }
            : target.view === "maintenance-case" || target.view === "reported-case"
              ? { view: "reviews", organizationId: organization.id, maintenanceCaseId: target.caseId }
            : target.view === "knowledge" ? { view: "library", organizationId: organization.id }
            : target.view === "contribution" ? { view: "contribute", organizationId: organization.id, tab: "mine" } : null;
          if (next) leaveTo(next);
          return next !== null;
        }} />}
      {organization && route.view === "iam" && <IamMatrix key={organization.id} platform={platform} organization={organization} />}
      {organization && route.view === "administration" && <div className="arden-app-shell arden-island-embedded">
        <OrganizationAdminPage key={organization.id} platform={platform} embedded
        organizationId={organization.id} organizationName={organization.name} contextOpen={contextOpen}
        onToggleContext={() => setContextOpen((open) => !open)} onSendingInvitationsChange={setSendingInvitations} /></div>}
      </div>
    </div>
    {paletteOpen && <OrganizationPalette organizations={organizations ?? []} onClose={closePalette}
      onChoose={(item) => { setPaletteOpen(false); switcherFallback()?.focus(); openOrganization(item); }} />}
  </main>;
}

function OrganizationPalette({ organizations, onClose, onChoose }: { organizations: RootOrganization[];
  onClose: () => void; onChoose: (organization: RootOrganization) => void }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const matches = useMemo(() => organizations.filter((item) => item.status === "ACTIVE"
    && item.name.toLowerCase().includes(query.trim().toLowerCase())), [organizations, query]);
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") { event.preventDefault(); onClose(); }
    else if (event.key === "ArrowDown") { event.preventDefault(); setActive((index) => Math.min(index + 1, matches.length - 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive((index) => Math.max(index - 1, 0)); }
    // Enter picks the highlighted match only from the search box; a focused option button activates itself.
    else if (event.key === "Enter" && event.target instanceof HTMLInputElement && matches[active]) {
      event.preventDefault(); onChoose(matches[active]);
    } else trapFocus(event);
  };
  return <div className="root-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div role="dialog" aria-modal="true" aria-label="Switch organization" className="root-palette" onKeyDown={onKeyDown}>
      <input role="combobox" aria-expanded="true" aria-controls="root-palette-list" aria-label="Find an organization"
        aria-activedescendant={matches[active] ? `root-palette-option-${matches[active].id}` : undefined}
        autoFocus value={query} placeholder="Find an organization…"
        onChange={(event) => { setQuery(event.target.value); setActive(0); }} />
      <ul id="root-palette-list" role="listbox" aria-label="Organizations">
        {matches.map((item, index) => <li key={item.id}>
          <button type="button" role="option" id={`root-palette-option-${item.id}`} aria-selected={index === active}
            onClick={() => onChoose(item)}>{item.name}</button>
        </li>)}
        {matches.length === 0 && <li className="system-console-empty">No matching organizations.</li>}
      </ul>
    </div>
  </div>;
}
