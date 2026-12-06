// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { plainTextToSemanticDocument, serializeSemanticDocument } from "@arden/domain";
import { afterEach, expect, it, vi } from "vitest";
import { OrganizeNotePreview } from "../src/knowledge/OrganizeNotePreview";
import { parseArdenDocument } from "../src/knowledge/ardenDocumentModel";
import { noteLayoutDiff } from "../src/knowledge/noteLayoutDiff";
import * as api from "../src/shared/writing-action-api";

const note = (text: string) => serializeSemanticDocument(plainTextToSemanticDocument(text, index => `para-${index}`));
const body = note("Đào tạo thứ Năm. Đăng ký trước thứ Tư. Nộp bài trong hai ngày.");
const measure = (value: string) => value.length;
const platform = "web" as const;
const organizationId = "123e4567-e89b-42d3-a456-426614174000";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("holds the source intact until Apply and regenerates from the edited body", async () => {
  const organize = vi.spyOn(api, "runNoteOrganization")
    .mockResolvedValueOnce([{ heading: "Kế hoạch", layout: "KEEP", sourceIds: ["S1", "S2", "S3"] }])
    .mockResolvedValueOnce([{ heading: "Lịch mới", layout: "KEEP", sourceIds: ["S1"] }]);
  const onClose = vi.fn();
  const onApply = vi.fn(() => true);
  const props = { platform, organizationId, measure, maxLength: 100_000, onClose, onApply,
    renderDiff: (before: string, after: string) => <p>{before}{after}</p> };
  const view = render(<OrganizeNotePreview {...props} body={body} />);
  expect(organize).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Organization goal"), { target: { value: "STEPS" } });
  fireEvent.click(screen.getByRole("button", { name: "Preview layout" }));
  expect((await screen.findByRole("region", { name: "Proposed changes" })).textContent).toContain("Kế hoạch");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(organize.mock.calls[0]![2]).toHaveLength(3);
  expect(organize.mock.calls[0]![4]).toMatchObject({ goal: "STEPS" });
  expect(onApply).not.toHaveBeenCalled();

  const changed = note("Đào tạo thứ Sáu.");
  view.rerender(<OrganizeNotePreview {...props} body={changed} />);
  expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Refresh note" }));
  fireEvent.click(screen.getByRole("button", { name: "Preview layout" }));
  expect((await screen.findByRole("region", { name: "Proposed changes" })).textContent).toContain("Lịch mới");
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(onApply).toHaveBeenCalledWith(changed, expect.stringContaining("Đào tạo thứ Sáu."));
});

it("marks structural edits and moved blocks without marking unchanged context", () => {
  const original = parseArdenDocument(note("Opening\nUnder review\nMoved item\nClosing")).blocks;
  const [opening, underReview, movedItem, closing] = original;
  const proposed = [opening!, { ...underReview, type: "bulletListItem" as const }, closing!, movedItem!];
  expect(noteLayoutDiff(original, proposed).map(({ kind, block }) => [kind, block.id])).toEqual([
    ["context", opening!.id], ["removed", underReview!.id], ["removed", movedItem!.id],
    ["added", underReview!.id], ["context", closing!.id], ["added", movedItem!.id],
  ]);
});

it("keeps the original and proposed list numbers independent", () => {
  const [first, second] = parseArdenDocument(note("First\nSecond")).blocks
    .map(block => ({ ...block, type: "numberedListItem" as const }));
  expect(noteLayoutDiff([first!, second!], [second!, first!]).map(({ kind, listNumber }) => [kind, listNumber])).toEqual([
    ["removed", 1], ["removed", 2], ["added", 1], ["added", 2],
  ]);
});
