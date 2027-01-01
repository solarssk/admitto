import { formatEventDate, formatEventDateTime, formatEventTime } from "../utils/event-dates.js";
import type { DeliveryDto } from "../api/types.js";

/** Names the clock of whoever's browser triggered the send, in the tooltip of the time of a delivery (components/EventTime.tsx). */
export const SENDER_CLOCK = "Sender's zone";

/** A time of a delivery on the event's clock as plain text, or "-" when it has not happened: for the text file of its details. */
export function formatDeliveryTimeText(iso: string | null, eventZone: string): string {
  return iso ? formatEventDateTime(iso, eventZone) : "-";
}

export interface DeliveryHistoryTimeParts {
  date: string;
  time: string;
}

/** The date and the clock of a delivery on the event's clock, for the two lines of a row of Attendee Detail's Delivery history, which
 * stacks the date above the time so a long subject/recipient pair on the same line isn't squeezed by one wide combined string. */
export function deliveryHistoryTimeParts(iso: string | null, eventZone: string): DeliveryHistoryTimeParts | null {
  if (!iso) return null;
  return { date: formatEventDate(iso, eventZone), time: formatEventTime(iso, eventZone) };
}

/** StatusBadge (packages/ui) resolves its tone from one flat, cross-domain string map keyed by
 * the raw status value - EmailDelivery's "cancelled" would otherwise collide with the unrelated
 * AttendeeStatus "cancelled" (RSVP cancellation, styled as an error/red badge) and make a
 * deliberately-stopped send render as if it had failed. Remaps to status-map.ts's dedicated
 * "mail_cancelled" key everywhere an EmailDelivery status reaches StatusBadge/MailStatusBadge. */
export function deliveryStatusBadgeKey(status: string): string {
  return status === "cancelled" ? "mail_cancelled" : status;
}

export function purposeLabel(purpose: string): string {
  return purpose === "resend" ? "Resend" : "Initial";
}

/** Tabler icon for a Delivery history row.
 * Failure terminal states use `mail-exclamation` (envelope + !) so the shape itself reads as
 * "something went wrong", not only the red tint. A cancelled row (operator stopped a still-
 * draining batch) gets `ban` - deliberately distinct from a failure, since nothing went wrong.
 * Otherwise the purpose icon stays: ticket for the first send, mail-forward for resends. */
export function deliveryHistoryIcon(
  purpose: string,
  status?: string,
): "ticket" | "mail-forward" | "mail-exclamation" | "ban" {
  if (status === "bounced" || status === "failed" || status === "rejected") {
    return "mail-exclamation";
  }
  if (status === "cancelled") {
    return "ban";
  }
  return purpose === "resend" ? "mail-forward" : "ticket";
}

/** Compact header counters for Attendee Detail → Delivery history (icon + number only).
 * "Sent" covers accepted / sent / delivered (transport accepted or later); bounced is its own
 * terminal status and is not double-counted. Failed / rejected / queued are omitted from the
 * chips so the header stays two short icons on mobile. */
export function countDeliveryOutcomes(
  deliveries: ReadonlyArray<{ status: string }>,
): { sent: number; bounced: number } {
  let sent = 0;
  let bounced = 0;
  for (const d of deliveries) {
    if (d.status === "bounced") bounced += 1;
    else if (d.status === "accepted" || d.status === "sent" || d.status === "delivered") sent += 1;
  }
  return { sent, bounced };
}

export function templateLabel(row: Pick<DeliveryDto, "template_name">): string {
  return row.template_name ?? "Default ticket";
}

/** A row's most relevant single timestamp - whichever terminal/queued state it last reached.
 * Used for the log's one-column-at-a-glance display; full per-field timestamps (queued/
 * accepted/sent/failed) are shown individually in the Delivery Details modal. */
export function rowTimestamp(row: Pick<DeliveryDto, "sent_at" | "accepted_at" | "failed_at" | "queued_at">): string | null {
  return row.sent_at ?? row.accepted_at ?? row.failed_at ?? row.queued_at;
}
