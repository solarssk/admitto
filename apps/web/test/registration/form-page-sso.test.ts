/**
 * The page of an event whose way in is the company sign-in (D-C4), drawn from a model: the sign-in screen a guest sees first,
 * the form with the locked address they see after, the small script of this way in, and what neither of them may hold. Which
 * of the two a guest gets is decided by the route (registration-sso-submit.test.ts); here the renderer is told, and fails
 * closed when it is not.
 */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { renderRegistrationFormPage } from "../../src/registration/form-page.js";
import { REGISTRATION_SSO_SCRIPT } from "../../src/registration/sso-page-script.js";
import { SSO_NOTICES } from "../../src/registration/sso-identity.js";
import { formModel, question, type Dom } from "../helpers/registration-form-fixtures.js";

const AXE_SOURCE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const NONCE = "bm9uY2U=";
const URL = "https://tickets.example.com/r/nethervane-summit";

/** The model of an event with the company sign-in: no site key, and no link to confirm. */
const ssoModel = (overrides = {}) => formModel({ needsSso: true, needsChallenge: false, verifyEmail: false, turnstileSiteKey: "", ...overrides });

const signedOut = (notice: (typeof SSO_NOTICES)[number] | null = null) =>
  renderRegistrationFormPage(ssoModel(), { nonce: NONCE, sso: { signedInAs: null, notice } });
const signedIn = (email = "ada.halvorsen@cavelmoor.example") => renderRegistrationFormPage(ssoModel(), { nonce: NONCE, sso: { signedInAs: email } });
const open = (html: string) => new JSDOM(html, { runScripts: "outside-only", pretendToBeVisual: true, url: URL }).window;

async function violations(window: ReturnType<typeof open>): Promise<string[]> {
  const w = window as unknown as { eval: (code: string) => void; axe: { run: Function }; document: unknown };
  w.eval(AXE_SOURCE);
  const results = await w.axe.run(w.document, { rules: { "color-contrast": { enabled: false } } });
  return (results.violations as Array<{ id: string; help: string; nodes: Array<{ target: unknown }> }>).map(
    (violation) => `${violation.id}: ${violation.help} ${JSON.stringify(violation.nodes.slice(0, 3).map((node) => node.target))}`,
  );
}

