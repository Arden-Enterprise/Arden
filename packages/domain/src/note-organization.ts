import { semanticDocumentText, type SemanticBlock, type SemanticDocument, type SemanticInline } from "./semantic-document.js";

export const NOTE_ORGANIZATION_LIMITS = { sources: 160, text: 12_000, sections: 24, heading: 80 } as const;
export const NOTE_ORGANIZATION_GUIDED_LIMIT = 24_000;
export const NOTE_ORGANIZATION_SOURCE_PATTERN = "^S[1-9][0-9]{0,2}$";

export type NoteOrganizationSource = { id: string; text: string };
export type NoteOrganizationSection = { heading: string | null; layout: "KEEP" | "BULLETS" | "NUMBERED"; sourceIds: string[] };
export type NoteOrganizationGoal = "TOPICS" | "STEPS" | "TEMPLATE";
export type NoteOrganizationRequest = { requestId: string; action: "ORGANIZE"; sources: NoteOrganizationSource[];
  goal?: NoteOrganizationGoal; title?: string; templateHeadings?: string[] };

type SourceSlice = { block: Extract<SemanticBlock, { type: "paragraph" }>; from: number; to: number }
  | { block: SemanticBlock; from?: never; to?: never };
export type PreparedNoteOrganization = { sources: NoteOrganizationSource[]; slices: ReadonlyMap<string, readonly SourceSlice[]> };

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function noteOrganizationWithinBudget(sources: readonly NoteOrganizationSource[], guided = false): boolean {
  return sources.length > 0 && sources.length <= NOTE_ORGANIZATION_LIMITS.sources
    && sources.some(source => source.text.trim())
    && sources.reduce((count, source) => count + source.text.length, 0)
      <= (guided ? NOTE_ORGANIZATION_GUIDED_LIMIT : NOTE_ORGANIZATION_LIMITS.text)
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
      || (section.layout !== "KEEP" && section.layout !== "BULLETS" && !(request.goal === "STEPS" && section.layout === "NUMBERED"))
      || (section.heading !== null && (typeof section.heading !== "string" || !section.heading.trim()
        || section.heading.length > NOTE_ORGANIZATION_LIMITS.heading || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(section.heading)))) return null;
    const sourceIds: string[] = [];
    if (request.goal === "TEMPLATE" && section.heading !== null && !request.templateHeadings?.includes(section.heading as string)) return null;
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

function paragraphSlices(block: SemanticBlock, segmenter: Intl.Segmenter, guided: boolean): SourceSlice[] {
  if (block.type !== "paragraph" || block.children.length) return [{ block }];
  const text = block.content.map(inlineText).join("");
  const sentences = Array.from(segmenter.segment(text));
  const boundaries = sentences.slice(1).filter(sentence => sentence.segment.trim()).map(sentence => sentence.index);
  if (guided) for (const marker of text.matchAll(/(?:[;•][ \t]+|\n+)(?=\S)/gu)) {
    boundaries.push(marker.index + marker[0].length);
  }
  const cuts = [...new Set([0, ...boundaries, text.length])].sort((a, b) => a - b);
  if (cuts.length < 3) return [{ block }];
  let start = 0;
  for (const inline of block.content) {
    const end = start + inlineText(inline).length;
    const indivisible = inline.type === "link" || inline.styles.code;
    if (indivisible && boundaries.some(boundary => boundary > start && boundary < end)) return [{ block }];
    start = end;
  }
  return cuts.slice(0, -1).map((from, index) => ({ block, from, to: cuts[index + 1]! }));
}

export function prepareNoteOrganization(document: SemanticDocument, guided = false): PreparedNoteOrganization | null {
  const segmenter = new Intl.Segmenter("vi", { granularity: "sentence" });
  const slices = new Map<string, readonly SourceSlice[]>();
  const candidates = document.blocks.flatMap(block => paragraphSlices(block, segmenter, guided));
  const groupSize = guided ? Math.max(1, Math.ceil(candidates.length / NOTE_ORGANIZATION_LIMITS.sources)) : 1;
  const sources: NoteOrganizationSource[] = [];
  for (let index = 0; index < candidates.length; index += groupSize) {
    const group = candidates.slice(index, index + groupSize);
    const id = `S${sources.length + 1}`;
    slices.set(id, group);
    const text = group.map(slice => slice.from === undefined
      ? semanticDocumentText({ schemaVersion: 1, blocks: [slice.block] })
      : slice.block.content.map(inlineText).join("").slice(slice.from, slice.to)).join("\n");
    sources.push({ id, text });
  }
  return noteOrganizationWithinBudget(sources, guided) ? { sources, slices } : null;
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
    for (const slice of section.sourceIds.flatMap(id => prepared.slices.get(id)!)) {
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
        blocks.push(section.layout === "NUMBERED" && block.type === "bulletListItem" && !block.children.length
          ? { ...block, type: "numberedListItem" } : block);
        continue;
      }
      const content = from === undefined ? block.content : sliceParagraph(block.content, from, to);
      const type = section.layout === "NUMBERED" ? "numberedListItem" : section.layout === "BULLETS" ? "bulletListItem" : "paragraph";
      blocks.push({ ...block, id: from ? newId() : block.id, type, content });
    }
  }
  return { schemaVersion: 1, blocks };
}
