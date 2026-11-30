// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { plainTextToSemanticDocument, serializeSemanticDocument } from "@arden/domain";
import * as api from "../src/shared/api-client";
import { NewSubmissionForm } from "../src/knowledge/NewSubmissionForm";

vi.mock("../src/knowledge/ArdenRichTextEditor", () => ({
  ArdenRichTextEditor: ({ onChange }: { onChange: (body: string) => void }) =>
    <textarea aria-label="Write content" onChange={event => onChange(serializeSemanticDocument(
      plainTextToSemanticDocument(event.target.value, () => "document-block"),
    ))} />,
}));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const options = { departments: [{ id: "engineering", name: "Engineering" }],
  primaryDepartmentId: "engineering", audiences: [], organizationReviewerAvailable: true };
const draft: api.KnowledgeDraftRecord = { id: "draft", organizationId: "org", title: "Equipment checkout",
  classification: "INTERNAL", status: "ACTIVE", hasPendingSubmission: false, body: "", responsibleDepartmentId: "engineering",
  targetScopeType: null, currentVersion: { version: 1, id: "version", mimeType: "application/pdf", contentHash: "hash" },
  createdAt: "2026-11-30", updatedAt: "2026-11-30" };
const saved = { ...draft, currentVersion: { ...draft.currentVersion, version: 2 } };
const submission = { status: "PENDING_REVIEW" } as api.KnowledgeSubmission;
const button = (name: string) => screen.getByRole("button", { name, exact: true });
const choosePdf = (file: File) => fireEvent.change(screen.getByLabelText("Choose PDF file"), { target: { files: [file] } });
const pdf = new File(["%PDF-1.7"], "Equipment checkout.pdf", { type: "application/pdf" });
function completeDetails() {
  fireEvent.change(screen.getByRole("combobox", { name: "Type *" }), { target: { value: "Procedure" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Read access" }), { target: { value: "DEPARTMENT" } });
}

function setup(platform: "web" | "desktop" = "web") {
  const create = vi.spyOn(api, "createPdfKnowledgeDraft").mockResolvedValue(draft);
  const text = vi.spyOn(api, "createNewKnowledgeDraft").mockResolvedValue({ ...draft,
    currentVersion: { ...draft.currentVersion, mimeType: "text/plain" } });
  const save = vi.spyOn(api, "saveKnowledgeDraft").mockResolvedValue(saved);
  const submit = vi.spyOn(api, "submitKnowledgeDraft").mockResolvedValue(submission);
  const onSaved = vi.fn();
  const onDirty = vi.fn();
  function Screen() {
    const [busy, setBusy] = useState(false);
    return <NewSubmissionForm platform={platform} organizationId="org" authorName="Example Author" authorEmail="" options={options}
      optionsError={false} onRetryOptions={vi.fn()} busy={busy} onBusy={setBusy} onDirty={onDirty}
      onCancel={vi.fn()} onSaved={onSaved} onOpenSaved={vi.fn()} />;
  }
  render(<Screen />);
  return { create, text, save, submit, onSaved };
}

describe("New submission", () => {
  it("submits the saved revision with the author’s details when the file is selected last", async () => {
    const { create, save, submit, onSaved } = setup();
    completeDetails();
    const title = screen.getByRole("textbox", { name: "Title" }) as HTMLInputElement;
    fireEvent.change(title, { target: { value: "Equipment policy" } });
    choosePdf(pdf);
    expect(title.value).toBe("Equipment policy");
    expect(screen.getByLabelText("Expiration Date").hasAttribute("required")).toBe(false);
    fireEvent.click(button("Submit for review"));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ ...saved, hasPendingSubmission: true }, submission));
    expect(create).toHaveBeenCalledWith("web", "org", { title: "Equipment policy", file: pdf }, expect.any(String));
    expect(save).toHaveBeenCalledWith("web", "org", "draft", 1, {
      title: "Equipment policy", management: { type: "Procedure", version: "1.0", expirationDate: null, changeNote: "" },
      targetReaders: { mode: "DEPARTMENT", departmentId: "engineering", memberIds: [] },
    });
    expect(submit).toHaveBeenCalledWith("web", "org", "draft", 2, expect.any(String));
  });

  it("saves a PDF draft with incomplete metadata when the file is selected first", async () => {
    const { save, submit, onSaved } = setup("desktop");
    choosePdf(pdf);
    expect((screen.getByRole("textbox", { name: "Title" }) as HTMLInputElement).value).toBe("Equipment checkout");
    fireEvent.click(button("Save draft"));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    expect(save).toHaveBeenCalledWith("desktop", "org", "draft", 1, expect.objectContaining({ title: "Equipment checkout" }));
    expect(submit).not.toHaveBeenCalled();
  });

  it("retries an uncertain submission using the same saved revision and request identity", async () => {
    const { create, save, submit, onSaved } = setup();
    submit.mockRejectedValueOnce(new api.ApiError(503, "Temporary failure"));
    choosePdf(pdf);
    completeDetails();
    fireEvent.click(button("Submit for review"));
    await screen.findByRole("button", { name: "Retry submission" });
    expect(screen.getByText(pdf.name)).toBeTruthy();
    fireEvent.click(button("Retry submission"));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(create).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[1]).toEqual(submit.mock.calls[0]);
  });

  it("reuses the existing draft after its details fail to save", async () => {
    const { create, save, submit, onSaved } = setup();
    save.mockRejectedValueOnce(new api.ApiError(503, "Temporary failure"));
    choosePdf(pdf);
    completeDetails();
    fireEvent.click(button("Submit for review"));
    await screen.findByText("Couldn’t save the document details. Try again.");
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(button("Submit for review"));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(create).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[1]).toEqual(save.mock.calls[0]);
  });

  it("replays the original creation after an uncertain response and then saves the new title", async () => {
    const { create, save, onSaved } = setup();
    create.mockRejectedValueOnce(new api.ApiError(503, "Temporary failure"));
    choosePdf(pdf);
    fireEvent.click(button("Save draft"));
    await screen.findByText("Couldn’t create the draft. Try again.");
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Revised equipment checkout" } });
    fireEvent.click(button("Save draft"));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(create.mock.calls[1]).toEqual(create.mock.calls[0]);
    expect(save).toHaveBeenCalledWith("web", "org", "draft", 1, expect.objectContaining({ title: "Revised equipment checkout" }));
  });

  it("validates an incomplete text submission before writing anything", async () => {
    const { create, text, submit } = setup();
    fireEvent.click(screen.getByRole("radio", { name: "Write a document" }));
    const content = await screen.findByRole("textbox", { name: "Write content" });
    fireEvent.click(button("Submit for review"));
    await screen.findByText("Add text to the document.");
    expect(text).not.toHaveBeenCalled();
    completeDetails();
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Text procedure" } });
    fireEvent.change(content, { target: { value: "Return tools at the end of the shift." } });
    fireEvent.click(button("Submit for review"));
    await waitFor(() => expect(submit).toHaveBeenCalled());
    expect(text).toHaveBeenCalledWith("web", "org", expect.objectContaining({ title: "Text procedure" }), expect.any(String));
    expect(create).not.toHaveBeenCalled();
  });
});
