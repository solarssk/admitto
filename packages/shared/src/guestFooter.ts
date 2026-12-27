/**
 * The footer of the guest pages and the contact line of the registration mails (v0.8). The organisation chooses a text with three variables and a
 * switch for "Powered by Admitto". ONE composer turns the text into the line for the page and for the mails, so they never say different things.
 *
 * - `text` null is the sentence the product always had ("Questions? Contact NAME at EMAIL."), kept exactly as it was: the page and the mails
 *   write it with their own code, which also copes with a contact that has no name. Nothing here changes it.
 * - `text` "" is no contact line. Any other text is the organisation's own words: plain text, up to 160 characters, with the variables
 *   {contact_name}, {contact_email} and {organisation}. No markup: what the text says is printed as text, and only the address becomes a link.
 * - A line is dropped, never half written: when a variable the text uses has no value, the whole line is left out.
 *
 * Pure and browser-safe: the admin shows the same composition as its preview.
 */

/** The most characters of a footer text (code points, not UTF-16 units): a line of a small print, not a paragraph. */
export const GUEST_FOOTER_TEXT_MAX = 160;

/** The variables a footer text may use, as they are written between braces. */
export const GUEST_FOOTER_VARIABLES = ["contact_name", "contact_email", "organisation"] as const;
export type GuestFooterVariable = (typeof GUEST_FOOTER_VARIABLES)[number];

/** The sentence of a footer that never chose one: what the pages and the mails said before the footer was a setting. */
export const DEFAULT_GUEST_FOOTER_TEXT = "Questions? Contact {contact_name} at {contact_email}.";

/** What an organisation saved. `text`: null is the default sentence, "" is no contact line, anything else is its own text. */
export interface GuestFooter {
  text: string | null;
  powered_by: boolean;
}

/** An organisation that never chose: today's sentence, and the Powered by line shown. */
export const DEFAULT_GUEST_FOOTER: GuestFooter = { text: null, powered_by: true };

/** Why a text was refused, as a stable code the admin maps to a sentence. */
export type GuestFooterTextProblem = "too_long" | "unknown_variable" | "forbidden_character";

const VARIABLE_PATTERN = /\{([^{}]*)\}/g;

/** Control, format and separator characters other than a plain space: a line break, a zero width or bidi mark, a tab. */
const FORBIDDEN_CHARACTERS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Co}]|[^\S ]/u;

const isVariable = (name: string): name is GuestFooterVariable => (GUEST_FOOTER_VARIABLES as readonly string[]).includes(name);

/**
 * The text as the page keeps it: every run of white space (a line break from a text box, a tab, two spaces) is one space, and the ends are trimmed.
 * Done before the text is judged, so a text typed on two lines is one line and a character that is not white space is judged as it is.
 */
export function normalizeGuestFooterText(raw: string): string {
  return raw.replace(/\s+/gu, " ").trim();
}

/** Why a normalised text cannot be kept, or null when it can. */
export function guestFooterTextProblem(text: string): GuestFooterTextProblem | null {
  if (Array.from(text).length > GUEST_FOOTER_TEXT_MAX) return "too_long";
  if (FORBIDDEN_CHARACTERS.test(text)) return "forbidden_character";
  for (const match of text.matchAll(VARIABLE_PATTERN)) {
    if (!isVariable(match[1] ?? "")) return "unknown_variable";
  }
  return null;
}

/**
 * A saved footer read from the database, whatever it holds: a value that is not the shape (it cannot be, while the CHECK of the column stands) reads as the
 * default footer rather than breaking a guest page. A text that is no longer a text the rules keep is the default sentence for the same reason.
 */
export function parseGuestFooter(value: unknown): GuestFooter {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return DEFAULT_GUEST_FOOTER;
  const record = value as Record<string, unknown>;
  const poweredBy: unknown = Object.getOwnPropertyDescriptor(record, "powered_by")?.value;
  const text: unknown = Object.getOwnPropertyDescriptor(record, "text")?.value;
  if (typeof poweredBy !== "boolean") return DEFAULT_GUEST_FOOTER;
  if (text === null) return { text: null, powered_by: poweredBy };
  if (typeof text !== "string") return DEFAULT_GUEST_FOOTER;
  return guestFooterTextProblem(text) === null ? { text, powered_by: poweredBy } : { text: null, powered_by: poweredBy };
}

/**
 * The footer the pages and the mails of an event follow: the event's own when it wrote one, else its organisation's. An event's value is NULL while it
 * follows its organisation, so only NULL (and a row that has no settings at all) falls through to the organisation's.
 */
export function resolveGuestFooter(eventValue: unknown, organisationValue: unknown): GuestFooter {
  return parseGuestFooter(eventValue === null || eventValue === undefined ? organisationValue : eventValue);
}

/** What the variables stand for on one page or in one mail. A variable with no value is "". */
export interface ContactLineValues {
  contact_name: string;
  contact_email: string;
  organisation: string;
}

/** One piece of a composed line: text the organisation wrote, or a variable with the value it has here. */
export type ContactLinePiece =
  | { kind: "text"; text: string }
  | { kind: "variable"; variable: GuestFooterVariable; value: string };

/**
 * The pieces of a line for an organisation's own text, or null when there is no line: the text is empty, or a variable it uses has no value here (the
 * line is dropped, never written with a hole in it). The default sentence is not composed here: its owners write it themselves.
 */
export function composeContactLine(text: string, values: ContactLineValues): ContactLinePiece[] | null {
  if (text.trim() === "") return null;
  const pieces: ContactLinePiece[] = [];
  let last = 0;
  for (const match of text.matchAll(VARIABLE_PATTERN)) {
    const name = match[1] ?? "";
    // An unknown name stays as the text it is: a text saved before a rule was made reads the way it was written.
    if (!isVariable(name)) continue;
    const value: unknown = Object.getOwnPropertyDescriptor(values, name)?.value;
    const trimmed = typeof value === "string" ? value.trim() : "";
    if (trimmed === "") return null;
    if (match.index > last) pieces.push({ kind: "text", text: text.slice(last, match.index) });
    pieces.push({ kind: "variable", variable: name, value: trimmed });
    last = match.index + match[0].length;
  }
  if (last < text.length) pieces.push({ kind: "text", text: text.slice(last) });
  return pieces;
}

/** The pieces as plain text, for a mail and for a preview. */
export function contactLineAsText(pieces: readonly ContactLinePiece[]): string {
  return pieces.map((piece) => (piece.kind === "text" ? piece.text : piece.value)).join("");
}
