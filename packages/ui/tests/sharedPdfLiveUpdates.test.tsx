// @vitest-environment jsdom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../src/shared/direct-share-api";
import { ApiError } from "../src/shared/api-client";
import { SharedItemReader } from "../src/knowledge/DirectShares";

const events = vi.hoisted(() => ({ listener: null as null | ((id: string | null) => void) }));
vi.mock("../src/notifications/NotificationProvider", () => {
  const subscribeSharedItems = (listener: (id: string | null) => void) => {
    events.listener = listener;
    return () => { events.listener = null; };
  };
  return { useNotifications: () => ({ subscribeSharedItems }) };
});
// Exercise the real PrivatePdfView/file lifecycle; only the rendering engine is replaced.
vi.mock("../src/knowledge/PdfDocument", () => ({
  usePdfObjectUrl: (base64: string) => base64,
  PdfViewer: ({ url }: { url: string }) => createElement("p", { "data-testid": "pdf" }, url),
  PdfDocument: () => null,
}));

const original: api.SharedItem = { id: "item", title: "Shared PDF", kind: "pdf", body: "", version: 1,
  ownerName: "PDF owner", sharedAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", reviewed: false };
const onLost = vi.fn();
async function open() {
  render(createElement(SharedItemReader, { platform: "web", organizationId: "org", itemId: "item",
    renderText: () => null, onBack: vi.fn(), onLost }));
  await act(async () => undefined);
}
async function update() {
  vi.mocked(api.loadSharedItem).mockResolvedValue({ ...original, version: 2 });
  await act(async () => { events.listener?.("item"); });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Update" })); });
}
beforeEach(() => {
  vi.spyOn(api, "loadSharedItem").mockResolvedValue(original);
  vi.spyOn(api, "loadSharedPdf").mockResolvedValue("Original PDF bytes");
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); onLost.mockClear(); });

describe("shared PDF live file lifecycle", () => {
  it.each([401, 403, 404])("clears the entire reader when the PDF file request returns %i after metadata succeeds", async status => {
    await open();
    expect(screen.getByTestId("pdf").textContent).toBe("Original PDF bytes");
    vi.mocked(api.loadSharedPdf).mockRejectedValue(new ApiError(status, "Unavailable"));
    await update();
    expect(screen.getByRole("alert").textContent).toContain("You no longer have access");
    expect(screen.queryByTestId("pdf")).toBeNull();
    expect(screen.queryByRole("heading", { name: original.title })).toBeNull();
    expect(screen.queryByText(/PDF owner/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Update" })).toBeNull();
    expect(onLost).toHaveBeenCalledTimes(1);
  });

  it("keeps the previous PDF during a failed replacement and retries the file", async () => {
    await open();
    const displayed = screen.getByTestId("pdf");
    vi.mocked(api.loadSharedPdf).mockRejectedValue(new ApiError(500, "Unavailable"));
    await update();
    expect(screen.getByTestId("pdf")).toBe(displayed);
    expect(screen.getByTestId("pdf").textContent).toBe("Original PDF bytes");
    expect(screen.getByRole("alert").textContent).toContain("The PDF shown may be out of date");
    expect(onLost).not.toHaveBeenCalled();
    vi.mocked(api.loadSharedPdf).mockResolvedValue("Replacement PDF bytes");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); });
    expect(screen.getByTestId("pdf").textContent).toBe("Replacement PDF bytes");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the mounted PDF while its requested replacement is loading", async () => {
    await open();
    const displayed = screen.getByTestId("pdf");
    let complete!: (value: string) => void;
    vi.mocked(api.loadSharedPdf).mockReturnValue(new Promise(resolve => { complete = resolve; }));
    await update();
    expect(screen.getByTestId("pdf")).toBe(displayed);
    expect(displayed.textContent).toBe("Original PDF bytes");
    await act(async () => { complete("Replacement PDF bytes"); });
    expect(screen.getByTestId("pdf").textContent).toBe("Replacement PDF bytes");
  });
});
