// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GuestFooter } from "@admitto/shared";
import { AccessFooterCard } from "../../src/registration/AccessFooterCard.js";
import { plain } from "../test-utils.js";

const ORGANISATION_CHOICE = "Use the organisation’s footer";
const OWN_CHOICE = "Write my own";
const DEFAULT_SENTENCE = "Questions? Contact {contact_name} at {contact_email}.";
const ORGANISATION: GuestFooter = { text: "Write to {contact_email}.", powered_by: false };

/** The card with a draft of its own, as the Registration tab holds it: what the card reports is the next value of the draft. */
function Harness({
  initial,
  organisationFooter = ORGANISATION,
  error = null,
  disabled = false,
  spy,
}: Readonly<{ initial: GuestFooter | null; organisationFooter?: GuestFooter; error?: string | null; disabled?: boolean; spy: (next: GuestFooter | null) => void }>) {
  const [value, setValue] = useState<GuestFooter | null>(initial);
  const [resets, setResets] = useState(0);
  return (
    <>
      <AccessFooterCard
        value={value}
        organisationFooter={organisationFooter}
        organisationName="Nethervane Partners"
        error={error}
        disabled={disabled}
        resets={resets}
        onChange={(next) => {
          spy(next);
          setValue(next);
        }}
      />
      {/* What Reset of the Registration tab does: the draft goes back to what it was, and the form says so. */}
      <button
        type="button"
        onClick={() => {
          setValue(initial);
          setResets((count) => count + 1);
        }}
      >
        Reset the draft
      </button>
    </>
  );
}

function renderCard(props: Partial<Parameters<typeof Harness>[0]> = {}) {
  const spy = vi.fn();
  render(<Harness initial={null} spy={spy} {...props} />);
  return spy;
}

const choice = (name: string) => screen.getByRole("radio", { name }) as HTMLButtonElement;
const field = () => screen.queryByLabelText("Contact line") as HTMLTextAreaElement | null;
const preview = () => plain(document.querySelector("output.guest-footer__preview")?.textContent);
const product = () => screen.queryByRole("switch", { name: "Show “Powered by Admitto”" }) as HTMLInputElement | null;

afterEach(() => {
  cleanup();
});

