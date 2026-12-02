import type { KnowledgeType } from "./knowledge-metadata.js";
import { markdownToSemanticDocument, parseSemanticDocument, serializeSemanticDocument } from "./semantic-document.js";

type KnowledgeNoteTemplate = {
  title: string;
  type: KnowledgeType;
  sections: readonly string[];
};

export const knowledgeNoteTemplates = {
  "lesson-learned": { title: "Lesson learned", type: "Lessons Learned", sections: ["Context", "What happened", "What we learned", "What to do next time"] },
  "incident-review": { title: "Incident review", type: "Lessons Learned", sections: ["Impact", "Timeline", "Root cause", "Follow-up actions"] },
  troubleshooting: { title: "Troubleshooting", type: "Guide", sections: ["Symptoms", "What to check", "How to fix it", "How to verify the fix"] },
  checklist: { title: "Checklist", type: "Guide", sections: ["When to use this", "Checklist", "How to verify completion"] },
  runbook: { title: "Runbook", type: "Procedure", sections: ["When this procedure applies", "Owner and prerequisites", "Required steps", "Handoffs and escalation"] },
  "decision-record": { title: "Decision record", type: "Reference", sections: ["Decision", "Context", "Alternatives considered", "Consequences"] },
  faq: { title: "FAQ", type: "Reference", sections: ["Questions and answers", "Related resources"] },
} as const satisfies Record<string, KnowledgeNoteTemplate>;

export type KnowledgeNoteTemplateId = keyof typeof knowledgeNoteTemplates;

export function createKnowledgeNoteBody(templateId: KnowledgeNoteTemplateId): string {
  const markdown = knowledgeNoteTemplates[templateId].sections.map(section => `## ${section}\n`).join("\n");
  return serializeSemanticDocument(markdownToSemanticDocument(markdown, index => `template-${index}`));
}

/** A matching set of starter headings suggests an editable Type when an owned note is copied to a draft. */
export function suggestedKnowledgeType(body: string): KnowledgeType | null {
  const parsed = parseSemanticDocument(body);
  if (!parsed.ok) return null;
  const headings = parsed.document.blocks.flatMap(block => block.type === "heading" && block.props.level === 2
    ? [block.content.map(part => part.type === "text" ? part.text : part.content.map(text => text.text).join("")).join("").trim()]
    : []);
  const template = Object.values(knowledgeNoteTemplates).find(candidate =>
    candidate.sections.every((section, index) => section === headings[index]));
  return template?.type ?? null;
}
