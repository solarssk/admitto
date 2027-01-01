import { TICKET_TYPE_COLORS, Tooltip, type BadgeVariant } from "@admitto/ui";
import type { TicketTypeDto } from "../api/types.js";
import { mailStatusMeta } from "./mailStatusBadge.js";

const VARIANT_COLOR: Record<BadgeVariant, string> = {
  neutral: "var(--text-muted)",
  primary: "var(--primary-active)",
  ok: "var(--status-ok-fg)",
  warn: "var(--status-warn-fg)",
  error: "var(--status-error-fg)",
  info: "var(--status-info-fg)",
  confirmed: "var(--status-confirmed-fg)",
  vip: "var(--status-vip-fg)",
};

/** The last mail of an attendee as one icon (tone = state, words in the tooltip): the Mail column of a screen too narrow for it. */
export function MailStatusIcon({ status }: Readonly<{ status: string | null }>) {
  const { variant, label } = mailStatusMeta(status);
  const text = `Mail: ${label}`;
  return (
    <Tooltip content={text}>
      <i // NOSONAR - no native tag conveys "img" semantics for a font-glyph icon
        role="img"
        className="ti ti-mail attendees-list__icon"
        style={{ color: VARIANT_COLOR[variant] }}
        aria-label={text}
      />
    </Tooltip>
  );
}

/** The ticket type as an icon in its colour (the name in the tooltip): the Ticket column of a screen too narrow for the badge. */
export function TicketTypeIcon({
  ticketType,
  catalog,
}: Readonly<{ ticketType: string | null; catalog: TicketTypeDto[] }>) {
  const found = ticketType ? catalog.find((t) => t.key === ticketType) : undefined;
  const label = ticketType ? (found?.label ?? ticketType) : "No ticket type";
  const color = TICKET_TYPE_COLORS[found?.color ?? "gray"] ?? TICKET_TYPE_COLORS.gray;
  return (
    <Tooltip content={label}>
      <i // NOSONAR - no native tag conveys "img" semantics for a font-glyph icon
        role="img"
        className="ti ti-ticket attendees-list__icon"
        style={{ color: ticketType ? color.solid : "var(--text-muted)" }}
        aria-label={label}
      />
    </Tooltip>
  );
}
