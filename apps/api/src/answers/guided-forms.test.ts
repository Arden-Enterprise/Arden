import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { issueFormConfirmation, validFormConfirmation } from "./form-confirmation.js";
import { generateFormPdf } from "./form-pdf.js";
import { getGuidedPdfTemplate, normalizeFormValues, prefillForm, stripFormIntakeLines } from "./form-templates.js";
import { extractPdfComparisonText } from "../knowledge/pdf-text.js";

const hash = "002edbb83f5820ec8bc4dc2e360af5490fff9613b4bc6b6609171895e9ca22ea";
const template = getGuidedPdfTemplate(hash)!;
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
    expect(getGuidedPdfTemplate("f".repeat(64))).toBeUndefined();
  });

  it("requires applicant fields, validates date order and handles Other in the same block", () => {
    expect(normalizeFormValues(template, supplied).invalid).toEqual([]);
    expect(normalizeFormValues(template, { ...supplied, endDate: "2026-11-11", leaveType: "Other" }).invalid)
      .toEqual(["Other leave type", "Leave end date must be on or after the start date"]);
    expect(normalizeFormValues(template, { ...supplied, leaveType: "Other", otherLeaveType: "Special leave" }).invalid).toEqual([]);
    expect(normalizeFormValues(template, { ...supplied, hrSignature: "Forged", employeeId: "" }).invalid)
      .toEqual(["Unknown field", "Employee ID"]);
  });

  it("binds the confirmation to the actor, version, values and expiry", () => {
    const secret = Buffer.alloc(32, 3);
    const target = { conversationId: randomUUID(), sourceRequestId: randomUUID(), documentId: randomUUID(), publishedVersionId: randomUUID() };
    const scope = { userId: randomUUID(), organizationId: randomUUID(), target, contentHash: hash, values: supplied };
    const now = 1_795_991_400_000;
    const token = issueFormConfirmation(secret, scope, now);
    expect(validFormConfirmation(secret, scope, token, now + 1)).toBe(true);
    expect(validFormConfirmation(secret, { ...scope, userId: randomUUID() }, token, now)).toBe(false);
    expect(validFormConfirmation(secret, { ...scope, values: { ...supplied, totalDays: "3" } }, token, now)).toBe(false);
    expect(validFormConfirmation(secret, { ...scope, target: { ...target, publishedVersionId: randomUUID() } }, token, now)).toBe(false);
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
    expect(await extractPdfComparisonText(output)).toMatchObject({ text: expect.stringContaining(supplied.fullName) });
    expect(await extractPdfComparisonText(output)).toMatchObject({ text: expect.stringContaining(supplied.reason) });
  }, 20_000);
});
