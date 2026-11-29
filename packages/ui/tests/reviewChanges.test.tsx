// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("../src/knowledge/PdfReader", () => ({ PdfReader: ({ title }: {title: string}) => createElement("div", null, title) }));
import { ReviewChangesContent } from "../src/knowledge/ReviewChangesSection";
afterEach(cleanup);
it("distinguishes a first publication from a missing legacy base", () => {
 const view = render(createElement(ReviewChangesContent, { title: "Policy", changes: { status: "FIRST_PUBLICATION" } }));
 expect(screen.getByText(/First publication/)).toBeTruthy();
 view.rerender(createElement(ReviewChangesContent, { title: "Policy", changes: { status: "NOT_RECORDED" } }));
 expect(screen.getByText(/No earlier version was recorded/)).toBeTruthy();
 expect(screen.queryByText(/same lines/)).toBeNull();
});
it.each(["NO_TEXT", "TOO_LARGE"] as const)("never describes unavailable %s as unchanged and shows both PDFs", reason => {
 render(createElement(ReviewChangesContent, { title: "Policy", changes: { status: "UNAVAILABLE", reason,
  base: { publishedVersionId: "base", label: "1.0", publishedAt: "2026-11-01", mimeType: "application/pdf", body: "", pdfBase64: "base" },
  proposed: { snapshotVersionId: "new", mimeType: "application/pdf", body: "", pdfBase64: "new" } } }));
 expect(screen.getByText(/does not mean there are no changes/)).toBeTruthy();
 expect(screen.getByRole("article", { name: "Earlier version · 1.0 original" })).toBeTruthy();
 expect(screen.getByRole("article", { name: "Submitted version original" })).toBeTruthy();
});
it("reuses labelled line changes and keeps PDF originals beside the diff", () => {
 render(createElement(ReviewChangesContent, { title: "Policy", changes: { status: "AVAILABLE", rows: [{ kind: "removed", text: "Old policy" }, {kind: "added", text: "New policy"}],
 base: { publishedVersionId: "base", label: null, publishedAt: "2026-11-01", mimeType: "application/pdf", body: "", pdfBase64: "base" },
 proposed: { snapshotVersionId: "new", mimeType: "application/pdf", body: "", pdfBase64: "new" } } }));
 expect(screen.getByText("+ Added")).toBeTruthy(); expect(screen.getByText("− Removed")).toBeTruthy();
 expect(screen.getByRole("article", { name: "Earlier version · Not recorded original" })).toBeTruthy();
 expect(screen.getByRole("article", { name: "Submitted version original" })).toBeTruthy();
});
