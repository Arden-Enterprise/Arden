import { describe, expect, it } from "vitest";
import { extractPdfComparisonText } from "./pdf-text.js";
import { comparisonPdf } from "./pdf-text.test-support.js";

describe("Core PDF comparison preparation", () => {
  it("extracts real PDF text with deterministic page boundaries", async () => {
    expect(await extractPdfComparisonText(comparisonPdf("Approved readers only"))).toEqual({ text: "Page 1\nApproved readers only" });
  });
  it.each([Buffer.alloc(0), Buffer.from("%PDF-1.4\ninvalid\n%%EOF"), comparisonPdf("")])("reports no text for empty, corrupt or scanned originals", async bytes => {
    expect(await extractPdfComparisonText(bytes)).toEqual({ reason: "NO_TEXT" });
  });
  it("bounds source size before starting the parser", async () => {
    expect(await extractPdfComparisonText(Buffer.alloc(5 * 1024 * 1024 + 1))).toEqual({ reason: "TOO_LARGE" });
  });
  it("bounds parallel parser admission and releases slots for later requests", async () => {
    const results = await Promise.all(Array.from({ length: 12 }, () => extractPdfComparisonText(comparisonPdf("Bounded parsing"))));
    expect(results.slice(0, 6)).toEqual(Array.from({ length: 6 }, () => ({ text: "Page 1\nBounded parsing" })));
    expect(results.slice(6)).toEqual(Array.from({ length: 6 }, () => ({ reason: "TOO_LARGE" })));
    expect(await extractPdfComparisonText(comparisonPdf("After saturation"))).toEqual({ text: "Page 1\nAfter saturation" });
  }, 20_000);
  it("bounds extracted text", async () => {
    expect(await extractPdfComparisonText(comparisonPdf("A".repeat(200001)))).toEqual({ reason: "TOO_LARGE" });
  });
});
