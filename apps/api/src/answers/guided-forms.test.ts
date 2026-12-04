import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { issueFormConfirmation, validFormConfirmation } from "./form-confirmation.js";
import { generateFormPdf } from "./form-pdf.js";
import { readPdfFormLayout, normalizeFormValues, prefillForm, stripFormIntakeLines } from "./form-templates.js";
import { extractPdfComparisonText } from "../knowledge/pdf-text.js";

const hash = "002edbb83f5820ec8bc4dc2e360af5490fff9613b4bc6b6609171895e9ca22ea";
const testField = (id: string, label: string, kind = "text", top = 100) => ({
  id, label, kind, required: true, maxLength: 80,
  slots: [{ page: 0, x: 105, top, erase: 35, width: 280, height: 14 }],
});
const template = readPdfFormLayout({ version: 1, fields: [
  testField("fullName", "Full name"), testField("employeeId", "Employee ID", "text", 130),
  testField("department", "Department", "text", 160), testField("phone", "Phone", "phone", 190),
  testField("position", "Position", "text", 220), testField("startDate", "Leave starts", "date", 250),
  testField("endDate", "Leave ends", "date", 280), testField("totalDays", "Total days", "number", 310),
  testField("reason", "Reason", "text", 340), testField("requestDate", "Request date", "date", 370),
  { id: "leaveType", label: "Leave type", kind: "select", required: true, maxLength: 40,
    options: ["Annual leave", "Other"], marks: { "Annual leave": { page: 0, x: 220, top: 400 }, Other: { page: 0, x: 400, top: 400 } } },
  { ...testField("otherLeaveType", "Other leave type", "text", 430), when: { field: "leaveType", equals: "Other" } },
] })!;
const supplied = {
  fullName: "Nguyễn Thị Ánh", employeeId: "NS-2041", department: "People Operations",
  phone: "090 000 0042", position: "Product Analyst", startDate: "2026-12-10", endDate: "2026-12-11",
  totalDays: "2", reason: "Chăm sóc gia đình", requestDate: "2026-12-03", leaveType: "Annual leave",
};

describe("guided form completion", () => {
  it("prefills only unambiguous valid labels and strips those lines from search", () => {
    const question = "Find the Leave Request Form\nFull name: Nguyễn Thị Ánh\nDepartment: HR\nDepartment: IT\nLeave starts: 2026-02-30";
    expect(prefillForm(template, question)).toEqual({ fullName: "Nguyễn Thị Ánh" });
    expect(stripFormIntakeLines(question)).toBe("Find the Leave Request Form");
    expect(readPdfFormLayout({ version: 1, fields: [testField("signature", "HR signature")] })).toBeUndefined();
  });

  it("preserves labelled context in ordinary knowledge questions", () => {
    const question = "How much travel notice do I need?\nContext: This trip is within Vietnam.\nDepartment: Engineer";
    expect(stripFormIntakeLines(question)).toBe(question);
    expect(stripFormIntakeLines(`${question}\nFull name: Nguyễn Thị Ánh`)).toBe(question);
  });

  it("requires applicant fields, validates date order and handles Other in the same block", () => {
    expect(normalizeFormValues(template, supplied).invalid).toEqual([]);
    expect(normalizeFormValues(template, { ...supplied, endDate: "2026-11-11", leaveType: "Other" }).invalid)
      .toEqual(["Other leave type", "End date must be on or after the start date"]);
    expect(normalizeFormValues(template, { ...supplied, leaveType: "Other", otherLeaveType: "Special leave" }).invalid).toEqual([]);
    expect(normalizeFormValues(template, { ...supplied, hrSignature: "Forged", employeeId: "" }).invalid)
      .toEqual(["Unknown field", "Employee ID"]);
  });

  it("binds the confirmation to the actor, version, values and expiry", () => {
    const secret = Buffer.alloc(32, 3);
    const target = { conversationId: randomUUID(), sourceRequestId: randomUUID(), documentId: randomUUID(), publishedVersionId: randomUUID() };
    const scope = { userId: randomUUID(), organizationId: randomUUID(), target, contentHash: hash, layoutHash: hash, values: supplied };
    const now = 1_795_991_400_000;
    const token = issueFormConfirmation(secret, scope, now);
    expect(validFormConfirmation(secret, scope, token, now + 1)).toBe(true);
    expect(validFormConfirmation(secret, { ...scope, userId: randomUUID() }, token, now)).toBe(false);
    expect(validFormConfirmation(secret, { ...scope, values: { ...supplied, totalDays: "3" } }, token, now)).toBe(false);
    expect(validFormConfirmation(secret, { ...scope, target: { ...target, publishedVersionId: randomUUID() } }, token, now)).toBe(false);
    expect(validFormConfirmation(secret, { ...scope, layoutHash: "a".repeat(64) }, token, now)).toBe(false);
    expect(validFormConfirmation(secret, scope, token, now + 600_001)).toBe(false);
  });

  it("writes Vietnamese applicant details on a new PDF while keeping the input and A4 geometry", async () => {
    const baseline = await PDFDocument.create();
    baseline.addPage([595.32, 841.92]);
    const input = Buffer.from(await baseline.save());
    const before = Buffer.from(input);
    const output = await generateFormPdf(template, input, supplied);
    expect(input.equals(before)).toBe(true);
    const result = await PDFDocument.load(output);
    expect(result.getPageCount()).toBe(1);
    expect(result.getPage(0).getSize()).toEqual({ width: 595.32, height: 841.92 });
    const extracted = await extractPdfComparisonText(output);
    expect(extracted).toMatchObject({ text: expect.stringContaining(supplied.fullName) });
    expect(extracted).toMatchObject({ text: expect.stringContaining(supplied.reason) });
  }, 20_000);
});
