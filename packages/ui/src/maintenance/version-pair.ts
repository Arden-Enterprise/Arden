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

function formatShortDate(iso: string | undefined): string {
  if (!iso) return "";
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? shortUtcDate.format(new Date(parsed)) : "";
}

/** VH-08: public author version label + short publication date; never internal `Version N`. */
export function formatMaintenanceVersionLabel(version: MaintenanceVersion | undefined): string {
  if (!version) return "Published version";
  const authorLabel = version.versionLabel?.trim() || "";
  const dateLabel = formatShortDate(version.publishedAt);
  if (authorLabel && dateLabel) return `${authorLabel} · ${dateLabel}`;
  if (authorLabel) return authorLabel;
  if (dateLabel) return dateLabel;
  return "Published version";
}

const label = (version: MaintenanceVersion | undefined) => (version ? formatMaintenanceVersionLabel(version) : null);

export function describeVersionPair(items: MaintenanceVersion[], index: number, reportedVersionId?: string,
  toIndex = index + 1): VersionPair | null {
  const from = items[index];
  const to = items[toIndex];
  if (index < 0 || toIndex <= index || !from || !to) return null;
  const currentIndex = items.findIndex((version) => version.current);
  const reportedIndex = items.findIndex((version) => version.publishedVersionId === reportedVersionId);
  return {
    earlierLabel: formatMaintenanceVersionLabel(from),
    laterLabel: formatMaintenanceVersionLabel(to),
    reportedLabel: label(items[reportedIndex]),
    currentLabel: label(items[currentIndex]),
    earlierIsReported: reportedIndex === index,
    laterIsReported: reportedIndex === toIndex,
    earlierIsCurrent: currentIndex === index,
    laterIsCurrent: currentIndex === toIndex,
    canPrevious: index > 0,
    canNext: toIndex < items.length - 1,
    canCompareCurrent: reportedIndex >= 0 && currentIndex > reportedIndex && !(index === reportedIndex && toIndex === currentIndex),
  };
}
