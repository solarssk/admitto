/**
 * The footer of a guest page (J): the contact line the organisation chose and the "Powered by Admitto" line it may switch off. An organisation that chose
 * nothing gets the page it always had (the pages' own tests pin that byte for byte); here is what the choice changes, on every page that has a footer.
 */
import { describe, expect, it } from "vitest";
import type { FormContact, FormFooter } from "../../src/registration/form-model.js";
import { renderFoot, renderRegistrationClosedPage, renderRegistrationFormPage } from "../../src/registration/form-page.js";
import { renderConfirmPage } from "../../src/registration/confirm-page.js";
import { closedModel, documentOf, formModel, type Dom } from "../helpers/registration-form-fixtures.js";

const NONCE = "bm9uY2U=";
const CONTACT: FormContact = { name: "Anna Kowalska", email: "events@nethervane.example" };
const footerOf = (text: string | null, poweredBy = true, organisation = "Nethervane Partners"): FormFooter => ({ organisation, setting: { text, powered_by: poweredBy } });

const textOf = (el: Dom | null) => (el === null ? null : el.textContent.replaceAll(/\s+/g, " ").trim());
const foot = (html: string) => documentOf(`<body>${html}</body>`);

describe("the sentence the pages always had, for an organisation that chose no text", () => {
  it("is the contact of the event with the whole contact as one link, and the product line", () => {
    expect(renderFoot(CONTACT, footerOf(null))).toBe(
      '<div class="ticket__foot"><p class="reg-foot-line"><svg class="ic" aria-hidden="true" focusable="false"><use href="#i-mail"/></svg>Questions? Contact <a href="mailto:events@nethervane.example"><b>Anna Kowalska</b> at events@nethervane.example</a></p><div>Powered by Admitto</div></div>',
    );
  });

  it("writes the address alone for a contact with no name, and says nothing for an event with no contact", () => {
    expect(textOf(foot(renderFoot({ name: "", email: "events@nethervane.example" }, footerOf(null))).querySelector(".reg-foot-line"))).toBe("Questions? Contact events@nethervane.example");
    expect(foot(renderFoot(null, footerOf(null))).querySelector(".reg-foot-line")).toBeNull();
  });

  it("can have the product line switched off, and then has only the contact", () => {
    const doc = foot(renderFoot(CONTACT, footerOf(null, false)));
    expect(textOf(doc.querySelector(".reg-foot-line"))).toBe("Questions? Contact Anna Kowalska at events@nethervane.example");
    expect(doc.body.textContent).not.toContain("Powered by Admitto");
  });
});

