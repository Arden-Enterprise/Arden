import { guidedFormFieldApplies, guidedFormFieldId, guidedFormValueCount, guidedFormValueLength,
  isValidGuidedFormValue, type GuidedFormField, type GuidedFormValues } from "@arden/domain";

type FormPoint = { page: number; x: number; top: number };
type FormSlot = FormPoint & { width: number; erase: number; height: number };
export type PdfFormField = GuidedFormField & {
  slots?: FormSlot[];
  marks?: Record<string, FormPoint>;
  acroField?: string;
};
export type PdfFormLayout = { version: 1; fields: PdfFormField[] };

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
const isNumber = (value: unknown, floor: number, ceiling: number): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= floor && value <= ceiling;
const isText = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max
    && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);
const fieldId = new RegExp(guidedFormFieldId);
const blocked = /\b(?:signature|approval|approved|reviewer|confirmed by|salary|seal)\b/iu;

function point(value: unknown): FormPoint | undefined {
  const p = asRecord(value);
  if (!p || !isNumber(p.page, 0, 4) || !Number.isInteger(p.page)
    || !isNumber(p.x, 0, 4000) || !isNumber(p.top, 0, 4000)) return;
  return { page: p.page, x: p.x, top: p.top };
}

function slot(value: unknown): FormSlot | undefined {
  const at = point(value);
  const p = asRecord(value);
  if (!at || !p || !isNumber(p.width, 1, 4000) || !isNumber(p.erase, 1, p.width)
    || !isNumber(p.height, 1, 36)) return;
  return { ...at, width: p.width, erase: p.erase, height: p.height };
}

/** Treat optional Python output and persisted JSON as untrusted. Fail closed only for Fill form. */
export function readPdfFormLayout(value: unknown): PdfFormLayout | undefined {
  const layout = asRecord(value);
  if (layout?.version !== 1 || !Array.isArray(layout.fields)
    || !layout.fields.length || layout.fields.length > guidedFormValueCount) return;
  const fields: PdfFormField[] = [];
  const known = new Map<string, PdfFormField>();
  for (const raw of layout.fields) {
    const field = asRecord(raw);
    if (!field || !isText(field.id, 30) || !fieldId.test(field.id) || known.has(field.id)
      || !isText(field.label, 100) || blocked.test(field.label)
      || typeof field.required !== "boolean"
      || !isNumber(field.maxLength, 1, guidedFormValueLength) || !Number.isInteger(field.maxLength)) return;

    const { id, label, kind, maxLength, required } = field;
    if (kind !== "text" && kind !== "number" && kind !== "phone" && kind !== "date" && kind !== "select") return;
    const entry: PdfFormField = { id, label, kind, maxLength, required };
    const when = asRecord(field.when);
    if (field.when != null) {
      if (!when || !isText(when.field, 30) || !isText(when.equals, 100)
        || !known.get(when.field)?.options?.includes(when.equals)) return;
      entry.when = { field: when.field, equals: when.equals };
    }
    if (kind === "select") {
      const marks = asRecord(field.marks);
      const options = field.options;
      if (field.slots != null || field.acroField != null || !marks || !Array.isArray(options)
        || options.length < 2 || options.length > 24 || new Set(options).size !== options.length
        || options.length !== Object.keys(marks).length || !options.every((option) => isText(option, 100))) return;
      const entries = options.map((option) => [option, point(Object.hasOwn(marks, option) ? marks[option] : null)] as const);
      if (entries.some(([, at]) => !at)) return;
      entry.marks = Object.fromEntries(entries) as Record<string, FormPoint>;
      entry.options = options;
    } else {
      if (field.options != null || field.marks != null) return;
      if (field.acroField != null) {
        if (!isText(field.acroField, 240) || blocked.test(field.acroField) || field.slots != null) return;
        entry.acroField = field.acroField;
      } else {
        if (!Array.isArray(field.slots) || !field.slots.length || field.slots.length > 8) return;
        const slots = field.slots.map(slot);
        if (slots.some((item) => !item)) return;
        entry.slots = slots as FormSlot[];
      }
    }
    fields.push(entry);
    known.set(id, entry);
  }
  const names = fields.flatMap(({ acroField }) => acroField ? [acroField] : []);
  if (names.length && (names.length !== fields.length || new Set(names).size !== names.length)) return;
  return { version: 1, fields };
}

export function normalizeFormValues(layout: PdfFormLayout, input: GuidedFormValues, partial = false) {
  const values: GuidedFormValues = {};
  const invalid: string[] = [];
  const fieldById = new Set(layout.fields.map((field) => field.id));
  if (Object.keys(input).some((id) => !fieldById.has(id))) invalid.push("Unknown field");
  for (const field of layout.fields) {
    if (!guidedFormFieldApplies(field, values)) continue;
    const value = Object.hasOwn(input, field.id) ? input[field.id]!.trim().normalize("NFC") : "";
    if (value && isValidGuidedFormValue(field, value)) values[field.id] = value;
    else if (!partial && (field.required || value)) invalid.push(field.label);
  }
  if (values.startDate && values.endDate && values.startDate > values.endDate) {
    if (partial) delete values.endDate;
    else invalid.push("End date must be on or after the start date");
  }
  return { values, invalid };
}

/** After the request line, structured input is kept out of provider prompts. */
const intake = /^\s*([\p{L}][\p{L}\p{M}\p{N} .()/-]{1,98}):\s*(.*)$/u;
const formRequest = /\b(?:forms?|templates?|letters?|applications?)\b|(?:biểu mẫu|mẫu đơn|đơn xin)/iu;
const personalField = /^(?:full name|employee (?:id|number)|phone(?: number)?|email(?: address)?|họ và tên|họ tên|mã nhân viên|số điện thoại)$/iu;

export function prefillForm(layout: PdfFormLayout, question: string): GuidedFormValues {
  const values: GuidedFormValues = {};
  const byLabel = new Map(layout.fields.map((field) => [field.label.toLowerCase(), field.id]));
  const ambiguous = new Set<string>();
  for (const line of question.split(/\r?\n/).slice(1)) {
    const parsed = intake.exec(line);
    if (!parsed) continue;
    const id = byLabel.get(parsed[1]!.trim().toLowerCase());
    if (!id) continue;
    if (Object.hasOwn(values, id)) ambiguous.add(id);
    values[id] = parsed[2]!;
  }
  for (const id of ambiguous) delete values[id];
  return normalizeFormValues(layout, values, true).values;
}

export function stripFormIntakeLines(question: string): string {
  const [request = "", ...details] = question.trim().split(/\r?\n/);
  const asksForForm = formRequest.test(request);
  const context = details.filter((line) => {
    const match = intake.exec(line);
    return !match || (!asksForForm && !personalField.test(match[1]!.trim()));
  });
  return [request, ...context].join("\n").trim();
}
