import { describe, expect, it } from "vitest";
import { compareLines, reconcileLinePadding } from "./line-comparison.js";

const v3 = "Restart the service.\nKeep the old note.\nLeave the rest.";
const v4 = "Restart the service after saving.\nKeep the old note.\nLeave the rest.";
const v5 = "Restart the service.\nKeep the old note.\nLeave the rest.";

describe("version comparison", () => {
  it("labels the v4 correction and the v5 recurrence", () => {
    const correction = compareLines(v3, v4);
    expect(correction).toContainEqual({ kind: "removed", text: "Restart the service." });
    expect(correction).toContainEqual({ kind: "added", text: "Restart the service after saving." });
    const recurrence = compareLines(v4, v5);
    expect(recurrence).toContainEqual({ kind: "removed", text: "Restart the service after saving." });
    expect(recurrence).toContainEqual({ kind: "added", text: "Restart the service." });
  });

  it("keeps an identical pair as context and an empty pair without added or removed lines", () => {
    const same = "Restart the service.\nKeep the old note.\nLeave the rest.";
    const identical = compareLines(same, same.replace(/\n/g, "\r\n"));
    expect(identical!.some((row) => row.kind === "added" || row.kind === "removed")).toBe(false);
    expect(identical).toContainEqual({ kind: "collapsed", text: "Unchanged context", hidden: ["Keep the old note."] });
    expect(compareLines("", "")).toEqual([]);
    expect(compareLines("", "A new step.")).toEqual([{ kind: "added", text: "A new step." }]);
  });

  it("collapses a long unchanged stretch and keeps line endings equivalent", () => {
    const before = ["one", "two", "three", "four", "five"].join("\n");
    const after = ["one", "two", "three", "four", "changed"].join("\r\n");
    expect(compareLines(before, after)).toEqual([
      { kind: "context", text: "one" },
      { kind: "collapsed", text: "Unchanged context", hidden: ["two", "three"] },
      { kind: "context", text: "four" },
      { kind: "removed", text: "five" },
      { kind: "added", text: "changed" },
    ]);
  });

  it("falls back instead of allocating an unbounded comparison", () => {
    const many = (prefix: string) => Array.from({ length: 2_100 }, (_, index) => `${prefix} ${index}`).join("\n");
    expect(compareLines(many("a"), many("b"))).toBeNull();
    const edited = many("a").replace("a 1000\n", "changed\n");
    expect(compareLines(many("a"), edited)?.filter((row) => row.kind === "added" || row.kind === "removed")).toEqual([
      { kind: "removed", text: "a 1000" },
      { kind: "added", text: "changed" },
    ]);
  });

  it("ignores PDF line-end padding and retains changes to wording, punctuation and internal spacing", () => {
    const before = "Page 1\nOrganization heading \nAccount number: 20 000 \nRequired. \nExisting wording. \nSummary";
    const after = "Page 1\nOrganization heading\nAccount number: 20000\nRequired!\nExisting wording changed.\nSummary";
    const expected = [
      { kind: "context", text: "Page 1" },
      { kind: "context", text: "Organization heading" },
      { kind: "removed", text: "Account number: 20 000" },
      { kind: "removed", text: "Required." },
      { kind: "removed", text: "Existing wording." },
      { kind: "added", text: "Account number: 20000" },
      { kind: "added", text: "Required!" },
      { kind: "added", text: "Existing wording changed." },
      { kind: "context", text: "Summary" },
    ];
    expect(compareLines(before, after, { ignoreTrailingPadding: true })).toEqual(expected);
    expect(reconcileLinePadding(compareLines(before, after)!)).toEqual(expected);
  });

  it("retains hidden context and a real addition when reconciling a legacy PDF comparison", () => {
    const before = "Page 1\nSchedule heading \nSection 1\nSection 2\nSection 3\nEarlier footnote. ";
    const after = "Page 1\nSchedule heading\nSection 1\nSection 2\nSection 3\nEarlier footnote.\nA real addition. ";
    expect(reconcileLinePadding(compareLines(before, after)!)).toEqual([
      { kind: "context", text: "Page 1" },
      { kind: "collapsed", text: "Unchanged context", hidden: ["Schedule heading", "Section 1", "Section 2", "Section 3"] },
      { kind: "context", text: "Earlier footnote." },
      { kind: "added", text: "A real addition." },
    ]);
  });

  it("strips PDF trailing padding in linear time on long whitespace runs", () => {
    const line = `${" ".repeat(100_000)}a`;
    const started = performance.now();
    const rows = compareLines(`${line} \t\u00a0`, line, { ignoreTrailingPadding: true });
    expect(performance.now() - started).toBeLessThan(250);
    expect(rows).toEqual([{ kind: "context", text: line }]);
  });
});
