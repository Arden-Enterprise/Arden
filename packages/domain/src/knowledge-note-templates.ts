import type { KnowledgeType } from "./knowledge-metadata.js";
import { markdownToSemanticDocument, parseSemanticDocument, serializeSemanticDocument,
  type SemanticDocument } from "./semantic-document.js";

type TemplateSection = readonly [heading: string, markdown: string];
type KnowledgeNoteTemplate = {
  title: string;
  type: KnowledgeType;
  description: string;
  sections: readonly TemplateSection[];
};

export const knowledgeNoteTemplates = {
  "lesson-learned": {
    title: "Lesson learned", type: "Lessons Learned",
    description: "Turn a real experience into advice another team can reuse.",
    sections: [
      ["Context", "Describe the goal and the constraints the team was working under."],
      ["What happened", "- What worked well?\n- What surprised the team or caused rework?"],
      ["What we learned", "> Write the takeaway in one sentence. Explain what evidence supports it."],
      ["What to do next time", "- Name a practice to repeat.\n- Name a practice to change and when to revisit it."],
    ],
  },
  "incident-review": {
    title: "Incident review", type: "Lessons Learned",
    description: "Trace disruption from first signal through recovery and prevention.",
    sections: [
      ["Impact", "- Affected users or services:\n- Start, end and time zone:\n- Severity and measurable impact:"],
      ["Timeline", "1. Detection — time and signal:\n2. Mitigation — time and action:\n3. Recovery — time and evidence:"],
      ["Root cause", "### Trigger\nDescribe what started the incident.\n### Contributing factors\nDescribe why existing controls did not prevent or detect it sooner."],
      ["Follow-up actions", "- Action · owner · due date · evidence of completion"],
    ],
  },
  troubleshooting: {
    title: "Troubleshooting", type: "Guide",
    description: "Lead readers from a symptom through checks, fixes and escalation.",
    sections: [
      ["Symptoms", "Record the exact error, affected environment and how to reproduce it."],
      ["What to check", "1. Run the quickest check. Record the expected result.\n2. If it fails, capture the evidence before trying the next check."],
      ["How to fix it", "### If the check fails\nDescribe the corrective action and the safe way to reverse it.\n### If the check passes\nGive the next diagnostic step or escalation contact."],
      ["How to verify the fix", "> Repeat the original failing action and record the result that confirms recovery."],
    ],
  },
  checklist: {
    title: "Checklist", type: "Guide",
    description: "Capture a repeatable set of checks and the evidence needed to sign off.",
    sections: [
      ["When to use this", "State who runs the checklist and what must be ready first."],
      ["Checklist", "### Before you start\n- Confirm access and required inputs.\n### Before you finish\n- Review the output against the acceptance criteria.\n- Record any skipped check and its reason."],
      ["How to verify completion", "- Evidence or link:\n- Checked by:\n- Completion date:"],
    ],
  },
  runbook: {
    title: "Runbook", type: "Procedure",
    description: "Document the exact steps, checks and rollback for an operation.",
    sections: [
      ["When this procedure applies", "> State the trigger and any condition that requires stopping before execution."],
      ["Owner and prerequisites", "- Operator and backup owner:\n- Access, inputs and maintenance window:"],
      ["Required steps", "1. Record the starting state.\n2. Execute the operation and check the expected result.\n3. Verify the service or process is healthy."],
      ["Handoffs and escalation", "### Rollback\nDescribe when to roll back and how to confirm recovery.\n### Escalation\nName the person or team to contact and the evidence to send."],
    ],
  },
  "decision-record": {
    title: "Decision record", type: "Reference",
    description: "Record the chosen option, trade-offs and when to revisit it.",
    sections: [
      ["Decision", "> State the decision and who approved it.\n- Date and status:"],
      ["Context", "Explain what needed a decision and which constraints mattered."],
      ["Alternatives considered", "### Option A\n- Benefit and trade-off:\n### Option B\n- Benefit and trade-off:"],
      ["Consequences", "- Expected benefit:\n- Cost or follow-up:\n- Revisit when:"],
    ],
  },
  faq: {
    title: "FAQ", type: "Reference",
    description: "Answer recurring questions and point readers to the source.",
    sections: [
      ["Questions and answers", "### What do readers ask most often?\nAnswer in one or two sentences and link the source.\n### What is another common question?\nGive the answer and note when it applies."],
      ["Related resources", "- Source of truth:\n- Contact for questions:"],
    ],
  },
} as const satisfies Record<string, KnowledgeNoteTemplate>;

export type KnowledgeNoteTemplateId = keyof typeof knowledgeNoteTemplates;

export function createKnowledgeNoteBody(templateId: KnowledgeNoteTemplateId): string {
  const markdown = knowledgeNoteTemplates[templateId].sections.map(([heading, body]) => `## ${heading}\n${body}`).join("\n\n");
  return serializeSemanticDocument(markdownToSemanticDocument(markdown, index => `template-${templateId}-${index}`));
}

/** Recover the starter blocks from stable block IDs, including previously saved templates. */
export function noteTemplateContent(document: SemanticDocument) {
  const ids = Object.keys(knowledgeNoteTemplates) as KnowledgeNoteTemplateId[];
  const template = ids.find(id => document.blocks.some(block => block.id.startsWith(`template-${id}-`)))
    ?? (document.blocks.some(block => /^template-\d+$/.test(block.id)) ? matchingTemplate(document) : undefined);
  const untouched = new Set<string>();
  if (template) {
    const starter = parseSemanticDocument(createKnowledgeNoteBody(template));
    if (!starter.ok) throw new Error("Invalid note template");
    const byId = new Map(starter.document.blocks.map((block, index) => [block.id, { block, index }]));
    for (const current of document.blocks) {
      const legacyIndex = /^template-(\d+)$/.exec(current.id)?.[1];
      const original = byId.get(current.id)?.block
        ?? (legacyIndex === undefined ? undefined : starter.document.blocks[Number(legacyIndex)]);
      if (original && current.type === original.type && JSON.stringify(current.props) === JSON.stringify(original.props)
        && JSON.stringify(current.content) === JSON.stringify(original.content)) untouched.add(current.id);
    }
  }
  return { template, untouched };
}

function matchingTemplate(document: SemanticDocument) {
  const headings = document.blocks.flatMap(block => block.type === "heading" && block.props.level === 2
    ? [block.content.map(part => part.type === "text" ? part.text : part.content.map(text => text.text).join("")).join("").trim()]
    : []);
  return (Object.keys(knowledgeNoteTemplates) as KnowledgeNoteTemplateId[]).find(id =>
    knowledgeNoteTemplates[id].sections.every(([heading], index) => heading === headings[index]));
}

/** A matching set of starter headings suggests an editable Type when an owned note is copied to a draft. */
export function suggestedKnowledgeType(body: string): KnowledgeType | null {
  const parsed = parseSemanticDocument(body);
  if (!parsed.ok) return null;
  const template = matchingTemplate(parsed.document);
  return template ? knowledgeNoteTemplates[template].type : null;
}
