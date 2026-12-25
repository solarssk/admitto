import { Badge, resolveStatusMeta, type BadgeVariant } from "@admitto/ui";

/** The tone and words of the last mail of an attendee, shared by the badge and the narrow-screen icon. */
export function mailStatusMeta(status: string | null): { variant: BadgeVariant; label: string } {
  if (!status) return { variant: "neutral", label: "Not sent" };
  // "cancelled" here is always an EmailDelivery status, not the unrelated attendee/RSVP
  // "cancelled" that owns that key in the shared STATUS_MAP (a red error badge) - remap so a
  // deliberately-stopped send doesn't render as a delivery failure.
  const meta = resolveStatusMeta(status === "cancelled" ? "mail_cancelled" : status);
  return { variant: meta.variant, label: meta.label };
}

export function MailStatusBadge({ status }: Readonly<{ status: string | null }>) {
  const meta = mailStatusMeta(status);
  return status ? (
    <Badge variant={meta.variant}>{meta.label}</Badge>
  ) : (
    <Badge variant="neutral" dot={false}>
      {meta.label}
    </Badge>
  );
}
