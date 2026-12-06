import { describe, expect, it } from "vitest";
import { extractPdfCasePage, extractPdfComparisonText, extractPdfReportText } from "./pdf-text.js";
import { comparisonPdf } from "./pdf-text.test-support.js";

// The first parse loads pdfjs, which can take longer than the default 5 s on a busy Windows CI runner. A parse that
// times out keeps its admission slot, so a short timeout here also breaks the later saturation test.
const parserTimeout = 20_000;

describe("Core PDF comparison preparation", () => {
  it("extracts real PDF text with deterministic page boundaries", async () => {
    expect(await extractPdfComparisonText(comparisonPdf("Approved readers only"))).toEqual({ text: "Page 1\nApproved readers only" });
  }, parserTimeout);
  it("verifies an exact PDF page and accepts a page marker on an original without text", async () => {
    expect(await extractPdfCasePage(comparisonPdf("Approved readers only"), 1)).toEqual({ text: "Approved readers only" });
    expect(await extractPdfCasePage(comparisonPdf(""), 1)).toEqual({ text: "" });
    expect(await extractPdfCasePage(comparisonPdf("One page"), 2)).toEqual({ reason: "NO_TEXT" });
  }, parserTimeout);
  it("can verify a scanned report's page even when there is no passage text to check", async () => {
    const scan = comparisonPdf("");
    expect(await extractPdfReportText(scan, 1, false)).toEqual({ text: "" });
    expect(await extractPdfReportText(scan, 2, false)).toEqual({ reason: "PAGE_OUT_OF_RANGE" });
    expect(await extractPdfReportText(scan, undefined, true)).toEqual({ reason: "NO_TEXT" });
  }, parserTimeout);
  it.each([Buffer.alloc(0), Buffer.from("%PDF-1.4\ninvalid\n%%EOF"), comparisonPdf("")])("reports no text for empty, corrupt or scanned originals", async bytes => {
    expect(await extractPdfComparisonText(bytes)).toEqual({ reason: "NO_TEXT" });
  }, parserTimeout);
  it("bounds source size before starting the parser", async () => {
    expect(await extractPdfComparisonText(Buffer.alloc(5 * 1024 * 1024 + 1))).toEqual({ reason: "TOO_LARGE" });
  });
  it("bounds parallel parser admission and releases slots for later requests", async () => {
    const results = await Promise.all(Array.from({ length: 12 }, () => extractPdfComparisonText(comparisonPdf("Bounded parsing"))));
    expect(results.slice(0, 6)).toEqual(Array.from({ length: 6 }, () => ({ text: "Page 1\nBounded parsing" })));
    expect(results.slice(6)).toEqual(Array.from({ length: 6 }, () => ({ reason: "TOO_LARGE" })));
    expect(await extractPdfComparisonText(comparisonPdf("After saturation"))).toEqual({ text: "Page 1\nAfter saturation" });
  }, parserTimeout);
  it("bounds extracted text", async () => {
    const started = performance.now();
    expect(await extractPdfComparisonText(comparisonPdf("A".repeat(200001)))).toEqual({ reason: "TOO_LARGE" });
    // The 10 s parser timer also answers TOO_LARGE; finishing well before it proves the length limit answered.
    expect(performance.now() - started).toBeLessThan(9_000);
  }, parserTimeout);
});
