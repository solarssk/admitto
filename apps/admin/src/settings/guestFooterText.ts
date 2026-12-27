import {
  GUEST_FOOTER_TEXT_MAX,
  composeContactLine,
  contactLineAsText,
  guestFooterTextProblem,
  normalizeGuestFooterText,
  type GuestFooter,
  type GuestFooterTextProblem,
} from "@admitto/shared";

/** A contact the preview writes the line for: an invented one, since a footer is the same text for every event and each event has its own contact. */
const SAMPLE_CONTACT = { contact_name: "Sample Organizer", contact_email: "organizer@example.com" } as const;

/** What a text that cannot be kept says, in the words of the server's answer for it (operator-api-error.ts, which a test holds equal to these). */
export const GUEST_FOOTER_PROBLEM_MESSAGE: Readonly<Record<GuestFooterTextProblem, string>> = {
  too_long: `The contact line is too long. Use ${GUEST_FOOTER_TEXT_MAX} characters or fewer.`,
  unknown_variable: "The contact line uses a variable that does not exist. Use {contact_name}, {contact_email} or {organisation}.",
  forbidden_character: "The contact line has a character that cannot be shown. Remove it and try again.",
};

/** The sentence under the field when the text cannot be kept, or null when it can. The same rules as the server's, so a save is not sent for nothing. */
export function guestFooterTextError(footer: GuestFooter): string | null {
  if (footer.text === null) return null;
  const problem = guestFooterTextProblem(normalizeGuestFooterText(footer.text));
  return problem === null ? null : GUEST_FOOTER_PROBLEM_MESSAGE[problem];
}

/** The line as a guest would read it, for the contact of the sample, or null when there would be none (an empty text, or a variable it uses has no value). */
export function guestFooterPreview(footer: GuestFooter, organisation: string): string | null {
  if (footer.text === null) return `Questions? Contact ${SAMPLE_CONTACT.contact_name} at ${SAMPLE_CONTACT.contact_email}.`;
  const pieces = composeContactLine(normalizeGuestFooterText(footer.text), { ...SAMPLE_CONTACT, organisation: organisation.trim() });
  return pieces === null ? null : contactLineAsText(pieces);
}
