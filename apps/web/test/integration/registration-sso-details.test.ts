/**
 * The fields an event fills from a guest's company account (D-C4, "details from the company account"), through the real app, the real sign-in
 * flow with a mock provider and a real database: what the page locks, what a request is judged by, and what is never read. The cookie and the
 * reading of the token have their own unit tests (sso-session.test.ts, sso-details.test.ts); here the whole way is one test.
 */
import { JSDOM } from "jsdom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@admitto/db";
import { createTestPrismaClient } from "@admitto/db/testing";
import { startMockOidcIdp, stopMockOidcIdp, type MockOidcIdp } from "../helpers/mock-oidc-idp.js";
import { Jar, PROVIDER_ID, SSO_EVENT_SETTINGS, installProvider, removeProvider, walk } from "../helpers/registration-sso-harness.js";
import { ORIGIN, SelectiveStore, eventSeeder, harness, recordingPace } from "../helpers/registration-submit-harness.js";

const ORG = "org-reg118a-details";
const EMAIL = "oidc-flow@example.com";
const CLAIMS = {
  given_name: "Ada",
  family_name: "Halvorsen",
  company_name: "Cavelmoor Ltd",
  department: "Finance",
};
/** What an event that fills every field from the account holds besides the way in. */
const FILLS_ALL = {
  ask_company: true,
  ask_department: true,
  sso_first_name_claim: "given_name",
  sso_last_name_claim: "family_name",
  sso_company_claim: "company_name",
  sso_department_claim: "department",
};

let prisma: PrismaClient;
let idp: MockOidcIdp;
let seeder: ReturnType<typeof eventSeeder>;
let h: ReturnType<typeof harness>;
let counter = 0;
const eventIds = new Map<string, string>();

async function addEvent(label: string, settings: Record<string, unknown> = FILLS_ALL): Promise<string> {
  const slug = `reg118a-det-${label}-${(counter += 1)}`;
  eventIds.set(slug, await seeder.addEvent(slug, { settings: { ...SSO_EVENT_SETTINGS, mode: "approval", verify_email: true, ...settings } }));
  return slug;
}

/** A guest who signed in through the whole flow, with a token that holds these claims besides the address. */
async function signedIn(slug: string, claims: Record<string, unknown> = CLAIMS): Promise<Jar> {
  const jar = new Jar();
  const w = await walk(h.app, jar, slug, idp, { claims });
  expect(w.callback.headers.get("location"), "the sign-in worked").toBe(`/r/${slug}`);
  return jar;
}

/** What the page sends: the fields as the guest has them on screen, and an address nobody reads. */
const bodyOf = (overrides: Record<string, unknown> = {}) => ({
  first_name: "Typed",
  last_name: "Typed",
  email: "typed-by-the-guest@example.com",
  terms: true,
  consents: [] as string[],
  ...overrides,
});

