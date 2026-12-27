import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@admitto/db";
import { createTestPrismaClient } from "@admitto/db/testing";
import {
  updateEventRegistrationSettings,
  type RegistrationSettingsDto,
} from "../../src/admin/event-registration-settings.js";
import { READINESS_KEYS } from "../../src/registration/readiness.js";
import { TURNSTILE_SETTINGS_KEY } from "../../src/registration/turnstile-settings.js";
import { buildTestApp } from "../helpers/build-test-app.js";
import { createStaffSession, removeStaff, setOrgMail } from "../helpers/registration-settings-fixtures.js";
import { eventSeeder, type EventSeed } from "../helpers/registration-submit-harness.js";

/**
 * `GET` and `PUT /api/admin/events/:eventId/registration/settings` for an event whose way in is the company sign-in: the
 * way in and its restriction to one company, who may change that restriction, the identity provider of the event, and the
 * claims that fill the fields of the form. The rest of the settings routes are in event-registration-settings-routes.test.ts.
 */
const adminDistRoot = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/admin-dist");
const sameOrigin = { Origin: "http://localhost" };
const jsonHeaders = { "Content-Type": "application/json", ...sameOrigin };

const ORG = "org-reg99a-sign-in";
const OTHER_ORG = "org-reg99a-sign-in-other";
const EMAILS = {
  admin: "reg99a-sign-in-admin@example.com",
  otherAdmin: "reg99a-sign-in-other-admin@example.com",
  operator: "reg99a-sign-in-operator@example.com",
  superadmin: "reg99a-sign-in-super@example.com",
};

let prisma: PrismaClient;
let app: ReturnType<typeof buildTestApp>;
let seeder: ReturnType<typeof eventSeeder>;
let adminId = "";
let superadminId = "";
const cookies = { admin: "", otherAdmin: "", operator: "", superadmin: "" };
let counter = 0;

const settingsPath = (eventId: string) => `/api/admin/events/${eventId}/registration/settings`;

const get = (eventId: string, cookie = cookies.admin) => app.request(settingsPath(eventId), { headers: { Cookie: cookie } });

// A superadmin by default: how guests open the form is technical (the way in, the provider, the restriction), and only they change it. A test of
// what an administrator of the event may or may not do passes `cookies.admin` on purpose.
const put = (eventId: string, body: unknown, cookie = cookies.superadmin) =>
  app.request(settingsPath(eventId), { method: "PUT", headers: { ...jsonHeaders, Cookie: cookie }, body: JSON.stringify(body) });

const dto = async (res: Response) => (await res.json()) as RegistrationSettingsDto;

/** An event that is off but ready: the link chosen, both required texts published, and every system piece in place. */
async function addEvent(label: string, seed: EventSeed = {}): Promise<{ id: string; slug: string }> {
  const slug = `reg99a-si-${label}-${(counter += 1)}`;
  // No consent is asked unless the test says so, whatever texts the event publishes.
  const settings = seed.settings === null ? null : { mode: null, access_methods: ["link"], consent_keys: [], ...seed.settings };
  return { id: await seeder.addEvent(slug, { ...seed, settings }), slug };
}

const settingsRow = (eventId: string) => prisma.eventRegistrationSettings.findUnique({ where: { event_id: eventId } });

const auditOf = (eventId: string) =>
  prisma.adminAuditLog.findMany({
    where: { action_type: "registration_settings_changed", metadata: { path: ["event_id"], equals: eventId } },
    orderBy: { created_at: "asc" },
  });

const setMail = (on: boolean) => setOrgMail(prisma, ORG, on);

const actorOf = (operator: string) => ({ operator, ip: "203.0.113.7" });

async function wipe(): Promise<void> {
  await prisma.adminAuditLog.deleteMany({ where: { organization_id: { in: [ORG, OTHER_ORG] } } });
  await setMail(false);
  await removeStaff(prisma, Object.values(EMAILS));
  await prisma.organization.deleteMany({ where: { id: OTHER_ORG } });
}

beforeAll(async () => {
  prisma = createTestPrismaClient();
  seeder = eventSeeder(prisma, ORG);
  await wipe();
  await seeder.prepare();
  await prisma.organization.create({ data: { id: OTHER_ORG, name: "Reg99a Sign-in Other Org", slug: OTHER_ORG } });
  const mainEvent = await addEvent("main");

  const admin = await createStaffSession(prisma, EMAILS.admin, { role: "admin", organizationId: ORG });
  const otherAdmin = await createStaffSession(prisma, EMAILS.otherAdmin, { role: "admin", organizationId: OTHER_ORG });
  const operator = await createStaffSession(prisma, EMAILS.operator, { role: "operator", eventId: mainEvent.id });
  const superadmin = await createStaffSession(prisma, EMAILS.superadmin, { role: "superadmin" });
  adminId = admin.userId;
  superadminId = superadmin.userId;
  cookies.admin = admin.cookie;
  cookies.otherAdmin = otherAdmin.cookie;
  cookies.operator = operator.cookie;
  cookies.superadmin = superadmin.cookie;
  app = buildTestApp({ prisma, checkinToken: "reg99a-sign-in-checkin-token-32-chars", adminDistRoot });
});

beforeEach(async () => {
  // Every test starts from a system that is ready: the Turnstile keys, the link enabled, a mail provider.
  await seeder.setSystemKeys(true);
  await setMail(true);
});

afterAll(async () => {
  if (!prisma) return;
  await seeder.wipe();
  await wipe();
  await prisma.$disconnect();
});

