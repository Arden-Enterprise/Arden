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
});
