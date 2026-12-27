import { useId } from "react";
import { DEFAULT_GUEST_FOOTER_TEXT, GUEST_FOOTER_TEXT_MAX, GUEST_FOOTER_VARIABLES, type GuestFooter } from "@admitto/shared";
import { Card, Switch } from "@admitto/ui";
import { keepLastWords } from "../utils/keep-last-words.js";
import { guestFooterPreview } from "./guestFooterText.js";
import "./guest-footer-card.css";

const INTRO = "The line at the bottom of the registration pages of every event. An event can write its own. Write nothing private in either line.";
const VARIABLES = GUEST_FOOTER_VARIABLES.map((name) => `{${name}}`).join(", ");
const HINT = `Plain text, up to ${GUEST_FOOTER_TEXT_MAX} characters. Variables: ${VARIABLES}. Empty: no contact line.`;
const POWERED_TITLE = "Show “Powered by Admitto”";
const POWERED_TEXT = "A small line at the bottom of every guest page.";

/**
 * The fields of a footer: the contact line (a text with three variables, shown as the default sentence while none was chosen, and empty for no contact
 * line), what a guest would read of it, and the "Powered by Admitto" switch. The card of the organisation and the card of an event that writes its own
 * both draw them, so the two never differ. It draws its parts without a wrapper: the card around it lays them out.
 */
export function GuestFooterFields({
  value,
  organisation,
  error,
  disabled,
  poweredText,
  onChange,
}: Readonly<{
  value: GuestFooter;
  /** The name the text may use as {organisation}: the one in the draft of the panel, so the preview follows what is typed above. */
  organisation: string;
  /** What the server or the rules said of the text, under the field. */
  error: string | null;
  disabled: boolean;
  /** What the switch says under its title: whose guest pages the product line is at the bottom of. */
  poweredText: string;
  onChange: (next: GuestFooter) => void;
}>) {
  const id = useId();
  const noteId = `${id}-note`;
  const preview = guestFooterPreview(value, organisation);
  return (
    <>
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
          <p>{poweredText}</p>
        </div>
        <Switch
          checked={value.powered_by}
          disabled={disabled}
          aria-label={POWERED_TITLE}
          onChange={(event) => onChange({ ...value, powered_by: event.target.checked })}
        />
      </div>
    </>
  );
}

/**
 * The footer of the guest pages, for the whole organisation: the contact line and the "Powered by Admitto" switch (`GuestFooterFields`). The draft
 * lives in the Branding panel with the rest of its settings, and its Save sends it.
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
  return (
    <Card title="Guest page footer">
      <div className="settings-card-stack guest-footer">
        <p className="settings-card-intro">{INTRO}</p>
        <GuestFooterFields value={value} organisation={organisation} error={error} disabled={disabled} poweredText={POWERED_TEXT} onChange={onChange} />
      </div>
    </Card>
  );
}
