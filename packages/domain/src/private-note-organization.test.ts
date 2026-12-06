import { expect, it } from "vitest";
import { createKnowledgeNoteBody, knowledgeNoteTemplates } from "./knowledge-note-templates.js";
import { applyPrivateNoteOrganization, hasNoteOrganizationContent, preparePrivateNoteOrganization } from "./private-note-organization.js";
import { parseSemanticDocument, plainTextToSemanticDocument, semanticDocumentText, serializeSemanticDocument } from "./semantic-document.js";

it("excludes starter text and maps entered text to the chosen template while preserving the placeholders", () => {
  const draft = createKnowledgeNoteBody("incident-review");
  expect(hasNoteOrganizationContent(draft)).toBe(false);
  const result = parseSemanticDocument(draft);
  if (!result.ok) throw new Error("invalid fixture");
  const entered = "Two members received an expired link";
  result.document.blocks.push(...plainTextToSemanticDocument(entered, () => "entered").blocks);
  expect(hasNoteOrganizationContent(serializeSemanticDocument(result.document))).toBe(true);
  const note = preparePrivateNoteOrganization(result.document)!;
  expect(note.prepared.sources).toEqual([{ id: "S1", text: entered }]);
  const plan = [{ heading: "Impact", layout: "KEEP" as const, sourceIds: ["S1"] }];
  const arranged = applyPrivateNoteOrganization(note, plan, "TEMPLATE", "incident-review", () => "new");
  expect(arranged.blocks.filter(block => block.id !== "entered")).toEqual(result.document.blocks.slice(0, -1));
  expect(semanticDocumentText(arranged)).toContain(entered);
  expect(semanticDocumentText(arranged).indexOf(entered)).toBeLessThan(semanticDocumentText(arranged).indexOf("Timeline"));
  expect(knowledgeNoteTemplates["incident-review"].sections).toHaveLength(4);
});

it("packs long notes with more than 160 passages and retains every original fragment", () => {
  const original = plainTextToSemanticDocument(Array.from({ length: 187 }, (_, i) => `Step ${i}: review the queue`).join("\n"),
    index => `step-${index}`);
  const note = preparePrivateNoteOrganization(original)!;
  expect(note.prepared.sources.length).toBeLessThan(160);
  const plan = [{ heading: null, layout: "NUMBERED" as const, sourceIds: note.prepared.sources.map(source => source.id) }];
  const arranged = applyPrivateNoteOrganization(note, plan, "STEPS", "runbook", () => "new");
  expect(arranged.blocks.every(block => block.type === "numberedListItem")).toBe(true);
  expect(semanticDocumentText(arranged)).toBe(semanticDocumentText(original));
});
