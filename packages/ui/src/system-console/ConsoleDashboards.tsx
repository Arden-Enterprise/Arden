import type { ReactNode } from "react";
import { Icon, type IconName } from "../shared/Icon";

/**
 * Dashboard layouts for the Root Overview and Service health reports. The reports are
 * snapshot counts with no time series, so they read as stat tiles, segmented bars (one
 * whole split into parts) and meter lists rather than axis charts.
 */
type Row = Record<string, unknown>;
type Tone = "good" | "warn" | "bad" | "neutral";

const integer = new Intl.NumberFormat("en-US");
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

function record(value: unknown): Row {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Row : {};
}
function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function figure(value: number | null, format: Intl.NumberFormat = integer) {
  return value === null ? "—" : format.format(value);
}
function share(part: number, whole: number) {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}
/** Seconds as the two largest units, e.g. 372 → "6m 12s", 7300 → "2h 1m". */
export function duration(seconds: number) {
  const units: Array<[string, number]> = [["d", 86_400], ["h", 3_600], ["m", 60], ["s", 1]];
  const parts: string[] = [];
  let rest = Math.max(0, Math.floor(seconds));
  for (const [unit, size] of units) {
    const amount = Math.floor(rest / size);
    rest -= amount * size;
    if (amount > 0 || (parts.length > 0 && parts.length < 2)) parts.push(`${amount}${unit}`);
    if (parts.length === 2) break;
  }
  return parts.length ? parts.join(" ") : "0s";
}