describe("the company sign-in as the way in, and its restriction to one company (D-C4)", () => {
  const PROVIDER = "reg118a-idp";

  /** The enabled provider the events below choose (made again by every test: one of them deletes it). */
  const installCompanyProvider = () => {
    const data = {
      issuer: "https://idp.example.com/",
      client_id: "reg118a-client",
      authorization_endpoint: "https://idp.example.com/authorize",
      token_endpoint: "https://idp.example.com/token",
      jwks_uri: "https://idp.example.com/jwks",
      display_name: "Company IdP",
      enabled: true,
    };
    return prisma.identityProvider.upsert({ where: { id: PROVIDER }, create: { id: PROVIDER, ...data }, update: data });
  };

  afterAll(async () => {
    await prisma.identityProvider.deleteMany({ where: { id: PROVIDER } });
  });

  beforeEach(async () => {
    await installCompanyProvider();
  });

  const claim = { sso_claim_name: "tid", sso_claim_values: ["tenant-a", "tenant-b"] };

  it("is a way in an event can choose; it is ready with no Turnstile keys, and its list holds the identity provider and not the bot check", async () => {
    await prisma.systemSettings.deleteMany({ where: { key: TURNSTILE_SETTINGS_KEY } });
    const event = await addEvent("sso-ready");

    const res = await put(event.id, { access_methods: ["sso"], sso_provider_id: PROVIDER, mode: "automatic" });
    const body = await dto(res);

    expect(res.status).toBe(200);
    expect(body).toMatchObject({ mode: "automatic", access_methods: ["sso"], sso_provider_id: PROVIDER });
    expect(body.readiness.map((check) => check.key)).toEqual(
      READINESS_KEYS.filter((key) => key !== "password" && key !== "bot_protection" && key !== "bot_protection_not_used"),
    );
    expect(body.readiness.every((check) => check.ok)).toBe(true);
    expect((await settingsRow(event.id))?.access_methods).toEqual(["sso"]);
  });

  it("is not ready while the event has chosen no provider, and the answer names the one key and nothing else", async () => {
    const event = await addEvent("sso-no-provider");

    const res = await put(event.id, { access_methods: ["sso"], mode: "approval" });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "registration_not_ready", blockers: ["identity_provider"] });
    expect((await settingsRow(event.id))?.mode).toBeNull();
  });

  it("is not ready once the provider the event chose was switched off or deleted, while another provider is enabled", async () => {
    await prisma.identityProvider.create({
      data: {
        id: "reg118a-other",
        issuer: "https://other.example.com/",
        client_id: "reg118a-other",
        authorization_endpoint: "https://other.example.com/authorize",
        token_endpoint: "https://other.example.com/token",
        jwks_uri: "https://other.example.com/jwks",
        display_name: "Other IdP",
        enabled: true,
      },
    });
    try {
      const event = await addEvent("sso-provider-gone", { settings: { access_methods: ["sso"], sso_provider_id: PROVIDER } });
      const notReady = { error: "registration_not_ready", blockers: ["identity_provider"] };

      await prisma.identityProvider.update({ where: { id: PROVIDER }, data: { enabled: false } });
      const off = await put(event.id, { mode: "approval" });
      expect(off.status).toBe(409);
      expect(await off.json()).toEqual(notReady);
      expect(await dto(await get(event.id))).toMatchObject({ sso_provider: { id: PROVIDER, state: "disabled", display_name: "Company IdP" } });

      await prisma.identityProvider.update({ where: { id: PROVIDER }, data: { enabled: true } });
      await prisma.identityProvider.delete({ where: { id: PROVIDER } });
      const gone = await put(event.id, { mode: "approval" });
      expect(gone.status).toBe(409);
      expect(await gone.json()).toEqual(notReady);
      expect(await dto(await get(event.id))).toMatchObject({ sso_provider_id: null, sso_provider: null });
      expect((await settingsRow(event.id))?.mode).toBeNull();
    } finally {
      await prisma.identityProvider.delete({ where: { id: "reg118a-other" } });
      await installCompanyProvider();
    }
  });

  it("saves the restriction, says it back, and audits the claim and the values that may register", async () => {
    const event = await addEvent("sso-claim");

    const res = await put(event.id, { access_methods: ["sso"], ...claim }, cookies.superadmin);
    const body = await dto(res);

    expect(res.status).toBe(200);
    expect(body).toMatchObject(claim);
    expect(await settingsRow(event.id)).toMatchObject({ access_methods: ["sso"], ...claim });
    expect(await dto(await get(event.id))).toMatchObject(claim);
    const [entry] = await auditOf(event.id);
    expect(entry?.metadata).toMatchObject({
      fields_changed: ["access_methods", "sso_claim_name", "sso_claim_values"],
      access_methods: ["sso"],
      ...claim,
    });
  });

  it("keeps a value that is given twice once, in the order it came", async () => {
    const event = await addEvent("sso-claim-twice");

    const body = await dto(await put(event.id, { access_methods: ["sso"], sso_claim_name: "tid", sso_claim_values: ["b", "a", "b"] }, cookies.superadmin));

    expect(body.sso_claim_values).toEqual(["b", "a"]);
  });

  it("changes the restriction of an event that has the sign-in, and removes it with null and an empty list", async () => {
    const event = await addEvent("sso-claim-change", { settings: { access_methods: ["sso"], ...claim } });

    const changed = await dto(await put(event.id, { sso_claim_name: "groups", sso_claim_values: ["staff"] }, cookies.superadmin));
    const removed = await dto(await put(event.id, { sso_claim_name: null, sso_claim_values: [] }, cookies.superadmin));

    expect(changed).toMatchObject({ sso_claim_name: "groups", sso_claim_values: ["staff"] });
    expect(removed).toMatchObject({ sso_claim_name: null, sso_claim_values: [] });
    expect(await settingsRow(event.id)).toMatchObject({ sso_claim_name: null, sso_claim_values: [] });
    expect((await auditOf(event.id)).map((row) => (row.metadata as { fields_changed: string[] }).fields_changed)).toEqual([
      ["sso_claim_name", "sso_claim_values"],
      ["sso_claim_name", "sso_claim_values"],
    ]);
  });

  it("refuses a restriction for an event whose way in is not the company sign-in: 422, nothing saved, nothing audited", async () => {
    const event = await addEvent("sso-claim-link");

    const onLink = await put(event.id, claim);
    const withLink = await put(event.id, { access_methods: ["link"], ...claim });
    const withPassword = await put(event.id, { access_methods: ["password"], ...claim });

    for (const res of [onLink, withLink, withPassword]) {
      expect(res.status).toBe(422);
      expect(await res.json()).toEqual({ error: "sso_claim_needs_sso" });
    }
    expect(await settingsRow(event.id)).toMatchObject({ access_methods: ["link"], sso_claim_name: null, sso_claim_values: [] });
    expect(await auditOf(event.id)).toHaveLength(0);
  });

  it("takes the restriction away with the move away from the sign-in, and does not bring it back with the move back", async () => {
    const event = await addEvent("sso-claim-away", { settings: { access_methods: ["sso"], ...claim } });

    const away = await dto(await put(event.id, { access_methods: ["link"] }));
    const back = await dto(await put(event.id, { access_methods: ["sso"] }));

    expect(away).toMatchObject({ access_methods: ["link"], sso_claim_name: null, sso_claim_values: [] });
    expect(back).toMatchObject({ access_methods: ["sso"], sso_claim_name: null, sso_claim_values: [] });
    expect(await settingsRow(event.id)).toMatchObject({ sso_claim_name: null, sso_claim_values: [] });
    const [awayEntry] = await auditOf(event.id).then((rows) => rows.map((row) => row.metadata as Record<string, unknown>));
    expect(awayEntry).toMatchObject({
      fields_changed: ["access_methods", "sso_claim_name", "sso_claim_values"],
      sso_claim_name: null,
      sso_claim_values: [],
    });
  });

  it("saves nothing, and audits nothing, when the restriction is as it was", async () => {
    const event = await addEvent("sso-claim-same", { settings: { access_methods: ["sso"], ...claim } });

    const res = await put(event.id, { sso_claim_name: "tid", sso_claim_values: ["tenant-a", "tenant-b"] });

    expect(res.status).toBe(200);
    expect(await auditOf(event.id)).toHaveLength(0);
  });

  it("does not need the event to be ready to change the restriction of one that has registration on", async () => {
    const event = await addEvent("sso-claim-on", { settings: { access_methods: ["sso"], mode: "automatic" } });
    await prisma.identityProvider.update({ where: { id: PROVIDER }, data: { enabled: false } });
    try {
      const res = await put(event.id, claim, cookies.superadmin);

      expect(res.status).toBe(200);
      expect(await settingsRow(event.id)).toMatchObject(claim);
    } finally {
      await prisma.identityProvider.update({ where: { id: PROVIDER }, data: { enabled: true } });
    }
  });

  it("is held together by the table too: a claim with no values, and values with no claim, cannot be written", async () => {
    const event = await addEvent("sso-claim-half", { settings: { access_methods: ["sso"] } });

    await expect(
      prisma.eventRegistrationSettings.update({ where: { event_id: event.id }, data: { sso_claim_name: "tid" } }),
    ).rejects.toThrow("EventRegistrationSettings_sso_claim_pair_check");
    await expect(
      prisma.eventRegistrationSettings.update({ where: { event_id: event.id }, data: { sso_claim_values: ["tenant-a"] } }),
    ).rejects.toThrow("EventRegistrationSettings_sso_claim_pair_check");
    expect(await settingsRow(event.id)).toMatchObject({ sso_claim_name: null, sso_claim_values: [] });
  });
});

