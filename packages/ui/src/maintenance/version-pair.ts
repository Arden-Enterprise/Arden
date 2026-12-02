import type { MaintenanceVersion } from "./maintenance-client";

export type VersionPair = {
  earlierLabel: string;
  laterLabel: string;
  reportedLabel: string | null;
  currentLabel: string | null;
  earlierIsReported?: boolean;
  laterIsReported?: boolean;
  earlierIsCurrent?: boolean;
  laterIsCurrent?: boolean;
  canPrevious: boolean;
  canNext: boolean;
  canCompareCurrent: boolean;
};

const shortUtcDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

const shortUtcDateTime = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "UTC",
});

function formatShortDate(iso: string | undefined, includeTime = false): string {
  if (!iso) return "";
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return "";
  return includeTime ? `${shortUtcDateTime.format(new Date(parsed))} UTC` : shortUtcDate.format(new Date(parsed));
}

/** VH-08: public author version label + short publication date; never internal `Version N`. */
export function formatMaintenanceVersionLabel(version: MaintenanceVersion | undefined, includeTime = false): string {
  if (!version) return "Published version";
  const authorLabel = version.versionLabel?.trim() || "";
  const dateLabel = formatShortDate(version.publishedAt, includeTime);
  if (authorLabel && dateLabel) return `${authorLabel} · ${dateLabel}`;
  if (authorLabel) return authorLabel;
  if (dateLabel) return dateLabel;
  return "Published version";
}

const label = (version: MaintenanceVersion | undefined, includeTime = false) =>
  (version ? formatMaintenanceVersionLabel(version, includeTime) : null);

export function describeVersionPair(items: MaintenanceVersion[], index: number, reportedVersionId?: string,
  toIndex = index + 1): VersionPair | null {
  const from = items[index];
  const to = items[toIndex];
  if (index < 0 || toIndex <= index || !from || !to) return null;
  const currentIndex = items.findIndex((version) => version.current);
  const reportedIndex = items.findIndex((version) => version.publishedVersionId === reportedVersionId);
  const baseEarlier = formatMaintenanceVersionLabel(from);
  const baseLater = formatMaintenanceVersionLabel(to);
  const disambiguate = baseEarlier === baseLater;
  return {
    earlierLabel: disambiguate ? formatMaintenanceVersionLabel(from, true) : baseEarlier,
    laterLabel: disambiguate ? formatMaintenanceVersionLabel(to, true) : baseLater,
    reportedLabel: label(items[reportedIndex], disambiguate && (reportedIndex === index || reportedIndex === toIndex)),
    currentLabel: label(items[currentIndex], disambiguate && (currentIndex === index || currentIndex === toIndex)),
    earlierIsReported: reportedIndex === index,
    laterIsReported: reportedIndex === toIndex,
    earlierIsCurrent: currentIndex === index,
    laterIsCurrent: currentIndex === toIndex,
    canPrevious: index > 0,
    canNext: toIndex < items.length - 1,
    canCompareCurrent: reportedIndex >= 0 && currentIndex > reportedIndex && !(index === reportedIndex && toIndex === currentIndex),
  };
}
