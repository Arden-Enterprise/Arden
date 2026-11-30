// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { KnowledgeDocumentDetail } from "../src/knowledge/KnowledgeDocumentDetail";
afterEach(cleanup);
it("earlier versions offer dated choices and return to current without current-only actions or citations", () => {
  const change = vi.fn();
  render(createElement(KnowledgeDocumentDetail, {
    metadata: { title: "Policy", ownerDepartment: "People", summary: "", activeVersionId: "old", earlier: true,
      currentPublishedVersionId: "new", versions: [{ id: "new", label: "2.0", status: "EFFECTIVE", publishedAt: "2026-11-29" },
        { id: "old", label: "", status: "EARLIER", publishedAt: "2026-10-01" }] },
    onBack: vi.fn(), onVersionChange: change, content: "Earlier content",
    surfaceActions: createElement("button", null, "Download"), informationActions: createElement("button", null, "Graph"),
    focusTarget: { documentId: "doc", versionId: "old", excerpt: "Citation" },
  }));
  expect(screen.getByText("Earlier version ·")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "View current version" }));
  expect(change).toHaveBeenCalledWith("new");
  expect(screen.getByRole("option", { name: /Not recorded ·/ }).textContent).toContain("2026");
  expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Graph" })).toBeNull();
  expect(screen.queryByText("Cited passage")).toBeNull();
  fireEvent.change(screen.getByRole("combobox", { name: "Document version" }), { target: { value: "new" } });
  expect(change).toHaveBeenCalledWith("new");
});
