// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PdfReader } from "../src/knowledge/PdfReader";

const runtime = vi.hoisted(() => ({
  getDocument: vi.fn(),
  TextLayer: class {
    constructor(private readonly input: { textContentSource: string; container: HTMLDivElement }) {}
    async render() { this.input.container.textContent = this.input.textContentSource; }
    cancel() {}
  },
}));
vi.mock("../src/knowledge/pdfRuntime", () => runtime);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); runtime.getDocument.mockReset(); });

describe("PDF reader failure and teardown", () => {
  it("destroys a loading task when the reader closes before parsing finishes", async () => {
    const destroy = vi.fn().mockResolvedValue(undefined);
    runtime.getDocument.mockReturnValue({ promise: new Promise(() => {}), destroy });
    const view = render(createElement(PdfReader, { base64: "cGRm", title: "Synthetic PDF" }));
    await waitFor(() => expect(runtime.getDocument).toHaveBeenCalledOnce());
    view.unmount();
    expect(destroy).toHaveBeenCalledOnce();
  });

  it("shows a page error instead of silently leaving an empty canvas", async () => {
    vi.stubGlobal("ResizeObserver", class {
      constructor(private readonly callback: (entries: { contentRect: { width: number } }[]) => void) {}
      observe() { this.callback([{ contentRect: { width: 800 } }]); }
      disconnect() {}
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const getPage = vi.fn().mockResolvedValue({ getViewport: () => ({ width: 600, height: 800 }) });
    runtime.getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 1, getPage, destroy: vi.fn().mockResolvedValue(undefined) }), destroy: vi.fn().mockResolvedValue(undefined) });
    render(createElement(PdfReader, { base64: "cGRm", title: "Synthetic PDF" }));
    expect(await screen.findByText("Page 1 could not be displayed. Use Download to open the original file.")).toBeTruthy();
  });

  it("highlights the review citation on its original page and reports a missing match without using another page", async () => {
    vi.stubGlobal("ResizeObserver", class {
      constructor(private readonly callback: (entries: { contentRect: { width: number } }[]) => void) {}
      observe() { this.callback([{ contentRect: { width: 800 } }]); }
      disconnect() {}
    });
    const getContext = vi.fn().mockReturnValue({});
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(getContext);
    const phrase = "Return the workshop kit before Friday.";
    const practice = "Practice on a new example.";
    const getPage = vi.fn(async (page: number) => ({
      getViewport: () => ({ width: 600, height: 800 }),
      render: () => ({ promise: Promise.resolve(), cancel() {} }),
      getTextContent: async () => ({ items: [{ str: page <= 2 ? `${phrase} Other text. ${practice}` : "A different passage." }] }),
      streamTextContent: () => page <= 2 ? `${phrase} Other text. ${practice}` : "A different passage.",
    }));
    runtime.getDocument.mockReturnValue({
      promise: Promise.resolve({ numPages: 3, getPage }), destroy: vi.fn().mockResolvedValue(undefined),
    });
    const props = { base64: "cGRm", title: "Synthetic PDF" };
    const view = render(createElement(PdfReader, { ...props, focus: {
      page: 2, excerpt: phrase, additionalExcerpts: ["workshop kit before Friday.", practice], samePage: true,
    } }));
    expect(await screen.findByText("Cited text highlighted on page 2.")).toBeTruthy();
    const marks = () => Array.from(view.container.querySelectorAll("mark.pdf-citation-mark"));
    expect(marks().map(mark => mark.closest("[data-page-number]")?.getAttribute("data-page-number"))).toEqual(["2", "2"]);
    expect(marks().map(mark => mark.textContent)).toEqual([phrase, practice]);
    view.rerender(createElement(PdfReader, { ...props, focus: {
      page: 2, excerpt: phrase, additionalExcerpts: ["No matching second source."], samePage: true,
    } }));
    expect(await screen.findByText(/Part of the cited text could not be highlighted on page 2/)).toBeTruthy();
    expect(marks().map(mark => mark.textContent)).toEqual([phrase]);
    view.rerender(createElement(PdfReader, { ...props, focus: { page: 3, excerpt: phrase, samePage: true } }));
    expect(await screen.findByText("Opened page 3. Couldn’t highlight the exact passage.")).toBeTruthy();
    expect(marks()).toHaveLength(0);

    view.rerender(createElement(PdfReader, { ...props, focus: { page: 3, excerpt: "An excerpt absent from the PDF." } }));
    expect(await screen.findByText("Opened page 3. Couldn’t highlight the exact passage.")).toBeTruthy();
    expect(marks()).toHaveLength(0);

    view.rerender(createElement(PdfReader, { ...props, focus: { page: 2, excerpt: phrase } }));
    expect(await screen.findByText("Cited text highlighted on page 2.")).toHaveProperty("className", "sr-only");
    expect(screen.queryByText(/Couldn’t highlight the exact passage/)).toBeNull();
    expect(marks().map(mark => mark.closest("[data-page-number]")?.getAttribute("data-page-number"))).toEqual(["2"]);
  });

  it("scrolls to a page-only open_reader anchor when excerpt is empty without painting citation marks", async () => {
    vi.stubGlobal("ResizeObserver", class {
      constructor(private readonly callback: (entries: { contentRect: { width: number } }[]) => void) {}
      observe() { this.callback([{ contentRect: { width: 800 } }]); }
      disconnect() {}
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as unknown as CanvasRenderingContext2D);
    const getPage = vi.fn(async (page: number) => ({
      getViewport: () => ({ width: 600, height: 800 }),
      render: () => ({ promise: Promise.resolve(), cancel() {} }),
      streamTextContent: () => `Page ${page} content`,
    }));
    runtime.getDocument.mockReturnValue({
      promise: Promise.resolve({ numPages: 4, getPage }),
      destroy: vi.fn().mockResolvedValue(undefined),
    });

    const view = render(createElement(PdfReader, {
      base64: "cGRm",
      title: "Page Anchor PDF",
    }));

    const scroller = await screen.findByRole("document", { name: "PDF: Page Anchor PDF" });
    await waitFor(() => expect(view.container.querySelector('[data-page-number="3"]')).toBeTruthy());

    // Simulate layout geometry for scroller and page 3, then trigger a page-only focus request.
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue({
      top: 100, bottom: 700, left: 0, right: 800, width: 800, height: 600, x: 0, y: 100, toJSON: () => ({}),
    });
    const page3 = view.container.querySelector<HTMLElement>('[data-page-number="3"]')!;
    vi.spyOn(page3, "getBoundingClientRect").mockReturnValue({
      top: 1716, bottom: 2516, left: 0, right: 600, width: 600, height: 800, x: 0, y: 1716, toJSON: () => ({}),
    });
    scroller.scrollTop = 0;

    view.rerender(createElement(PdfReader, {
      base64: "cGRm",
      title: "Page Anchor PDF",
      focus: { page: 3, excerpt: "" },
    }));

    // Expected scrollTop delta: page3.top (1716) - scroller.top (100) - pagePadding (16) = 1600.
    await waitFor(() => expect(scroller.scrollTop).toBe(1600));
    expect(view.container.querySelector('[data-page-focus="true"]')).toBe(page3);
    expect(view.container.querySelectorAll("mark.pdf-citation-mark")).toHaveLength(0);
  });

  it("locates and highlights an excerpt-only citation across pages and wrapped PDF lines", async () => {
    vi.stubGlobal("ResizeObserver", class {
      constructor(private readonly callback: (entries: { contentRect: { width: number } }[]) => void) {}
      observe() { this.callback([{ contentRect: { width: 800 } }]); }
      disconnect() {}
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as unknown as CanvasRenderingContext2D);
    const page1Text = "This Decision takes effect on 1 December 2026. Expense limits follow code TC-DM-02.";
    const page2Text = "4.1 Urgent trips (requested less than 5 working days ahead) need the head of department's confirmation by email.";
    const getPage = vi.fn(async (page: number) => ({
      getViewport: () => ({ width: 600, height: 800 }),
      render: () => ({ promise: Promise.resolve(), cancel() {} }),
      getTextContent: async () => ({ items: [{ str: page === 1 ? page1Text : page2Text }] }),
      streamTextContent: () => page === 1 ? page1Text : page2Text,
    }));
    runtime.getDocument.mockReturnValue({
      promise: Promise.resolve({ numPages: 2, getPage }),
      destroy: vi.fn().mockResolvedValue(undefined),
    });

    const props = { base64: "cGRm", title: "Procedure Domestic Business Travel" };
    const view = render(createElement(PdfReader, {
      ...props,
      focus: { excerpt: "Urgent trips (requested less than 5 working days ahead) need the head of department's \nconfirmation by email." },
    }));

    expect(await screen.findByText("Cited text highlighted on page 2.")).toBeTruthy();
    const marks = () => Array.from(view.container.querySelectorAll("mark.pdf-citation-mark"));
    expect(marks().map((mark) => mark.closest("[data-page-number]")?.getAttribute("data-page-number"))).toEqual(["2"]);
    expect(marks().map((mark) => mark.textContent)).toEqual([
      "Urgent trips (requested less than 5 working days ahead) need the head of department's confirmation by email.",
    ]);

    view.rerender(createElement(PdfReader, {
      ...props,
      focus: { excerpt: "This Decision takes effect on 1 December 2026." },
    }));
    expect(await screen.findByText("Cited text highlighted on page 1.")).toBeTruthy();
    expect(marks().map((mark) => mark.closest("[data-page-number]")?.getAttribute("data-page-number"))).toEqual(["1"]);
    expect(marks().map((mark) => mark.textContent)).toEqual(["This Decision takes effect on 1 December 2026."]);
  });
});
