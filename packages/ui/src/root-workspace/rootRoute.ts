/** Screens inside one organization of the Root workspace (docs/features/root-workspace/SPEC.md). */
export type RootOrganizationView =
  | "library" | "reviews" | "contribute" | "ask" | "notices" | "iam" | "administration";

/** Installation-wide screens of the Root workspace. */
export type RootInstallationView = "organizations" | "reports" | "health";

export type ContributeTab = "new" | "mine";

/** The part of a Root workspace screen that lives in the browser address (G15). */
export type RootRoute =
  | { view: RootInstallationView }
  | { view: Exclude<RootOrganizationView, "contribute" | "reviews">; organizationId: string }
  | { view: "reviews"; organizationId: string; maintenanceCaseId?: string }
  | { view: "contribute"; organizationId: string; tab?: ContributeTab };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const organizationViews = new Set<RootOrganizationView>(
  ["library", "reviews", "contribute", "ask", "notices", "iam", "administration"]);

export function isRootPath(pathname: string): boolean {
  return pathname === "/root" || pathname.startsWith("/root/");
}

export function parseRootPath(pathname: string): RootRoute | null {
  if (!isRootPath(pathname)) return null;
  const parts = pathname.split("/").filter(Boolean).slice(1);
  if (parts.length === 0) return { view: "organizations" };
  if (parts.length === 1 && (parts[0] === "reports" || parts[0] === "health")) return { view: parts[0] };
  if (parts[0] !== "organizations" || !parts[1] || !uuid.test(parts[1])) return null;
  const organizationId = parts[1].toLowerCase();
  // Opening an organization lands on its Administration page (ADR 0041 "Root sign-in").
  if (parts.length === 2) return { view: "administration", organizationId };
  const view = parts[2] as RootOrganizationView;
  if (!organizationViews.has(view)) return null;
  if (view === "contribute") {
    if (parts.length === 3) return { view, organizationId };
    if (parts.length === 4 && (parts[3] === "new" || parts[3] === "mine")) return { view, organizationId, tab: parts[3] };
    return null;
  }
  if (view === "reviews") {
    if (parts.length === 3) return { view, organizationId };
    if (parts.length === 5 && parts[3] === "maintenance" && parts[4] && uuid.test(parts[4])) {
      return { view, organizationId, maintenanceCaseId: parts[4].toLowerCase() };
    }
    return null;
  }
  return parts.length === 3 ? { view, organizationId } : null;
}

export function rootPath(route: RootRoute): string {
  if (!("organizationId" in route)) return route.view === "organizations" ? "/root" : `/root/${route.view}`;
  const base = `/root/organizations/${route.organizationId}/${route.view}`;
  if (route.view === "contribute" && route.tab) return `${base}/${route.tab}`;
  if (route.view === "reviews" && route.maintenanceCaseId) return `${base}/maintenance/${route.maintenanceCaseId}`;
  return base;
}

const returnKey = "arden.root.returnPath";

/** Remembers a Root screen across a sign-in in this tab (G13). Only a valid Root address is kept. */
export function rememberRootReturnPath(path: string): void {
  try {
    if (parseRootPath(path)) window.sessionStorage.setItem(returnKey, path);
    else window.sessionStorage.removeItem(returnKey);
  } catch { /* Storage may be unavailable; Root then starts at Organizations. */ }
}

/** The remembered Root screen, once, or Organizations. */
export function takeRootReturnPath(): string {
  try {
    const path = window.sessionStorage.getItem(returnKey);
    window.sessionStorage.removeItem(returnKey);
    return path && parseRootPath(path) ? path : "/root";
  } catch {
    return "/root";
  }
}