describe("who may change the restriction of the company sign-in (A3)", () => {
  const claim = { sso_claim_name: "tid", sso_claim_values: ["tenant-a", "tenant-b"] };
  const none = { sso_claim_name: null, sso_claim_values: [] };
  const asAdmin = (eventId: string, body: unknown) => put(eventId, body, cookies.admin);
  // Registration stays off in these events, so none of it waits for the provider to be set up.
  const withClaim = (label: string) => addEvent(label, { settings: { access_methods: ["sso"], ...claim } });

  it("refuses an administrator who sets a restriction with the move to the company sign-in: 403 (the way in is the first thing refused), nothing saved, nothing audited", async () => {
    const event = await addEvent("a3-set");

    const res = await asAdmin(event.id, { access_methods: ["sso"], ...claim });

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "access_method_superadmin_only" });
    expect(await settingsRow(event.id)).toMatchObject({ access_methods: ["link"], ...none });
    expect(await auditOf(event.id)).toHaveLength(0);
  });

  it("refuses an administrator who changes or removes the restriction that is there, and keeps it", async () => {
    const event = await withClaim("a3-change");

    const changed = await asAdmin(event.id, { sso_claim_name: "groups", sso_claim_values: ["staff"] });
    const widened = await asAdmin(event.id, { sso_claim_name: "tid", sso_claim_values: ["tenant-a", "tenant-b", "tenant-c"] });
    const renamed = await asAdmin(event.id, { sso_claim_name: "groups", sso_claim_values: claim.sso_claim_values });
    const removed = await asAdmin(event.id, none);

    for (const res of [changed, widened, renamed, removed]) {
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "sso_claim_superadmin_only" });
    }
    expect(await settingsRow(event.id)).toMatchObject(claim);
    expect(await auditOf(event.id)).toHaveLength(0);
  });

  it("refuses the claim together with another change, and saves none of it", async () => {
    const event = await withClaim("a3-together");

    const res = await asAdmin(event.id, { waitlist_enabled: false, sso_claim_name: "tid", sso_claim_values: ["other"] });

    expect(res.status).toBe(403);
    expect(await settingsRow(event.id)).toMatchObject({ waitlist_enabled: true, ...claim });
  });

  it("lets an administrator save other settings of an event that has a restriction, with no word of it or with it as it is", async () => {
    const event = await withClaim("a3-other");

    const without = await asAdmin(event.id, { waitlist_enabled: false });
    const same = await asAdmin(event.id, { ask_company: true, sso_claim_name: "tid", sso_claim_values: ["tenant-b", "tenant-a"] });

    expect(without.status).toBe(200);
    // The same two values in another order are the same restriction.
    expect(same.status).toBe(200);
    expect(await settingsRow(event.id)).toMatchObject({ waitlist_enabled: false, ask_company: true, sso_claim_name: "tid" });
    expect((await settingsRow(event.id))?.sso_claim_values).toEqual(expect.arrayContaining(claim.sso_claim_values));
  });

  it("lets a superadmin move to the company sign-in with no restriction, and away from it, which takes the restriction away", async () => {
    const plain = await addEvent("a3-move-in");
    const restricted = await withClaim("a3-move-out");

    const into = await put(plain.id, { access_methods: ["sso"], ...none });
    const away = await put(restricted.id, { access_methods: ["link"] });

    expect(into.status).toBe(200);
    expect(away.status).toBe(200);
    expect(await settingsRow(plain.id)).toMatchObject({ access_methods: ["sso"], ...none });
    expect(await settingsRow(restricted.id)).toMatchObject({ access_methods: ["link"], ...none });
  });

  it("lets a superadmin set, change and remove it", async () => {
    const event = await addEvent("a3-super");

    const set = await put(event.id, { access_methods: ["sso"], ...claim }, cookies.superadmin);
    const changed = await put(event.id, { sso_claim_name: "groups", sso_claim_values: ["staff"] }, cookies.superadmin);
    const removed = await put(event.id, none, cookies.superadmin);

    expect([set.status, changed.status, removed.status]).toEqual([200, 200, 200]);
    expect(await settingsRow(event.id)).toMatchObject(none);
    expect(await auditOf(event.id)).toHaveLength(3);
  });

  it("answers an administrator who is not of the event with the same 403 as before, and an operator too", async () => {
    const event = await withClaim("a3-others");

    for (const cookie of [cookies.otherAdmin, cookies.operator]) {
      const res = await put(event.id, { sso_claim_name: "x", sso_claim_values: ["y"] }, cookie);
      expect(res.status).toBe(403);
      expect(await res.json()).not.toEqual({ error: "sso_claim_superadmin_only" });
    }
  });

  it("refuses a caller of the function who does not say that they may, and allows one who does", async () => {
    const event = await withClaim("a3-function");
    const patch = { sso_claim_name: "groups", sso_claim_values: ["staff"] };

    const left = await updateEventRegistrationSettings(prisma, { eventId: event.id, patch, actor: actorOf(adminId) });
    const allowed = await updateEventRegistrationSettings(prisma, { eventId: event.id, patch, actor: actorOf(superadminId), canChangeSsoClaim: true });

    expect(left.kind).toBe("sso_claim_superadmin_only");
    expect(allowed.kind).toBe("saved");
  });
});

