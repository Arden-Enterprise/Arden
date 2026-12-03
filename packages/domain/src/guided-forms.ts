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
