import { escapeHtml } from "./html.js";

/**
 * ADR 0044 lifecycle notices. They are content-free: the organization name, the exact deadline and the ordinary sign-in
 * address only. They never name documents, members, the reason or the person who scheduled deletion.
 */
export type OrganizationLifecycleEmail =
  | { kind: "SCHEDULED"; to: string; recipientName: string; organizationName: string; deleteAfter: Date; signInUrl: string }
  | { kind: "CANCELLED"; to: string; recipientName: string; organizationName: string; signInUrl: string };

export interface OrganizationLifecycleMailer {
  sendOrganizationLifecycleNotice(message: OrganizationLifecycleEmail): Promise<void>;
}

/** The exact UTC deadline, for example "1 January 2027, 08:00 UTC". */
export function formatLifecycleDeadline(value: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit",
    minute: "2-digit", hourCycle: "h23", timeZone: "UTC" }).formatToParts(value);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("day")} ${part("month")} ${part("year")}, ${part("hour")}:${part("minute")} UTC`;
}

export function organizationLifecycleSubject(message: OrganizationLifecycleEmail): string {
  return message.kind === "SCHEDULED"
    ? `${message.organizationName} is scheduled for deletion on Arden`
    : `Deletion of ${message.organizationName} on Arden was cancelled`;
}

function paragraphs(message: OrganizationLifecycleEmail): string[] {
  if (message.kind === "SCHEDULED") {
    return [
      `The installation administrator scheduled ${message.organizationName} for deletion.`,
      "You can no longer open this organization or its content on Arden, including your private items in it. "
        + "Your Arden account and your other organizations are not affected.",
      `Deletion can be cancelled until ${formatLifecycleDeadline(message.deleteAfter)}. After that, the organization `
        + "and everything in it are permanently erased.",
      "If you think this is a mistake, contact your organization's administrator.",
    ];
  }
  return [
    `The scheduled deletion of ${message.organizationName} was cancelled. The organization returns to the state it `
      + "had before deletion was scheduled.",
    "Invitations that were pending when deletion was scheduled remain cancelled.",
  ];
}

export function renderOrganizationLifecycleText(message: OrganizationLifecycleEmail): string {
  return [`Hello ${message.recipientName},`, ...paragraphs(message), `Sign in: ${message.signInUrl}`].join("\n\n");
}

export function renderOrganizationLifecycleHtml(message: OrganizationLifecycleEmail): string {
  const safeUrl = /^https?:\/\//i.test(message.signInUrl) ? escapeHtml(message.signInUrl) : "#";
  const body = paragraphs(message).map((text) =>
    `<p style="margin: 0 0 16px 0; font-size: 14px; line-height: 1.6; color: #d4d5d5;">${escapeHtml(text)}</p>`).join("");
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(organizationLifecycleSubject(message))}</title></head>
<body style="margin: 0; padding: 32px 16px; background-color: #1c1e20; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #f4f3ef;">
  <div style="max-width: 560px; margin: 0 auto; background-color: #242628; border: 1px solid #33373a; border-radius: 8px; padding: 28px 32px;">
    <p style="margin: 0 0 16px 0; font-size: 14px; color: #f4f3ef;">Hello ${escapeHtml(message.recipientName)},</p>
    ${body}
    <p style="margin: 24px 0 0 0; font-size: 14px;"><a href="${safeUrl}" style="color: #e7b970;">Sign in to Arden</a></p>
  </div>
</body>
</html>`;
}