const post = async (slug: string, jar: Jar, body: unknown = bodyOf()): Promise<Response> => {
  const cookie = jar.header(`/r/${slug}`);
  const res = await h.app.request(`${ORIGIN}/r/${slug}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
  jar.absorb(res);
  return res;
};

const page = (slug: string, jar: Jar) => {
  const cookie = jar.header(`/r/${slug}`);
  return h.app.request(`${ORIGIN}/r/${slug}`, { headers: cookie ? { Cookie: cookie } : {} });
};

const dom = async (res: Response) => new JSDOM(await res.text()).window.document;
const registrations = (slug: string) => prisma.registration.findMany({ where: { event_id: eventIds.get(slug)! } });
const setMapping = (slug: string, data: Record<string, unknown>) => prisma.eventRegistrationSettings.update({ where: { event_id: eventIds.get(slug)! }, data });

type Page = Awaited<ReturnType<typeof dom>>;
const input = (document: Page, id: string) => document.querySelector(`#${id}`);
const locked = (document: Page, id: string) => input(document, id)?.hasAttribute("readonly") === true;
const valueOf = (document: Page, id: string) => input(document, id)?.getAttribute("value");

beforeAll(async () => {
  prisma = createTestPrismaClient();
  idp = await startMockOidcIdp();
  seeder = eventSeeder(prisma, ORG);
  await seeder.prepare();
});

beforeEach(async () => {
  await installProvider(prisma, idp);
  // The provider lists a department and a company as extra claims: the only claims, with the ones of a person's name, an event may pick.
  await prisma.identityProvider.update({
    where: { id: PROVIDER_ID },
    data: { extra_claims: [{ claim: "department", label: "Department" }, { claim: "company_name", label: "Company" }, { claim: "jobTitle", label: "Job title" }] },
  });
  h = harness({ prisma, store: new SelectiveStore(), pace: recordingPace(250).pace });
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  if (!prisma) return;
  await removeProvider(prisma);
  await seeder.wipe();
  await prisma.$disconnect();
  await stopMockOidcIdp(idp);
});

describe("the form of a guest whose account fills fields", () => {
  it("shows the fields the event fills filled with what the account gave, locked, with the lock and the line that says where it is from", async () => {
    const slug = await addEvent("page");

    const document = await dom(await page(slug, await signedIn(slug)));

    expect([valueOf(document, "f-first_name"), valueOf(document, "f-last_name"), valueOf(document, "f-company"), valueOf(document, "f-department")]).toEqual([
      "Ada",
      "Halvorsen",
      "Cavelmoor Ltd",
      "Finance",
    ]);
    for (const id of ["f-first_name", "f-last_name", "f-company", "f-department", "f-email"]) {
      expect(locked(document, id), id).toBe(true);
      expect(input(document, id)?.hasAttribute("disabled"), id).toBe(false);
      expect(input(document, id)?.closest(".at-inputgroup")?.querySelector("use")?.getAttribute("href"), id).toBe("#i-lock");
    }
    // Said once, in the facts under the title (an icon and a few words); no caption under each field and no notice.
    expect(document.getElementById("m-f-first_name")?.textContent ?? "").toBe("");
    expect([...document.querySelectorAll(".reg-how span")].map((fact) => fact.textContent?.trim())).toContain("Locked fields come from your company account");
    expect(document.querySelectorAll(".at-notice:not(.at-notice--error)")).toHaveLength(0);
  });

  it("leaves a field open when the account has no value for it, and locks the others", async () => {
    const slug = await addEvent("page-gap");

    const document = await dom(await page(slug, await signedIn(slug, { ...CLAIMS, department: undefined })));

    expect(locked(document, "f-department")).toBe(false);
    expect(valueOf(document, "f-department")).toBeNull();
    expect(locked(document, "f-first_name")).toBe(true);
  });

  it("leaves every field open for an event that fills none from the account, and says nothing of locks", async () => {
    const slug = await addEvent("page-none", { ask_company: true, ask_department: true });

    const document = await dom(await page(slug, await signedIn(slug)));

    for (const id of ["f-first_name", "f-last_name", "f-company", "f-department"]) expect(locked(document, id), id).toBe(false);
    expect(locked(document, "f-email")).toBe(true);
    // The address is locked all the same, and the facts still say where it comes from.
    expect([...document.querySelectorAll(".reg-how span")].map((fact) => fact.textContent?.trim())).toContain("Locked fields come from your company account");
  });

  it("fills only the fields the event picked a claim for", async () => {
    const slug = await addEvent("page-some", { sso_first_name_claim: "given_name" });

    const document = await dom(await page(slug, await signedIn(slug)));

    expect([locked(document, "f-first_name"), locked(document, "f-last_name")]).toEqual([true, false]);
  });

  it("draws no field the form does not ask for, so a claim for it fills nothing", async () => {
    const slug = await addEvent("page-unasked", { ...FILLS_ALL, ask_company: false, ask_department: false });

    const document = await dom(await page(slug, await signedIn(slug)));

    expect([input(document, "f-company"), input(document, "f-department")]).toEqual([null, null]);
  });

  it("escapes what the account gave, as text, whatever it holds", async () => {
    const slug = await addEvent("page-escape");

    const res = await page(slug, await signedIn(slug, { ...CLAIMS, department: '<img src=x onerror=alert(1)> "Finance"' }));
    const html = await res.text();
    const document = new JSDOM(html).window.document;

    expect(valueOf(document, "f-department")).toBe('<img src=x onerror=alert(1)> "Finance"');
    expect(document.querySelector("img[src='x']")).toBeNull();
    expect(html).not.toContain("<img src=x onerror=alert(1)>");
  });
});

describe("a form sent by a guest whose account fills fields", () => {
  it("registers the values of the account, whatever the body says of the locked fields", async () => {
    const slug = await addEvent("post-lock");
    const jar = await signedIn(slug);

    const res = await post(slug, jar, bodyOf({ first_name: "Eve", last_name: "Mallory", company: "Evil Corp", department: "Marketing", email: "eve@example.com" }));

    expect(res.status).toBe(200);
    expect(await registrations(slug)).toMatchObject([
      { first_name: "Ada", last_name: "Halvorsen", company: "Cavelmoor Ltd", department: "Finance", email: EMAIL },
    ]);
  });

  it("registers the values of the account when the body leaves the locked fields out", async () => {
    const slug = await addEvent("post-omit");
    const jar = await signedIn(slug);

    const { first_name: _first, last_name: _last, ...rest } = bodyOf();
    const res = await post(slug, jar, rest);

    expect(res.status).toBe(200);
    expect(await registrations(slug)).toMatchObject([{ first_name: "Ada", last_name: "Halvorsen", company: "Cavelmoor Ltd", department: "Finance" }]);
  });

  it("registers what the guest typed for a field the account gave no value for, and the value of the account for the others", async () => {
    const slug = await addEvent("post-gap");
    const jar = await signedIn(slug, { ...CLAIMS, department: undefined });

    const res = await post(slug, jar, bodyOf({ department: "Sales" }));

    expect(res.status).toBe(200);
    expect(await registrations(slug)).toMatchObject([{ first_name: "Ada", department: "Sales", company: "Cavelmoor Ltd" }]);
  });

  it("registers what the guest typed for a field the event does not fill from the account", async () => {
    const slug = await addEvent("post-open", { sso_first_name_claim: "given_name" });
    const jar = await signedIn(slug);

    const res = await post(slug, jar, bodyOf({ last_name: "Typed Surname" }));

    expect(res.status).toBe(200);
    expect(await registrations(slug)).toMatchObject([{ first_name: "Ada", last_name: "Typed Surname" }]);
  });

  it("judges a locked value as it judges a typed one, so a value the account gave that the form takes is registered whole", async () => {
    const slug = await addEvent("post-whole");
    const jar = await signedIn(slug, { ...CLAIMS, given_name: "  Anne-Marie  ", family_name: "O\u2019Brien de la Cruz" });

    const res = await post(slug, jar);

    expect(res.status).toBe(200);
    expect(await registrations(slug)).toMatchObject([{ first_name: "Anne-Marie", last_name: "O\u2019Brien de la Cruz" }]);
  });
});

describe("a guest who chose Edit name", () => {
  it("registers the names that were typed, and still the company and the department of the account", async () => {
    const slug = await addEvent("edit-name");
    const jar = await signedIn(slug, { ...CLAIMS, given_name: "Ada Halvorsen", family_name: undefined });

    const res = await post(slug, jar, bodyOf({ first_name: "Ada", last_name: "Halvorsen", company: "Typed Corp", department: "Typed Dept", names_edited: true }));

    expect(res.status).toBe(200);
    expect(await registrations(slug)).toMatchObject([{ first_name: "Ada", last_name: "Halvorsen", company: "Cavelmoor Ltd", department: "Finance" }]);
  });

  it("still takes the address from the sign-in, whatever the body says of it", async () => {
    const slug = await addEvent("edit-name-email");
    const jar = await signedIn(slug);

    await post(slug, jar, bodyOf({ first_name: "Ada", last_name: "Halvorsen", names_edited: true }));

    expect(await registrations(slug)).toMatchObject([{ email: EMAIL }]);
  });

  it("judges the typed names like any typed name: an empty last name is refused, and nothing is registered", async () => {
    const slug = await addEvent("edit-name-empty");
    const jar = await signedIn(slug);

    const res = await post(slug, jar, bodyOf({ first_name: "Ada", last_name: "", names_edited: true }));

    expect(res.status).toBe(422);
    expect(await registrations(slug)).toHaveLength(0);
  });

  it.each([["the string true", "true"], ["1", 1], ["false", false], ["null", null], ["an object", {}]])("holds the names of the account when the flag is %s, not the boolean true", async (_name, flag) => {
    const slug = await addEvent("edit-name-flag");
    const jar = await signedIn(slug);

    const res = await post(slug, jar, bodyOf({ first_name: "Typed", last_name: "Typed", names_edited: flag }));

    expect(res.status).toBe(200);
    expect(await registrations(slug)).toMatchObject([{ first_name: "Ada", last_name: "Halvorsen" }]);
  });

  it("changes nothing for an event that does not fill the names from the account: they were typed", async () => {
    const slug = await addEvent("edit-name-open", { ...FILLS_ALL, sso_first_name_claim: null, sso_last_name_claim: null });
    const jar = await signedIn(slug);

    await post(slug, jar, bodyOf({ first_name: "Ada", last_name: "Typed", names_edited: true }));

    expect(await registrations(slug)).toMatchObject([{ first_name: "Ada", last_name: "Typed", company: "Cavelmoor Ltd" }]);
  });
});

describe("the button that opens the names", () => {
  it("is on the page of a guest whose account gave a name, once", async () => {
    const slug = await addEvent("edit-name-button");
    const jar = await signedIn(slug);

    const document = await dom(await page(slug, jar));

    expect(document.querySelectorAll("[data-edit-name]")).toHaveLength(1);
    expect(document.querySelector("[data-edit-name]")?.getAttribute("aria-label")).toBe("Edit name");
    expect(document.querySelector(".reg-row [data-edit-name]")).not.toBeNull();
  });

  it("is not on the page when the account gave no name for the fields, and the guest types them", async () => {
    const slug = await addEvent("edit-name-none", { ...FILLS_ALL, sso_first_name_claim: null, sso_last_name_claim: null });
    const jar = await signedIn(slug);

    const document = await dom(await page(slug, jar));

    expect(document.querySelector("[data-edit-name]")).toBeNull();
  });
});

describe("what the account never fills", () => {
  it("leaves a field open when the value is one the form would refuse, and the guest types it", async () => {
    const slug = await addEvent("refused");
    const jar = await signedIn(slug, { ...CLAIMS, given_name: "https://evil.example/login", department: "Fin\u0007ance" });

    const document = await dom(await page(slug, jar));
    const res = await post(slug, jar, bodyOf({ first_name: "Ada", department: "Finance" }));

    expect([locked(document, "f-first_name"), locked(document, "f-department")]).toEqual([false, false]);
    expect(res.status).toBe(200);
    expect(await registrations(slug)).toMatchObject([{ first_name: "Ada", department: "Finance" }]);
  });

  it("fills nothing from a claim the provider does not list, even when the event picked it", async () => {
    const slug = await addEvent("unlisted", { ...FILLS_ALL, sso_department_claim: "secret_claim" });
    const jar = await signedIn(slug, { ...CLAIMS, secret_claim: "Not for a form" });

    const document = await dom(await page(slug, jar));
    await post(slug, jar, bodyOf({ department: "Sales" }));

    expect(locked(document, "f-department")).toBe(false);
    expect(await registrations(slug)).toMatchObject([{ department: "Sales" }]);
  });

  it("fills nothing from the address, the groups or any claim of the token that is not a pick of the event: nothing else of the token is kept", async () => {
    const slug = await addEvent("keeps-nothing");
    const jar = new Jar();
    const w = await walk(h.app, jar, slug, idp, { claims: { ...CLAIMS, secret_claim: "do-not-keep-me", groups: ["admins"] } });
    const cookie = w.callback.headers.getSetCookie().find((line) => line.startsWith("admitto_reg_sso="));
    const value = decodeURIComponent((cookie ?? "").split(";")[0]!.split("=").slice(1).join("="));
    const payload = Buffer.from(value.split(".")[0] ?? "", "base64url").toString("utf8");

    expect(payload).toContain("Cavelmoor Ltd");
    for (const text of ["do-not-keep-me", "admins", "secret_claim"]) expect(payload).not.toContain(text);
  });

  it("keeps no company or department of the account for an event that does not ask for them, whatever claim it picked", async () => {
    const slug = await addEvent("unasked", { ...FILLS_ALL, ask_company: false, ask_department: false });
    const jar = await signedIn(slug);

    const res = await post(slug, jar, bodyOf({ company: "Typed Corp", department: "Typed Dept" }));

    expect(res.status).toBe(200);
    expect(await registrations(slug)).toMatchObject([{ first_name: "Ada", last_name: "Halvorsen", company: null, department: null }]);
  });

  it("keeps no company or department in the cookie for an event that does not ask for them, so no value of the account sits there that the form never shows", async () => {
    const slug = await addEvent("unasked-cookie", { ...FILLS_ALL, ask_company: false, ask_department: false });
    const jar = new Jar();
    const w = await walk(h.app, jar, slug, idp, { claims: CLAIMS });
    const cookie = w.callback.headers.getSetCookie().find((line) => line.startsWith("admitto_reg_sso="));
    const payload = Buffer.from(decodeURIComponent((cookie ?? "").split(";")[0]!.split("=").slice(1).join("=")).split(".")[0] ?? "", "base64url").toString("utf8");

    expect(payload).toContain("Ada");
    for (const text of ["Cavelmoor Ltd", "Finance"]) expect(payload).not.toContain(text);
  });

  it("stops locking and taking a field from a claim the provider took off its list since the guest signed in", async () => {
    const slug = await addEvent("withdrawn");
    const jar = await signedIn(slug);
    expect(locked(await dom(await page(slug, jar)), "f-department")).toBe(true);

    await prisma.identityProvider.update({ where: { id: PROVIDER_ID }, data: { extra_claims: [{ claim: "company_name", label: "Company" }] } });
    const document = await dom(await page(slug, jar));
    const res = await post(slug, jar, bodyOf({ department: "Sales" }));

    expect(locked(document, "f-department")).toBe(false);
    expect(locked(document, "f-company")).toBe(true);
    expect(res.status).toBe(200);
    expect(await registrations(slug)).toMatchObject([{ first_name: "Ada", company: "Cavelmoor Ltd", department: "Sales" }]);
  });

  it("does not apply a value to a field whose claim the event changed after the guest signed in", async () => {
    const slug = await addEvent("changed");
    const jar = await signedIn(slug);

    await setMapping(slug, { sso_department_claim: "company_name" });
    const document = await dom(await page(slug, jar));
    await post(slug, jar, bodyOf({ department: "Sales" }));

    expect(locked(document, "f-department")).toBe(false);
    expect(locked(document, "f-first_name")).toBe(true);
    expect(await registrations(slug)).toMatchObject([{ first_name: "Ada", department: "Sales" }]);
  });

  it("does not lock a field the event stopped filling from the account after the guest signed in", async () => {
    const slug = await addEvent("stopped");
    const jar = await signedIn(slug);

    await setMapping(slug, { sso_last_name_claim: null });
    const document = await dom(await page(slug, jar));
    await post(slug, jar, bodyOf({ last_name: "Typed Surname" }));

    expect(locked(document, "f-last_name")).toBe(false);
    expect(await registrations(slug)).toMatchObject([{ first_name: "Ada", last_name: "Typed Surname" }]);
  });

  it("takes the claim from the provider's own name claims too: a first name read from the claim the provider maps for a given name", async () => {
    const slug = await addEvent("standard", { sso_first_name_claim: "name" });
    const jar = await signedIn(slug, { ...CLAIMS, name: "Ada" });

    const document = await dom(await page(slug, jar));

    expect(valueOf(document, "f-first_name")).toBe("Ada");
    expect(locked(document, "f-first_name")).toBe(true);
  });
});

describe("the questions the account fills", () => {
  const TITLE = { ...CLAIMS, jobTitle: "Lead engineer" };
  const addQuestion = (slug: string, rules: Record<string, unknown> = { sso_claim: "jobTitle" }, overrides: Record<string, unknown> = {}) =>
    prisma.eventCustomField.create({
      data: { event_id: eventIds.get(slug)!, source_field: "job_title", label: "Job title", type: "text", show_on_form: true, rules: rules as never, ...overrides },
    });
  const answers = async (slug: string) => ((await registrations(slug))[0]?.custom_data ?? {}) as Record<string, unknown>;

  it("draws the question filled with what the account gave, locked, for a guest who signed in", async () => {
    const slug = await addEvent("q-page");
    await addQuestion(slug);

    const document = await dom(await page(slug, await signedIn(slug, TITLE)));

    expect(valueOf(document, "f-q0")).toBe("Lead engineer");
    expect(locked(document, "f-q0")).toBe(true);
    expect(input(document, "f-q0")?.closest(".at-inputgroup")?.querySelector("use")?.getAttribute("href")).toBe("#i-lock");
  });

  it("registers the value of the account for a locked question, whatever the body says of it", async () => {
    const slug = await addEvent("q-post");
    await addQuestion(slug);
    const jar = await signedIn(slug, TITLE);

    const res = await post(slug, jar, bodyOf({ custom_data: { job_title: "Chief of everything" } }));

    expect(res.status).toBe(200);
    expect(await answers(slug)).toMatchObject({ job_title: "Lead engineer" });
  });

  it("registers the value of the account when the body leaves the question out, as for the fixed fields", async () => {
    const slug = await addEvent("q-omit");
    await addQuestion(slug);
    const jar = await signedIn(slug, TITLE);

    const res = await post(slug, jar, bodyOf());

    expect(res.status).toBe(200);
    expect(await answers(slug)).toMatchObject({ job_title: "Lead engineer" });
  });

  it("keeps the other answers of the body as they came, and replaces only the locked one", async () => {
    const slug = await addEvent("q-others");
    await addQuestion(slug);
    await prisma.eventCustomField.create({ data: { event_id: eventIds.get(slug)!, source_field: "team", label: "Team", type: "text", show_on_form: true } });
    const jar = await signedIn(slug, TITLE);

    const res = await post(slug, jar, bodyOf({ custom_data: { job_title: "Hacked", team: "Platform" } }));

    expect(res.status).toBe(200);
    expect(await answers(slug)).toMatchObject({ job_title: "Lead engineer", team: "Platform" });
  });

  it("registers what the guest typed when the account has no value for the question, and leaves the box open", async () => {
    const slug = await addEvent("q-gap");
    await addQuestion(slug);
    const jar = await signedIn(slug, CLAIMS);

    const document = await dom(await page(slug, jar));
    const res = await post(slug, jar, bodyOf({ custom_data: { job_title: "Typed title" } }));

    expect(locked(document, "f-q0")).toBe(false);
    expect(res.status).toBe(200);
    expect(await answers(slug)).toMatchObject({ job_title: "Typed title" });
  });

  it("leaves the box open when the value breaks a rule of the question, and the guest types it", async () => {
    const slug = await addEvent("q-rule");
    await addQuestion(slug, { sso_claim: "jobTitle", max_length: 5 });
    const jar = await signedIn(slug, TITLE);

    const document = await dom(await page(slug, jar));
    const res = await post(slug, jar, bodyOf({ custom_data: { job_title: "Lead" } }));

    expect(locked(document, "f-q0")).toBe(false);
    expect(res.status).toBe(200);
    expect(await answers(slug)).toMatchObject({ job_title: "Lead" });
  });

  it("locks nothing once the rules of the question were tightened and refuse the value the account gave, so the guest can still register with an answer of their own", async () => {
    const slug = await addEvent("q-tightened");
    const question = await addQuestion(slug);
    const jar = await signedIn(slug, TITLE);
    // The account gave "Lead engineer" (13 characters) under a question with no limit. The organiser then sets a limit of 10 while the sign-in lasts.
    await prisma.eventCustomField.update({ where: { id: question.id }, data: { rules: { sso_claim: "jobTitle", max_length: 10 } } });

    const document = await dom(await page(slug, jar));
    const res = await post(slug, jar, bodyOf({ custom_data: { job_title: "Lead" } }));

    expect(locked(document, "f-q0")).toBe(false);
    expect(valueOf(document, "f-q0") ?? "").toBe("");
    expect(res.status).toBe(200);
    expect(await answers(slug)).toMatchObject({ job_title: "Lead" });
  });

  it("keeps the question locked when the rules changed and still take the value the account gave", async () => {
    const slug = await addEvent("q-loosened");
    const question = await addQuestion(slug, { sso_claim: "jobTitle", max_length: 20 });
    const jar = await signedIn(slug, TITLE);
    await prisma.eventCustomField.update({ where: { id: question.id }, data: { rules: { sso_claim: "jobTitle", max_length: 40 } } });

    const document = await dom(await page(slug, jar));
    const res = await post(slug, jar, bodyOf({ custom_data: { job_title: "Hacked" } }));

    expect(locked(document, "f-q0")).toBe(true);
    expect(res.status).toBe(200);
    expect(await answers(slug)).toMatchObject({ job_title: "Lead engineer" });
  });

  it("locks nothing once the event stopped filling the question from the account, though the sign-in has not run out", async () => {
    const slug = await addEvent("q-unmapped");
    const question = await addQuestion(slug);
    const jar = await signedIn(slug, TITLE);
    await prisma.eventCustomField.update({ where: { id: question.id }, data: { rules: {} } });

    const document = await dom(await page(slug, jar));
    const res = await post(slug, jar, bodyOf({ custom_data: { job_title: "Typed title" } }));

    expect(locked(document, "f-q0")).toBe(false);
    expect(res.status).toBe(200);
    expect(await answers(slug)).toMatchObject({ job_title: "Typed title" });
  });

  it("fills and locks no sensitive question, even when its rules name a claim and the mapping got there by another way than the admin", async () => {
    const slug = await addEvent("q-sensitive");
    await addQuestion(slug, { sso_claim: "jobTitle" }, { sensitive: true });
    const jar = await signedIn(slug, TITLE);

    const document = await dom(await page(slug, jar));
    const res = await post(slug, jar, bodyOf({ custom_data: { job_title: "Typed answer" } }));

    expect(locked(document, "f-q0")).toBe(false);
    expect(valueOf(document, "f-q0") ?? "").toBe("");
    expect(res.status).toBe(200);
    expect(JSON.stringify(await registrations(slug))).not.toContain("Lead engineer");
  });

  it("locks nothing once the provider no longer lists the claim", async () => {
    const slug = await addEvent("q-unlisted");
    await addQuestion(slug);
    const jar = await signedIn(slug, TITLE);
    await prisma.identityProvider.update({ where: { id: PROVIDER_ID }, data: { extra_claims: [] } });

    const document = await dom(await page(slug, jar));
    const res = await post(slug, jar, bodyOf({ custom_data: { job_title: "Typed title" } }));

    expect(locked(document, "f-q0")).toBe(false);
    expect(res.status).toBe(200);
    expect(await answers(slug)).toMatchObject({ job_title: "Typed title" });
  });

  it("keeps the question locked when the guest chose Edit name: it lets go of the two names and nothing else", async () => {
    const slug = await addEvent("q-edit-name");
    await addQuestion(slug);
    const jar = await signedIn(slug, TITLE);

    const res = await post(slug, jar, bodyOf({ first_name: "Ada", last_name: "Halvorsen", names_edited: true, custom_data: { job_title: "Hacked" } }));

    expect(res.status).toBe(200);
    expect(await answers(slug)).toMatchObject({ job_title: "Lead engineer" });
  });

  it("stores no answer to a question that its condition does not ask, whatever the account gave", async () => {
    const slug = await addEvent("q-condition");
    await prisma.eventCustomField.create({ data: { event_id: eventIds.get(slug)!, source_field: "badge", label: "Badge", type: "boolean", show_on_form: true } });
    await addQuestion(slug, { sso_claim: "jobTitle", show_when: { field: "badge", value: true } });
    const jar = await signedIn(slug, TITLE);

    const res = await post(slug, jar, bodyOf({ custom_data: { badge: "false" } }));

    expect(res.status).toBe(200);
    expect(await answers(slug)).not.toHaveProperty("job_title");
  });

  it("does not fill a question that is not a short text, or about the guest's companion, even with a claim in its rules", async () => {
    const slug = await addEvent("q-kinds");
    await addQuestion(slug, { sso_claim: "jobTitle" }, { type: "long_text" });
    await prisma.eventCustomField.create({
      data: { event_id: eventIds.get(slug)!, source_field: "companion_title", label: "Companion title", type: "text", show_on_form: true, applies_to: "companion", rules: { sso_claim: "jobTitle" } },
    });
    const jar = await signedIn(slug, TITLE);

    const document = await dom(await page(slug, jar));

    expect(document.querySelectorAll("#f-questions input[readonly], [data-custom] input[readonly]")).toHaveLength(0);
    expect(document.documentElement.innerHTML).not.toContain("Lead engineer");
  });
});
