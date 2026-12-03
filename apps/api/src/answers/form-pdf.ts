import { readFile } from "node:fs/promises";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont } from "pdf-lib";
import type { GuidedFormValues } from "@arden/domain";
import type { GuidedPdfTemplate } from "./form-templates.js";

const white = rgb(1, 1, 1);
const ink = rgb(0.11, 0.15, 0.23);
const defaultSize = 10.6;
const minSize = 8;

export class FormLayoutError extends Error {}
let fontBytes: Buffer | undefined;

function printValue(id: string, value: string): string {
  if (!["startDate", "endDate", "requestDate"].includes(id)) return value;
  const [year, month, day] = value.split("-");
  return [day, month, year].join("/");
}

async function embeddedFont(pdf: PDFDocument): Promise<PDFFont> {
  pdf.registerFontkit(fontkit);
  fontBytes ??= await readFile(new URL("./guided-form-font.ttf", import.meta.url));
  return pdf.embedFont(fontBytes, { subset: true });
}

export async function generateFormPdf(template: GuidedPdfTemplate, source: Buffer, values: GuidedFormValues): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(source, { updateMetadata: false });
  const page = pdf.getPages()[0];
  if (!page || pdf.getPageCount() !== 1 || page.getRotation().angle !== 0
    || Math.abs(page.getWidth() - 595.32) > 0.1 || Math.abs(page.getHeight() - 841.92) > 0.1) {
    throw new FormLayoutError("The template layout has changed.");
  }
  const font = await embeddedFont(pdf);
  const supported = new Set(font.getCharacterSet());
  const pageHeight = page.getHeight();
  for (const field of template.fields) {
    const slots = template.textSlots[field.id];
    const raw = values[field.id];
    if (!slots || (!raw && field.id !== "coveringPerson")) continue;
    const value = raw ? printValue(field.id, raw) : "";
    if ([...value].some((character) => !supported.has(character.codePointAt(0)!))) {
      throw new FormLayoutError(field.label + " contains characters this PDF cannot print.");
    }
    for (const slot of slots) {
      const rendered = field.id === "department" && slot.x < 200 ? value + ";" : value;
      const measured = font.widthOfTextAtSize(rendered, defaultSize);
      const size = measured > slot.width ? defaultSize * slot.width / measured : defaultSize;
      if (size < minSize) throw new FormLayoutError(field.label + " is too long for the original PDF.");
      page.drawRectangle({ x: slot.x - 0.6, y: pageHeight - slot.top - 13.3, width: slot.erase + 1.1, height: 16.2, color: white });
      if (!rendered) continue;
      const x = slot.align === "right" ? slot.x + slot.width - font.widthOfTextAtSize(rendered, size) : slot.x;
      page.drawText(rendered, { x, y: pageHeight - slot.top - 9.8, size, font, color: ink });
    }
  }

  const choice = values.leaveType && template.checkboxes[values.leaveType];
  if (choice) {
    const [x, top] = choice;
    const y = pageHeight - top - 8.8;
    page.drawLine({ start: { x: x + 2.2, y: y + 2.2 }, end: { x: x + 4.1, y: y + 0.8 }, thickness: 1, color: ink });
    page.drawLine({ start: { x: x + 4.1, y: y + 0.8 }, end: { x: x + 7.7, y: y + 4.6 }, thickness: 1, color: ink });
  }
  return pdf.save({ updateFieldAppearances: false });
}
