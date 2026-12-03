import { describe, expect, it } from "vitest";
import { answerMessage, companyStarterPrompts, isAskArdenHelpQuestion } from "../src/ask-arden/askArdenModel";

describe("Ask Arden model", () => {
  it("only opens product help for direct questions about Ask Arden", () => {
    expect(companyStarterPrompts.map(({ label }) => label)).toEqual([
      "How do I use Ask Arden?", "Find a document", "What is the process for…?",
    ]);
    expect(isAskArdenHelpQuestion(" HOW   DO I USE ASK ARDEN?! ")).toBe(true);
    expect(isAskArdenHelpQuestion("Hướng dẫn mình dùng Ask Arden".normalize("NFD"))).toBe(true);
    expect(isAskArdenHelpQuestion("How to use?")).toBe(false);
    expect(isAskArdenHelpQuestion("Find a document about deploying Ask Arden")).toBe(false);
  });

  it("keeps real citations navigable", () => {
    const message = answerMessage({ status: "ANSWERED", answer: "Use MFA.", citations: [{
      documentId: "document", versionId: "version", blockId: "mfa", excerpt: "Use MFA.",
      title: "Security", version: "v2", scope: "Company-wide", classification: "INTERNAL",
    }] }, "answer-1");
    expect(message.citations?.[0]).toMatchObject({ versionId: "version", blockId: "mfa" });
    expect(message.insufficientEvidence).toBe(false);
  });

  it("marks an honest no-evidence response without inventing citations", () => {
    const message = answerMessage({ status: "INSUFFICIENT_EVIDENCE", answer: "Not enough evidence.", citations: [] }, "answer-2");
    expect(message.insufficientEvidence).toBe(true);
    expect(message.citations).toBeUndefined();
  });
});