describe("the sign-in screen", () => {
  it("is a page with the event, what to do, one button that leaves for the provider and the privacy notice: no form, no script, no widget", () => {
    const document = open(signedOut()).document;

    expect(document.querySelectorAll("h1")).toHaveLength(1);
    expect(document.querySelector("#reg-sign-in h1")?.textContent).toBe("Nethervane Partner Summit 2027");
    expect(document.querySelector("h2")).toBeNull();
    expect(document.querySelector("#reg-sign-in > p")?.textContent).toBe(
      "This registration is for people with a company account. Sign in with it to continue.",
    );
    const link = document.querySelector("#reg-sign-in-link");
    expect(link?.getAttribute("href")).toBe("/r/nethervane-summit/sso/start");
    expect(link?.textContent).toBe("Sign in");
    expect(link?.classList.contains("at-btn")).toBe(true);
    expect(document.querySelector('#reg-sign-in a[href="/legal/nethervane-summit/privacy-notice"]')?.textContent).toContain("privacy notice");
    expect(document.querySelector("form")).toBeNull();
    expect(document.querySelector("script")).toBeNull();
    expect(document.querySelector(".cf-turnstile")).toBeNull();
    expect(document.querySelector("input")).toBeNull();
    expect(document.querySelector("noscript")).toBeNull();
  });

  it("is what a page for this way in is, when the renderer is not told the guest signed in", () => {
    const told = renderRegistrationFormPage(ssoModel(), { nonce: NONCE });

    expect(told).toBe(signedOut());
  });

  it("is the same page whatever nonce the response has, since it carries no script", () => {
    expect(renderRegistrationFormPage(ssoModel(), { nonce: "b3RoZXI=", sso: { signedInAs: null, notice: null } })).toBe(signedOut());
  });

  it.each([
    ["failed", "We could not sign you in. Try again. If it keeps failing, ask the organisers."],
    ["no_email", "Your company account did not give us a verified email address, so we cannot register you with it."],
    ["not_allowed", "This event is not open to your company account."],
  ] as const)("says %s in a sentence of its own, as an alert, and says nothing else", (notice, sentence) => {
    const document = open(signedOut(notice)).document;

    const alert = document.querySelector("#reg-sso-notice");
    expect(alert?.getAttribute("role")).toBe("alert");
    expect(alert?.textContent).toBe(sentence);
    expect(document.querySelectorAll('[role="alert"]')).toHaveLength(1);
  });

  it("has a sentence for every word a refusal can come back with, and no other", () => {
    expect([...SSO_NOTICES]).toEqual(["failed", "no_email", "not_allowed"]);
  });

  it("escapes the title and the slug of the event", () => {
    const html = renderRegistrationFormPage(
      ssoModel({ event: { ...formModel().event, title: '<img src=x onerror=alert(1)> "Summit"', slug: 'a"><b>' } }),
      { nonce: NONCE },
    );
    const document = open(html).document;

    expect(document.querySelector("#reg-sign-in img")).toBeNull();
    expect(document.querySelector("img[src='x']")).toBeNull();
    expect(document.querySelector("#reg-sign-in-link")?.getAttribute("href")).toBe('/r/a"><b>/sso/start');
    // The structure is the page's own, not the slug's.
    expect(document.querySelector("#reg-sign-in-link")?.parentElement?.id).toBe("reg-sign-in");
  });

  it("has nothing for axe-core to report, with the notice and without", async () => {
    expect(await violations(open(signedOut()))).toEqual([]);
    for (const notice of SSO_NOTICES) expect(await violations(open(signedOut(notice))), notice).toEqual([]);
  });

  it("carries the rules of this way in and no other page does", () => {
    expect(signedOut()).toContain(".reg-center .at-notice");
    expect(renderRegistrationFormPage(formModel(), { nonce: NONCE })).not.toContain(".reg-center .at-notice");
  });
});

