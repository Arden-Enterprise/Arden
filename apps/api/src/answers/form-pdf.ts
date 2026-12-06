import { readFile } from "node:fs/promises";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, PDFTextField, rgb, type PDFPage } from "pdf-lib";
import type { GuidedFormValues } from "@arden/domain";
import type { PdfFormLayout } from "./form-templates.js";

const white = rgb(1, 1, 1);
const ink = rgb(0.11, 0.15, 0.23);
const minSize = 8;

export class FormLayoutError extends Error {}
let fontBytes: Buffer | undefined;

function inPage(page: PDFPage | undefined, x: number, top: number, width: number, height: number): page is PDFPage {
  return Boolean(page && page.getRotation().angle === 0 && x >= 0 && top >= 0
    && x + width <= page.getWidth() && top + height <= page.getHeight());
}

export async function generateFormPdf(layout: PdfFormLayout, source: Buffer, values: GuidedFormValues): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(source, { updateMetadata: false });
  const pages = pdf.getPages();
  if (!pages.length || pages.length > 5) throw new FormLayoutError("The PDF layout is unavailable.");
  pdf.registerFontkit(fontkit);
  fontBytes ??= await readFile(new URL("./guided-form-font.ttf", import.meta.url));
  const font = await pdf.embedFont(fontBytes, { subset: true });
  const supported = new Set(font.getCharacterSet());
  const nativeForm = layout.fields.some((field) => field.acroField) ? pdf.getForm() : undefined;
  if (nativeForm?.hasXFA()) throw new FormLayoutError("This interactive PDF format cannot be filled.");

  for (const field of layout.fields) {
    const raw = values[field.id] ?? "";
    if (!raw && (field.required || !field.slots || field.when)) continue;
    if (field.kind === "select") {
      const mark = field.marks?.[raw];
      const page = mark && pages[mark.page];
      if (!mark || !inPage(page, mark.x, mark.top, 11, 12)) throw new FormLayoutError("The PDF option moved.");
      const x = mark.x, y = page.getHeight() - mark.top - 9.5;
      page.drawLine({ start: { x: x + 2.2, y: y + 2.2 }, end: { x: x + 4.1, y: y + 0.8 }, thickness: 1, color: ink });
      page.drawLine({ start: { x: x + 4.1, y: y + 0.8 }, end: { x: x + 7.7, y: y + 4.6 }, thickness: 1, color: ink });
      continue;
    }
    const value = raw && field.kind === "date" ? raw.split("-").reverse().join("/") : raw;
    if ([...value].some((character) => !supported.has(character.codePointAt(0)!))) {
      throw new FormLayoutError(field.label + " contains characters this PDF cannot print.");
    }
    if (field.acroField) {
      const widget = nativeForm?.getFieldMaybe(field.acroField);
      if (!(widget instanceof PDFTextField) || widget.isReadOnly()) throw new FormLayoutError("The PDF field is unavailable.");
      const maxLength = widget.getMaxLength();
      if (maxLength != null && value.length > maxLength) throw new FormLayoutError(field.label + " is too long for the original PDF.");
      widget.setText(value);
      widget.updateAppearances(font);
      continue;
    }
    for (const slot of field.slots ?? []) {
      const page = pages[slot.page];
      if (!inPage(page, slot.x, slot.top, slot.width, slot.height)) throw new FormLayoutError("The PDF field moved.");
      const defaultSize = Math.min(11, slot.height * 0.81);
      const measured = font.widthOfTextAtSize(value, defaultSize);
      const size = measured > slot.width ? defaultSize * slot.width / measured : defaultSize;
      if (size < minSize) throw new FormLayoutError(field.label + " is too long for the original PDF.");
      const y = page.getHeight() - slot.top;
      const topPadding = Math.min(slot.top, 1.6);
      const bottomPadding = Math.min(page.getHeight() - slot.top - slot.height, 0.55);
      page.drawRectangle({ x: slot.x, y: y - slot.height - bottomPadding,
        width: slot.erase, height: slot.height + topPadding + bottomPadding, color: white });
      if (value) page.drawText(value, { x: slot.x, y: y - slot.height * 0.77, size, font, color: ink });
    }
  }
  return pdf.save({ updateFieldAppearances: false });
}
