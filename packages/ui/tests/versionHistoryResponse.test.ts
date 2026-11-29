import { expect, it } from "vitest";
import { parsePublishedVersions, parseReviewChanges } from "../src/knowledge/versionHistoryResponse";
const publication = { publishedVersionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", label: null, publishedAt: "2026-11-29T00:00:00Z" };
it("validates history items before a reader can render them", () => {
 expect(parsePublishedVersions({ items: [{ ...publication, current: true }] }).items).toHaveLength(1);
 for (const value of [{}, { items: {} }, {items: [null]}, {items: [{...publication, current: "yes"}]}]) expect(() => parsePublishedVersions(value)).toThrow();
});
it("validates changes states, rows and bounded originals", () => {
 expect(parseReviewChanges({status: "FIRST_PUBLICATION"})).toEqual({status: "FIRST_PUBLICATION"});
 expect(parseReviewChanges({status: "AVAILABLE", base: publication, rows: [{kind: "added", text: "New"}]}).status).toBe("AVAILABLE");
 for (const value of [{}, {status: "UNKNOWN"}, {status: "AVAILABLE", base: publication, rows: {}},
  {status: "AVAILABLE", base: publication, rows: [{kind: "added", text: null}]},
  {status: "AVAILABLE", base: publication, rows: [{kind: ["added"], text: "x"}]},
  {status: "UNAVAILABLE", reason: "NO_TEXT", base: publication, proposed: {}},
  {status: "AVAILABLE", base: publication, rows: [], proposed: {mimeType: "application/pdf", body: "", pdfBase64: "!"}}]) expect(() => parseReviewChanges(value)).toThrow();
});