describe("the form of a guest who signed in", () => {
  it("shows the address the provider gave, locked, with a lock for its icon and one short line about where mail goes", () => {
    const document = open(signedIn()).document;

    const email = document.querySelector("#f-email");
    expect(email?.getAttribute("value")).toBe("ada.halvorsen@cavelmoor.example");
    expect(email?.hasAttribute("readonly")).toBe(true);
    expect(email?.hasAttribute("disabled")).toBe(false);
    expect(email?.getAttribute("type")).toBe("email");
    expect(email?.closest(".at-inputgroup")?.querySelector("use")?.getAttribute("href")).toBe("#i-lock");
    expect(document.querySelector("#m-f-email")?.textContent).toBe("We send our messages to this address.");
    expect(document.querySelector("#reg-sign-in")).toBeNull();
  });

  it("escapes the address into the value of the box", () => {
    const hostile = 'ada"><img src=x onerror=alert(1)>@example.com';
    const document = open(signedIn(hostile)).document;

    expect(document.querySelector("#f-email")?.getAttribute("value")).toBe(hostile);
    expect(document.querySelector("img[src='x']")).toBeNull();
    expect(document.querySelectorAll("#f-email")).toHaveLength(1);
  });

  it("has no bot check: no widget, no frame, no field for it, and no script of Cloudflare", () => {
    const document = open(signedIn()).document;

    expect(document.querySelector(".cf-turnstile")).toBeNull();
    expect(document.querySelector('[data-kind="challenge"]')).toBeNull();
    expect(document.querySelector("script[src]")).toBeNull();
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("says there is no confirmation link, in the facts of the form and in the screen after the send", () => {
    const document = open(signedIn()).document;

    expect(document.querySelector(".reg-how")?.textContent).not.toContain("confirm");
    expect(document.querySelector("#reg-done")?.textContent).not.toContain("24 hours");
    expect(document.querySelector("#reg-done")?.textContent).toContain("It tells you what happens next.");
  });

  it("carries the script of the form, the one of its own boxes and then the small one of this way in, all under the nonce of the response", () => {
    const scripts = [...open(signedIn()).document.querySelectorAll("script")];

    expect(scripts.map((script) => script.getAttribute("nonce"))).toEqual([NONCE, NONCE, NONCE]);
    expect(scripts[2]?.textContent).toBe(REGISTRATION_SSO_SCRIPT);
  });

  it("draws the words of the pencil as a tooltip that shows on hover and on keyboard focus alike, and only the page of this way in has the rules", () => {
    const signedInPage = signedIn();

    expect(signedInPage).toContain(".reg-edit-name::after { content: attr(data-tip);");
    expect(signedInPage).toContain(".reg-edit-name:hover::after, .reg-edit-name:focus-visible::after { opacity: 1; visibility: visible;");
    expect(renderRegistrationFormPage(formModel(), { nonce: NONCE })).not.toContain("reg-edit-name");
  });

  it("is a page of its own kind, whatever the fields: the page of an event of the link has none of it", () => {
    const link = renderRegistrationFormPage(formModel(), { nonce: NONCE });
    const document = open(link).document;

    expect(document.querySelector("#f-email")?.hasAttribute("readonly")).toBe(false);
    expect(document.querySelector(".cf-turnstile")).not.toBeNull();
    // The form's own script, the one of its own boxes, and Cloudflare's widget: not the small script of the company sign-in.
    expect(document.querySelectorAll("script")).toHaveLength(3);
    expect(link).not.toContain("window.fetch = function");
    expect(link).not.toContain(".reg-center .at-notice");
  });

  it("has nothing for axe-core to report", async () => {
    expect(await violations(open(signedIn()))).toEqual([]);
  });

  it("sends the form with the locked address and no challenge, once the terms are ticked", async () => {
    const window = open(signedIn());
    const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => ({ status: 200, json: async () => ({ ok: true }) }));
    (window as unknown as { fetch: unknown }).fetch = fetchMock;
    for (const script of window.document.querySelectorAll("script[nonce]")) (window as unknown as { eval: (code: string) => void }).eval(script.textContent ?? "");
    const doc = window.document as Dom;
    const set = (id: string, value: string) => {
      doc.getElementById(id).value = value;
    };
    set("f-first_name", "Ada");
    set("f-last_name", "Halvorsen");
    doc.getElementById("f-terms").checked = true;
    // Questions the fixture asks that are required.
    set("f-q0", "Both days");
    set("f-q4", "true");

    doc.getElementById("reg-submit").click();

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1), { timeout: 4000, interval: 10 });
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({ email: "ada.halvorsen@cavelmoor.example", first_name: "Ada", terms: true, challenge: "" });
    expect(Object.keys(body)).not.toContain("password");
  });
});

