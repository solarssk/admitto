// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_GUEST_FOOTER_TEXT, type GuestFooter } from "@admitto/shared";
import { CODE_MESSAGES } from "../../src/api/operator-api-error.js";
import { GuestFooterCard } from "../../src/settings/GuestFooterCard.js";
import { GUEST_FOOTER_PROBLEM_MESSAGE, guestFooterPreview, guestFooterTextError } from "../../src/settings/guestFooterText.js";

afterEach(() => cleanup());

const own = (text: string | null, powered_by = true): GuestFooter => ({ text, powered_by });

function renderCard(value: GuestFooter, props: Partial<Parameters<typeof GuestFooterCard>[0]> = {}) {
  const onChange = vi.fn();
  render(<GuestFooterCard value={value} organisation="Nethervane Partners" error={null} disabled={false} onChange={onChange} {...props} />);
  return { onChange, field: screen.getByLabelText("Contact line") as HTMLTextAreaElement };
}

describe("the contact line field", () => {
  it("shows the default sentence while the organisation chose none, and what it chose otherwise", () => {
    expect(renderCard(own(null)).field.value).toBe(DEFAULT_GUEST_FOOTER_TEXT);
    cleanup();
    expect(renderCard(own("Questions? Write to {contact_email}.")).field.value).toBe("Questions? Write to {contact_email}.");
    cleanup();
    expect(renderCard(own("")).field.value).toBe("");
  });

  it("says in one sentence what it takes: plain text, the limit, the variables, and what empty means", () => {
    renderCard(own(null));

    // The last words are joined with a no-break space, so that a line never ends on one word alone.
    const hint = (document.querySelector(".at-hint")?.textContent ?? "").replaceAll("\u00a0", " ");
    expect(hint).toBe("Plain text, up to 160 characters. Variables: {contact_name}, {contact_email}, {organisation}. Empty: no contact line.");
    expect(hint.split(/\s+/).length).toBeLessThanOrEqual(25);
  });

  it("tells the panel about each edit, with the switch as it was", () => {
    const { onChange, field } = renderCard(own("Old", false));

    fireEvent.change(field, { target: { value: "Questions about parking? Write to {contact_email}." } });

    expect(onChange).toHaveBeenCalledWith({ text: "Questions about parking? Write to {contact_email}.", powered_by: false });
  });

  it("keeps the default sentence typed out as the default, so it keeps following the product's own words", () => {
    const { onChange, field } = renderCard(own("Something else"));

    fireEvent.change(field, { target: { value: DEFAULT_GUEST_FOOTER_TEXT } });

    expect(onChange).toHaveBeenCalledWith({ text: null, powered_by: true });
  });

  it("makes an emptied field no contact line, not the default sentence", () => {
    const { onChange, field } = renderCard(own(null));

    fireEvent.change(field, { target: { value: "" } });

    expect(onChange).toHaveBeenCalledWith({ text: "", powered_by: true });
  });

  it("shows what is wrong under the field, marks it invalid, and replaces the hint", () => {
    const { field } = renderCard(own("x"), { error: "The contact line is too long. Use 160 characters or fewer." });

    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(field.getAttribute("aria-describedby")!)?.textContent).toBe("The contact line is too long. Use 160 characters or fewer.");
    expect(document.querySelector(".at-hint--error")).not.toBeNull();
  });

  it("says what is wrong as an alert, so that a screen reader announces it when a save is refused, and has no alert while nothing is wrong", () => {
    const { rerender } = render(<GuestFooterCard value={own("x")} organisation="Nethervane Partners" error={null} disabled={false} onChange={vi.fn()} />);
    expect(screen.queryByRole("alert")).toBeNull();

    rerender(<GuestFooterCard value={own("x")} organisation="Nethervane Partners" error="The contact line is too long. Use 160 characters or fewer." disabled={false} onChange={vi.fn()} />);

    expect(screen.getByRole("alert").textContent).toBe("The contact line is too long. Use 160 characters or fewer.");
    expect(document.querySelector(".at-hint:not(.at-hint--error)")).toBeNull();
  });

  it("is off while the panel saves", () => {
    const { field } = renderCard(own("x"), { disabled: true });

    expect(field.disabled).toBe(true);
    expect((screen.getByRole("switch", { name: "Show “Powered by Admitto”" }) as HTMLInputElement).disabled).toBe(true);
  });
});

