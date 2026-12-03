import { semanticDocumentText, type SemanticBlock, type SemanticDocument, type SemanticInline } from "./semantic-document.js";

export const NOTE_ORGANIZATION_LIMITS = { sources: 160, text: 12_000, sections: 24, heading: 80 } as const;
export const NOTE_ORGANIZATION_SOURCE_PATTERN = "^S[1-9][0-9]{0,2}$";

export type NoteOrganizationSource = { id: string; text: string };
export type NoteOrganizationSection = { heading: string | null; layout: "KEEP" | "BULLETS"; sourceIds: string[] };
export type NoteOrganizationRequest = { requestId: string; action: "ORGANIZE"; sources: NoteOrganizationSource[] };

type SourceSlice = { block: Extract<SemanticBlock, { type: "paragraph" }>; from: number; to: number }
  | { block: SemanticBlock; from?: never; to?: never };
type PreparedNoteOrganization = { sources: NoteOrganizationSource[]; slices: ReadonlyMap<string, SourceSlice> };

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function noteOrganizationWithinBudget(sources: readonly NoteOrganizationSource[]): boolean {
  return sources.length > 0 && sources.length <= NOTE_ORGANIZATION_LIMITS.sources
    && sources.some(source => source.text.trim())
    && sources.reduce((count, source) => count + source.text.length, 0) <= NOTE_ORGANIZATION_LIMITS.text
    && new Set(sources.map(source => source.id)).size === sources.length;
}

export function parseNoteOrganizationResult(value: unknown, request: NoteOrganizationRequest): NoteOrganizationSection[] | null {
  if (!record(value) || Object.keys(value).length !== 4 || value.contractVersion !== 1
    || value.requestId !== request.requestId || value.action !== "ORGANIZE" || !Array.isArray(value.sections)
    || value.sections.length > NOTE_ORGANIZATION_LIMITS.sections) return null;
  if (!value.sections.length) return [];
  const remaining = new Set(request.sources.map(source => source.id));
  const sections: NoteOrganizationSection[] = [];
  for (const section of value.sections) {
    if (!record(section) || Object.keys(section).length !== 3 || !Array.isArray(section.sourceIds)
      || !section.sourceIds.length || section.sourceIds.length > request.sources.length
      || (section.layout !== "KEEP" && section.layout !== "BULLETS")
      || (section.heading !== null && (typeof section.heading !== "string" || !section.heading.trim()
        || section.heading.length > NOTE_ORGANIZATION_LIMITS.heading || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(section.heading)))) return null;
    const sourceIds: string[] = [];
    for (const id of section.sourceIds) {
      if (typeof id !== "string" || !remaining.delete(id)) return null;
      sourceIds.push(id);
    }
    sections.push({ heading: section.heading?.trim() ?? null, layout: section.layout, sourceIds });
  }
  return remaining.size ? null : sections;
}

function inlineText(inline: SemanticInline): string {
  return inline.type === "text" ? inline.text : inline.content.map(part => part.text).join("");
}

function paragraphSlices(block: SemanticBlock, segmenter: Intl.Segmenter): SourceSlice[] {
  if (block.type !== "paragraph" || block.children.length) return [{ block }];
  const text = block.content.map(inlineText).join("");
  const sentences = Array.from(segmenter.segment(text));
  if (sentences.length < 2 || sentences.some(sentence => !sentence.segment.trim())) return [{ block }];
  const boundaries = sentences.slice(1).map(sentence => sentence.index);
  let start = 0;
  for (const inline of block.content) {
    const end = start + inlineText(inline).length;
    const indivisible = inline.type === "link" || inline.styles.code;
    if (indivisible && boundaries.some(boundary => boundary > start && boundary < end)) return [{ block }];
    start = end;
  }
  return sentences.map(({ index, segment }) => ({ block, from: index, to: index + segment.length }));
}

export function prepareNoteOrganization(document: SemanticDocument): PreparedNoteOrganization | null {
  const segmenter = new Intl.Segmenter("vi", { granularity: "sentence" });
  const slices = new Map<string, SourceSlice>();
  const sources = document.blocks.flatMap(block => paragraphSlices(block, segmenter)).map((slice, index) => {
    const id = `S${index + 1}`;
    slices.set(id, slice);
    const text = slice.from === undefined
      ? semanticDocumentText({ schemaVersion: 1, blocks: [slice.block] })
      : slice.block.content.map(inlineText).join("").slice(slice.from, slice.to);
    return { id, text };
  });
  return noteOrganizationWithinBudget(sources) ? { sources, slices } : null;
}

function sliceParagraph(content: SemanticInline[], from: number, to: number): SemanticInline[] {
  let cursor = 0;
  return content.flatMap((item): SemanticInline[] => {
    const start = cursor;
    cursor += inlineText(item).length;
    if (cursor <= from || start >= to) return [];
    return [item.type === "link" ? item : {
      ...item, text: item.text.slice(Math.max(from - start, 0), Math.min(to - start, item.text.length)),
    }];
  });
}

export function buildOrganizedNote(prepared: PreparedNoteOrganization, sections: NoteOrganizationSection[],
  newId: () => string): SemanticDocument {
  const blocks: SemanticBlock[] = [];
  for (const section of sections) {
    if (section.heading) blocks.push({ id: newId(), type: "heading", props: { level: 2 },
      content: [{ type: "text", text: section.heading, styles: {} }], children: [] });
    const runs: SourceSlice[] = [];
    for (const id of section.sourceIds) {
      const slice = prepared.slices.get(id)!;
      const previous = runs.at(-1);
      if (section.layout === "KEEP" && previous?.block === slice.block && previous.from !== undefined
        && slice.to !== undefined && previous.to === slice.from) {
        runs[runs.length - 1] = { block: previous.block, from: previous.from, to: slice.to };
      } else {
        runs.push(slice);
      }
    }
    for (const { block, from, to } of runs) {
      if (block.type !== "paragraph" || block.children.length) {
        blocks.push(block);
        continue;
      }
      const content = from === undefined ? block.content : sliceParagraph(block.content, from, to);
      blocks.push({ ...block, id: from ? newId() : block.id,
        type: section.layout === "BULLETS" ? "bulletListItem" : "paragraph", content });
    }
  }
  return { schemaVersion: 1, blocks };
}