function Panel({ title, scope, children, className }: { title: string; scope: string; children: ReactNode; className?: string }) {
  const id = `console-panel-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return <section className={`console-panel${className ? ` ${className}` : ""}`} aria-labelledby={id}>
    <header><h2 id={id}>{title}</h2><span className="console-scope">{scope}</span></header>
    {children}
  </section>;
}

function StatTile({ label, value, foot, tone = "neutral", icon }: { label: string; value: string; foot: ReactNode;
  tone?: Tone; icon: IconName }) {
  return <div role="group" aria-label={label} className="console-stat">
    <span className="console-stat-label"><Icon name={icon} size={15} />{label}</span>
    <strong>{value}</strong>
    <span className={`console-stat-foot tone-${tone}`}>{foot}</span>
  </div>;
}

type Part = { label: string; value: number; tone: Tone };
/** A tall segmented bar: one whole, each part its own block with its share printed where it fits. */
function SegmentedBar({ title, parts, empty }: { title: string; parts: Part[]; empty: string }) {
  const whole = parts.reduce((sum, part) => sum + part.value, 0);
  if (whole === 0) return <p className="console-empty">{empty}</p>;
  const description = parts.map((part) => `${part.label} ${integer.format(part.value)} (${share(part.value, whole)}%)`).join(", ");
  return <>
    <div className="console-segments" role="img" aria-label={`${title}: ${description}`}>
      {parts.filter((part) => part.value > 0).map((part) => {
        const percent = share(part.value, whole);
        return <span key={part.label} className={`tone-${part.tone}`} style={{ flexGrow: part.value }}
          title={`${part.label}: ${integer.format(part.value)} (${percent}%)`}>{percent >= 12 ? `${percent}%` : ""}</span>;
      })}
    </div>
    <ul className="console-legend">
      {parts.map((part) => <li key={part.label}><i className={`tone-${part.tone}`} aria-hidden="true" />
        <span>{part.label}</span><strong>{integer.format(part.value)}</strong></li>)}
    </ul>
  </>;
}

/** A meter list: one row per named value, each bar measured against the same whole. */
function MeterList({ rows, whole }: { rows: Array<{ label: string; value: number | null; tone?: Tone }>; whole: number }) {
  return <ul className="console-meters">
    {rows.map((row) => <li key={row.label}>
      <span className="console-meter-name">{row.label}</span>
      <strong>{figure(row.value)}</strong>
      <span role="meter" aria-label={row.label} aria-valuemin={0} aria-valuemax={Math.max(whole, 1)}
        aria-valuenow={row.value ?? 0} className={`console-meter tone-${row.tone ?? "neutral"}`}>
        <span style={{ width: `${whole > 0 && row.value ? Math.max(2, (row.value / whole) * 100) : 0}%` }} />
      </span>
    </li>)}
  </ul>;
}

export function OverviewDashboard({ report, rangeLabel }: { report: Row; rangeLabel: string }) {
  const organizations = record(report.organizations), knowledge = record(report.knowledge);
  const publications = record(report.publications), contributions = record(report.contributions);
  const ai = record(report.ai), feedback = record(report.feedback);
  const totalOrgs = count(organizations.total), activeOrgs = count(organizations.active);
  const current = count(publications.current), expired = count(publications.expired) ?? 0;
  const pending = count(contributions.pending), approved = count(contributions.approved), rejected = count(contributions.rejected);
  const submitted = (pending ?? 0) + (approved ?? 0) + (rejected ?? 0);
  const calls = count(ai.calls), cost = count(ai.estimatedCostMicroUsd);
  const usageComplete = ai.usageComplete === true;
  const helpful = count(feedback.positive) ?? 0, unhelpful = count(feedback.negative) ?? 0;
  const drafts = count(knowledge.drafts), archivedDrafts = count(knowledge.archivedDrafts);

  return <div className="console-dashboard">
    <section className="console-kpis" aria-label="Key figures">
      <StatTile icon="building" label="Organizations" value={figure(totalOrgs)}
        foot={activeOrgs === null ? "Status unavailable" : `${integer.format(activeOrgs)} active`} />
      <StatTile icon="book-open" label="Current publications" value={figure(current)}
        tone={expired > 0 ? "warn" : "neutral"}
        foot={expired > 0 ? `${integer.format(expired)} past expiry date` : "None past expiry date"} />
      <StatTile icon="review" label="Waiting for review" value={figure(pending)}
        foot={`Submitted · ${rangeLabel.toLowerCase()}`} />
      <StatTile icon="chat" label="AI requests" value={figure(calls)} tone={usageComplete || !calls ? "neutral" : "warn"}
        foot={cost !== null ? `$${(cost / 1_000_000).toFixed(2)} estimated cost`
          : calls ? "Cost unavailable: usage data incomplete" : `None · ${rangeLabel.toLowerCase()}`} />
    </section>
    <div className="console-panels">
      <Panel title="Organizations by status" scope="Now">
        <SegmentedBar title="Organizations by status" empty="No organizations yet." parts={[
          { label: "Active", value: activeOrgs ?? 0, tone: "good" },
          { label: "Suspended", value: count(organizations.suspended) ?? 0, tone: "warn" },
          { label: "Archived", value: count(organizations.archived) ?? 0, tone: "neutral" },
        ]} />
      </Panel>
      <Panel title="Contribution outcomes" scope={rangeLabel}>
        {submitted === 0 ? <p className="console-empty">No contributions submitted in this period.</p> : <>
          <p className="console-panel-figure"><strong>{integer.format(submitted)}</strong> submitted</p>
          <MeterList whole={submitted} rows={[
            { label: "Approved", value: approved, tone: "good" },
            { label: "Pending review", value: pending, tone: "warn" },
            { label: "Rejected", value: rejected, tone: "bad" },
          ]} />
        </>}
      </Panel>
      <Panel title="Knowledge" scope="Now">
        <dl className="console-figures">
          <div><dt>Active drafts</dt><dd>{figure(drafts)}</dd></div>
          <div><dt>Archived drafts</dt><dd>{figure(archivedDrafts)}</dd></div>
          <div><dt>Current publications</dt><dd>{figure(current)}</dd></div>
          <div><dt>Past expiry date</dt><dd className={expired > 0 ? "tone-warn" : ""}>{integer.format(expired)}</dd></div>
        </dl>
      </Panel>
      <Panel title="AI usage" scope={rangeLabel}>
        <dl className="console-figures">
          <div><dt>Requests</dt><dd>{figure(calls)}</dd></div>
          <div><dt>Estimated cost</dt><dd>{cost === null ? "—" : `$${(cost / 1_000_000).toFixed(4)}`}</dd></div>
          <div><dt>Input tokens</dt><dd>{figure(count(ai.inputTokens), compact)}</dd></div>
          <div><dt>Output tokens</dt><dd>{figure(count(ai.outputTokens), compact)}</dd></div>
        </dl>
        {!!calls && <p className={`console-note tone-${usageComplete ? "good" : "warn"}`}>
          <Icon name={usageComplete ? "check" : "warning"} size={14} />
          {usageComplete ? "Every request reported its usage." : "Some requests did not report token usage, so totals and cost are withheld."}
        </p>}
      </Panel>
      <Panel title="Answer feedback" scope={rangeLabel} className="is-wide">
        {helpful + unhelpful > 0 && <p className="console-panel-figure"><strong>{share(helpful, helpful + unhelpful)}%</strong> rated helpful</p>}
        <SegmentedBar title="Answer feedback" empty="No ratings in this period." parts={[
          { label: "Helpful", value: helpful, tone: "good" },
          { label: "Unhelpful", value: unhelpful, tone: "bad" },
        ]} />
      </Panel>
    </div>
  </div>;
}

const statusText: Record<string, { label: string; tone: Tone; icon: IconName }> = {
  ok: { label: "Healthy", tone: "good", icon: "status-approved" },
  degraded: { label: "Degraded", tone: "warn", icon: "warning" },
  unavailable: { label: "Unavailable", tone: "bad", icon: "status-rejected" },
  not_configured: { label: "Not configured", tone: "neutral", icon: "minus" },
};
function statusOf(value: unknown) {
  return statusText[typeof value === "string" ? value : ""] ?? { label: "Unknown", tone: "neutral" as Tone, icon: "status-pending" as IconName };
}
function StatusPill({ value }: { value: unknown }) {
  const status = statusOf(value);
  return <span className={`console-status tone-${status.tone}`}><Icon name={status.icon} size={13} />{status.label}</span>;
}

const services = [
  { key: "database", title: "Database", detail: "Arden PostgreSQL" },
  { key: "auth", title: "Authentication", detail: "Sign-in service" },
  { key: "ardenAi", title: "Arden-AI", detail: "Answers and indexing" },
] as const;

export function HealthDashboard({ report, checkedAt, refreshing, onRefresh }: { report: Row; checkedAt: Date | null;
  refreshing: boolean; onRefresh: () => void }) {
  const indexing = record(report.indexing), notifications = record(report.notifications);
  const checks = [...services.map((service) => record(report[service.key]).status), indexing.status, notifications.status];
  const failing = checks.filter((status) => status === "unavailable").length;
  const attention = checks.filter((status) => status === "unavailable" || status === "degraded").length;
  const verdictTone: Tone = failing ? "bad" : attention ? "warn" : "good";
  const verdict = attention ? `${attention} ${attention === 1 ? "check needs" : "checks need"} attention` : "All systems operational";

  return <div className="console-dashboard">
    <section className={`console-verdict tone-${verdictTone}`} aria-labelledby="console-verdict-title">
      <Icon name={verdictTone === "good" ? "status-approved" : "warning"} size={22} />
      <div>
        <h2 id="console-verdict-title">{verdict}</h2>
        <p>{checkedAt ? `Checked at ${checkedAt.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}` : "Live check"}
          {" · "}Queues need attention when a job fails or waits over 5 minutes.</p>
      </div>
      <button type="button" className="console-refresh" onClick={onRefresh} disabled={refreshing}>
        <Icon name="refresh" size={14} />{refreshing ? "Checking…" : "Refresh"}
      </button>
    </section>
    <div className="console-health-grid">
      {services.map((service) => {
        const health = record(report[service.key]);
        const latency = count(health.latencyMs);
        return <section key={service.key} className="console-panel console-service" aria-labelledby={`console-service-${service.key}`}>
          <header><div><h2 id={`console-service-${service.key}`}>{service.title}</h2><small>{service.detail}</small></div>
            <StatusPill value={health.status} /></header>
          <p className="console-panel-figure"><strong>{latency === null ? "—" : `${integer.format(latency)} ms`}</strong> response time</p>
        </section>;
      })}
    </div>
    <div className="console-panels">
      <QueuePanel id="indexing" title="Indexing queue" queue={indexing} running />
      <QueuePanel id="notifications" title="Notification queue" queue={notifications} />
    </div>
  </div>;
}

function QueuePanel({ id, title, queue, running }: { id: string; title: string; queue: Row; running?: boolean }) {
  const oldest = count(queue.oldestPendingSeconds);
  const failed = count(queue.failed) ?? 0;
  return <section className="console-panel console-queue" aria-labelledby={`console-queue-${id}`}>
    <header><h2 id={`console-queue-${id}`}>{title}</h2><StatusPill value={queue.status} /></header>
    <dl className="console-figures">
      <div><dt>Pending</dt><dd>{figure(count(queue.pending))}</dd></div>
      {running && <div><dt>Running</dt><dd>{figure(count(queue.running))}</dd></div>}
      <div><dt>Failed</dt><dd className={failed > 0 ? "tone-bad" : ""}>{figure(count(queue.failed))}</dd></div>
    </dl>
    <p className={`console-note tone-${oldest !== null && oldest > 300 ? "warn" : "neutral"}`}>
      <Icon name="calendar" size={14} />
      {oldest === null ? "Nothing waiting" : <>Oldest pending job waiting <strong>{duration(oldest)}</strong></>}
    </p>
  </section>;
}
