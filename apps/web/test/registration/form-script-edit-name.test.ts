import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { renderRegistrationFormPage } from "../../src/registration/form-page.js";
import type { LockedDetail } from "../../src/registration/sso-details.js";
import { formModel, question, type Dom } from "../helpers/registration-form-fixtures.js";
import { tickBox, typeInto } from "../helpers/registration-script-page.js";

// "Edit name" is the button a guest who signed in with the company account gets when the account gave a first or last name: a provider that has only
// a full name puts it all in the first name, and the locked box leaves no way to put it right. The click opens both names for typing and marks the form,
// so that the body says `names_edited` and the server takes the two names from it (registration-sso-details.test.ts). Here the real script of the form
// runs against the real page of that guest in a browser model.

const NONCE = "bm9uY2U=";
const FULL_NAME: readonly LockedDetail[] = [{ field: "first_name", value: "Ada Halvorsen" }];

function bootSignedIn(locked: readonly LockedDetail[] = FULL_NAME) {
  const html = renderRegistrationFormPage(
    formModel({ needsSso: true, needsChallenge: false, verifyEmail: false, turnstileSiteKey: "", questions: [question({ key: "note", label: "Anything else?", type: "text" })], consents: [] }),
    { nonce: NONCE, sso: { signedInAs: "ada.halvorsen@cavelmoor.example", locked } },
  );
  const dom = new JSDOM(html, { runScripts: "outside-only", pretendToBeVisual: true, url: "https://tickets.example.com/r/nethervane-summit" });
  const win = dom.window;
  const fetchMock = vi.fn(async (_input: string | URL, _init?: RequestInit) => ({ status: 200, json: async () => ({ ok: true }) }));
  win.fetch = fetchMock as unknown as typeof win.fetch;
  for (const script of win.document.querySelectorAll("script[nonce]")) win.eval(script.textContent ?? "");
  return { win, doc: win.document as Dom, fetchMock };
}

type Page = ReturnType<typeof bootSignedIn>;

const button = (page: Page): Dom => page.doc.querySelector("[data-edit-name]");
const first = (page: Page): Dom => page.doc.getElementById("f-first_name");
const last = (page: Page): Dom => page.doc.getElementById("f-last_name");

/** Ticks the terms and sends; the body of the first request. */
async function send(page: Page) {
  tickBox(page, "f-terms");
  page.doc.getElementById("reg-submit").click();
  await vi.waitFor(() => expect(page.fetchMock).toHaveBeenCalled());
  return JSON.parse(page.fetchMock.mock.calls[0]![1]!.body as string);
}

describe("the Edit name button of a guest who signed in", () => {
  it("is in the label row of the two names, and the name the account gave is locked", () => {
    const page = bootSignedIn();

    expect(page.doc.querySelectorAll("[data-edit-name]")).toHaveLength(1);
    expect(button(page).closest(".reg-row")).toBe(first(page).closest(".reg-row"));
    expect(first(page).hasAttribute("readonly")).toBe(true);
    expect(first(page).value).toBe("Ada Halvorsen");
    expect(last(page).hasAttribute("readonly")).toBe(false);
  });

  it("opens both names for typing: no readonly, no lock, the plain box, as the form draws them when nothing is locked", () => {
    const page = bootSignedIn();

    button(page).click();

    for (const box of [first(page), last(page)]) {
      expect(box.hasAttribute("readonly")).toBe(false);
      expect(box.parentElement.classList.contains("at-control")).toBe(true);
      expect(box.closest(".at-field").querySelector(".at-inputgroup__icon, .at-inputgroup")).toBeNull();
    }
    expect(first(page).value).toBe("Ada Halvorsen");
  });

  it("puts the focus in the first name with its text selected, and takes the button away", () => {
    const page = bootSignedIn();

    button(page).click();

    expect(page.doc.activeElement).toBe(first(page));
    expect(first(page).selectionStart).toBe(0);
    expect(first(page).selectionEnd).toBe("Ada Halvorsen".length);
    expect(button(page)).toBeNull();
  });

  it("leaves the address locked, and everything else of the form as it was", () => {
    const page = bootSignedIn();

    button(page).click();

    expect(page.doc.getElementById("f-email").hasAttribute("readonly")).toBe(true);
    expect(page.doc.getElementById("f-email").value).toBe("ada.halvorsen@cavelmoor.example");
    expect(page.doc.getElementById("reg-form").hasAttribute("data-names-edited")).toBe(true);
  });

  it("sends names_edited with the typed names after the click", async () => {
    const page = bootSignedIn();
    button(page).click();
    typeInto(page, "f-first_name", "Ada");
    typeInto(page, "f-last_name", "Halvorsen");

    const body = await send(page);

    expect(body).toMatchObject({ first_name: "Ada", last_name: "Halvorsen", names_edited: true });
  });

  it("sends no names_edited when the guest did not click: the key is not there at all", async () => {
    const page = bootSignedIn();
    typeInto(page, "f-last_name", "Halvorsen");

    const body = await send(page);

    expect(body).not.toHaveProperty("names_edited");
    expect(body).toMatchObject({ first_name: "Ada Halvorsen", last_name: "Halvorsen" });
  });

  it("checks the names it opened like any other: an empty last name is not sent", async () => {
    const page = bootSignedIn();
    button(page).click();
    tickBox(page, "f-terms");

    page.doc.getElementById("reg-submit").click();

    expect(page.fetchMock).not.toHaveBeenCalled();
    expect(page.doc.getElementById("f-last_name").closest("[data-field]").classList.contains("has-error")).toBe(true);
  });

  it("is not on the page, and the form has nothing of it, when the account gave no name", () => {
    const page = bootSignedIn([{ field: "company", value: "Cavelmoor Ltd" }]);

    expect(button(page)).toBeNull();
    expect(page.doc.getElementById("reg-form").hasAttribute("data-names-edited")).toBe(false);
  });

  it("is a pencil that does not send the form: its words are its name for a screen reader and the text of its tooltip, and the drawing is hidden from a screen reader", () => {
    const page = bootSignedIn();
    const edit = button(page);

    expect(edit.tagName).toBe("BUTTON");
    expect(edit.getAttribute("type")).toBe("button");
    expect(edit.getAttribute("aria-label")).toBe("Edit name");
    expect(edit.getAttribute("data-tip")).toBe("Edit name");
    expect(edit.textContent.trim()).toBe("");
    expect(edit.querySelector("svg").getAttribute("aria-hidden")).toBe("true");
  });
});
