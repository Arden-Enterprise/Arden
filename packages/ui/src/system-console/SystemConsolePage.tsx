import { useEffect, useMemo, useState } from "react";
import { ApiError, getSystemConsoleOrganization, getSystemConsoleReport, type SystemConsoleQuery,
  type SystemConsoleReport, type SystemConsoleReportName } from "../shared/api-client";
import type { Platform } from "../shared/types";
import { RootOrganizations } from "./RootOrganizations";
import { moveBetweenTabs } from "../root-workspace/rootUnsaved";
import { HealthDashboard, OverviewDashboard } from "./ConsoleDashboards";

type Section = SystemConsoleReportName | "manage";
/** Sections whose report returns a bounded page of rows (at most 50). */
const pagedSections = new Set<Section>(["organizations", "contributions", "quality"]);
/** `embedded` renders only the reports (or Service health) inside the Root workspace, without the old sidebar. */
type Props = { platform: Platform; onSignOut?: () => void; embedded?: "reports" | "health" };
type Row = Record<string, unknown>;
const nav: Array<{ id: Section; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "manage", label: "Manage organizations" },
  { id: "organizations", label: "Organizations" },
  { id: "knowledge", label: "Knowledge" },
  { id: "ai-usage", label: "AI usage" },
  { id: "contributions", label: "Contributions" },
  { id: "feedback", label: "Feedback & reports" },
  { id: "private-feedback", label: "Private AI feedback" },
  { id: "quality", label: "Knowledge quality" },
  { id: "health", label: "Service health" },
];
const labelNames: Record<string, string> = {
  organizations: "Organizations", total: "Total", active: "Active", suspended: "Suspended", archived: "Archived",
  knowledge: "Knowledge", drafts: "Drafts", activeDrafts: "Active", archivedDrafts: "Archived",
  publications: "Publications", current: "Current", expired: "Expired", contributions: "Contributions",
  pending: "Pending review", approved: "Approved", rejected: "Rejected", ai: "AI", calls: "Recorded requests",
  inputTokens: "Input tokens", outputTokens: "Output tokens", estimatedCostMicroUsd: "Estimated cost (USD)",
  avgLatencyMs: "Average latency (ms)", citationRate: "Answers with citations (%)",
  usageComplete: "Complete usage data", positive: "Helpful",
  negative: "Unhelpful", openCases: "Open cases", caseAgeOver30Days: "Open over 30 days",
  status: "Status", createdAt: "Created", published: "Published", storageBytes: "Referenced storage (bytes)",
  organizationId: "Organization ID", departmentId: "Department ID", submitted: "Submitted", operation: "Operation",
  provider: "Provider", model: "Model", documentRef: "Anonymous document ID", signal: "Signal",
  count: "Count", database: "Database", indexing: "Indexing queue", notifications: "Notification queue",
  oldestPendingSeconds: "Oldest pending job (seconds)",
  auth: "Authentication", ardenAi: "Arden-AI", latencyMs: "Latency (ms)", failed: "Failed", running: "Running",
  weekStart: "Week of", good: "Good", bad: "Bad",
};

