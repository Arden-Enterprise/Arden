import type { Mark, Node } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { NOTE_REWRITE_LIMITS, noteRewriteWithinBudget, noteTemplateContent, noteWritingTitle, parseSemanticDocument,
  type NoteRewriteChange, type NoteRewriteSegment } from "@arden/domain";

type NoteRewriteRange = { from: number; to: number; marks: readonly Mark[] };
export type NoteRewriteTarget = {
  body: string;
  scope: "SELECTION" | "PAGE";
  title?: string;
  context?: string;
  segments: NoteRewriteSegment[];
  ranges: Map<string, NoteRewriteRange>;
};

function segmentEnd(text: string, start: number): number {
  const limit = start + NOTE_REWRITE_LIMITS.segment;
  if (limit >= text.length) return text.length;
  const space = text.lastIndexOf(" ", limit);
  if (space > start + NOTE_REWRITE_LIMITS.segment / 2) return space;
  return /[\uD800-\uDBFF]/u.test(text[limit - 1]!) ? limit - 1 : limit;
}

export function captureNoteRewrite(doc: Node, from: number, to: number, body: string, name?: string): NoteRewriteTarget | null {
  const parsed = parseSemanticDocument(body);
  if (!parsed.ok) return null;
  const { untouched } = noteTemplateContent(parsed.document);
  const scope = from === to ? "PAGE" : "SELECTION";
  const title = noteWritingTitle(name);
  let context: string | undefined;
  if (scope === "SELECTION") doc.nodesBetween(0, from, node => {
    if (node.type.name === "heading") context = node.textContent.slice(0, NOTE_REWRITE_LIMITS.context);
  });
  const ranges = new Map<string, NoteRewriteRange>();
  const segments: NoteRewriteSegment[] = [];
  const startOfRange = scope === "PAGE" ? 0 : from;
  const endOfRange = scope === "PAGE" ? doc.content.size : to;
  doc.nodesBetween(startOfRange, endOfRange, (node, position) => {
    if (!node.isText) return;
    const start = Math.max(startOfRange, position);
    const text = node.text!.slice(start - position, Math.min(endOfRange, position + node.nodeSize) - position);
    const resolved = doc.resolve(start);
    for (let depth = resolved.depth; depth > 0; depth--) {
      const parent = resolved.node(depth);
      if (parent.type.name === "codeBlock") return;
      if (parent.type.name === "blockContainer") {
        if (untouched.has(parent.attrs.id)) return;
        break;
      }
    }
    const editable = !node.marks.some(mark => mark.type.name === "link" || mark.type.name === "code");
    for (const match of text.matchAll(/[^\r\n\u2028\u2029]+/gu)) {
      const line = match[0];
      for (let offset = 0; offset < line.length;) {
        const end = segmentEnd(line, offset);
        const raw = line.slice(offset, end);
        const trimmed = raw.trim();
        if (trimmed) {
          const id = `R${segments.length + 1}`;
          segments.push({ id, text: trimmed, editable });
          const left = start + match.index + offset + raw.indexOf(trimmed);
          if (editable) ranges.set(id, { from: left, to: left + trimmed.length, marks: node.marks });
        }
        offset = end;
      }
    }
  });
  return noteRewriteWithinBudget(segments) ? { body, scope, title, context, segments, ranges } : null;
}

export function applyNoteRewrite(transaction: Transaction, target: NoteRewriteTarget, changes: readonly NoteRewriteChange[]) {
  const ordered = changes.map(change => ({ range: target.ranges.get(change.id)!, text: change.text.trim() }))
    .sort((a, b) => b.range.from - a.range.from);
  for (const { range, text } of ordered) {
    transaction.replaceWith(range.from, range.to, transaction.doc.type.schema.text(text, range.marks));
  }
  return transaction;
}