describe("the identity provider of an event with the company sign-in", () => {
  const PROVIDER = "reg-sso-a-idp";
  const SECOND = "reg-sso-a-second";
  const OFF = "reg-sso-a-off";
  const NOT_OIDC = "reg-sso-a-cf";
  const claim = { sso_claim_name: "tid", sso_claim_values: ["tenant-a"] };
  const ISSUER = "https://login.microsoftonline.com/tenant-guid/v2.0";

  const makeProvider = (id: string, extra: { enabled?: boolean; provider_type?: string } = {}) =>
    prisma.identityProvider.create({
      data: {
        id,
        issuer: id === PROVIDER ? ISSUER : `https://${id}.example.com/`,
        client_id: `${id}-client`,
        authorization_endpoint: `https://${id}.example.com/authorize`,
        token_endpoint: `https://${id}.example.com/token`,
        jwks_uri: `https://${id}.example.com/jwks`,
        display_name: `Name of ${id}`,
        enabled: true,
        ...extra,
      },
    });

  beforeEach(async () => {
    await prisma.identityProvider.deleteMany({ where: { id: { in: [PROVIDER, SECOND, OFF, NOT_OIDC] } } });
    await makeProvider(PROVIDER);
    await makeProvider(SECOND);
    await makeProvider(OFF, { enabled: false });
    await makeProvider(NOT_OIDC, { provider_type: "cloudflare_access" });
  });

  afterAll(async () => {
    await prisma.identityProvider.deleteMany({ where: { id: { in: [PROVIDER, SECOND, OFF, NOT_OIDC] } } });
  });

  const providerOf = async (eventId: string) => (await settingsRow(eventId))?.sso_provider_id ?? null;

  it("is saved with the move to the company sign-in, said back with its name and kind, and audited by id", async () => {
    const event = await addEvent("idp-save");

    const res = await put(event.id, { access_methods: ["sso"], sso_provider_id: PROVIDER });
    const body = await dto(res);

    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      sso_provider_id: PROVIDER,
      sso_provider: { id: PROVIDER, state: "ready", display_name: `Name of ${PROVIDER}`, kind: "entra" },
    });
    expect(await providerOf(event.id)).toBe(PROVIDER);
    const [entry] = await auditOf(event.id);
    expect(entry?.metadata).toMatchObject({ fields_changed: ["access_methods", "sso_provider_id"], sso_provider_id: PROVIDER });
  });

  it("offers an organiser the enabled OIDC providers, by id, name and kind, and no endpoint, client, secret or issuer", async () => {
    const event = await addEvent("idp-list");

    const text = JSON.stringify(await (await get(event.id)).json());
    const body = JSON.parse(text) as RegistrationSettingsDto;

    expect(body.sso_providers.filter((provider) => provider.id.startsWith("reg-sso-a-")).map((provider) => provider.id).sort()).toEqual([PROVIDER, SECOND]);
    expect(body.sso_providers.find((provider) => provider.id === PROVIDER)).toEqual({ id: PROVIDER, display_name: `Name of ${PROVIDER}`, kind: "entra" });
    for (const secret of [ISSUER, "tenant-guid", "-client", "/authorize", "/jwks", "client_secret"]) expect(text).not.toContain(secret);
  });

  it.each([
    ["one that does not exist", "reg-sso-a-nobody"],
    ["one that is switched off", OFF],
    ["one that is not an OIDC provider", NOT_OIDC],
  ])("refuses %s with 422, saves nothing and audits nothing", async (_label, id) => {
    const event = await addEvent("idp-refused");

    const res = await put(event.id, { access_methods: ["sso"], sso_provider_id: id });

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: "sso_provider_not_available" });
    expect(await settingsRow(event.id)).toMatchObject({ access_methods: ["link"], sso_provider_id: null });
    expect(await auditOf(event.id)).toHaveLength(0);
  });

  it("refuses a provider for an event whose way in is another, in the same request or already: 422, and null is no change", async () => {
    const event = await addEvent("idp-needs-sso");

    for (const body of [{ sso_provider_id: PROVIDER }, { access_methods: ["password"], sso_provider_id: PROVIDER }]) {
      const res = await put(event.id, body);
      expect(res.status).toBe(422);
      expect(await res.json()).toEqual({ error: "sso_provider_needs_sso" });
    }
    const none = await put(event.id, { sso_provider_id: null });
    expect(none.status).toBe(200);
    expect(await auditOf(event.id)).toHaveLength(0);
  });

  it("clears the provider with the move away from the company sign-in, and does not bring it back with the move back", async () => {
    const event = await addEvent("idp-away", { settings: { access_methods: ["sso"], sso_provider_id: PROVIDER } });

    const away = await dto(await put(event.id, { access_methods: ["link"] }));
    const back = await dto(await put(event.id, { access_methods: ["sso"] }));

    expect(away).toMatchObject({ access_methods: ["link"], sso_provider_id: null, sso_provider: null });
    expect(back).toMatchObject({ access_methods: ["sso"], sso_provider_id: null, sso_provider: null });
    const [entry] = await auditOf(event.id);
    expect(entry?.metadata).toMatchObject({ fields_changed: ["access_methods", "sso_provider_id"], sso_provider_id: null });
  });

  it("removes the choice with null, and moves it to another provider, as a change of the event", async () => {
    const event = await addEvent("idp-change", { settings: { access_methods: ["sso"], sso_provider_id: PROVIDER } });

    expect((await dto(await put(event.id, { sso_provider_id: SECOND }))).sso_provider_id).toBe(SECOND);
    expect((await dto(await put(event.id, { sso_provider_id: null }))).sso_provider).toBeNull();
    expect(await providerOf(event.id)).toBeNull();
    expect((await auditOf(event.id)).map((row) => (row.metadata as { sso_provider_id: unknown }).sso_provider_id)).toEqual([SECOND, null]);
  });

  it("saves nothing, and audits nothing, when the provider is as it was, and lets a provider that was switched off since stay", async () => {
    const event = await addEvent("idp-same", { settings: { access_methods: ["sso"], sso_provider_id: PROVIDER } });
    await prisma.identityProvider.update({ where: { id: PROVIDER }, data: { enabled: false } });

    const same = await put(event.id, { sso_provider_id: PROVIDER, waitlist_enabled: false });

    expect(same.status).toBe(200);
    expect(await dto(same)).toMatchObject({ sso_provider: { id: PROVIDER, state: "disabled" } });
    expect((await auditOf(event.id)).map((row) => (row.metadata as { fields_changed: string[] }).fields_changed)).toEqual([["waitlist_enabled"]]);
  });

  it("counts as a change of the way in for an event that has registration on: it must be ready, and other changes are not held up", async () => {
    const event = await addEvent("idp-on", { settings: { mode: "automatic", access_methods: ["sso"], sso_provider_id: PROVIDER } });
    await setMail(false);
    try {
      const held = await put(event.id, { sso_provider_id: SECOND });
      expect(held.status).toBe(409);
      expect(await held.json()).toEqual({ error: "registration_not_ready", blockers: ["mail_provider"] });
      expect(await providerOf(event.id)).toBe(PROVIDER);

      expect((await put(event.id, { waitlist_enabled: false })).status).toBe(200);
    } finally {
      await setMail(true);
    }
    expect((await put(event.id, { sso_provider_id: SECOND })).status).toBe(200);
    expect(await providerOf(event.id)).toBe(SECOND);
  });

  describe("who may change how guests open the form (the way in, the provider)", () => {
    const technical = (label: string, settings: Record<string, unknown> = {}) =>
      addEvent(label, { settings: { access_methods: ["sso"], sso_provider_id: PROVIDER, ...settings } });

    it("refuses an administrator who changes the way in: 403 `access_method_superadmin_only`, nothing saved, nothing audited", async () => {
      const event = await addEvent("idp-way");

      const res = await put(event.id, { access_methods: ["password"], waitlist_enabled: false }, cookies.admin);

      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "access_method_superadmin_only" });
      expect(await settingsRow(event.id)).toMatchObject({ access_methods: ["link"], waitlist_enabled: true });
      expect(await auditOf(event.id)).toHaveLength(0);
    });

    it("refuses an administrator who changes the provider, limited to one company or not: 403 `sso_provider_superadmin_only`, nothing saved", async () => {
      for (const settings of [{}, { sso_claim_name: "tid", sso_claim_values: ["tenant-a"] }]) {
        const event = await technical("idp-admin-provider", settings);

        const moved = await put(event.id, { sso_provider_id: SECOND }, cookies.admin);
        const removed = await put(event.id, { sso_provider_id: null }, cookies.admin);

        for (const res of [moved, removed]) {
          expect(res.status).toBe(403);
          expect(await res.json()).toEqual({ error: "sso_provider_superadmin_only" });
        }
        expect(await providerOf(event.id)).toBe(PROVIDER);
        expect(await auditOf(event.id)).toHaveLength(0);
      }
    });

    it("refuses an administrator who sets the provider with the move to the company sign-in: the way in is refused first", async () => {
      const event = await addEvent("idp-first");

      const res = await put(event.id, { access_methods: ["sso"], sso_provider_id: PROVIDER }, cookies.admin);

      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "access_method_superadmin_only" });
    });

    it("lets an administrator send the way in and the provider as they are, and change everything else", async () => {
      const event = await technical("idp-same-values");

      const res = await put(
        event.id,
        { access_methods: ["sso"], sso_provider_id: PROVIDER, waitlist_enabled: false, mode: "automatic", ask_company: true },
        cookies.admin,
      );

      expect(res.status).toBe(200);
      expect(await settingsRow(event.id)).toMatchObject({ mode: "automatic", waitlist_enabled: false, ask_company: true, sso_provider_id: PROVIDER });
    });

    it("lets a superadmin change the way in and the provider, and moves an event away from the company sign-in with the provider", async () => {
      const event = await technical("idp-super");

      expect((await put(event.id, { sso_provider_id: SECOND }, cookies.superadmin)).status).toBe(200);
      expect(await providerOf(event.id)).toBe(SECOND);
      expect((await put(event.id, { access_methods: ["link"] }, cookies.superadmin)).status).toBe(200);
      expect(await settingsRow(event.id)).toMatchObject({ access_methods: ["link"], sso_provider_id: null });
    });
  });

  it.each([
    ["a number", 7],
    ["an empty string", ""],
    ["a very long text", "x".repeat(65)],
    ["a list", [PROVIDER]],
  ])("refuses %s as the provider with 400", async (_label, value) => {
    const event = await addEvent("idp-shape");

    const res = await put(event.id, { access_methods: ["sso"], sso_provider_id: value });

    expect(res.status).toBe(400);
  });

  it("judges the provider as it is in the transaction: switched off after the environment was read, turning registration on is 409", async () => {
    const event = await addEvent("idp-switched-off-meanwhile", { settings: { access_methods: ["sso"], sso_provider_id: PROVIDER } });
    let reads = 0;
    const provider = new Proxy(prisma.identityProvider, {
      get(model, key) {
        if (key !== "findMany") return Reflect.get(model, key);
        return async (args: Parameters<typeof model.findMany>[0]) => {
          const rows = await model.findMany(args);
          reads += 1;
          // The first read is the one of the environment, before the transaction: the provider is switched off right after it.
          if (reads === 1) await model.update({ where: { id: PROVIDER }, data: { enabled: false } });
          return rows;
        };
      },
    });
    const racing = new Proxy(prisma, {
      get(client, key) {
        if (key === "identityProvider") return provider;
        const value: unknown = Reflect.get(client, key);
        return typeof value === "function" ? value.bind(client) : value;
      },
    });

    const result = await updateEventRegistrationSettings(racing, { eventId: event.id, patch: { mode: "automatic" }, actor: actorOf(superadminId) });

    expect(result).toEqual({ kind: "not_ready", blockers: ["identity_provider"] });
    expect((await settingsRow(event.id))?.mode).toBeNull();
  });

  describe("the provider the screen showed (`expected_sso_provider_id`)", () => {
    const withProvider = (label: string) => addEvent(label, { settings: { access_methods: ["sso"], sso_provider_id: PROVIDER } });
    const claim = { sso_claim_name: "tid", sso_claim_values: ["tenant-a"] };

    it("saves when it is the provider the event has, with or without another change", async () => {
      const event = await withProvider("idp-expected-same");

      const res = await put(event.id, { expected_sso_provider_id: PROVIDER, ...claim });

      expect(res.status).toBe(200);
      expect(await settingsRow(event.id)).toMatchObject({ sso_provider_id: PROVIDER, ...claim });
    });

    it("answers 409 `sso_provider_changed` when the event has another provider now, and saves and audits nothing", async () => {
      const event = await withProvider("idp-expected-other");
      await prisma.eventRegistrationSettings.update({ where: { event_id: event.id }, data: { sso_provider_id: SECOND } });

      const res = await put(event.id, { expected_sso_provider_id: PROVIDER, waitlist_enabled: false, ...claim });

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "sso_provider_changed" });
      expect(await settingsRow(event.id)).toMatchObject({ sso_provider_id: SECOND, waitlist_enabled: true, sso_claim_name: null });
      expect(await auditOf(event.id)).toHaveLength(0);
    });

    it("tells a provider from none, both ways", async () => {
      const chosen = await withProvider("idp-expected-null-vs-set");
      const none = await addEvent("idp-expected-none", { settings: { access_methods: ["sso"] } });

      const staleNone = await put(chosen.id, { expected_sso_provider_id: null, waitlist_enabled: false });
      const staleSet = await put(none.id, { expected_sso_provider_id: PROVIDER, waitlist_enabled: false });
      const sameNone = await put(none.id, { expected_sso_provider_id: null, waitlist_enabled: false });

      expect([staleNone.status, staleSet.status, sameNone.status]).toEqual([409, 409, 200]);
      expect(await settingsRow(chosen.id)).toMatchObject({ waitlist_enabled: true });
    });

    it("makes no check when it is left out, and refuses a value that is not an id with 400", async () => {
      const event = await withProvider("idp-expected-absent");

      expect((await put(event.id, { waitlist_enabled: false })).status).toBe(200);
      for (const value of [7, "", "x".repeat(65)]) {
        expect((await put(event.id, { expected_sso_provider_id: value })).status).toBe(400);
      }
    });
  });

  it("keeps the other changes of a save when the provider the event keeps is deleted after the settings were read: 200, and no provider", async () => {
    const event = await addEvent("idp-deleted-meanwhile", { settings: { access_methods: ["sso"], sso_provider_id: PROVIDER } });
    let deleted = false;
    const racing = new Proxy(prisma, {
      get(client, key) {
        if (key !== "$transaction") {
          const value: unknown = Reflect.get(client, key);
          return typeof value === "function" ? value.bind(client) : value;
        }
        return (run: (tx: unknown) => Promise<unknown>, options: unknown) =>
          client.$transaction(
            (tx) =>
              run(
                new Proxy(tx, {
                  get(inner, name) {
                    const value: unknown = Reflect.get(inner, name);
                    if (name !== "eventRegistrationSettings") return typeof value === "function" ? value.bind(inner) : value;
                    // The settings are read (the row, then the password count): the provider is deleted right after, before it is held.
                    return new Proxy(inner.eventRegistrationSettings, {
                      get(model, method) {
                        if (method !== "count") return Reflect.get(model, method);
                        return async (args: Parameters<typeof model.count>[0]) => {
                          const count = await model.count(args);
                          if (!deleted) {
                            deleted = true;
                            await prisma.identityProvider.delete({ where: { id: PROVIDER } });
                          }
                          return count;
                        };
                      },
                    });
                  },
                }),
              ),
            options as never,
          );
      },
    });

    const result = await updateEventRegistrationSettings(racing as PrismaClient, {
      eventId: event.id,
      patch: { waitlist_enabled: false },
      actor: actorOf(superadminId),
    });

    expect(deleted).toBe(true);
    expect(result.kind).toBe("saved");
    expect(result.kind === "saved" ? result.settings : null).toMatchObject({ waitlist_enabled: false, sso_provider_id: null, sso_provider: null });
    expect(await settingsRow(event.id)).toMatchObject({ waitlist_enabled: false, sso_provider_id: null });
    expect((await auditOf(event.id)).map((row) => (row.metadata as { fields_changed: string[] }).fields_changed)).toEqual([["waitlist_enabled"]]);
  });

  it("refuses a delete of the provider while a save that chose it is under way, instead of failing the write on its key", async () => {
    const event = await addEvent("idp-race");
    let pending: Promise<Response> | null = null;
    await prisma.$transaction(async (tx) => {
      await tx.identityProvider.delete({ where: { id: PROVIDER } });
      pending = Promise.resolve(put(event.id, { access_methods: ["sso"], sso_provider_id: PROVIDER }));
      // The save finds the provider (the delete is not committed) and waits for the lock on it.
      await new Promise((resolve) => setTimeout(resolve, 400));
    });

    const res = await pending!;

    // The delete went through and the save, which waited for it, found the provider gone: a 422, never "no such event".
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: "sso_provider_not_available" });
  });
});

