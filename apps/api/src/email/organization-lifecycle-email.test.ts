import { describe, expect, it } from "vitest";
import { safeMailErrorCode } from "../notifications/lifecycle-notices.js";
import {
  formatLifecycleDeadline,
  organizationLifecycleSubject,
  renderOrganizationLifecycleHtml,
  renderOrganizationLifecycleText,
} from "./organization-lifecycle-email.js";

const scheduled = { kind: "SCHEDULED" as const, to: "ada@example.test", recipientName: "Ada <Admin>",
  organizationName: "Acme & Co", deleteAfter: new Date("2027-01-01T08:05:00.000Z"),
  signInUrl: "https://arden.example.test/" };

describe("Organization lifecycle email (ADR 0044)", () => {
  it("states the exact UTC deadline, the loss of access and the sign-in address, without content", () => {
    expect(formatLifecycleDeadline(scheduled.deleteAfter)).toBe("1 January 2027, 08:05 UTC");
    expect(organizationLifecycleSubject(scheduled)).toBe("Acme & Co is scheduled for deletion on Arden");
    const text = renderOrganizationLifecycleText(scheduled);
    expect(text).toContain("You can no longer open this organization or its content");
    expect(text).toContain("cancelled until 1 January 2027, 08:05 UTC");
    expect(text).toContain("Sign in: https://arden.example.test/");
  });

  it("escapes names in HTML and refuses a non-web link", () => {
    const html = renderOrganizationLifecycleHtml({ ...scheduled, signInUrl: "javascript:alert(1)" });
    expect(html).toContain("Ada &lt;Admin&gt;");
    expect(html).toContain("Acme &amp; Co");
    expect(html).toContain('href="#"');
    expect(html).not.toContain("<Admin>");
  });

  it("announces a cancellation", () => {
    const cancelled = { kind: "CANCELLED" as const, to: "ada@example.test", recipientName: "Ada",
      organizationName: "Acme", signInUrl: "https://arden.example.test/" };
    expect(organizationLifecycleSubject(cancelled)).toBe("Deletion of Acme on Arden was cancelled");
    const text = renderOrganizationLifecycleText(cancelled);
    // Cancellation can restore a suspended or archived organization, so the email never promises access.
    expect(text).toContain("returns to the state it had before deletion was scheduled");
    expect(text).not.toMatch(/use the organization again/);
  });

  it("records only a bounded transport code, never the transport message", () => {
    expect(safeMailErrorCode(Object.assign(new Error("550 no such user ada@example.test"), { responseCode: 550 })))
      .toBe("SMTP_550");
    expect(safeMailErrorCode(Object.assign(new Error("connect failed"), { code: "ECONNECTION" }))).toBe("MAIL_CONNECTION");
    expect(safeMailErrorCode(new Error("anything"))).toBe("MAIL_DELIVERY_FAILED");
  });
});
