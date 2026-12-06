import { createKnowledgeNoteBody, knowledgeNoteTemplates, noteTemplateContent, type KnowledgeNoteTemplateId } from "./knowledge-note-templates.js";
import { buildOrganizedNote, prepareNoteOrganization, type NoteOrganizationGoal, type NoteOrganizationSection } from "./note-organization.js";
import { parseSemanticDocument, semanticDocumentHasText, semanticDocumentText, type SemanticBlock,
  type SemanticDocument } from "./semantic-document.js";

export function noteOrganizationContent(document: SemanticDocument) {
  const { template, untouched } = noteTemplateContent(document);
  const blocks = document.blocks.filter(block => !untouched.has(block.id));
  return { template, untouched, working: { ...document, blocks } };
}

export function hasNoteOrganizationContent(body: string): boolean {
  const parsed = parseSemanticDocument(body);
  return parsed.ok && semanticDocumentHasText(noteOrganizationContent(parsed.document).working);
}

export function preparePrivateNoteOrganization(document: SemanticDocument, selected?: ReadonlySet<string>) {
  const { template, untouched, working } = noteOrganizationContent(document);
  if (selected?.size) working.blocks = working.blocks.filter(block => selected.has(block.id));
  const prepared = prepareNoteOrganization(working, true);
  return prepared ? { prepared, document, template, untouched, selected: working.blocks } : null;
}

type PreparedPrivateNote = NonNullable<ReturnType<typeof preparePrivateNoteOrganization>>;
const headingText = (block: SemanticBlock) => semanticDocumentText({ schemaVersion: 1, blocks: [{ ...block, children: [] }] });
const isSection = (block: SemanticBlock) => block.type === "heading" && block.props.level === 2;

function replaceScope(original: SemanticBlock[], originals: readonly SemanticBlock[], replacement: SemanticBlock[]) {
  const ids = new Set(originals.map(block => block.id));
  const first = original.findIndex(block => ids.has(block.id));
  return [...original.slice(0, first), ...replacement, ...original.slice(first).filter(block => !ids.has(block.id))];
}

/** Existing template headings are the fixed sections for general organization goals. */
function organizeInsideTemplate(note: PreparedPrivateNote, plan: NoteOrganizationSection[], newId: () => string) {
  const blocks: SemanticBlock[] = [];
  const selected = new Set(note.selected.map(block => block.id));
  let pending: SemanticBlock[] = [];
  const flush = () => {
    const ids = new Set(pending.filter(block => selected.has(block.id)).map(block => block.id));
    const localSlices = new Map(note.prepared.slices);
    for (const [key, slices] of localSlices) {
      const matching = slices.filter(slice => ids.has(slice.block.id));
      if (matching.length) localSlices.set(key, matching);
      else localSlices.delete(key);
    }
    if (!localSlices.size) { blocks.push(...pending); pending = []; return; }
    const local = plan.flatMap(section => {
      const sourceIds = section.sourceIds.filter(id => localSlices.has(id));
      return sourceIds.length ? [{ ...section, sourceIds }] : [];
    });
    const localBlocks = buildOrganizedNote({ ...note.prepared, slices: localSlices }, local, newId).blocks.map(block =>
      block.type === "heading" && !ids.has(block.id) ? { ...block, props: { level: 3 as const } } : block);
    blocks.push(...replaceScope(pending, pending.filter(block => ids.has(block.id)), localBlocks));
    pending = [];
  };
  for (const block of note.document.blocks) {
    if (note.untouched.has(block.id) && isSection(block)) flush();
    pending.push(block);
  }
  flush();
  return blocks;
}

function organizeIntoTemplate(note: PreparedPrivateNote, plan: NoteOrganizationSection[], template: KnowledgeNoteTemplateId,
  newId: () => string): SemanticBlock[] {
  const starter = parseSemanticDocument(createKnowledgeNoteBody(template));
  if (!starter.ok) throw new Error("Invalid note template");
  const destination: string[] = knowledgeNoteTemplates[template].sections.map(([heading]) => heading);
  const selected = new Set(note.selected.map(block => block.id));
  const retained = note.document.blocks.filter(block => !selected.has(block.id));
  const templateBlocks = note.template === template ? retained : starter.document.blocks.filter(isSection);
  const slots = new Map<string, SemanticBlock[]>();
  const unmarked: SemanticBlock[] = [];
  let slot: SemanticBlock[] | undefined;
  for (const block of templateBlocks) {
    const heading = isSection(block) ? headingText(block) : "";
    if (destination.includes(heading) && !slots.has(heading)) {
      slot = [block];
      slots.set(heading, slot);
    } else if (slot) slot.push(block);
    else unmarked.push(block);
  }
  if (note.template !== template) unmarked.push(...retained);
  const content = (heading: string | null) => buildOrganizedNote(note.prepared, plan.filter(section => section.heading === heading)
    .map(section => ({ ...section, heading: null, layout: "KEEP" })), newId).blocks;
  const arranged = destination.flatMap(heading => [
    ...(slots.get(heading) ?? [{ id: newId(), type: "heading" as const, props: { level: 2 as const },
      content: [{ type: "text" as const, text: heading, styles: {} }], children: [] }]),
    ...content(heading),
  ]);
  const unmatched = content(null);
  if (unmatched.length) arranged.push({ id: newId(), type: "heading", props: { level: 2 },
    content: [{ type: "text", text: "Unassigned content", styles: {} }], children: [] }, ...unmatched);
  return [...unmarked, ...arranged];
}

export function applyPrivateNoteOrganization(note: PreparedPrivateNote, plan: NoteOrganizationSection[],
  goal: NoteOrganizationGoal, template: KnowledgeNoteTemplateId, newId: () => string): SemanticDocument {
  if (!plan.length) return note.document;
  const blocks = goal === "TEMPLATE" ? organizeIntoTemplate(note, plan, template, newId)
    : note.template ? organizeInsideTemplate(note, plan, newId)
      : replaceScope(note.document.blocks, note.selected, buildOrganizedNote(note.prepared, plan, newId).blocks);
  return { ...note.document, blocks };
}