describe("the text the organisation wrote", () => {
  it("has the variables filled in, with the address as the link and the name in bold, and the product line below", () => {
    const doc = foot(renderFoot(CONTACT, footerOf("Questions about parking or the agenda? Write to {contact_email}.")));

    expect(textOf(doc.querySelector(".reg-foot-line"))).toBe("Questions about parking or the agenda? Write to events@nethervane.example.");
    expect(doc.querySelector(".reg-foot-line a")?.getAttribute("href")).toBe("mailto:events@nethervane.example");
    expect(textOf(doc.querySelector(".reg-foot-line a"))).toBe("events@nethervane.example");
    expect(textOf(doc.querySelector(".ticket__foot > div"))).toBe("Powered by Admitto");
  });

  it("writes the name in bold, outside the link, and the organisation as text", () => {
    const doc = foot(renderFoot(CONTACT, footerOf("{organisation}: ask {contact_name} ({contact_email})")));

    expect(textOf(doc.querySelector(".reg-foot-line"))).toBe("Nethervane Partners: ask Anna Kowalska (events@nethervane.example)");
    expect(textOf(doc.querySelector(".reg-foot-line b"))).toBe("Anna Kowalska");
    expect(doc.querySelector(".reg-foot-line a b")).toBeNull();
  });

  it("keeps an address a mail client would read as more than the address as text, not a link", () => {
    const doc = foot(renderFoot({ name: "Anna", email: "events+a@nethervane.example?cc=x@y.z" }, footerOf("Write to {contact_email}.")));

    expect(doc.querySelector(".reg-foot-line a")).toBeNull();
    expect(textOf(doc.querySelector(".reg-foot-line"))).toBe("Write to events+a@nethervane.example?cc=x@y.z.");
  });

  it("prints a text and a name that look like markup as text", () => {
    const hostile = `"><script>alert(1)</script><img src=x onerror=alert(2)>`;
    const html = renderFoot({ name: hostile, email: hostile }, footerOf(`${hostile} {contact_name} {contact_email} {organisation}`, true, hostile));
    const doc = foot(html);

    expect(doc.querySelectorAll("script, img, [onerror]")).toHaveLength(0);
    expect(textOf(doc.querySelector(".reg-foot-line"))).toContain(hostile);
    expect(html).not.toContain("<script>alert(1)</script>");
  });

  it("is no line for an empty text, whatever the contact is, and the product line stays", () => {
    const doc = foot(renderFoot(CONTACT, footerOf("")));

    expect(doc.querySelector(".reg-foot-line")).toBeNull();
    expect(textOf(doc.querySelector(".ticket__foot"))).toBe("Powered by Admitto");
  });

  it.each([
    ["the address", "Write to {contact_email}."],
    ["the name", "Ask {contact_name}."],
  ])("drops the whole line for an event with no contact when the text uses %s, and never writes a hole", (_name, text) => {
    const doc = foot(renderFoot(null, footerOf(text)));

    expect(doc.querySelector(".reg-foot-line")).toBeNull();
    expect(doc.body.textContent).not.toMatch(/Write to|Ask|\{/);
  });

  it("keeps a line that uses neither variable of the contact, for an event with no contact", () => {
    const doc = foot(renderFoot(null, footerOf("{organisation} welcomes you.")));

    expect(textOf(doc.querySelector(".reg-foot-line"))).toBe("Nethervane Partners welcomes you.");
  });

  it("drops the line when a contact has no name and the text asks for the name", () => {
    expect(foot(renderFoot({ name: "", email: "events@nethervane.example" }, footerOf("Ask {contact_name} at {contact_email}."))).querySelector(".reg-foot-line")).toBeNull();
  });

  it("puts the gate attributes on the contact line and never on the product line", () => {
    const html = renderFoot(CONTACT, footerOf("Write to {contact_email}."), " data-after-password hidden");
    const doc = foot(html);

    expect(doc.querySelector(".reg-foot-line")?.hasAttribute("hidden")).toBe(true);
    expect(doc.querySelector(".ticket__foot > div")?.hasAttribute("hidden")).toBe(false);
  });
});

describe("the product line", () => {
  it("is not on the page when the organisation switched it off, and the contact line stays", () => {
    const doc = foot(renderFoot(CONTACT, footerOf("Write to {contact_email}.", false)));

    expect(textOf(doc.querySelector(".ticket__foot"))).toBe("Write to events@nethervane.example.");
    expect(doc.body.textContent).not.toContain("Admitto");
  });

  it("leaves no empty band when there is no contact line and no product line", () => {
    expect(renderFoot(CONTACT, footerOf("", false))).toBe("");
    expect(renderFoot(null, footerOf(null, false))).toBe("");
    expect(renderFoot(null, footerOf("Write to {contact_email}.", false))).toBe("");
  });
});

describe("on every page that has a footer", () => {
  const OWN = footerOf("Questions about parking? Write to {contact_email}.", false);
  const pages: ReadonlyArray<readonly [string, (footer: FormFooter) => string]> = [
    ["the form", (footer) => renderRegistrationFormPage(formModel({ footer }), { nonce: NONCE })],
    ["the password screen", (footer) => renderRegistrationFormPage(formModel({ footer, needsPassword: true }), { nonce: NONCE })],
    [
      "the company sign-in screen",
      (footer) =>
        renderRegistrationFormPage(formModel({ footer, needsSso: true, needsChallenge: false, verifyEmail: false, turnstileSiteKey: "" }), {
          nonce: NONCE,
          sso: { signedInAs: null, notice: null },
        }),
    ],
    ["the page of an event that is over", (footer) => renderRegistrationClosedPage(closedModel({ footer }))],
    ["the page of a confirmation link", (footer) => renderConfirmPage({ kind: "ask" }, { event: formModel().event, contact: formModel().contact, footer })],
  ];

  it.each(pages)("%s follows the footer the organisation chose", (name, render) => {
    const doc = documentOf(render(OWN));

    const line = doc.querySelector(".reg-foot-line");
    // A gate keeps the contact behind it and the product line is the only thing on its card's footer.
    if (name === "the company sign-in screen") expect(line).toBeNull();
    else expect(textOf(line)).toBe("Questions about parking? Write to events@nethervane.example.");
    expect(doc.body.textContent).not.toContain("Powered by Admitto");
  });

  it.each(pages)("%s is the page it always was for an organisation that chose nothing", (_name, render) => {
    const doc = documentOf(render(footerOf(null)));

    expect(textOf(doc.querySelector(".ticket__foot > div"))).toBe("Powered by Admitto");
  });

  it.each([
    ["a variable of the contact", "Write to {contact_email}."],
    ["an address typed out, with no variable", "Write to help@example.com."],
    ["the name of the organisation only", "{organisation} welcomes you."],
    ["the sentence it always had", null],
  ])("shows the product line of the sign-in screen and no contact line, whatever the footer says: %s", (_name, text) => {
    const html = renderRegistrationFormPage(
      formModel({ footer: footerOf(text), needsSso: true, needsChallenge: false, verifyEmail: false, turnstileSiteKey: "" }),
      { nonce: NONCE, sso: { signedInAs: null, notice: null } },
    );
    const doc = documentOf(html);

    expect(doc.querySelector(".reg-foot-line")).toBeNull();
    expect(textOf(doc.querySelector(".ticket__foot"))).toBe("Powered by Admitto");
    expect(html).not.toContain("help@example.com");
  });

  it("shows nothing at the foot of the sign-in screen when the organisation hid the product line", () => {
    const html = renderRegistrationFormPage(
      formModel({ footer: footerOf("Write to help@example.com.", false), needsSso: true, needsChallenge: false, verifyEmail: false, turnstileSiteKey: "" }),
      { nonce: NONCE, sso: { signedInAs: null, notice: null } },
    );

    expect(documentOf(html).querySelector(".ticket__foot")).toBeNull();
    expect(html).not.toContain("help@example.com");
  });
});