function record(value: unknown): Row | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Row : null;
}
function rows(value: unknown): Row[] {
  return Array.isArray(value) ? value.map(record).filter((item): item is Row => item !== null) : [];
}
function display(key: string, value: unknown): string {
  if (value === null || value === undefined) return "Insufficient data";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") {
    if (key === "estimatedCostMicroUsd") return `$${(value / 1_000_000).toFixed(4)}`;
    return value.toLocaleString("en-US");
  }
  if (typeof value === "string") {
    // PostgreSQL returns timestamps as ISO strings.
    if (key === "createdAt") {
      const date = new Date(value);
      return Number.isNaN(date.valueOf()) ? value : date.toLocaleDateString("en-US");
    }
    const statuses: Record<string, string> = { ok: "Healthy", unavailable: "Unavailable",
      not_configured: "Not configured", degraded: "Degraded", ACTIVE: "Active", SUSPENDED: "Suspended", ARCHIVED: "Archived",
      OPEN: "Open", REVIEW: "Needs review", EXPIRED: "Expired" };
    return statuses[value] ?? value;
  }
  return "";
}
function label(key: string) { return labelNames[key] ?? key; }
function metrics(value: Row, prefix = ""): Array<{ label: string; value: unknown; key: string }> {
  const result: Array<{ label: string; value: unknown; key: string }> = [];
  for (const [key, item] of Object.entries(value)) {
    const title = prefix ? `${prefix} · ${label(key)}` : label(key);
    const nested = record(item);
    if (nested) result.push(...metrics(nested, title));
    else if (!Array.isArray(item)) result.push({ label: title, value: item, key });
  }
  return result;
}
function isoDay(value: Date) { return value.toISOString().slice(0, 10); }
function formatDateRange(from: string, to: string): { from: string; to: string } | null {
  if (!from || !to) return null;
  const fromDate = new Date(`${from}T00:00:00.000Z`), toDate = new Date(`${to}T00:00:00.000Z`);
  if (Number.isNaN(fromDate.valueOf()) || Number.isNaN(toDate.valueOf()) || fromDate > toDate) return null;
  const exclusiveTo = toDate.valueOf() + 24 * 60 * 60 * 1000;
  if (exclusiveTo - fromDate.valueOf() > 366 * 24 * 60 * 60 * 1000) return null;
  return { from: fromDate.toISOString(), to: new Date(exclusiveTo).toISOString() };
}
function safeError(error: unknown) {
  return error instanceof ApiError && error.status === 404 ? "You don’t have access to the System Console." : "Couldn’t load the report.";
}