describe("the form of a guest whose account fills fields", () => {
  const account = [
    { field: "first_name" as const, value: "Ada" },
    { field: "last_name" as const, value: "Halvorsen" },
    { field: "company" as const, value: "Cavelmoor Ltd" },
    { field: "department" as const, value: "Finance" },
  ];
  const withLocked = (locked: Array<{ field: "first_name" | "last_name" | "company" | "department"; value: string }>, model = {}) =>
    renderRegistrationFormPage(ssoModel({ askCompany: true, askDepartment: true, ...model }), {
      nonce: NONCE,
      sso: { signedInAs: "ada.halvorsen@cavelmoor.example", locked },
    });
  const input = (document: ReturnType<typeof open>["document"], id: string) => document.querySelector(`#${id}`);

  it("shows each field the account filled with its value, locked, with a lock for its icon and no caption of its own", () => {
    const document = open(withLocked(account)).document;

    for (const [id, value] of [["f-first_name", "Ada"], ["f-last_name", "Halvorsen"], ["f-company", "Cavelmoor Ltd"], ["f-department", "Finance"]] as const) {
      const box = input(document, id);
      expect(box?.getAttribute("value"), id).toBe(value);
      expect(box?.hasAttribute("readonly"), id).toBe(true);
      expect(box?.hasAttribute("disabled"), id).toBe(false);
      expect(box?.closest(".at-inputgroup")?.querySelector("use")?.getAttribute("href"), id).toBe("#i-lock");
      // The slot under a field stays for an error the script writes there; it says nothing of where the value came from.
      expect(document.getElementById(`m-${id}`)?.textContent ?? "", id).toBe("");
    }
  });

  it("says once, in the facts under the title, where the details come from: an icon and a few words, not a notice", () => {
    const document = open(withLocked(account)).document;

    const facts = [...document.querySelectorAll(".reg-how span")];
    expect(facts.map((fact) => fact.textContent?.trim())).toEqual(["Ticket by email once the organisers approve", "Locked fields come from your company account"]);
    expect(facts[1]?.querySelector("use")?.getAttribute("href")).toBe("#i-lock");
    expect(document.querySelectorAll(".at-notice:not(.at-notice--error)")).toHaveLength(0);
  });

  it("says it for a guest who is signed in, also when the account filled nothing, since the address is locked", () => {
    const document = open(signedIn()).document;

    expect([...document.querySelectorAll(".reg-how span")].map((fact) => fact.textContent?.trim())).toContain("Locked fields come from your company account");
  });

  it("does not say it on the sign-in screen, which has no form and no account yet", () => {
    const document = open(signedOut()).document;

    expect(document.querySelector(".reg-how")).toBeNull();
  });

  it("locks only the fields the account filled, and leaves the others as they are, open and with their own icon", () => {
    const document = open(withLocked([account[0]!, account[3]!])).document;

    expect([input(document, "f-first_name"), input(document, "f-last_name"), input(document, "f-company"), input(document, "f-department")].map((box) => box?.hasAttribute("readonly"))).toEqual([
      true,
      false,
      false,
      true,
    ]);
    expect(input(document, "f-last_name")?.getAttribute("value")).toBeNull();
    expect(input(document, "f-last_name")?.closest(".at-inputgroup")?.querySelector("use")?.getAttribute("href")).not.toBe("#i-lock");
    expect(input(document, "f-company")?.closest(".at-inputgroup")?.querySelector("use")?.getAttribute("href")).toBe("#i-building");
    expect(document.getElementById("m-f-last_name")?.textContent ?? "").toBe("");
  });

  it("is the page of a guest whose account filled nothing, when no field is locked: only the address locked", () => {
    const none = withLocked([]);
    const document = open(none).document;

    expect(["f-first_name", "f-last_name", "f-company", "f-department"].map((id) => input(document, id)?.hasAttribute("readonly"))).toEqual([false, false, false, false]);
    expect(input(document, "f-email")?.hasAttribute("readonly")).toBe(true);
    expect(none).toBe(signedIn());
  });

  it("draws no box for a field the event does not ask for, even when the account filled it", () => {
    const document = open(withLocked(account, { askCompany: false, askDepartment: false })).document;

    expect([input(document, "f-company"), input(document, "f-department")]).toEqual([null, null]);
    expect(input(document, "f-first_name")?.hasAttribute("readonly")).toBe(true);
  });

  it("escapes what the account gave into the value of the box, whatever it holds", () => {
    const hostile = '"><img src=x onerror=alert(1)> & \'quoted\'';
    const document = open(withLocked([{ field: "company", value: hostile }, { field: "first_name", value: hostile }])).document;

    expect(input(document, "f-company")?.getAttribute("value")).toBe(hostile);
    expect(input(document, "f-first_name")?.getAttribute("value")).toBe(hostile);
    expect(document.querySelector("img[src='x']")).toBeNull();
    expect(document.querySelectorAll("#f-company")).toHaveLength(1);
  });

  it("is not drawn on a page the guest has not signed in to, which holds no form and no value of an account", () => {
    const html = renderRegistrationFormPage(ssoModel({ askCompany: true }), { nonce: NONCE, sso: { signedInAs: null, notice: null } });

    expect(html).not.toContain("Cavelmoor Ltd");
    expect(open(html).document.querySelector("form")).toBeNull();
  });

  it("has nothing for axe-core to report, with every field locked", async () => {
    expect(await violations(open(withLocked(account)))).toEqual([]);
  });

  it("sends the locked values with the form, as the guest sees them, without a keystroke", async () => {
    const window = open(withLocked(account));
    const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => ({ status: 200, json: async () => ({ ok: true }) }));
    (window as unknown as { fetch: unknown }).fetch = fetchMock;
    for (const script of window.document.querySelectorAll("script[nonce]")) (window as unknown as { eval: (code: string) => void }).eval(script.textContent ?? "");
    const doc = window.document as Dom;
    doc.getElementById("f-terms").checked = true;
    doc.getElementById("f-q0").value = "Both days";
    doc.getElementById("f-q4").value = "true";

    doc.getElementById("reg-submit").click();

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1), { timeout: 4000, interval: 10 });
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({ first_name: "Ada", last_name: "Halvorsen", company: "Cavelmoor Ltd", department: "Finance", email: "ada.halvorsen@cavelmoor.example" });
  });
});

