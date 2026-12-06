import type { Mark, Node } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";

type Passage = {
  from: number;
  to: number;
  marks: readonly Mark[];
  before: string;
  text: string;
  after: string;
  locked: boolean;
  separator: string;
};

export type ImproveWritingSelection = { input: string; passages: Passage[] };

const markerPattern = /`ARDEN_(?:EDIT_\d+|KEEP_\d+|END)`/g;
const endMarker = "`ARDEN_END`";
const markerFor = (passage: Passage, index: number) => "`ARDEN_" + (passage.locked ? "KEEP_" : "EDIT_") + (index + 1) + "`";

/** Use formatting boundaries as edit boundaries so the document's structure never comes from the model. */
export function captureImproveSelection(doc: Node, from: number, to: number): ImproveWritingSelection | null {
  const passages: Passage[] = [];
  doc.nodesBetween(from, to, (node, position) => {
    if (!node.isText) return;
    const start = Math.max(from, position);
    const end = Math.min(to, position + node.nodeSize);
    const original = node.text!.slice(start - position, end - position);
    const text = original.trim();
    if (!text) return;
    const before = original.match(/^\s*/u)![0];
    const after = original.match(/\s*$/u)![0];
    const previous = passages.at(-1);
    passages.push({ from: start, to: end, marks: node.marks, before, text, after,
      locked: node.marks.some(mark => mark.type.name === "link" || mark.type.name === "code"),
      separator: !previous ? "" : doc.resolve(previous.from).parent === doc.resolve(start).parent
        ? doc.textBetween(previous.to, start, "\n", "\n") : "\n" });
  });
  if (!passages.some(passage => !passage.locked) || passages.some(passage => [...passage.text.matchAll(markerPattern)].length)) return null;
  const input = [...passages.map((passage, index) => markerFor(passage, index) + "\n" + passage.text), endMarker].join("\n");
  return input.length <= 12_000 ? { input, passages } : null;
}

export function parseImproveSelection(result: string, selection: ImproveWritingSelection): string[] | null {
  const markers = [...result.matchAll(markerPattern)];
  const ending = markers.at(-1);
  if (markers.length !== selection.passages.length + 1 || !ending || ending[0] !== endMarker
    || result.slice(0, markers[0]!.index).trim() || result.slice(ending.index + endMarker.length).trim()) return null;
  const replacements: string[] = [];
  for (const [index, passage] of selection.passages.entries()) {
    const marker = markers[index]!;
    if (marker[0] !== markerFor(passage, index)) return null;
    const text = result.slice(marker.index + marker[0].length, markers[index + 1]!.index).trim();
    if (!text || (passage.locked ? text !== passage.text : /[\r\n\u2028\u2029]/u.test(text))) return null;
    replacements.push(text);
  }
  return replacements;
}

export function previewImprovedSelection(selection: ImproveWritingSelection, replacements: readonly string[]): string {
  return selection.passages.map(({ before, after, separator }, index) => separator + before + replacements[index] + after).join("");
}

export function applyImprovedSelection(transaction: Transaction, selection: ImproveWritingSelection, replacements: readonly string[]) {
  for (let index = selection.passages.length - 1; index >= 0; index--) {
    const { locked, text, from, to, before, after, marks } = selection.passages[index]!;
    if (locked || replacements[index] === text) continue;
    transaction.replaceWith(from, to, transaction.doc.type.schema.text(before + replacements[index] + after, marks));
  }
  return transaction;
}
