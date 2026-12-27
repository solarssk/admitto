import { useId } from "react";
import {
  DEFAULT_GUEST_FOOTER_TEXT,
  GUEST_FOOTER_TEXT_MAX,
  GUEST_FOOTER_VARIABLES,
  composeContactLine,
  contactLineAsText,
  guestFooterTextProblem,
  normalizeGuestFooterText,
  type GuestFooter,
  type GuestFooterTextProblem,
} from "@admitto/shared";
import { Card, Switch } from "@admitto/ui";
import { keepLastWords } from "../utils/keep-last-words.js";
import "./guest-footer-card.css";

const INTRO = "The line at the bottom of the registration pages of every event. Write nothing in it that must stay private.";
const VARIABLES = GUEST_FOOTER_VARIABLES.map((name) => `{${name}}`).join(", ");
const HINT = `Plain text, up to ${GUEST_FOOTER_TEXT_MAX} characters. Variables: ${VARIABLES}. Empty: no contact line.`;
const POWERED_TITLE = "Show “Powered by Admitto”";
const POWERED_TEXT = "A small line at the bottom of every guest page.";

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

/**
 * The footer of the guest pages, for the whole organisation: the contact line (a text with three variables) and the "Powered by Admitto" switch.
 * The field shows the default sentence while the organisation chose none, and an empty field is no contact line. The draft lives in the Branding
 * panel with the rest of its settings, and its Save sends it.
 */
export function GuestFooterCard({
  value,
  organisation,
  error,
  disabled,
  onChange,
}: Readonly<{
  value: GuestFooter;
  /** The name the text may use as {organisation}: the one in the draft of the panel, so the preview follows what is typed above. */
  organisation: string;
  /** What the server or the rules said of the text, under the field. */
  error: string | null;
  disabled: boolean;
  onChange: (next: GuestFooter) => void;
}>) {
  const id = useId();
  const noteId = `${id}-note`;
  const preview = guestFooterPreview(value, organisation);
  return (
    <Card title="Guest page footer">
      <div className="settings-card-stack guest-footer">
        <p className="settings-card-intro">{INTRO}</p>
        <div className="at-field">
          <label className="at-label" htmlFor={id}>
            Contact line
          </label>
          <textarea
            id={id}
            className={`at-textarea${error ? " at-textarea--invalid" : ""}`}
            rows={2}
            value={value.text ?? DEFAULT_GUEST_FOOTER_TEXT}
            disabled={disabled}
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            aria-describedby={noteId}
            // The default sentence typed out is the default: it keeps following the product's own words.
            onChange={(event) => onChange({ ...value, text: event.target.value === DEFAULT_GUEST_FOOTER_TEXT ? null : event.target.value })}
          />
          {/* The error is its own element with the alert role, so that a screen reader says it when a save is refused; the hint stays outside it. The keys make it a new element. */}
          {error ? (
            <span key="error" id={noteId} className="at-hint at-hint--error" role="alert">
              {error}
            </span>
          ) : (
            <span key="hint" id={noteId} className="at-hint">
              {keepLastWords(HINT)}
            </span>
          )}
        </div>
        <output className="guest-footer__preview">
          <i className="ti ti-eye" aria-hidden="true" />
          <span>{preview === null ? "Preview: no contact line." : `Preview: ${preview}`}</span>
        </output>
        <div className="settings-row settings-row--switch">
          <div className="settings-row__text">
            <strong>{POWERED_TITLE}</strong>
            <p>{POWERED_TEXT}</p>
          </div>
          <Switch
            checked={value.powered_by}
            disabled={disabled}
            aria-label={POWERED_TITLE}
            onChange={(event) => onChange({ ...value, powered_by: event.target.checked })}
          />
        </div>
      </div>
    </Card>
  );
}
