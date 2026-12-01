import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { OrganizationAdminPage } from "../organization/OrganizationAdminPage";
import { listRootOrganizations, setOrganizationApiScope } from "../shared/api-client";
import { RootNoticesPanel } from "../system-console/RootOrganizations";
import { SystemConsolePage } from "../system-console/SystemConsolePage";
import { IamMatrix } from "./IamMatrix";
import { OrganizationsPage } from "./OrganizationsPage";
import { RootAskPage } from "./RootAskPage";
import { RootContributePage } from "./RootContributePage";
import { RootDocumentReader } from "./RootDocumentReader";
import { RootLibraryPage } from "./RootLibraryPage";
import { RootReviewsPage } from "./RootReviewsPage";
import { isRootPath, parseRootPath, rootPath } from "./rootRoute";
import { RootUnsavedProvider, trapFocus, useRootUnsavedChanges } from "./rootUnsaved";
const sessionWarningMs = 5 * 60 * 1000;
const titles = {
    organizations: "Organizations", reports: "Overview & reports", health: "Service health", library: "Library",
    reviews: "Reviews", contribute: "Contribute", ask: "Ask Arden", notices: "Notices", iam: "IAM admins",
    administration: "Administration",
};
// Screens appear here as each one ships (docs/features/root-workspace/PLAN.md).
const organizationNav = ["library", "reviews", "contribute", "ask", "notices"];
const governNav = ["iam", "administration"];
const installationNav = [
    { view: "organizations", label: "All organizations" }, { view: "reports", label: "Overview & reports" },
    { view: "health", label: "Service health" },
];
function currentRoute() {
    return (typeof window !== "undefined" && parseRootPath(window.location.pathname)) || { view: "organizations" };
}
function useNarrowScreen() {
    const query = "(max-width: 767px)";
    const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && Boolean(window.matchMedia?.(query).matches));
    useEffect(() => {
        const media = window.matchMedia?.(query);
        if (!media)
            return;
        const update = () => setNarrow(media.matches);
        media.addEventListener?.("change", update);
        return () => media.removeEventListener?.("change", update);
    }, []);
    return narrow;
}
/** Root's installation-wide workspace (decision 0041; docs/features/root-workspace/SPEC.md). */
export function RootWorkspace(props) {
    const narrow = useNarrowScreen();
    const [organizations, setOrganizations] = useState(null);
    const [route, setRoute] = useState(currentRoute);
    const organization = "organizationId" in route
        ? organizations?.find((item) => item.id === route.organizationId) ?? null : null;
    // The shell stays mounted (hidden) below 768px, so unsaved work survives a narrow window.
    return _jsxs(_Fragment, { children: [narrow && _jsx("main", { className: "system-console root-workspace root-narrow", id: "arden-main", children: _jsx("p", { children: "Use a larger screen for the Root workspace." }) }), _jsx("div", { hidden: narrow, className: "root-workspace-frame", children: _jsx(RootUnsavedProvider, { organizationName: organization?.name ?? null, children: _jsx(RootWorkspaceShell, { ...props, route: route, setRoute: setRoute, organizations: organizations, setOrganizations: setOrganizations, organization: organization, landmark: !narrow }) }) })] });
}
function RootWorkspaceShell({ platform, sessionExpiresAt, onSignOut, route, setRoute, organizations, setOrganizations, organization, landmark }) {
    const unsaved = useRootUnsavedChanges();
    const [notice, setNotice] = useState(null);
    const [paletteOpen, setPaletteOpen] = useState(false);
    const [sessionEnding, setSessionEnding] = useState(false);
    const [sendingInvitations, setSendingInvitations] = useState(false);
    const [contextOpen, setContextOpen] = useState(false);
    const [askDocumentId, setAskDocumentId] = useState(null);
    // A cited document belongs to one organization; switching organization returns Ask to its chat.
    const organizationKey = organization?.id ?? null;
    useEffect(() => { setAskDocumentId(null); }, [organizationKey]);
    const switcher = useRef(null);
    const navigate = useCallback((next, replace = false) => {
        setRoute(next);
        const path = rootPath(next);
        try {
            if (replace)
                window.history.replaceState(null, "", path);
            else if (window.location.pathname !== path)
                window.history.pushState(null, "", path);
        }
        catch { /* The address is a convenience; the screen still changes. */ }
    }, [setRoute]);
    // Summaries refresh whenever Root returns to the organization list, so counts follow Root's own changes.
    const [listFailed, setListFailed] = useState(false);
    const [listAttempt, setListAttempt] = useState(0);
    const onLanding = route.view === "organizations";
    useEffect(() => {
        let current = true;
        setListFailed(false);
        void listRootOrganizations(platform).then((items) => { if (current)
            setOrganizations(items); })
            .catch(() => { if (current)
            setListFailed(true); });
        return () => { current = false; };
    }, [platform, setOrganizations, listAttempt, onLanding]);
    // Back and Forward pass the unsaved-changes guard too: the address is restored until Root chooses Discard.
    const routeRef = useRef(route);
    routeRef.current = route;
    useEffect(() => {
        const onPopState = () => {
            if (!isRootPath(window.location.pathname))
                return;
            const target = currentRoute();
            if (!unsaved.hasUnsaved()) {
                setNotice(null);
                setRoute(target);
                return;
            }
            // Keep the current address without adding a history entry while Root decides.
            try {
                window.history.replaceState(null, "", rootPath(routeRef.current));
            }
            catch { /* best effort */ }
            unsaved.requestLeave(() => { setNotice(null); navigate(target); });
        };
        window.addEventListener("popstate", onPopState);
        return () => window.removeEventListener("popstate", onPopState);
    }, [unsaved, navigate, setRoute]);
    // G13: an organization from a saved address that can no longer be opened sends Root to the list.
    useEffect(() => {
        if (!organizations || !("organizationId" in route))
            return;
        const target = organizations.find((item) => item.id === route.organizationId);
        if (target && target.status === "ACTIVE")
            return;
        setNotice("That organization can't be opened right now, so you're back on the organization list.");
        navigate({ view: "organizations" }, true);
    }, [organizations, route, navigate]);
    // Organization screens call member paths; while one is open they go through Root's audited route group.
    // A layout effect runs before any child's passive effect starts its first request.
    const scopedToRoot = Boolean(organization);
    useLayoutEffect(() => {
        if (!scopedToRoot)
            return;
        setOrganizationApiScope("root");
        return () => setOrganizationApiScope("member");
    }, [scopedToRoot]);
    // G11 and G14: one warning five minutes before the session ends; the session cannot be extended.
    useEffect(() => {
        const remaining = Date.parse(sessionExpiresAt) - Date.now();
        if (!Number.isFinite(remaining))
            return;
        if (remaining <= sessionWarningMs) {
            setSessionEnding(true);
            return;
        }
        const timer = window.setTimeout(() => setSessionEnding(true), remaining - sessionWarningMs);
        return () => window.clearTimeout(timer);
    }, [sessionExpiresAt]);
    useEffect(() => {
        const onKeyDown = (event) => {
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && !sendingInvitations) {
                event.preventDefault();
                setPaletteOpen(true);
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [sendingInvitations]);
    const leaveTo = (next) => {
        if (sendingInvitations)
            return;
        if (rootPath(next) === rootPath(route))
            return;
        // Every screen change unmounts the current screen, so unsaved work is guarded within an organization too.
        unsaved.requestLeave(() => { setNotice(null); navigate(next); });
    };
    const openOrganization = (item) => {
        if (item.status === "ACTIVE")
            leaveTo({ view: "administration", organizationId: item.id });
    };
    const closePalette = () => { setPaletteOpen(false); switcher.current?.focus(); };
    const navButton = (view) => _jsx("button", { type: "button", className: route.view === view ? "is-active" : "", "aria-current": route.view === view ? "page" : undefined, "aria-disabled": organization ? undefined : true, onClick: () => { if (organization)
            leaveTo({ view, organizationId: organization.id }); }, children: titles[view] }, view);
    return _jsxs("main", { className: "system-console root-workspace", id: landmark ? "arden-main" : undefined, children: [_jsxs("aside", { className: "system-console-sidebar", children: [_jsxs("div", { className: "system-console-brand", children: [_jsx("span", { className: "system-console-mark", children: "A" }), _jsxs("div", { children: [_jsx("strong", { children: "Arden" }), _jsxs("small", { children: [_jsx("span", { className: "root-chip", children: "ROOT" }), " Root workspace"] })] })] }), _jsxs("button", { type: "button", ref: switcher, className: "root-switcher", "aria-haspopup": "dialog", "aria-label": `Switch organization (current: ${organization?.name ?? "none"})`, disabled: sendingInvitations, onClick: () => setPaletteOpen(true), children: [_jsx("span", { children: organization?.name ?? "All organizations" }), _jsx("kbd", { children: "Ctrl K" })] }), _jsxs("nav", { "aria-label": "Root workspace", children: [_jsx("div", { className: "root-nav-group", children: "Organization" }), organizationNav.map(navButton), _jsx("div", { className: "root-nav-group", children: "Govern" }), governNav.map(navButton), _jsx("div", { className: "root-nav-group", children: "Installation" }), installationNav.map((item) => _jsx("button", { type: "button", className: route.view === item.view ? "is-active" : "", "aria-current": route.view === item.view ? "page" : undefined, onClick: () => leaveTo({ view: item.view }), children: item.label }, item.view))] }), _jsx("button", { type: "button", className: "system-console-signout", disabled: sendingInvitations, onClick: () => unsaved.requestLeave(onSignOut), children: "Sign out" })] }), _jsxs("div", { className: "system-console-main", children: [_jsx("header", { className: "system-console-header", children: _jsx("h1", { children: titles[route.view] }) }), sessionEnding && _jsx("p", { className: "root-session-warning", role: "alert", children: "Your session ends in 5 minutes. Save your work." }), notice && _jsx("p", { className: "root-notice", children: notice }), listFailed && _jsxs("p", { role: "alert", className: "system-console-error", children: ["Couldn\u2019t load organizations.", _jsx("button", { type: "button", className: "system-console-link", onClick: () => setListAttempt((value) => value + 1), children: "Try again" })] }), route.view === "organizations" && !listFailed && _jsx(OrganizationsPage, { platform: platform, organizations: organizations, onOpen: openOrganization, onCreated: async (created) => {
                            // The new organization must be in the list before its address passes the G13 check.
                            try {
                                setOrganizations(await listRootOrganizations(platform));
                                setNotice(null);
                                navigate({ view: "administration", organizationId: created.id });
                            }
                            catch {
                                setNotice(`${created.name} was created, but the organization list couldn't refresh.`);
                                setListFailed(true);
                            }
                        } }), route.view === "reports" && _jsx(SystemConsolePage, { platform: platform, embedded: "reports" }), route.view === "health" && _jsx(SystemConsolePage, { platform: platform, embedded: "health" }), organization && route.view === "library" && _jsx("div", { className: "arden-app-shell arden-island-embedded", children: _jsx(RootLibraryPage, { platform: platform, organization: organization }, organization.id) }), organization && route.view === "reviews" && _jsx("div", { className: "arden-app-shell arden-island-embedded", children: _jsx(RootReviewsPage, { platform: platform, organization: organization }, organization.id) }), organization && route.view === "contribute" && _jsx("div", { className: "arden-app-shell arden-island-embedded", children: _jsx(RootContributePage, { platform: platform, organization: organization, tab: route.tab ?? "new", onTab: (tab) => navigate({ view: "contribute", organizationId: organization.id, tab }), onOpenAdministration: () => leaveTo({ view: "administration", organizationId: organization.id }) }, organization.id) }), organization && route.view === "ask" && _jsx("div", { className: "arden-app-shell arden-island-embedded", children: askDocumentId ? _jsx(RootDocumentReader, { platform: platform, organization: organization, publicationId: askDocumentId, onBack: () => setAskDocumentId(null) })
                            : _jsx(RootAskPage, { platform: platform, organization: organization, onOpenDocument: setAskDocumentId }, organization.id) }), organization && route.view === "notices" && _jsx(RootNoticesPanel, { platform: platform, organizationId: organization.id }, organization.id), organization && route.view === "iam" && _jsx(IamMatrix, { platform: platform, organization: organization }, organization.id), organization && route.view === "administration" && _jsx("div", { className: "arden-app-shell arden-island-embedded", children: _jsx(OrganizationAdminPage, { platform: platform, embedded: true, organizationId: organization.id, organizationName: organization.name, contextOpen: contextOpen, onToggleContext: () => setContextOpen((open) => !open), onSendingInvitationsChange: setSendingInvitations }) })] }), _jsx("div", { className: "root-status-island", role: "status", children: organization ? _jsxs(_Fragment, { children: [_jsxs("strong", { children: ["Root in ", organization.name] }), _jsx("span", { children: "Every action is audited" })] })
                    : _jsxs(_Fragment, { children: [_jsx("strong", { children: "Root" }), _jsx("span", { children: "installation scope \u00B7 choose an organization to work in it" })] }) }), paletteOpen && _jsx(OrganizationPalette, { organizations: organizations ?? [], onClose: closePalette, onChoose: (item) => { setPaletteOpen(false); switcher.current?.focus(); openOrganization(item); } })] });
}
function OrganizationPalette({ organizations, onClose, onChoose }) {
    const [query, setQuery] = useState("");
    const [active, setActive] = useState(0);
    const matches = useMemo(() => organizations.filter((item) => item.status === "ACTIVE"
        && item.name.toLowerCase().includes(query.trim().toLowerCase())), [organizations, query]);
    const onKeyDown = (event) => {
        if (event.key === "Escape") {
            event.preventDefault();
            onClose();
        }
        else if (event.key === "ArrowDown") {
            event.preventDefault();
            setActive((index) => Math.min(index + 1, matches.length - 1));
        }
        else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActive((index) => Math.max(index - 1, 0));
        }
        // Enter picks the highlighted match only from the search box; a focused option button activates itself.
        else if (event.key === "Enter" && event.target instanceof HTMLInputElement && matches[active]) {
            event.preventDefault();
            onChoose(matches[active]);
        }
        else
            trapFocus(event);
    };
    return _jsx("div", { className: "root-overlay", onMouseDown: (event) => { if (event.target === event.currentTarget)
            onClose(); }, children: _jsxs("div", { role: "dialog", "aria-modal": "true", "aria-label": "Switch organization", className: "root-palette", onKeyDown: onKeyDown, children: [_jsx("input", { role: "combobox", "aria-expanded": "true", "aria-controls": "root-palette-list", "aria-label": "Find an organization", "aria-activedescendant": matches[active] ? `root-palette-option-${matches[active].id}` : undefined, autoFocus: true, value: query, placeholder: "Find an organization\u2026", onChange: (event) => { setQuery(event.target.value); setActive(0); } }), _jsxs("ul", { id: "root-palette-list", role: "listbox", "aria-label": "Organizations", children: [matches.map((item, index) => _jsx("li", { children: _jsx("button", { type: "button", role: "option", id: `root-palette-option-${item.id}`, "aria-selected": index === active, onClick: () => onChoose(item), children: item.name }) }, item.id)), matches.length === 0 && _jsx("li", { className: "system-console-empty", children: "No matching organizations." })] })] }) });
}
