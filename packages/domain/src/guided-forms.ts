export type GuidedFormTarget = {
  conversationId: string;
  sourceRequestId: string;
  documentId: string;
  publishedVersionId: string;
};

export const guidedFormValueCount = 16;
export const guidedFormValueLength = 160;
export const guidedFormFieldId = "^[a-z][a-zA-Z0-9]{0,29}$";

export type GuidedFormValues = Record<string, string>;
export type GuidedFormField = {
  id: string;
  label: string;
  kind: "text" | "date" | "number" | "phone" | "select";
  required: boolean;
  maxLength: number;
  options?: readonly string[];
  when?: { field: string; equals: string };
};

export type GuidedFormPreparation = {
  title: string;
  fields: readonly GuidedFormField[];
  values: GuidedFormValues;
};

export type GuidedFormReview = {
  values: GuidedFormValues;
  confirmation: string;
};

export type GuidedFormFile = { filename: string; pdfBase64: string };

export function guidedFormFieldApplies(field: GuidedFormField, values: GuidedFormValues): boolean {
  return !field.when || values[field.when.field] === field.when.equals;
}

export function isValidGuidedFormValue(field: GuidedFormField, value: string): boolean {
  if (value.length > field.maxLength || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)) return false;
  switch (field.kind) {
    case "date": {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const date = new Date(value);
      return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
    }
    case "number": return /^\d{1,3}(?:\.5)?$/.test(value) && Number(value) > 0 && Number(value) <= 366;
    case "phone": return /^\+?[0-9 .()-]+$/.test(value) && value.replace(/\D/g, "").length >= 7;
    case "select": return field.options?.includes(value) === true;
    case "text": return Boolean(value);
  }
}
