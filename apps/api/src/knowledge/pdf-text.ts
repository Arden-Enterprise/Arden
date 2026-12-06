import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

export type ComparableText = { text: string } | { reason: "TOO_LARGE" | "NO_TEXT" };
type PdfExtraction = ComparableText | { reason: "PAGE_OUT_OF_RANGE" };
type ReportExtraction = "page" | "passage";
const maximumPdfBytes = 5 * 1024 * 1024;
const maximumProcesses = 2;
const maximumQueued = 4;
let activeProcesses = 0;
const queue: Array<() => void> = [];

async function admitExtraction(work: () => Promise<PdfExtraction>): Promise<PdfExtraction> {
  if (activeProcesses >= maximumProcesses) {
    if (queue.length >= maximumQueued) return { reason: "TOO_LARGE" };
    const admitted = await new Promise<boolean>(resolve => {
      const enter = () => { clearTimeout(timer); resolve(true); };
      const timer = setTimeout(() => {
        const index = queue.indexOf(enter);
        if (index >= 0) queue.splice(index, 1);
        resolve(false);
      }, 10_000);
      queue.push(enter);
    });
    if (!admitted) return { reason: "TOO_LARGE" };
    // The releasing process passes its reserved slot directly to this waiter.
  } else activeProcesses++;
  try { return await work(); }
  finally {
    const next = queue.shift();
    if (next) next(); else activeProcesses--;
  }
}
// A separate, bounded child process keeps malformed or expensive PDFs off the HTTP event loop.
const extractionWorker = String.raw`
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", chunk => { input += chunk; });
process.stdin.on("end", () => {
const workerData = JSON.parse(input);
workerData.bytes = new Uint8Array(Buffer.from(workerData.base64, "base64"));
const reply = value => process.stdout.write(JSON.stringify(value) + "\n");
(async () => {
  const { getDocument } = await import(workerData.moduleUrl);
  const task = getDocument({ verbosity: 0, data: workerData.bytes, isEvalSupported: false,
    disableFontFace: true, useSystemFonts: false, useWorkerFetch: false,
    isOffscreenCanvasSupported: false, isImageDecoderSupported: false, stopAtErrors: true });
  try {
    const doc = await task.promise;
    const targetPage = workerData.page;
    if (targetPage !== undefined && (targetPage < 1 || targetPage > doc.numPages)) {
      reply({ reason: workerData.report ? "PAGE_OUT_OF_RANGE" : "NO_TEXT" }); return;
    }
    if (workerData.report === "page") { reply({ text: "" }); return; }
    if (doc.numPages > 500) { reply({ reason: "TOO_LARGE" }); return; }
    const pages = []; let length = 0; let hasText = false;
    for (let n = targetPage ?? 1; n <= (targetPage ?? doc.numPages); n++) {
      const page = await doc.getPage(n);
      try {
        const content = await page.getTextContent();
        let text = "";
        for (const item of content.items) {
          if (!("str" in item)) continue;
          hasText ||= item.str.trim().length > 0;
          text += item.str + (item.hasEOL ? "\n" : " ");
          if (text.length + length > 200000) { reply({ reason: "TOO_LARGE" }); return; }
        }
        const value = targetPage === undefined && !workerData.report ? "Page " + n + "\n" + text.trim() : text.trim();
        length += value.length + 2;
        if (length > 200000) { reply({ reason: "TOO_LARGE" }); return; }
        pages.push(value);
      } finally { page.cleanup(); }
    }
    reply(hasText || targetPage !== undefined ? { text: pages.join(workerData.report ? "\f" : "\n\n") } : { reason: "NO_TEXT" });
  } finally { await task.destroy(); }
})().catch(() => reply({ reason: "NO_TEXT" }));
});
`;

/** Local preparation only: no URLs, AI service or persistent extracted text. */
export async function extractPdfComparisonText(bytes: Uint8Array): Promise<ComparableText> {
  return extractComparable(bytes);
}

/** Validate a page locator and read text from that page under the same extraction limits. */
export async function extractPdfCasePage(bytes: Uint8Array, page: number): Promise<ComparableText> {
  return extractComparable(bytes, page);
}

async function extractComparable(bytes: Uint8Array, page?: number): Promise<ComparableText> {
  const result = await extract(bytes, page);
  return "reason" in result && result.reason === "PAGE_OUT_OF_RANGE" ? { reason: "NO_TEXT" } : result;
}

/** For intake, page-only checks also work on scans and passage checks keep the page boundaries. */
export function extractPdfReportText(bytes: Uint8Array, page: number | undefined, hasPassage: boolean): Promise<PdfExtraction> {
  return extract(bytes, page, hasPassage ? "passage" : "page");
}

async function extract(bytes: Uint8Array, page?: number, report?: ReportExtraction): Promise<PdfExtraction> {
  if (!bytes.byteLength || (page !== undefined && (!Number.isInteger(page) || page < 1))) return { reason: "NO_TEXT" };
  if (bytes.byteLength > maximumPdfBytes) return { reason: "TOO_LARGE" };
  return admitExtraction(() => runExtraction(bytes, page, report));
}

function runExtraction(bytes: Uint8Array, page?: number, report?: ReportExtraction): Promise<PdfExtraction> {
  const moduleUrl = pathToFileURL(createRequire(import.meta.url).resolve("pdfjs-dist/legacy/build/pdf.mjs")).href;
  return new Promise(resolve => {
    const child = spawn(process.execPath, ["--max-old-space-size=128", "--input-type=commonjs", "--eval", extractionWorker],
      { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    let finished = false; let closed = false; let outcome: PdfExtraction = { reason: "NO_TEXT" }; let output = "";
    const finish = (result: PdfExtraction) => {
      if (finished) return;
      finished = true; outcome = result; clearTimeout(timer);
      if (closed) resolve(result); else child.kill();
    };
    const timer = setTimeout(() => finish({ reason: "TOO_LARGE" }), 10_000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      output += chunk;
      if (output.length > 1_300_000) finish({ reason: "TOO_LARGE" });
    });
    child.once("error", () => finish({ reason: "NO_TEXT" }));
    child.stdin.on("error", () => finish({ reason: "NO_TEXT" }));
    child.once("close", code => {
      closed = true;
      if (finished) { resolve(outcome); return; }
      if (code !== 0) { finish({ reason: "NO_TEXT" }); return; }
      try {
        const result = JSON.parse(output.trim()) as PdfExtraction;
        if (("text" in result && typeof result.text === "string" && result.text.length <= 200_000)
          || ("reason" in result && ["NO_TEXT", "TOO_LARGE", "PAGE_OUT_OF_RANGE"].includes(result.reason))) finish(result);
        else finish({ reason: "NO_TEXT" });
      } catch { finish({ reason: "NO_TEXT" }); }
    });
    child.stdin.end(JSON.stringify({ moduleUrl, base64: Buffer.from(bytes).toString("base64"), page, report }));
  });
}