export function SystemConsolePage({ platform, onSignOut, embedded }: Props) {
  const [section, setSection] = useState<Section>(embedded === "health" ? "health" : "overview");
  const [report, setReport] = useState<SystemConsoleReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preset, setPreset] = useState<"7" | "30" | "90" | "custom">("30");
  const today = isoDay(new Date());
  const [fromDay, setFromDay] = useState(() => isoDay(new Date(Date.now() - 29 * 24 * 60 * 60 * 1000)));
  const [toDay, setToDay] = useState(today);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [selectedOrganization, setSelectedOrganization] = useState<string | null>(null);
  const [refreshCount, setRefreshCount] = useState(0);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const query = useMemo(() => {
    // Service health is a live check: it never depends on the report date range, which it hides.
    const range = section === "health"
      ? formatDateRange(isoDay(new Date(Date.now() - 29 * 24 * 60 * 60 * 1000)), isoDay(new Date()))
      : formatDateRange(fromDay, toDay);
    if (!range) return null;
    return { ...range,
    ...(section === "organizations" ? { search, status } : {}),
    ...(pagedSections.has(section) && !selectedOrganization ? { page, pageSize } : {}),
    ...(selectedOrganization ? { organizationId: selectedOrganization } : {}),
    } satisfies SystemConsoleQuery;
  }, [fromDay, toDay, section, search, status, page, pageSize, selectedOrganization]);

  useEffect(() => {
    if (preset === "custom") return;
    const end = new Date();
    setToDay(isoDay(end)); setFromDay(isoDay(new Date(end.valueOf() - (Number(preset) - 1) * 24 * 60 * 60 * 1000)));
  }, [preset]);

  // A report belongs to one section: never show the previous section's data while the next loads.
  useEffect(() => { setReport(null); }, [section, selectedOrganization]);

  useEffect(() => {
    let current = true;
    if (!query) {
      setLoading(false); setReport(null);
      setError("Choose a date range of up to 366 days.");
      return () => { current = false; };
    }
    if (section === "manage") { setLoading(false); setReport(null); setError(null); return () => { current = false; }; }
    setLoading(true); setError(null);
    const request = selectedOrganization
      ? getSystemConsoleOrganization(platform, selectedOrganization, query)
      : getSystemConsoleReport(platform, section as SystemConsoleReportName, query);
    void request.then(data => { if (current) { setReport(data); setCheckedAt(new Date()); } })
      .catch(cause => { if (current) { setReport(null); setError(safeError(cause)); } })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [platform, section, query, selectedOrganization, refreshCount]);

  const sectionInfo = nav.find(item => item.id === section)!;
  const orgItems = rows(report?.items);
  const total = typeof report?.total === "number" ? report.total : 0;
  const flatMetrics = report ? metrics(report) : [];
  const listSection = section === "organizations" && !selectedOrganization;
  const rangeLabel = preset === "custom" ? `${fromDay} to ${toDay}` : `Last ${preset} days`;

  const Wrapper: "div" | "main" = embedded ? "div" : "main";
  const reportTabs = nav.filter((item) => item.id !== "manage" && item.id !== "health");
  return <Wrapper className={embedded ? "system-console is-embedded" : "system-console"} id={embedded ? undefined : "arden-main"}>
    {!embedded && <aside className="system-console-sidebar">
      <div className="system-console-brand"><span className="system-console-mark">A</span><div><strong>Arden</strong><small>System Console</small></div></div>
      <nav aria-label="System Console">
        {nav.map(item => <button type="button" key={item.id} className={section === item.id ? "is-active" : ""}
          aria-current={section === item.id ? "page" : undefined} onClick={() => { setSection(item.id); setSelectedOrganization(null); setPage(1); }}>
          {item.label}
        </button>)}
      </nav>
      <button type="button" className="system-console-signout" onClick={onSignOut}>Sign out</button>
    </aside>}
    <div className="system-console-main">
      {embedded === "reports" && <div role="tablist" aria-label="Reports" className="system-console-report-tabs"
        onKeyDown={moveBetweenTabs}>
        {reportTabs.map((item) => <button type="button" role="tab" key={item.id} aria-selected={section === item.id}
          className={section === item.id ? "is-active" : ""}
          onClick={() => { setSection(item.id); setSelectedOrganization(null); setPage(1); }}>{item.label}</button>)}
      </div>}
      <header className="system-console-header">
        <h1>{selectedOrganization ? "Organization details" : sectionInfo.label}</h1>
        {section !== "manage" && <div className="system-console-live"><span /> Read only</div>}
      </header>
      {section === "manage" ? <RootOrganizations platform={platform} /> : <>
      {section !== "health" && <section className="system-console-filters" aria-label="Date filters">
        <label>Date range<select value={preset} onChange={event => setPreset(event.target.value as typeof preset)}>
          <option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option><option value="custom">Custom</option>
        </select></label>
        {preset === "custom" && <>
          <label>From<input type="date" value={fromDay} onChange={event => setFromDay(event.target.value)} /></label>
          <label>To<input type="date" value={toDay} onChange={event => setToDay(event.target.value)} /></label>
        </>}
        {selectedOrganization && <button type="button" className="system-console-link" onClick={() => setSelectedOrganization(null)}>← Back to organizations</button>}
      </section>}
      {listSection && <section className="system-console-org-filters" aria-label="Organization filters">
        <label>Search organizations<input value={search} maxLength={120} onChange={event => { setSearch(event.target.value); setPage(1); }} placeholder="Organization name" /></label>
        <label>Status<select value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}>
          <option value="">All</option><option value="ACTIVE">Active</option><option value="SUSPENDED">Suspended</option><option value="ARCHIVED">Archived</option>
        </select></label>
        <label>Rows per page<select value={pageSize} onChange={event => { setPageSize(Math.min(50, Number(event.target.value))); setPage(1); }}>
          <option value={25}>25</option><option value={50}>50</option>
        </select></label>
      </section>}
      {error && <div role="alert" className="system-console-error">{error}
        {section === "health" && <button type="button" className="system-console-link" disabled={loading}
          onClick={() => setRefreshCount(value => value + 1)}>Retry</button>}</div>}
      {loading && !(section === "health" && report) && <p role="status" className="system-console-loading">Loading report…</p>}
      {section === "health" && !error && report && <HealthDashboard report={report} checkedAt={checkedAt}
        refreshing={loading} onRefresh={() => setRefreshCount(value => value + 1)} />}
      {section === "overview" && !selectedOrganization && !loading && !error && report
        && <OverviewDashboard report={report} rangeLabel={rangeLabel} />}
      {section !== "health" && !(section === "overview" && !selectedOrganization) && !loading && !error && report && <>
        {listSection ? <>
          <div className="system-console-table-wrap"><table className="system-console-table">
            <thead><tr><th>Organization</th><th>Status</th><th>Drafts</th><th>Published</th><th>Open cases</th><th /></tr></thead>
            <tbody>{orgItems.map(item => <tr key={String(item.id)}>
              <td><strong>{display("name", item.name)}</strong><small>{String(item.id ?? "")}</small></td>
              <td><span className={`system-console-status status-${String(item.status).toLowerCase()}`}>{display("status", item.status)}</span></td>
              <td>{display("drafts", item.drafts)}</td><td>{display("published", item.published)}</td><td>{display("openCases", item.openCases)}</td>
              <td><button type="button" className="system-console-link" onClick={() => setSelectedOrganization(String(item.id))}>Details</button></td>
            </tr>)}</tbody>
          </table>{orgItems.length === 0 && <p className="system-console-empty">No matching organizations.</p>}</div>
          <Pagination total={total} page={page} pageSize={pageSize} unit={total === 1 ? "organization" : "organizations"} onPage={setPage} />
        </> : <>
          <div className="system-console-metrics">{flatMetrics.map((item, index) => <article className="system-console-metric" key={`${item.label}:${index}`}>
            <span>{item.label}</span><strong>{display(item.key, item.value)}</strong>
          </article>)}</div>
          {section === "ai-usage" && <>
            <p className="system-console-footnote">Counts cover recorded requests. Cost is estimated.</p>
            <RowsTable title="By operation" data={rows(report.byOperation)} columns={["operation", "provider", "model", "calls", "inputTokens", "outputTokens", "estimatedCostMicroUsd", "usageComplete"]} />
          </>}
          {section === "contributions" && <RowsTable title="By organization and department" data={rows(report.items)} columns={["organizationId", "departmentId", "submitted", "approved", "rejected", "pending"]} />}
          {section === "quality" && <RowsTable title="Quality signals" data={rows(report.items)} columns={["documentRef", "signal", "count", "status"]} />}
          {(section === "contributions" || section === "quality") && <Pagination total={total} page={page} pageSize={pageSize}
            unit={total === 1 ? "row" : "rows"} onPage={setPage} />}
          {section === "private-feedback" && <RowsTable title="Past 12 weeks (UTC)" data={rows(report.weeks)} columns={["weekStart", "good", "bad"]} />}
        </>}
      </>}
      </>}
    </div>
  </Wrapper>;
}

function Pagination({ total, page, pageSize, unit, onPage }: { total: number; page: number; pageSize: number; unit: string;
  onPage: (update: (value: number) => number) => void }) {
  return <div className="system-console-pagination"><span>{total.toLocaleString("en-US")} {unit}</span>
    <button type="button" disabled={page <= 1} onClick={() => onPage(value => Math.max(1, value - 1))}>Previous</button>
    <span>Page {page}</span><button type="button" disabled={page * pageSize >= total} onClick={() => onPage(value => value + 1)}>Next</button>
  </div>;
}

function RowsTable({ title, data, columns }: { title: string; data: Row[]; columns: string[] }) {
  if (!data.length) return <section className="system-console-report-table"><h2>{title}</h2><p className="system-console-empty">No data for this period.</p></section>;
  return <section className="system-console-report-table"><h2>{title}</h2><div className="system-console-table-wrap"><table className="system-console-table">
    <thead><tr>{columns.map(column => <th key={column}>{label(column)}</th>)}</tr></thead>
    <tbody>{data.map((row, index) => <tr key={index}>{columns.map(column => <td key={column}>{display(column, row[column])}</td>)}</tr>)}</tbody>
  </table></div></section>;
}