describe("the preview", () => {
  const preview = () => screen.getByRole("status").textContent;

  it("writes today's sentence for a sample contact while the organisation chose none", () => {
    renderCard(own(null));

    expect(preview()).toBe("Preview: Questions? Contact Sample Organizer at organizer@example.com.");
  });

  it("writes the text with the variables filled in, with the name of the organisation as typed above", () => {
    renderCard(own("{organisation}: write to {contact_email}."), { organisation: "Cavelmoor Ltd" });

    expect(preview()).toBe("Preview: Cavelmoor Ltd: write to organizer@example.com.");
  });

  it("says there is no contact line for an empty text, and for a variable that has no value", () => {
    renderCard(own(""));
    expect(preview()).toBe("Preview: no contact line.");
    cleanup();
    renderCard(own("{organisation} welcomes you."), { organisation: "   " });
    expect(preview()).toBe("Preview: no contact line.");
  });

  it("reads a text the way a page will: white space collapsed", () => {
    expect(guestFooterPreview(own("Questions?\n\n  Write   to {contact_email}."), "Org")).toBe("Questions? Write to organizer@example.com.");
  });

  it("is a quiet block of the card, not a notice", () => {
    renderCard(own(null));

    expect(document.querySelector(".at-notice")).toBeNull();
    expect(document.querySelector(".guest-footer__preview .ti-eye")).not.toBeNull();
  });
});

describe("the Powered by switch", () => {
  it("is on for the default footer, and says what it shows", () => {
    renderCard(own(null));

    const toggle = screen.getByRole("switch", { name: "Show “Powered by Admitto”" }) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    expect(screen.getByText("A small line at the bottom of every guest page.")).toBeTruthy();
  });

  it("tells the panel when it is turned off, with the text as it was", () => {
    const { onChange } = renderCard(own("Questions?"));

    fireEvent.click(screen.getByRole("switch", { name: "Show “Powered by Admitto”" }));

    expect(onChange).toHaveBeenCalledWith({ text: "Questions?", powered_by: false });
  });
});

describe("guestFooterTextError", () => {
  it("is nothing for the default sentence, an empty text, and a text the rules keep", () => {
    expect(guestFooterTextError(own(null))).toBeNull();
    expect(guestFooterTextError(own(""))).toBeNull();
    expect(guestFooterTextError(own("Questions? Write to {contact_email}."))).toBeNull();
    expect(guestFooterTextError(own("a".repeat(160)))).toBeNull();
  });

  it("judges a text as the server does, after the white space is collapsed", () => {
    expect(guestFooterTextError(own(`${"a ".repeat(60)}\n\n\n${"b ".repeat(10)}`))).toBeNull();
    expect(guestFooterTextError(own("a".repeat(161)))).toBe(GUEST_FOOTER_PROBLEM_MESSAGE.too_long);
    expect(guestFooterTextError(own("Write to {email}."))).toBe(GUEST_FOOTER_PROBLEM_MESSAGE.unknown_variable);
    expect(guestFooterTextError(own("Write\u200bto us"))).toBe(GUEST_FOOTER_PROBLEM_MESSAGE.forbidden_character);
  });

  it("says the same words as the server's answer for the same problem", () => {
    expect(GUEST_FOOTER_PROBLEM_MESSAGE.too_long).toBe(CODE_MESSAGES["guest_footer_too_long"]);
    expect(GUEST_FOOTER_PROBLEM_MESSAGE.unknown_variable).toBe(CODE_MESSAGES["guest_footer_unknown_variable"]);
    expect(GUEST_FOOTER_PROBLEM_MESSAGE.forbidden_character).toBe(CODE_MESSAGES["guest_footer_forbidden_character"]);
  });

  it.each(Object.values(GUEST_FOOTER_PROBLEM_MESSAGE))("keeps the sentence short: %s", (sentence) => {
    expect(sentence.split(/\s+/).length).toBeLessThanOrEqual(25);
  });
});
