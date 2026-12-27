import { describe, expect, it } from "vitest";
import {
  DEFAULT_GUEST_FOOTER,
  DEFAULT_GUEST_FOOTER_TEXT,
  GUEST_FOOTER_TEXT_MAX,
  composeContactLine,
  contactLineAsText,
  guestFooterTextProblem,
  normalizeGuestFooterText,
  parseGuestFooter,
  resolveGuestFooter,
} from "../src/guestFooter.js";

const VALUES = { contact_name: "Anna Kowalska", contact_email: "events@nethervane.example", organisation: "Nethervane Partners" };

describe("normalizeGuestFooterText", () => {
  it.each([
    ["  Questions?   Write to us.  ", "Questions? Write to us."],
    ["Line one\nLine two", "Line one Line two"],
    ["Line one\r\n\r\nLine two", "Line one Line two"],
    ["a\tb", "a b"],
    ["a\u00a0b\u2003c\u3000d", "a b c d"],
    ["", ""],
    ["   ", ""],
  ])("reads %j as %j", (raw, text) => {
    expect(normalizeGuestFooterText(raw)).toBe(text);
  });

  it("leaves every other character as it is, for the rules to judge", () => {
    expect(normalizeGuestFooterText("Fin\u200bance")).toBe("Fin\u200bance");
  });
});

describe("guestFooterTextProblem", () => {
  it.each([
    ["an empty text, which is no contact line", ""],
    ["a plain sentence", "Questions? Call us on weekdays."],
    ["every variable", "{contact_name}, {contact_email}, {organisation}"],
    ["a variable used twice", "{organisation} {organisation}"],
    ["text with accents and symbols", "Pytania? Napisz do nas: \u0142\u00f3\u017a \u2013 \u00a9"],
    ["braces that are no variable", "Press } or { to go on"],
    ["markup, which is printed as text", "<b>Questions?</b> &amp; more"],
    ["exactly 160 characters", "a".repeat(GUEST_FOOTER_TEXT_MAX)],
    ["160 characters that are not ASCII", "\u6f22".repeat(GUEST_FOOTER_TEXT_MAX)],
    ["160 characters of two UTF-16 units each", "\u{1F600}".repeat(GUEST_FOOTER_TEXT_MAX)],
  ])("keeps %s", (_name, text) => {
    expect(guestFooterTextProblem(text)).toBeNull();
  });

  it.each([
    ["161 characters", "a".repeat(GUEST_FOOTER_TEXT_MAX + 1)],
    ["161 characters that are not ASCII", "\u6f22".repeat(GUEST_FOOTER_TEXT_MAX + 1)],
    ["161 characters of two UTF-16 units each", "\u{1F600}".repeat(GUEST_FOOTER_TEXT_MAX + 1)],
  ])("refuses %s as too long", (_name, text) => {
    expect(guestFooterTextProblem(text)).toBe("too_long");
  });

  it.each([["{phone}"], ["{contact_name_2}"], ["{CONTACT_NAME}"], ["{ organisation }"], ["{}"], ["Write to {email}."], ["{__proto__}"], ["{constructor}"]])(
    "refuses %j as a variable that does not exist",
    (text) => {
      expect(guestFooterTextProblem(text)).toBe("unknown_variable");
    },
  );

  it.each([
    ["a line break", "a\nb"],
    ["a tab", "a\tb"],
    ["a control character (BEL, U+0007)", "a\u0007b"],
    ["a zero width space (U+200B)", "a\u200bb"],
    ["a bidi override", "a\u202eb"],
    ["a byte order mark", "\ufeffa"],
    ["a line separator", "a\u2028b"],
    ["a lone surrogate", "a\ud800b"],
    ["a private use character", "a\ue000b"],
    ["a no-break space, which normalising would have made a space", "a\u00a0b"],
  ])("refuses %s", (_name, text) => {
    expect(guestFooterTextProblem(text)).toBe("forbidden_character");
  });

  it("judges the length before anything else", () => {
    expect(guestFooterTextProblem(`${"a".repeat(GUEST_FOOTER_TEXT_MAX)}\u0007{phone}`)).toBe("too_long");
  });
});

describe("parseGuestFooter", () => {
  it("reads what the column holds", () => {
    expect(parseGuestFooter({ text: "Questions? Write to {contact_email}.", powered_by: false })).toEqual({
      text: "Questions? Write to {contact_email}.",
      powered_by: false,
    });
    expect(parseGuestFooter({ text: null, powered_by: true })).toEqual({ text: null, powered_by: true });
    expect(parseGuestFooter({ text: "", powered_by: true })).toEqual({ text: "", powered_by: true });
  });

  it.each([[undefined], [null], ["Questions?"], [7], [true], [[{ text: null, powered_by: true }]], [{}], [{ text: null }], [{ powered_by: true }], [{ text: null, powered_by: "yes" }], [{ text: 7, powered_by: true }]])(
    "reads %j as the default footer, never as an error",
    (value) => {
      expect(parseGuestFooter(value)).toEqual(DEFAULT_GUEST_FOOTER);
    },
  );

  it("keeps the switch and falls back to the default sentence for a text the rules would not keep now", () => {
    expect(parseGuestFooter({ text: "a".repeat(161), powered_by: false })).toEqual({ text: null, powered_by: false });
    expect(parseGuestFooter({ text: "Write to {phone}", powered_by: true })).toEqual({ text: null, powered_by: true });
  });

  it("reads only the keys the value owns", () => {
    const inherited = Object.create({ text: "Inherited", powered_by: false }) as unknown;
    expect(parseGuestFooter(inherited)).toEqual(DEFAULT_GUEST_FOOTER);
  });

  it("is the sentence the product always had, with the Powered by line, for an organisation that never chose", () => {
    expect(DEFAULT_GUEST_FOOTER).toEqual({ text: null, powered_by: true });
    expect(DEFAULT_GUEST_FOOTER_TEXT).toBe("Questions? Contact {contact_name} at {contact_email}.");
  });
});

