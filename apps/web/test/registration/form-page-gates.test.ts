/**
 * The two gates of the guest form, the event password and the company sign-in, draw one card: the lock, the name of the event,
 * one line that says what to do, and what gets the guest in. Until access is proven a gate shows nothing else of the event: no
 * date, no place, no intro line and no contact. These tests read both gates the same way, so that one of them cannot grow a part
 * the other does not have.
 */
import { describe, expect, it } from "vitest";
import { renderRegistrationFormPage } from "../../src/registration/form-page.js";
import { documentOf, formModel, type Dom } from "../helpers/registration-form-fixtures.js";

const NONCE = "bm9uY2U=";

/** What the fixture's event holds and a gate must not show. */
const DETAILS = ["14 May 2027, 09:00 - 17:00 CEST", "Expo Centre, Warsaw", "Anna Kowalska", "events@nethervane.example", "Fill in your details", "Questions? Contact"];

const passwordGate = () => renderRegistrationFormPage(formModel({ needsPassword: true }), { nonce: NONCE });
const signInGate = () =>
  renderRegistrationFormPage(formModel({ needsSso: true, needsChallenge: false, verifyEmail: false, turnstileSiteKey: "" }), {
    nonce: NONCE,
    sso: { signedInAs: null, notice: null },
  });

/** The two gates, each as the page of a guest who is not in yet: its name, the id of its card and its page. */
const GATES: ReadonlyArray<readonly [string, string, () => string]> = [
  ["event password", "reg-password", passwordGate],
  ["company sign-in", "reg-sign-in", signInGate],
];

const textOf = (el: Dom) => el.textContent.replaceAll(/\s+/g, " ").trim();
const partOf = (el: Dom) => [el.tagName, el.className].filter(Boolean).join(".");

/** The page as a guest sees it: without what is hidden, the scripts, the styles and the pictures. */
function seenBy(html: string) {
  const doc = documentOf(html);
  for (const el of [...doc.querySelectorAll("[hidden], script, style, svg, noscript")] as Dom[]) el.remove();
  return doc;
}

describe("the event of these tests", () => {
  it("holds every detail that a gate must not show, so that the checks below are not empty", () => {
    const html = renderRegistrationFormPage(formModel(), { nonce: NONCE });

    for (const detail of DETAILS) expect(html, detail).toContain(detail);
  });
});

describe.each(GATES)("the %s gate", (_name, cardId, html) => {
  it("is one card: the lock, the name of the event as its heading, one line, then what gets the guest in", () => {
    const doc = documentOf(html());
    const card = doc.getElementById(cardId);

    expect(partOf(card)).toBe("SECTION.reg-center");
    expect([...card.children].slice(0, 3).map(partOf)).toEqual(["DIV.reg-badge", "H1", "P"]);
    expect(card.querySelector(".reg-badge use").getAttribute("href")).toBe("#i-lock");
    expect(card.getAttribute("aria-labelledby")).toBe(`${cardId}-title`);
    expect(textOf(doc.getElementById(`${cardId}-title`))).toBe("Nethervane Partner Summit 2027");
  });

  it("sits between the header and the footer of the page", () => {
    const parts = [...documentOf(html()).querySelector("main").children] as Dom[];

    expect(partOf(parts[0])).toBe("HEADER.ticket__top");
    expect(parts[1].id).toBe(cardId);
    expect(partOf(parts[parts.length - 1])).toBe("DIV.ticket__foot");
  });

  it("shows a guest who is not in the name of the event, the logo band and the product line, and no detail of the event", () => {
    const doc = seenBy(html());
    const seen = textOf(doc.body);

    expect(seen).toContain("Nethervane Partner Summit 2027");
    expect(textOf(doc.querySelector(".ticket__foot"))).toBe("Powered by Admitto");
    for (const detail of DETAILS) expect(seen, detail).not.toContain(detail);
  });

  it("keeps the event's details out of what a guest without scripts reads: the text inside the noscript parts", () => {
    // `seenBy` leaves the noscript parts out (a guest with scripts never sees them), so they are read here on their own.
    const noscriptText = ([...documentOf(html()).querySelectorAll("noscript")] as Dom[]).map(textOf).join(" ");

    for (const detail of DETAILS) expect(noscriptText, detail).not.toContain(detail);
  });
});

describe("the company sign-in gate", () => {
  it("has no detail of the event in its page at all, not even a hidden one: the guest has not proven who they are", () => {
    const html = signInGate();
    const doc = documentOf(html);

    for (const detail of DETAILS) expect(html, detail).not.toContain(detail);
    expect(doc.querySelector(".reg-hero")).toBeNull();
    expect(doc.querySelector(".reg-foot-line")).toBeNull();
    expect(doc.querySelector("[hidden]")).toBeNull();
  });
});
