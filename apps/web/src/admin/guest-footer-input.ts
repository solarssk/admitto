/**
 * A footer of a request, judged by the one set of rules (`@admitto/shared`, guestFooter.ts), for the two places that save one: the organisation's
 * (./setup-org-branding-routes.ts) and the event's (./event-registration-settings-routes.ts). The text is kept as the page shows it (white space
 * collapsed, ends trimmed), and a text that is the default sentence is kept as the default (null), so it keeps following the product's own words.
 */
import {
  DEFAULT_GUEST_FOOTER_TEXT,
  guestFooterTextProblem,
  normalizeGuestFooterText,
  type GuestFooter,
} from "@admitto/shared";

/** A footer text the rules refuse, as the code the admin maps to a sentence (422). */
export type GuestFooterErrorCode = "guest_footer_too_long" | "guest_footer_unknown_variable" | "guest_footer_forbidden_character";

const FOOTER_PROBLEM_CODE = {
  too_long: "guest_footer_too_long",
  unknown_variable: "guest_footer_unknown_variable",
  forbidden_character: "guest_footer_forbidden_character",
} as const;

/** The footer to keep, or the code of the rule its text breaks. */
export function keepGuestFooter(input: GuestFooter): { footer: GuestFooter } | { code: GuestFooterErrorCode } {
  if (input.text === null) return { footer: { text: null, powered_by: input.powered_by } };
  const normalized = normalizeGuestFooterText(input.text);
  const problem = guestFooterTextProblem(normalized);
  if (problem !== null) return { code: FOOTER_PROBLEM_CODE[problem] };
  return { footer: { text: normalized === DEFAULT_GUEST_FOOTER_TEXT ? null : normalized, powered_by: input.powered_by } };
}
