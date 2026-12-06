import { Schema } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { expect, it } from "vitest";
import { applyImprovedSelection, captureImproveSelection, parseImproveSelection, previewImprovedSelection } from "../src/knowledge/improveWritingSelection";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*" },
    heading: { group: "block", content: "inline*" },
    text: { group: "inline" },
  },
  marks: { bold: {}, italic: {}, code: {}, link: { attrs: { href: {} } } },
});

const bold = schema.marks.bold!.create();
const italic = schema.marks.italic!.create();
const link = schema.marks.link!.create({ href: "https://example.test" });
const code = schema.marks.code!.create();
const source = schema.node("doc", null, [
  schema.node("heading", null, schema.text("Keep: Unclear words", [bold])),
  schema.node("paragraph", null, [
    schema.text("Read "), schema.text("the guide", [link]), schema.text(" and run "), schema.text("arden check", [code]),
    schema.text(" to quickly validate it.", [italic]),
  ]),
  schema.node("paragraph", null, schema.text("Outside the selection.")),
]);

it("improves a partial multi-block selection while preserving marks, code, links and unselected text", () => {
  const secondBlockEnd = source.child(0).nodeSize + source.child(1).nodeSize;
  const captured = captureImproveSelection(source, 7, secondBlockEnd - 1)!;
  expect(captured.passages).toHaveLength(6);
  const result = captured.input
    .replace("Unclear words", "Clear wording")
    .replace("to quickly validate it.", "to verify the result.");
  const replacements = parseImproveSelection(result, captured)!;
  expect(previewImprovedSelection(captured, replacements)).toBe("Clear wording\nRead the guide and run arden check to verify the result.");
  const updated = applyImprovedSelection(EditorState.create({ doc: source }).tr, captured, replacements).doc;
  expect(updated.child(0).type.name).toBe("heading");
  expect(updated.child(0).textContent).toBe("Keep: Clear wording");
  expect(updated.child(0).firstChild!.marks).toEqual([bold]);
  expect(updated.child(1).child(1).marks).toEqual([link]);
  expect(updated.child(1).child(3).marks).toEqual([code]);
  expect(updated.child(1).lastChild!.marks).toEqual([italic]);
  expect(updated.child(2).eq(source.child(2))).toBe(true);
});

it("rejects changes to locked text, markers, and fragment boundaries", () => {
  const captured = captureImproveSelection(source, 1, source.content.size - 1)!;
  expect(parseImproveSelection(captured.input.replace("arden check", "different command"), captured)).toBeNull();
  expect(parseImproveSelection(captured.input.replace("ARDEN_EDIT_1", "ARDEN_EDIT_2"), captured)).toBeNull();
  expect(parseImproveSelection(captured.input.replace("Unclear words", "Extra\nline"), captured)).toBeNull();
});
