import type { PrismaClient } from "@admitto/db";
import { composeContactLine, contactLineAsText, resolveGuestFooter, type GuestFooter } from "@admitto/shared";

export interface ContactTemplateVars {
  contact_name: string;
  contact_email: string;
  /** A whole sentence, or "" when there is no contact, so a mail never reads "Contact  at .". */
  contact_line: string;
}

/**
 * The sentence for `contact_line`. An organisation that never chose a text (`footer.text` null) keeps the sentence the mails always had; one that wrote
 * its own gets that text, composed by the same function as the guest pages' footer (@admitto/shared), so a page and a mail never say different things.
 * "" is no line, also for a text whose variable has no value here.
 */
function lineFor(footer: GuestFooter, name: string, email: string, organisation: string): string {
  if (footer.text === null) return email ? `Questions? Contact ${name} at ${email}.` : "";
  const pieces = composeContactLine(footer.text, { contact_name: name, contact_email: email, organisation });
  return pieces === null ? "" : contactLineAsText(pieces);
}

function withLine(name: string, email: string, footer: GuestFooter, organisation: string): ContactTemplateVars {
  return {
    contact_name: name,
    contact_email: email,
    contact_line: lineFor(footer, name, email, organisation),
  };
}

/**
 * Who a guest writes to (D-B12): the first event contact with an e-mail address, by `sort_order`;
 * otherwise the organization's support contact (its name, else the organization's own name).
 * Both values are empty when neither exists - a registration mail never invents an address.
 * `contact_line` follows the footer of the guest pages of the event: the event's own (`EventRegistrationSettings.guest_footer`), else the one its
 * organization chose (`Organization.guest_footer`).
 */
export async function resolveEventContactVars(
  eventId: string,
  prisma: PrismaClient,
): Promise<ContactTemplateVars> {
  const [contact, event] = await Promise.all([
    prisma.eventContact.findFirst({
      where: { event_id: eventId, email: { not: null }, NOT: { email: "" } },
      orderBy: [{ sort_order: "asc" }, { created_at: "asc" }, { id: "asc" }],
      select: { name: true, email: true },
    }),
    prisma.event.findUnique({
      where: { id: eventId },
      select: {
        organization: {
          select: { name: true, support_contact_name: true, support_contact_email: true, guest_footer: true },
        },
        registration_settings: { select: { guest_footer: true } },
      },
    }),
  ]);
  const org = event?.organization;
  const footer = resolveGuestFooter(event?.registration_settings?.guest_footer, org?.guest_footer);
  const organisation = org?.name ?? "";

  if (contact?.email) {
    return withLine(contact.name, contact.email, footer, organisation);
  }
  if (org?.support_contact_email) {
    return withLine(org.support_contact_name || org.name, org.support_contact_email, footer, organisation);
  }
  return withLine("", "", footer, organisation);
}