describe("the form of a guest whose account fills a question", () => {
  const title = question({ key: "job_title", label: "Job title", type: "text", ssoClaim: "jobTitle", suggestions: ["Engineer", "Manager"], icon: "users" });
  const other = question({ key: "team", label: "Team", type: "text", ssoClaim: "teamName" });
  const plain = question({ key: "badge", label: "Badge name", type: "text" });
  const render = (locked: Array<{ field: `question:${string}` | "first_name"; value: string }>, questions = [title, other, plain]) =>
    renderRegistrationFormPage(ssoModel({ questions }), { nonce: NONCE, sso: { signedInAs: "ada.halvorsen@cavelmoor.example", locked } });
  const at = (document: ReturnType<typeof open>["document"], key: string) => document.querySelector(`[data-custom="${key}"]`);

  it("shows the answer of the account in the box, locked, with a lock for its icon and without the suggestions of the question", () => {
    const document = open(render([{ field: "question:job_title", value: "Lead engineer" }])).document;
    const box = at(document, "job_title");
    const control = box?.querySelector("input");

    expect(control?.getAttribute("value")).toBe("Lead engineer");
    expect(control?.hasAttribute("readonly")).toBe(true);
    expect(control?.hasAttribute("disabled")).toBe(false);
    expect(control?.closest(".at-inputgroup")?.querySelector("use")?.getAttribute("href")).toBe("#i-lock");
    expect(box?.querySelector("[data-combo]")).toBeNull();
    expect(box?.querySelector('[role="listbox"]')).toBeNull();
    expect(box?.querySelector("label")?.textContent).toContain("Job title");
  });

  it("leaves the question alone when the account gave it nothing: open, with its own icon and its suggestions", () => {
    const document = open(render([])).document;
    const control = at(document, "job_title")?.querySelector("input");

    expect(control?.hasAttribute("readonly")).toBe(false);
    expect(control?.getAttribute("value")).toBeNull();
    expect(control?.closest(".at-inputgroup")?.querySelector("use")?.getAttribute("href")).toBe("#i-users");
    expect(at(document, "job_title")?.querySelector("[data-combo]")).not.toBeNull();
  });

  it("locks only the questions the account filled, and not the question that names no claim", () => {
    const document = open(render([{ field: "question:team", value: "Platform" }, { field: "question:badge", value: "sneaked in" }])).document;

    expect(at(document, "team")?.querySelector("input")?.hasAttribute("readonly")).toBe(true);
    expect(at(document, "job_title")?.querySelector("input")?.hasAttribute("readonly")).toBe(false);
    // `badge` names no claim, so a value for it is not drawn: the page draws only what the event fills from an account.
    expect(at(document, "badge")?.querySelector("input")?.hasAttribute("readonly")).toBe(false);
    expect(at(document, "badge")?.querySelector("input")?.getAttribute("value")).toBeNull();
  });

  it("escapes what the account gave into the value of the box, whatever it holds", () => {
    const hostile = `"><img src=x onerror=alert(1)> & 'quotes'`;
    const document = open(render([{ field: "question:job_title", value: hostile }])).document;

    expect(at(document, "job_title")?.querySelector("input")?.getAttribute("value")).toBe(hostile);
    expect(document.querySelector("img[onerror]")).toBeNull();
  });

  it("is not drawn for a question about the guest's companion: the companion has no account", () => {
    const companion = { max: 1, questions: [question({ key: "job_title", label: "Job title", type: "text", ssoClaim: "jobTitle" })] };
    const document = open(renderRegistrationFormPage(ssoModel({ questions: [], companion }), { nonce: NONCE, sso: { signedInAs: "ada.halvorsen@cavelmoor.example", locked: [{ field: "question:job_title", value: "Lead engineer" }] } })).document;

    expect(document.querySelector("#f-companion-panel input[readonly]")).toBeNull();
    expect(document.querySelector("#f-companion-panel")?.innerHTML).not.toContain("Lead engineer");
  });

  it("has nothing for axe-core to report with a locked question", async () => {
    expect(await violations(open(render([{ field: "question:job_title", value: "Lead engineer" }, { field: "question:team", value: "Platform" }])))).toEqual([]);
  });

  it("sends the locked answer with the form, as the guest sees it, without a keystroke", async () => {
    const window = open(render([{ field: "question:job_title", value: "Lead engineer" }]));
    const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => ({ status: 200, json: async () => ({ ok: true }) }));
    (window as unknown as { fetch: unknown }).fetch = fetchMock;
    for (const script of window.document.querySelectorAll("script[nonce]")) (window as unknown as { eval: (code: string) => void }).eval(script.textContent ?? "");
    const doc = window.document as Dom;
    doc.getElementById("f-first_name").value = "Ada";
    doc.getElementById("f-last_name").value = "Halvorsen";
    doc.getElementById("f-terms").checked = true;

    doc.getElementById("reg-submit").click();

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1), { timeout: 4000, interval: 10 });
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as { custom_data?: Record<string, string> };
    expect(body.custom_data).toMatchObject({ job_title: "Lead engineer" });
  });
});

