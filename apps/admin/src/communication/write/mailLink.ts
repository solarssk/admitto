/** What the address a person typed comes to: the `href` to set, or the message that says why it is not allowed. */
export type MailLinkResolution = { href: string } | { error: string };

const SCHEME_AT_START = /^[a-z][a-z0-9+.-]*:/i;
const ALLOWED_SCHEME = /^(?:https?|mailto|tel):/i;
const VARIABLE_AT_START = /^\{\{[a-z][a-z0-9_]*\}\}/;
// A control character. A browser drops the first ones of an address before it reads the scheme, so `\u0001javascript:` is a script
// address that a check of the start of the text does not see.
const HIDDEN_CHARACTER = /\p{Cc}/u;
// The part after the @ stops at its first dot, so an address matches in one way only (a pattern that may split at any dot takes
// quadratic time on a long address).
const EMAIL = /^[^\s@{}]+@[^\s@{}.]+\.[^\s@{}]+$/;

export const MAIL_LINK_NOT_ALLOWED = "Use an https://, mailto: or tel: address, or a variable such as {{ticket_url}}.";

/**
 * What a mail may link to: a variable (the address is filled in when the mail is sent), an http(s), mailto or tel address.
 * An address typed without a scheme gets one, as in the legal text editor: `https://`, or `mailto:` for an email address.
 */
export function mailLinkFromInput(raw: string): MailLinkResolution {
  const text = raw.trim();
  if (text === "") return { error: "Enter a link address." };
  // Before the variable: a variable followed by a space or a hidden character is not an address either.
  if (/\s/.test(text)) return { error: "A link address has no spaces." };
  if (HIDDEN_CHARACTER.test(text)) return { error: "A link address has no hidden characters." };
  if (VARIABLE_AT_START.test(text)) return { href: text };
  if (SCHEME_AT_START.test(text)) return ALLOWED_SCHEME.test(text) ? { href: text } : { error: MAIL_LINK_NOT_ALLOWED };
  return { href: EMAIL.test(text) ? `mailto:${text}` : `https://${text}` };
}
