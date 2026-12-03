import { describe, expect, it } from "vitest";
import { describeVersionPair, formatMaintenanceVersionLabel } from "../src/maintenance/version-pair";

const versions = [
  { publishedVersionId: "v2", versionNo: 2, versionLabel: "v1.0", publishedAt: "2026-10-02T09:00:00Z", current: false },
  { publishedVersionId: "v3", versionNo: 3, versionLabel: "v1.1", publishedAt: "2026-11-04T09:00:00Z", current: false },
  { publishedVersionId: "v4", versionNo: 4, versionLabel: null, publishedAt: "2026-11-18T09:00:00Z", current: true },
];

describe("version pair (VH-08 public author labels)", () => {
  it("labels the exact pair using public author labels and short dates without internal Version N", () => {
    const pair = describeVersionPair(versions, 0, "v3");
    expect(pair).toEqual({
      earlierLabel: "v1.0 · Oct 2, 2026",
      laterLabel: "v1.1 · Nov 4, 2026",
      reportedLabel: "v1.1 · Nov 4, 2026",
      currentLabel: "Nov 18, 2026",
      earlierIsReported: false,
      laterIsReported: true,
      earlierIsCurrent: false,
      laterIsCurrent: false,
      canPrevious: false,
      canNext: true,
      canCompareCurrent: true,
    });
    expect(pair?.earlierLabel).not.toMatch(/Version \d+/);
    expect(pair?.currentLabel).not.toMatch(/Version \d+/);
    expect(formatMaintenanceVersionLabel(versions[2])).toBe("Nov 18, 2026");
  });

  it("stops offering the current shortcut once the current pair is shown", () => {
    expect(describeVersionPair(versions, 1, "v3")).toMatchObject({ canPrevious: true, canNext: false, canCompareCurrent: false });
  });

  it("returns nothing for a pair outside the readable versions", () => {
    expect(describeVersionPair(versions, 2, "v3")).toBeNull();
    expect(describeVersionPair(versions, -1, "v3")).toBeNull();
  });

  it("leaves the reported tag empty when that version is not readable", () => {
    expect(describeVersionPair(versions, 0, "hidden")?.reportedLabel).toBeNull();
  });

  it("compares the reported version with the current one even when they are not adjacent", () => {
    const longer = [{ publishedVersionId: "v1", versionNo: 1, versionLabel: "v0.9", publishedAt: "2026-09-01T09:00:00Z", current: false }, ...versions];
    expect(describeVersionPair(longer, 0, "v2")).toMatchObject({ canCompareCurrent: true });
    expect(describeVersionPair(longer, 1, "v2", 3)).toMatchObject({
      earlierLabel: "v1.0 · Oct 2, 2026",
      laterLabel: "Nov 18, 2026",
      earlierIsReported: true,
      laterIsCurrent: true,
      canCompareCurrent: false,
      canPrevious: true,
      canNext: false,
    });
    expect(describeVersionPair(longer, 1, "v4")).toMatchObject({ canCompareCurrent: false });
  });
});
