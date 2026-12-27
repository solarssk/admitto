import {
  buildBulletproofButtonHtml,
  buildEmailBoxedSectionHtml,
  buildEmailStatusBadgeImageHtml,
  escapeHtmlText,
} from "@admitto/mail-templates";
import { SEVERITY_COLOR, SEVERITY_LABEL } from "./emailTemplate.js";
import type { NotificationDetail, NotificationSeverity } from "../types.js";

export interface NotificationEmailContentParams {
  severity: NotificationSeverity;
  title: string;
  body: string;
  /** Empty when there is no reader-facing context - the Details box is omitted entirely then. */
  details: NotificationDetail[];
  ctaUrl: string;
  ctaLabel: string;
  /** Absolute URL of this severity's badge PNG (`/assets/notification-badge-{severity}.png`) -
   * resolved by the caller (email.ts already has BASE_URL in scope), not by this function. */
  badgeImageUrl: string;
}

/** The rows of the Details box as a two-column list: the label in grey, the value in black. A table, since that is what every mail client draws the same;
 * a long value wraps inside its own cell. */
function buildDetailsTableHtml(details: NotificationDetail[]): string {
  const rows = details
    .map(
      ({ label, value }) =>
        `<tr><td valign="top" style="width:30%;padding:0 12px 4px 0;font-size:12px;line-height:20px;color:#6b7280;">${escapeHtmlText(label)}</td>` +
        `<td valign="top" style="padding:0 0 4px 0;font-size:12px;line-height:20px;color:#111827;overflow-wrap:anywhere;word-break:break-word;">${escapeHtmlText(value)}</td></tr>`,
    )
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">${rows}</table>`;
}

/** Notification-specific email content: severity badge + title + body (mirrors the mail
 * transport test's own status+title row), an optional "Details" box (mirrors that test's
 * Diagnostics box - a list of label and value rows, not one dense middot-joined sentence), and a
 * CTA button (no transport-test equivalent, stays local here). */
export function buildNotificationEmailBodyHtml(params: NotificationEmailContentParams): string {
  const color = SEVERITY_COLOR[params.severity];

  const statusHtml =
    `<tr><td align="center" style="padding:28px 28px 8px 28px;font-family:Arial,Helvetica,sans-serif;">` +
    buildEmailStatusBadgeImageHtml({
      imageUrl: params.badgeImageUrl,
      labelColor: color,
      labelText: SEVERITY_LABEL[params.severity],
    }) +
    `<div style="margin-top:18px;font-size:22px;font-weight:700;line-height:28px;color:#111827;text-align:center;">${escapeHtmlText(params.title)}</div>` +
    `<div style="margin-top:10px;font-size:15px;line-height:24px;color:#4b5563;text-align:center;max-width:440px;margin-left:auto;margin-right:auto;overflow-wrap:anywhere;word-break:break-word;">${escapeHtmlText(params.body)}</div>` +
    `</td></tr>`;

  const detailsHtml = params.details.length > 0
    ? `<tr><td style="padding:0 28px 20px 28px;font-family:Arial,Helvetica,sans-serif;">` +
      buildEmailBoxedSectionHtml({ label: "Details", innerHtml: buildDetailsTableHtml(params.details) }) +
      `</td></tr>`
    : "";

  const ctaHtml =
    `<tr><td align="center" style="padding:4px 28px 28px 28px;">` +
    buildBulletproofButtonHtml({
      url: params.ctaUrl,
      label: params.ctaLabel,
      backgroundColor: "#066fd1",
      textColor: "#ffffff",
    }) +
    `</td></tr>`;

  return statusHtml + detailsHtml + ctaHtml;
}