describe("the small script of this way in", () => {
  /** The script run against a window of its own, whose `fetch` answers `status`. */
  function run(status: number) {
    const answer = { status, ok: status === 200 };
    const original = vi.fn(async () => answer);
    const reload = vi.fn();
    const window = { fetch: original, location: { reload } };
    runInNewContext(REGISTRATION_SSO_SCRIPT, { window });
    return { window, original, reload, answer };
  }

  it("reloads the page when the server says the sign-in is gone (401), and passes the answer on unchanged", async () => {
    const { window, reload, answer } = run(401);

    const seen = await window.fetch();

    expect(reload).toHaveBeenCalledTimes(1);
    expect(seen).toBe(answer);
  });

  it.each([200, 400, 403, 404, 409, 422, 429, 500, 503])("does nothing for a %s", async (status) => {
    const { window, reload, answer } = run(status);

    expect(await window.fetch()).toBe(answer);
    expect(reload).not.toHaveBeenCalled();
  });

  it("passes the arguments of the call on to the fetch it wraps", async () => {
    const { window, original } = run(200);

    await (window.fetch as unknown as (...args: unknown[]) => Promise<unknown>)("/r/nethervane-summit", { method: "POST" });

    expect(original).toHaveBeenCalledWith("/r/nethervane-summit", { method: "POST" });
  });

  it("leaves a window without fetch alone", () => {
    const window: { fetch?: unknown; location: { reload: () => void } } = { location: { reload: vi.fn() } };

    expect(() => runInNewContext(REGISTRATION_SSO_SCRIPT, { window })).not.toThrow();
    expect(window.fetch).toBeUndefined();
  });

  it("reads nothing from the page and writes nothing to it", () => {
    expect(REGISTRATION_SSO_SCRIPT).not.toMatch(/document|localStorage|sessionStorage|cookie|innerHTML|eval\(/);
  });
});
