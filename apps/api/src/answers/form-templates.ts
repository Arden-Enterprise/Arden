import type { GuidedFormField, GuidedFormValues } from "@arden/domain";

type TextSlot = {
  x: number;
  top: number;
  width: number;
  erase: number;
  align?: "right";
};

export type GuidedPdfTemplate = {
  fields: readonly GuidedFormField[];
  textSlots: Readonly<Partial<Record<string, readonly TextSlot[]>>>;
  checkboxes: Readonly<Record<string, readonly [x: number, top: number]>>;
  filename: string;
};

const leaveTypes = {
  "Annual leave": [79.6, 469.8],
  "Sick leave": [312.3, 469.8],
  "Paid personal leave": [79.6, 493.9],
  "Maternity leave": [312.3, 493.9],
  "Unpaid leave": [79.6, 517.9],
  Other: [312.3, 517.9],
} as const;

const entry = (id: string, label: string, kind: GuidedFormField["kind"], maxLength: number): GuidedFormField =>
  ({ id, label, kind, required: true, maxLength });

// Coordinates are measured against the approved A4 PDF. HR balance and approvals are outside the applicant's fields.
const leaveRequest: GuidedPdfTemplate = {
  filename: "Leave Request Form - filled.pdf",
  fields: [
    entry("fullName", "Full name", "text", 60),
    entry("employeeId", "Employee ID", "text", 30),
    entry("position", "Position", "text", 60),
    entry("department", "Department", "text", 55),
    entry("phone", "Contact phone during leave", "phone", 30),
    entry("startDate", "Leave starts", "date", 10),
    entry("endDate", "Leave ends", "date", 10),
    entry("totalDays", "Total leave days", "number", 5),
    { ...entry("leaveType", "Leave type", "select", 30), options: Object.keys(leaveTypes) },
    { ...entry("otherLeaveType", "Other leave type", "text", 32), when: { field: "leaveType", equals: "Other" } },
    entry("reason", "Reason", "text", 100),
    { ...entry("coveringPerson", "Covering person and title", "text", 60), required: false },
    entry("requestDate", "Request date", "date", 10),
  ],
  textSlots: {
    fullName: [{ x: 246.9, top: 210.6, erase: 71, width: 275 }],
    employeeId: [{ x: 246.9, top: 236.4, erase: 71, width: 275 }],
    position: [{ x: 246.9, top: 262.3, erase: 71, width: 275 }],
    department: [
      { x: 246.9, top: 288.1, erase: 71, width: 275 },
      { x: 173.3, top: 165.8, erase: 70.4, width: 330 },
    ],
    phone: [{ x: 246.9, top: 314, erase: 71, width: 275 }],
    startDate: [{ x: 273.2, top: 377.6, erase: 86, width: 86 }],
    endDate: [{ x: 373.9, top: 377.6, erase: 86, width: 86 }],
    totalDays: [{ x: 246.9, top: 403.4, erase: 22.2, width: 22.2 }],
    otherLeaveType: [{ x: 374.1, top: 517.4, erase: 46.4, width: 149 }],
    reason: [{ x: 106.7, top: 553.2, erase: 71, width: 415 }],
    coveringPerson: [{ x: 274.6, top: 575.2, erase: 84, width: 249 }],
    requestDate: [{ x: 428.7, top: 620.9, erase: 102.1, width: 102.1, align: "right" }],
  },
  checkboxes: leaveTypes,
};

const templates = new Map([
  ["002edbb83f5820ec8bc4dc2e360af5490fff9613b4bc6b6609171895e9ca22ea", leaveRequest],
]);

export function getGuidedPdfTemplate(contentHash: string): GuidedPdfTemplate | undefined {
  return templates.get(contentHash);
}

export function appliesToForm(field: GuidedFormField, values: GuidedFormValues): boolean {
  return !field.when || values[field.when.field] === field.when.equals;
}

const singleLine = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u;

function isValidField(field: GuidedFormField, value: string): boolean {
  if (value.length > field.maxLength || !singleLine.test(value)) return false;
  switch (field.kind) {
    case "date": {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const date = new Date(value);
      return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
    }
    case "number": return /^\d{1,3}(?:\.5)?$/.test(value) && Number(value) > 0 && Number(value) <= 366;
    case "phone": return /^\+?[0-9 .()-]+$/.test(value) && value.replace(/\D/g, "").length >= 7;
    case "select": return field.options?.includes(value) === true;
    case "text": return true;
  }
}

export function normalizeFormValues(template: GuidedPdfTemplate, input: GuidedFormValues, partial = false) {
  const values: GuidedFormValues = {};
  const invalid: string[] = [];
  const fieldById = new Map(template.fields.map((field) => [field.id, field]));
  for (const id of Object.keys(input)) if (!fieldById.has(id)) invalid.push("Unknown field");
  for (const field of template.fields) {
    if (!appliesToForm(field, values)) continue;
    const value = Object.hasOwn(input, field.id) ? input[field.id]!.trim().normalize("NFC") : "";
    if (value && isValidField(field, value)) values[field.id] = value;
    else if (!partial && (field.required || value)) invalid.push(field.label);
  }
  if (values.startDate && values.endDate && values.startDate > values.endDate) {
    if (partial) delete values.endDate;
    else invalid.push("Leave end date must be on or after the start date");
  }
  return { values, invalid };
}

export function prefillForm(template: GuidedPdfTemplate, question: string): GuidedFormValues {
  const values: GuidedFormValues = {};
  const byLabel = new Map(template.fields.map((field) => [field.label.toLowerCase(), field.id]));
  const ambiguous = new Set<string>();
  for (const line of question.split(/\r?\n/).slice(1)) {
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    const id = byLabel.get(line.slice(0, separator).trim().toLowerCase());
    if (!id) continue;
    if (Object.hasOwn(values, id)) ambiguous.add(id);
    values[id] = line.slice(separator + 1);
  }
  for (const id of ambiguous) delete values[id];
  return normalizeFormValues(template, values, true).values;
}

const intakeLabels = new Set(leaveRequest.fields.map((field) => field.label.toLowerCase()));

export function stripFormIntakeLines(question: string): string {
  return question.split(/\r?\n/).filter((line, index) => {
    const separator = line.indexOf(":");
    return index === 0 || separator < 0 || !intakeLabels.has(line.slice(0, separator).trim().toLowerCase());
  }).join("\n").trim();
}