describe("resolveGuestFooter", () => {
  const ORGANISATION = { text: "Write to {contact_email}.", powered_by: false };
  const OWN = { text: "Questions about parking?", powered_by: true };

  it("is the footer the event wrote, whatever the organisation chose", () => {
    expect(resolveGuestFooter(OWN, ORGANISATION)).toEqual(OWN);
    expect(resolveGuestFooter({ text: "", powered_by: false }, ORGANISATION)).toEqual({ text: "", powered_by: false });
    expect(resolveGuestFooter({ text: null, powered_by: true }, ORGANISATION)).toEqual({ text: null, powered_by: true });
  });

  it("follows the organisation while the event has none: NULL, and an event with no settings row", () => {
    expect(resolveGuestFooter(null, ORGANISATION)).toEqual(ORGANISATION);
    expect(resolveGuestFooter(undefined, ORGANISATION)).toEqual(ORGANISATION);
  });

  it("reads what the organisation has in the shapes parseGuestFooter reads", () => {
    expect(resolveGuestFooter(null, { text: "Write to {phone}.", powered_by: true })).toEqual(DEFAULT_GUEST_FOOTER);
    expect(resolveGuestFooter(null, "nonsense")).toEqual(DEFAULT_GUEST_FOOTER);
  });

  it("reads a footer of the event that is not the shape as the default, never as the organisation's: the event did choose something", () => {
    expect(resolveGuestFooter({ text: 7 }, ORGANISATION)).toEqual(DEFAULT_GUEST_FOOTER);
    expect(resolveGuestFooter("nonsense", ORGANISATION)).toEqual(DEFAULT_GUEST_FOOTER);
  });
});

describe("composeContactLine", () => {
  const compose = (text: string, values = VALUES) => composeContactLine(text, values);
  const asText = (text: string, values = VALUES) => {
    const pieces = compose(text, values);
    return pieces === null ? null : contactLineAsText(pieces);
  };

  it("writes the text with each variable replaced by its value", () => {
    expect(asText("Questions about parking or the agenda? Write to {contact_email}.")).toBe(
      "Questions about parking or the agenda? Write to events@nethervane.example.",
    );
    expect(asText("{organisation}: ask {contact_name} ({contact_email})")).toBe("Nethervane Partners: ask Anna Kowalska (events@nethervane.example)");
  });

  it("gives the pieces in order, so a page can print each as it should be (the address as a link, the name in bold)", () => {
    expect(compose("Write to {contact_name} at {contact_email}.")).toEqual([
      { kind: "text", text: "Write to " },
      { kind: "variable", variable: "contact_name", value: "Anna Kowalska" },
      { kind: "text", text: " at " },
      { kind: "variable", variable: "contact_email", value: "events@nethervane.example" },
      { kind: "text", text: "." },
    ]);
  });

  it("writes a text with no variable as it is", () => {
    expect(compose("Welcome!")).toEqual([{ kind: "text", text: "Welcome!" }]);
  });

  it.each([[""], ["   "]])("is no line for the text %j", (text) => {
    expect(compose(text)).toBeNull();
  });

  it.each([
    ["the address", { ...VALUES, contact_email: "" }, "Write to {contact_email}."],
    ["the name", { ...VALUES, contact_name: "" }, "Ask {contact_name}."],
    ["the organisation", { ...VALUES, organisation: "" }, "{organisation} welcomes you."],
    ["a name of spaces", { ...VALUES, contact_name: "   " }, "Ask {contact_name}."],
  ])("drops the whole line when %s has no value, and never writes it with a hole", (_name, values, text) => {
    expect(compose(text, values)).toBeNull();
  });

  it("does not drop a line for a variable it does not use", () => {
    expect(asText("Write to {contact_email}.", { ...VALUES, contact_name: "" })).toBe("Write to events@nethervane.example.");
  });

  it("keeps a name that is not a variable as the text it is", () => {
    expect(asText("Call {phone} or write to {contact_email}.")).toBe("Call {phone} or write to events@nethervane.example.");
  });

  it("does not read a variable value twice or treat a value as a template", () => {
    expect(asText("Write to {contact_email}.", { ...VALUES, contact_email: "{organisation}@example.com" })).toBe("Write to {organisation}@example.com.");
  });

  it("trims the value of a variable", () => {
    expect(asText("Ask {contact_name}.", { ...VALUES, contact_name: "  Anna  " })).toBe("Ask Anna.");
  });

  it("reads only the values the object owns", () => {
    const inherited = Object.create({ contact_name: "Inherited" }) as typeof VALUES;
    expect(compose("Ask {contact_name}.", inherited)).toBeNull();
  });
});
