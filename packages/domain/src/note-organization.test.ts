import { expect, it } from "vitest";
import { buildOrganizedNote, parseNoteOrganizationResult, prepareNoteOrganization } from "./note-organization.js";
import { semanticDocumentText, type SemanticDocument } from "./semantic-document.js";

const original: SemanticDocument = { schemaVersion: 1, blocks: [{
  id: "note", type: "paragraph", props: {}, children: [],
  content: [
    { type: "text", text: "Đào tạo lúc 14:30 thứ Năm. ", styles: { bold: true } },
    { type: "text", text: "Đăng ký trước 12:00 thứ Tư qua ", styles: {} },
    { type: "link", href: "https://example.test/training", content: [{ type: "text", text: "cổng đào tạo", styles: {} }] },
    { type: "text", text: ". Nộp bài trong hai ngày làm việc.", styles: {} },
  ],
}] };

it("splits three Vietnamese sentences without editing text or losing formatting and the link", () => {
  const prepared = prepareNoteOrganization(original)!;
  expect(prepared.sources).toHaveLength(3);
  expect(prepared.sources.map(source => source.text).join("")).toBe(semanticDocumentText(original));
  let counter = 0;
  const result = buildOrganizedNote(prepared, [
    { heading: "Lịch học", layout: "KEEP", sourceIds: ["S1"] },
    { heading: "Đăng ký", layout: "KEEP", sourceIds: ["S2"] },
    { heading: "Nộp bài", layout: "BULLETS", sourceIds: ["S3"] },
  ], () => `new-${++counter}`);
  expect(result.blocks.map(block => block.type)).toEqual(["heading", "paragraph", "heading", "paragraph", "heading", "bulletListItem"]);
  expect(result.blocks[1]).toMatchObject({ id: "note", content: [{ styles: { bold: true } }] });
  expect(result.blocks[3]?.content).toContainEqual(original.blocks[0]!.content[2]);
  const rebuilt = result.blocks.flatMap(block =>
    block.type === "paragraph" || block.type === "bulletListItem" ? block.content : []);
  expect(rebuilt.map(part => part.type === "text" ? part.text : part.content.map(text => text.text).join("")).join(""))
    .toBe(semanticDocumentText(original));
});

it("keeps link and code spans intact across a sentence boundary", () => {
  const text = { type: "text" as const, text: "First. Second.", styles: {} };
  for (const inline of [
    { type: "link" as const, href: "https://example.test", content: [text] },
    { ...text, styles: { code: true as const } },
  ]) {
    const document: SemanticDocument = { schemaVersion: 1, blocks: [{
      id: "link", type: "paragraph", props: {}, children: [], content: [inline],
    }] };
    const prepared = prepareNoteOrganization(document)!;
    expect(prepared.sources).toHaveLength(1);
    expect(buildOrganizedNote(prepared, [{ heading: null, layout: "KEEP", sourceIds: ["S1"] }], () => "new"))
      .toEqual(document);
  }
});

it("rejects duplicate, unknown and missing IDs, and preserves unchanged content", () => {
  const prepared = prepareNoteOrganization(original)!;
  const request = { requestId: "request", action: "ORGANIZE" as const, sources: prepared.sources };
  const response = { contractVersion: 1, requestId: request.requestId, action: "ORGANIZE" };
  for (const sourceIds of [["S1", "S2", "S2"], ["S1", "S2", "S4"], ["S1", "S2"]]) {
    expect(parseNoteOrganizationResult({ ...response, sections: [{ heading: null, layout: "KEEP", sourceIds }] }, request)).toBeNull();
  }
  expect(parseNoteOrganizationResult({ ...response, sections: [] }, request)).toEqual([]);
  expect(buildOrganizedNote(prepared, [{ heading: null, layout: "KEEP", sourceIds: ["S1", "S2", "S3"] }], () => "new"))
    .toEqual(original);
});