describe("AccessFooterCard", () => {
  it("is a card named Guest page footer, with one sentence and a choice of two: the organisation's footer or the event's own", () => {
    renderCard();

    expect(screen.getByText("Guest page footer", { selector: ".at-card__title" })).toBeTruthy();
    expect(screen.getByText("The line at the bottom of the registration pages of this event.")).toBeTruthy();
    const group = screen.getByRole("radiogroup", { name: "Footer of this event" });
    expect(within(group).getAllByRole("radio").map((radio) => radio.textContent)).toEqual([ORGANISATION_CHOICE, OWN_CHOICE]);
  });

  it("follows the organisation while the event has none: what its footer says for a sample contact, whether the product line shows, and no field", () => {
    renderCard();

    expect(choice(ORGANISATION_CHOICE).getAttribute("aria-checked")).toBe("true");
    expect(choice(OWN_CHOICE).getAttribute("aria-checked")).toBe("false");
    expect(preview()).toBe("Preview: Write to organizer@example.com. “Powered by Admitto” is not shown.");
    // The preview stands alone: a switch, one box and nothing under it.
    expect(screen.queryByText(/A superadmin changes the organisation/)).toBeNull();
    expect(field()).toBeNull();
    expect(product()).toBeNull();
  });

  it("says the product line shows when the organisation left it on, and today's sentence when the organisation chose no text", () => {
    renderCard({ organisationFooter: { text: null, powered_by: true } });

    expect(preview()).toBe("Preview: Questions? Contact Sample Organizer at organizer@example.com. “Powered by Admitto” is shown.");
  });

  it("says there is no contact line when the organisation chose none, and writes its name for {organisation}", () => {
    renderCard({ organisationFooter: { text: "", powered_by: true } });
    expect(preview()).toBe("Preview: no contact line. “Powered by Admitto” is shown.");
    cleanup();

    renderCard({ organisationFooter: { text: "{organisation}: ask {contact_name}.", powered_by: true } });
    expect(preview()).toBe("Preview: Nethervane Partners: ask Sample Organizer. “Powered by Admitto” is shown.");
  });

  it("starts the event's own footer from the organisation's words and switch, as a copy that the organisation does not share", () => {
    const spy = renderCard();

    fireEvent.click(choice(OWN_CHOICE));

    expect(spy).toHaveBeenCalledTimes(1);
    const next = spy.mock.calls[0]?.[0] as GuestFooter;
    expect(next).toEqual(ORGANISATION);
    expect(next).not.toBe(ORGANISATION);
    expect(field()?.value).toBe("Write to {contact_email}.");
    expect(product()?.checked).toBe(false);
    expect(screen.queryByText(/A superadmin changes the organisation/)).toBeNull();
  });

  it("starts from today's sentence when the organisation chose none", () => {
    const spy = renderCard({ organisationFooter: { text: null, powered_by: true } });

    fireEvent.click(choice(OWN_CHOICE));

    expect(spy).toHaveBeenCalledWith({ text: null, powered_by: true });
    expect(field()?.value).toBe(DEFAULT_SENTENCE);
  });

  it("gives the footer back to the organisation with null", () => {
    const spy = renderCard({ initial: { text: "Our own words.", powered_by: true } });

    fireEvent.click(choice(ORGANISATION_CHOICE));

    expect(spy).toHaveBeenCalledWith(null);
    expect(field()).toBeNull();
    expect(choice(ORGANISATION_CHOICE).getAttribute("aria-checked")).toBe("true");
  });

  it("keeps what was typed while the choice goes to the organisation's footer and back, so a click by mistake loses nothing", () => {
    const spy = renderCard({ initial: { text: "Our own words.", powered_by: false } });

    fireEvent.click(choice(ORGANISATION_CHOICE));
    fireEvent.click(choice(OWN_CHOICE));

    expect(spy).toHaveBeenLastCalledWith({ text: "Our own words.", powered_by: false });
    expect(field()?.value).toBe("Our own words.");
  });

  it("forgets what was typed when the form is reset, so choosing its own footer again starts from the organisation's words", () => {
    const spy = renderCard();
    fireEvent.click(choice(OWN_CHOICE));
    fireEvent.change(field() as HTMLTextAreaElement, { target: { value: "Words that Reset throws away." } });
    fireEvent.click(choice(ORGANISATION_CHOICE));

    fireEvent.click(screen.getByRole("button", { name: "Reset the draft" }));
    fireEvent.click(choice(OWN_CHOICE));

    expect(spy).toHaveBeenLastCalledWith(ORGANISATION);
    expect(field()?.value).toBe(ORGANISATION.text);
  });

  it("does nothing when the choice that is made is pressed again", () => {
    const spy = renderCard();

    fireEvent.click(choice(ORGANISATION_CHOICE));
    expect(spy).not.toHaveBeenCalled();

    fireEvent.click(choice(OWN_CHOICE));
    spy.mockClear();
    fireEvent.click(choice(OWN_CHOICE));
    expect(spy).not.toHaveBeenCalled();
  });

  it("reports the words as they are typed, and the switch of the product line, and shows the line a guest would read, with the name of the organisation", () => {
    const spy = renderCard({ initial: { text: "Write to {contact_email}.", powered_by: true } });

    fireEvent.change(field() as HTMLTextAreaElement, { target: { value: "{organisation}: write to {contact_email}." } });
    expect(spy).toHaveBeenLastCalledWith({ text: "{organisation}: write to {contact_email}.", powered_by: true });
    expect(preview()).toBe("Preview: Nethervane Partners: write to organizer@example.com.");

    fireEvent.click(product() as HTMLInputElement);
    expect(spy).toHaveBeenLastCalledWith({ text: "{organisation}: write to {contact_email}.", powered_by: false });
    expect(screen.getByText("A small line at the bottom of this event’s guest pages.")).toBeTruthy();
  });

  it("keeps the default sentence as the default when it is typed out whole", () => {
    const spy = renderCard({ initial: { text: "Something else.", powered_by: true } });

    fireEvent.change(field() as HTMLTextAreaElement, { target: { value: DEFAULT_SENTENCE } });

    expect(spy).toHaveBeenLastCalledWith({ text: null, powered_by: true });
  });

  it("says what is wrong with the words under the field, and marks the field", () => {
    renderCard({ initial: { text: "a".repeat(161), powered_by: true }, error: "The contact line is too long. Use 160 characters or fewer." });

    expect(screen.getByText("The contact line is too long. Use 160 characters or fewer.")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("The contact line is too long. Use 160 characters or fewer.");
    expect(field()?.getAttribute("aria-invalid")).toBe("true");
  });

  it("is off, with the choice, the field and the switch, while the panel is", () => {
    renderCard({ initial: { text: "Our own words.", powered_by: true }, disabled: true });

    expect(choice(ORGANISATION_CHOICE).disabled).toBe(true);
    expect(choice(OWN_CHOICE).disabled).toBe(true);
    expect(field()?.disabled).toBe(true);
    expect(product()?.disabled).toBe(true);
  });
});
