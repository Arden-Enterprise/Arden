import { KnowledgeDialog } from "../knowledge/KnowledgeDialog";

type HelpScope = "company" | "private-note" | "reader";

const sourceGuide: Record<HelpScope, string> = {
  company: "Arden searches published documents you can read in this organization. Add documents to your context to narrow the search.",
  "private-note": "Arden uses the saved note currently open. You can ask follow-up questions during this session.",
  reader: "Arden uses the version of the document you have open. You can ask follow-up questions during this session.",
};

export function AskArdenHelp({ scope, onClose }: { scope: HelpScope; onClose: () => void }) {
  return <KnowledgeDialog title="How to use Ask Arden" icon="book-open" onClose={onClose} className="ask-arden-help">
    <ol className="ask-arden-help-steps">
      <li>
        <strong>Ask a question</strong>
        <p>{scope === "company"
          ? "Name a document or describe the process you want to understand. Add the topic if Arden asks you to clarify."
          : "Ask about a section, requirement, or next step. Add the topic if Arden asks you to clarify."}</p>
      </li>
      <li>
        <strong>Know what Arden searches</strong>
        <p>{sourceGuide[scope]}</p>
      </li>
      <li>
        <strong>Check the source</strong>
        <p>Open a citation to see the passage that supports the answer.</p>
      </li>
    </ol>
  </KnowledgeDialog>;
}