describe("the claims the fields of the form are filled from", () => {
  const PROVIDER = "reg-fc-idp";
  const SECOND = "reg-fc-second";
  const DEPARTMENT = { claim: "department", label: "Department" };
  const COMPANY = { claim: "company_name", label: "Company" };

  const makeProvider = (id: string, extra: Array<{ claim: string; label: string }>) =>
    prisma.identityProvider.create({
      data: {
        id,
        issuer: `https://${id}.example.com/`,
        client_id: `${id}-client`,
        authorization_endpoint: `https://${id}.example.com/authorize`,
        token_endpoint: `https://${id}.example.com/token`,
        jwks_uri: `https://${id}.example.com/jwks`,
        display_name: `Name of ${id}`,
        enabled: true,
        extra_claims: extra,
      },
    });
  const onSso = (label: string, settings: Record<string, unknown> = {}) =>
    addEvent(label, { settings: { access_methods: ["sso"], sso_provider_id: PROVIDER, ...settings } });
  const claimsOf = async (eventId: string) => {
    const row = await settingsRow(eventId);
    return [row?.sso_first_name_claim, row?.sso_last_name_claim, row?.sso_company_claim, row?.sso_department_claim];
  };

  beforeEach(async () => {
    await prisma.identityProvider.deleteMany({ where: { id: { in: [PROVIDER, SECOND] } } });
    await makeProvider(PROVIDER, [DEPARTMENT, COMPANY]);
    await makeProvider(SECOND, [{ claim: "division", label: "Division" }]);
  });

  afterAll(async () => {
    await prisma.identityProvider.deleteMany({ where: { id: { in: [PROVIDER, SECOND] } } });
  });

  it("are none for an event that has not picked any, and the provider lists what can be picked: its name claims, then its extra claims", async () => {
    const event = await onSso("fc-list");

    const body = await dto(await get(event.id));

    expect([body.sso_first_name_claim, body.sso_last_name_claim, body.sso_company_claim, body.sso_department_claim]).toEqual([null, null, null, null]);
    expect(body.sso_provider?.claims).toEqual([
      { claim: "given_name", label: "Given name", kind: "standard" },
      { claim: "family_name", label: "Family name", kind: "standard" },
      { claim: "name", label: "Full name", kind: "standard" },
      { claim: "department", label: "Department", kind: "extra" },
      { claim: "company_name", label: "Company", kind: "extra" },
    ]);
  });

  it("never offers the claim the provider maps to the address or the groups, even when it is listed again as an extra claim, and refuses to pick it", async () => {
    await prisma.identityProvider.update({
      where: { id: PROVIDER },
      data: { extra_claims: [DEPARTMENT, { claim: "email", label: "Address" }, { claim: "groups", label: "Groups" }] },
    });
    const event = await onSso("fc-withheld");

    const body = await dto(await get(event.id));
    const refused = await put(event.id, { sso_company_claim: "groups" });

    expect(body.sso_provider?.claims.map((entry) => entry.claim)).toEqual(["given_name", "family_name", "name", "department"]);
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({ error: "sso_field_claim_not_available" });
    expect(await claimsOf(event.id)).toEqual([null, null, null, null]);
  });

  it("lists no claim for an event that has no provider", async () => {
    const event = await addEvent("fc-no-provider", { settings: { access_methods: ["sso"] } });

    expect((await dto(await get(event.id))).sso_provider).toBeNull();
  });

  it("are picked by the administrator of the event, said back, stored, and audited by name and value", async () => {
    const event = await onSso("fc-pick");

    const res = await put(event.id, { sso_first_name_claim: "given_name", sso_department_claim: "department" }, cookies.admin);
    const body = await dto(res);

    expect(res.status).toBe(200);
    expect([body.sso_first_name_claim, body.sso_last_name_claim, body.sso_company_claim, body.sso_department_claim]).toEqual(["given_name", null, null, "department"]);
    expect(await claimsOf(event.id)).toEqual(["given_name", null, null, "department"]);
    const [entry] = await auditOf(event.id);
    expect(entry?.metadata).toMatchObject({
      fields_changed: ["sso_first_name_claim", "sso_department_claim"],
      sso_first_name_claim: "given_name",
      sso_department_claim: "department",
    });
  });

  it("take every kind of claim the provider lists, and are cleared one at a time by null", async () => {
    const event = await onSso("fc-clear");
    await put(event.id, { sso_first_name_claim: "given_name", sso_last_name_claim: "family_name", sso_company_claim: "company_name", sso_department_claim: "department" });

    const res = await put(event.id, { sso_last_name_claim: null }, cookies.admin);

    expect(res.status).toBe(200);
    expect(await claimsOf(event.id)).toEqual(["given_name", null, "company_name", "department"]);
  });

  it("a claim sent as it is changes nothing and audits nothing, and the claim of the name is a claim too", async () => {
    const event = await onSso("fc-same", { sso_first_name_claim: "name" });

    const res = await put(event.id, { sso_first_name_claim: "name", waitlist_enabled: true });

    expect(res.status).toBe(200);
    expect(await auditOf(event.id)).toHaveLength(0);
  });

  it.each([
    ["the address", "email"],
    ["the groups", "groups"],
    ["the phone number", "phone_number"],
    ["the subject", "sub"],
    ["a claim of another provider", "division"],
    ["a claim nobody lists", "unlisted"],
  ])("refuses %s, which the provider does not list, with a 422 and stores nothing", async (_name, claim) => {
    const event = await onSso("fc-refuse");

    const res = await put(event.id, { sso_company_claim: claim });

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: "sso_field_claim_not_available" });
    expect(await claimsOf(event.id)).toEqual([null, null, null, null]);
    expect(await auditOf(event.id)).toHaveLength(0);
  });

  it("refuses a claim for an event that has no provider chosen", async () => {
    const event = await addEvent("fc-no-idp", { settings: { access_methods: ["sso"] } });

    const res = await put(event.id, { sso_first_name_claim: "given_name" });

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: "sso_field_claim_not_available" });
  });

  it("refuses a claim for an event whose way in is not the company sign-in, and the save that moves it to the company sign-in may pick", async () => {
    const event = await addEvent("fc-needs-sso");

    const refused = await put(event.id, { sso_first_name_claim: "given_name" });
    const moved = await put(event.id, { access_methods: ["sso"], sso_provider_id: PROVIDER, sso_department_claim: "department" });

    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({ error: "sso_field_claim_needs_sso" });
    expect(moved.status).toBe(200);
    expect(await claimsOf(event.id)).toEqual([null, null, null, "department"]);
  });

  it.each([
    ["an empty name", ""],
    ["a name with a space", "my claim"],
    ["a name over 100 characters", "a".repeat(101)],
    ["a number", 3],
  ])("refuses %s with a 400", async (_name, value) => {
    const event = await onSso("fc-bad");

    expect((await put(event.id, { sso_first_name_claim: value })).status).toBe(400);
    expect(await claimsOf(event.id)).toEqual([null, null, null, null]);
  });

  it("does not judge a claim the event has already, so a provider that dropped it does not stop an unrelated save, and the claim stays", async () => {
    const event = await onSso("fc-stale", { sso_company_claim: "dropped_claim" });

    const res = await put(event.id, { waitlist_enabled: false, sso_company_claim: "dropped_claim" }, cookies.admin);

    expect(res.status).toBe(200);
    expect(await claimsOf(event.id)).toEqual([null, null, "dropped_claim", null]);
  });

  it("are cleared by a new provider, unless the same save picks them again", async () => {
    const event = await onSso("fc-new-idp", { sso_first_name_claim: "given_name", sso_department_claim: "department" });

    const cleared = await put(event.id, { sso_provider_id: SECOND });
    expect(cleared.status).toBe(200);
    expect(await claimsOf(event.id)).toEqual([null, null, null, null]);

    const again = await put(event.id, { sso_provider_id: PROVIDER, sso_last_name_claim: "family_name" });
    expect(again.status).toBe(200);
    expect(await claimsOf(event.id)).toEqual([null, "family_name", null, null]);
  });

  it("judges a claim that is sent again with a new provider as a new one, since it was picked from the list of the old provider", async () => {
    const event = await onSso("fc-resent", { sso_department_claim: "department" });

    const refused = await put(event.id, { sso_provider_id: SECOND, sso_department_claim: "department" });

    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({ error: "sso_field_claim_not_available" });
    expect((await settingsRow(event.id))?.sso_provider_id).toBe(PROVIDER);
    expect(await claimsOf(event.id)).toEqual([null, null, null, "department"]);

    const kept = await put(event.id, { sso_provider_id: SECOND, sso_department_claim: "division" });
    expect(kept.status).toBe(200);
    expect(await claimsOf(event.id)).toEqual([null, null, null, "division"]);
  });

  it("still does not judge a claim the event has already when the provider stays, even when the same save sends it again", async () => {
    const event = await onSso("fc-resent-same", { sso_company_claim: "dropped_claim" });

    const res = await put(event.id, { sso_provider_id: PROVIDER, sso_company_claim: "dropped_claim", waitlist_enabled: false });

    expect(res.status).toBe(200);
    expect(await claimsOf(event.id)).toEqual([null, null, "dropped_claim", null]);
  });

  it("are cleared by a move away from the company sign-in, and do not come back when the event returns to it", async () => {
    const event = await onSso("fc-away", { sso_first_name_claim: "given_name" });

    const away = await put(event.id, { access_methods: ["link"] });
    const back = await put(event.id, { access_methods: ["sso"], sso_provider_id: PROVIDER });

    expect([away.status, back.status]).toEqual([200, 200]);
    expect(await claimsOf(event.id)).toEqual([null, null, null, null]);
  });

  it("is held to the company sign-in by the database too: no row keeps a claim while its way in is another", async () => {
    const event = await addEvent("fc-db");

    await expect(prisma.eventRegistrationSettings.update({ where: { event_id: event.id }, data: { sso_first_name_claim: "given_name" } })).rejects.toThrow();
    await expect(
      prisma.eventRegistrationSettings.update({ where: { event_id: event.id }, data: { access_methods: ["sso"], sso_first_name_claim: "" } }),
    ).rejects.toThrow();
    expect(await claimsOf(event.id)).toEqual([null, null, null, null]);
  });

  it("is a thing an operator or an administrator of another organisation cannot pick", async () => {
    const event = await onSso("fc-roles");

    for (const cookie of [cookies.operator, cookies.otherAdmin]) {
      expect((await put(event.id, { sso_first_name_claim: "given_name" }, cookie)).status).toBe(403);
    }
    expect(await claimsOf(event.id)).toEqual([null, null, null, null]);
  });
});
