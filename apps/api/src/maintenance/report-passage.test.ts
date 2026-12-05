import { describe, expect, it } from "vitest";
import { matchesReportPassage } from "./report-passage.js";

describe("matchesReportPassage", () => {
  it("preserves word boundaries for space-delimited scripts", () => {
    expect(matchesReportPassage("Restart the catalog service now.", "catalog")).toBe(true);
    expect(matchesReportPassage("Restart the catalog service now.", "cat")).toBe(false);
    expect(matchesReportPassage("Open the retired portal URL.", "open the retird portal")).toBe(true);
  });

  it("matches copied passages inside scripts without word spaces", () => {
    expect(matchesReportPassage("システム管理者パスワード変更手順を確認してください。", "パスワード変更")).toBe(true);
    expect(matchesReportPassage("社内VPN設定手順を更新する", "VPN設定")).toBe(true);
    expect(matchesReportPassage("คู่มือการรีเซ็ตรหัสผ่านพนักงาน", "รีเซ็ตรหัสผ่าน")).toBe(true);
    expect(matchesReportPassage("システム管理者パスワード変更手順を確認してください。", "存在しない語句")).toBe(false);
  });

  it("bounds edit-distance work when one seed chunk matches in a 200k-character document", () => {
    const seed = "open the retired service portal guidance";
    const document = `${"alpha beta gamma delta ".repeat(8_500)}${seed} ${"epsilon zeta eta ".repeat(200)}`;
    const nonMatchingPassage = `${seed} ${"qxzw ".repeat(90)}`.trim();
    const started = performance.now();
    expect(matchesReportPassage(document, nonMatchingPassage)).toBe(false);
    expect(performance.now() - started).toBeLessThan(100);
  });

  it("matches a typo-tolerant passage near the end of a large document", () => {
    const target = "verify the backup restore checksum before applying migration";
    const typo = "verify the backup restre checksum before aplying migration";
    const document = `${"routine handbook text ".repeat(7_000)}${target}.`;
    expect(matchesReportPassage(document, typo)).toBe(true);
  });

  it("reaches a valid match after more than 64 repeated seed occurrences in the prefix", () => {
    const source = `${"abcd zzzz efgi ".repeat(64)}abcd efgh`;
    expect(matchesReportPassage(source, "abcd efgi")).toBe(true);
  });

  it("uses banded verification so near-miss decoys do not exhaust the budget before a valid match", () => {
    const excerpt = "abcdefghijklm".split("").map((ch) => ch.repeat(38)).join("");
    const decoy = `${"z".repeat(13)}${excerpt.slice(13)}`;
    const valid = `z${excerpt.slice(1)}`;
    const source = `${`${decoy} `.repeat(8)}${valid}`;
    const started = performance.now();
    expect(matchesReportPassage(source, excerpt)).toBe(true);
    expect(performance.now() - started).toBeLessThan(100);
  });

  it("handles leading and trailing character differences at word boundaries", () => {
    expect(matchesReportPassage("xabcd efgh", "abcd efgh")).toBe(true);
    expect(matchesReportPassage("abcd efghx", "abcd efgh")).toBe(true);
  });

  it("keeps verification fast on adversarial repeated seeds without a match", () => {
    const source = "abcd zzzz ".repeat(18_000);
    const started = performance.now();
    expect(matchesReportPassage(source, "abcd efgi")).toBe(false);
    expect(performance.now() - started).toBeLessThan(150);
  });
});
