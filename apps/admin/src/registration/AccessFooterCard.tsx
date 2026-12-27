import { useEffect, useRef } from "react";
import type { GuestFooter } from "@admitto/shared";
import { Card } from "@admitto/ui";
import { Reveal } from "../components/Reveal.js";
import { Segmented, type SegmentedOption } from "../components/Segmented.js";
import { GuestFooterFields } from "../settings/GuestFooterCard.js";
import { guestFooterPreview } from "../settings/guestFooterText.js";
import "../settings/guest-footer-card.css";

type Source = "organisation" | "own";

const SOURCE_OPTIONS: ReadonlyArray<SegmentedOption<Source>> = [
  { value: "organisation", label: "Use the organisation’s footer" },
  { value: "own", label: "Write my own" },
];

const INTRO = "The line at the bottom of the registration pages of this event.";
const ORGANISATION_NOTE = "A superadmin changes the organisation’s footer under Organisation settings, Branding.";
const POWERED_TEXT = "A small line at the bottom of this event’s guest pages.";

/** What a guest would read at the bottom of a page that follows the organisation's footer, as one line for the quiet block of the card. */
function organisationPreview(footer: GuestFooter, organisation: string): string {
  const line = guestFooterPreview(footer, organisation);
  const contact = line === null ? "Preview: no contact line." : `Preview: ${line}`;
  const product = footer.powered_by ? "“Powered by Admitto” is shown." : "“Powered by Admitto” is not shown.";
  return `${contact} ${product}`;
}

/**
 * The footer of the guest pages and the registration mails of one event: the organisation's, or the event's own words (`GuestFooterFields`, the same
 * fields as the organisation's card). Choosing "Write my own" starts from what the organisation says, and choosing the organisation's again keeps
 * what was typed for the moment, so a click by mistake loses nothing. The draft lives in the Registration tab with the rest of its settings, and its Save
 * sends it.
 */
export function AccessFooterCard({
  value,
  organisationFooter,
  organisationName,
  error,
  disabled,
  resets,
  onChange,
}: Readonly<{
  /** The footer of the event: its own, or null while it follows the organisation's. */
  value: GuestFooter | null;
  organisationFooter: GuestFooter;
  /** The name a text may use as {organisation}. */
  organisationName: string;
  /** What the rules said of the text, under the field. */
  error: string | null;
  disabled: boolean;
  /** How many times Reset threw the edits of the form away: what the card remembers of them goes with them. */
  resets: number;
  onChange: (next: GuestFooter | null) => void;
}>) {
  const lastOwn = useRef<GuestFooter | null>(null);
  useEffect(() => {
    lastOwn.current = null;
  }, [resets]);
  const source: Source = value === null ? "organisation" : "own";

  function choose(next: Source) {
    if (next === source) return;
    if (next === "own") {
      onChange(lastOwn.current ?? { ...organisationFooter });
      return;
    }
    lastOwn.current = value;
    onChange(null);
  }

  return (
    <Card title="Guest page footer">
      <div className="settings-card-stack guest-footer">
        <p className="settings-card-intro">{INTRO}</p>
        <Segmented ariaLabel="Footer of this event" className="guest-footer__source" options={SOURCE_OPTIONS} value={source} disabled={disabled} onChange={choose} />
        <Reveal open={value === null}>
          {value === null && (
            <div className="settings-card-stack">
              <output className="guest-footer__preview">
                <i className="ti ti-eye" aria-hidden="true" />
                <span>{organisationPreview(organisationFooter, organisationName)}</span>
              </output>
              <p className="at-hint">{ORGANISATION_NOTE}</p>
            </div>
          )}
        </Reveal>
        <Reveal open={value !== null}>
          {value !== null && (
            <div className="settings-card-stack">
              <GuestFooterFields value={value} organisation={organisationName} error={error} disabled={disabled} poweredText={POWERED_TEXT} onChange={onChange} />
            </div>
          )}
        </Reveal>
      </div>
    </Card>
  );
}
