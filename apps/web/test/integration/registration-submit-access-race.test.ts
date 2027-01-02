/**
 * `POST /r/:slug` while an administrator changes who may register: a change saved before the write counts, whether it
 * came before the second look at the event or after it. Every address here is synthetic.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "@admitto/auth";
import type { Prisma, PrismaClient } from "@admitto/db";
import { createTestPrismaClient } from "@admitto/db/testing";
import { setBotProtectionMode } from "../../src/registration/bot-protection-mode.js";
import { startMockOidcIdp, stopMockOidcIdp, type MockOidcIdp } from "../helpers/mock-oidc-idp.js";
import { SSO_EVENT_SETTINGS, installProvider, removeProvider } from "../helpers/registration-sso-harness.js";
import { SelectiveStore, eventSeeder, harness, nextEmail } from "../helpers/registration-submit-harness.js";

const ORG = "org-reg-access-race";
const PASSWORD = "test-password";

let prisma: PrismaClient;
let idp: MockOidcIdp;
let seeder: ReturnType<typeof eventSeeder>;
let hash: string;
let otherHash: string;
let slugCounter = 0;
const nextSlug = (label: string) => `reg-race-${label}-${(slugCounter += 1)}`;

beforeAll(async () => {
  prisma = createTestPrismaClient();
  idp = await startMockOidcIdp();
  seeder = eventSeeder(prisma, ORG);
  await seeder.prepare();
  hash = await hashPassword(PASSWORD);
  otherHash = await hashPassword("another-password");
});

afterAll(async () => {
  await seeder?.wipe();
  await prisma?.$disconnect();
  await stopMockOidcIdp(idp);
});

/** A store that runs `change` once, when the limiter whose key starts with `at` is asked: between two reads of the route. */
function changingStore(at: string, change: () => Promise<unknown>) {
  const store = new SelectiveStore();
  const hit = store.hit.bind(store);
  let done = false;
  store.hit = async (key, windowMs, max) => {
    if (!done && key.startsWith(at)) {
      done = true;
      await change();
    }
    return hit(key, windowMs, max);
  };
  return store;
}

const save = (eventId: string, data: Prisma.EventRegistrationSettingsUncheckedUpdateInput) => () =>
  prisma.eventRegistrationSettings.update({ where: { event_id: eventId }, data });

const stored = async (eventId: string) => ({
  registrations: await prisma.registration.count({ where: { event_id: eventId } }),
  attendees: await prisma.attendee.count({ where: { event_id: eventId } }),
  mails: await prisma.registrationMail.count({ where: { event_id: eventId } }),
});
const NOTHING = { registrations: 0, attendees: 0, mails: 0 };

describe.each([
  ["with the bot check", true],
  ["without it", false],
])("a change of the way in while a submission runs, %s", (_label, checked) => {
  /** An event that accepts at once, so that a request that got through would also make a ticket. */
  const event = (slug: string, settings: Record<string, unknown> = {}) =>
    seeder.addEvent(slug, { settings: { verify_email: false, bot_protection_enabled: checked, ...settings } });

  it("from the link to a password, before the second look: asks for the password", async () => {
    const slug = nextSlug("link-password");
    const eventId = await event(slug);
    const store = changingStore("registration:event:", save(eventId, { access_methods: ["password"], password_hash: hash }));
    const h = harness({ prisma, store });

    const res = await h.post(slug, h.body(slug));

    expect(res.status).toBe(403);
    expect(await stored(eventId)).toEqual(NOTHING);
  });

  it.each([
    ["the password is changed", () => ({ password_hash: otherHash })],
    ["the event goes back to the link", () => ({ access_methods: ["link"] })],
    ["the way in is switched off", () => ({ access_methods: [] })],
  ])("stores nothing when %s after the second look", async (_case, data) => {
    const slug = nextSlug("password-change");
    const eventId = await event(slug, { access_methods: ["password"], password_hash: hash });
    const store = changingStore("registration:password-event:", save(eventId, data()));
    const h = harness({ prisma, store });

    const res = await h.post(slug, h.body(slug, { password: PASSWORD }));

    expect(res.status).toBe(503);
    expect(await stored(eventId)).toEqual(NOTHING);
    expect(store.keys.some((key) => key.startsWith("registration:mail-recipient"))).toBe(false);
  });

  it("from the link to the company sign-in, before the second look: stores nothing and does not fail", async () => {
    const slug = nextSlug("link-sso");
    const eventId = await event(slug);
    await installProvider(prisma, idp);
    const store = changingStore("registration:event:", save(eventId, SSO_EVENT_SETTINGS));
    const h = harness({ prisma, store });
    try {
      const res = await h.post(slug, h.body(slug));

      expect(res.status).toBe(503);
      expect(await stored(eventId)).toEqual(NOTHING);
    } finally {
      await removeProvider(prisma);
    }
  });
});

describe("a bot check switched on while a submission runs", () => {
  it("stores nothing for a request that passed none", async () => {
    const slug = nextSlug("bot-on");
    const eventId = await seeder.addEvent(slug, {
      settings: { verify_email: false, bot_protection_enabled: false, access_methods: ["password"], password_hash: hash },
    });
    const store = changingStore("registration:password-event:", save(eventId, { bot_protection_enabled: true }));
    const h = harness({ prisma, store });

    const res = await h.post(slug, h.body(slug, { password: PASSWORD }));

    expect(res.status).toBe(503);
    expect(await stored(eventId)).toEqual(NOTHING);
  });

  it("does the same for the switch of the organisation", async () => {
    const slug = nextSlug("bot-org");
    const eventId = await seeder.addEvent(slug, { settings: { verify_email: false, access_methods: ["password"], password_hash: hash } });
    await setBotProtectionMode(prisma, "not_used");
    const store = changingStore("registration:password-event:", () => setBotProtectionMode(prisma, "required"));
    const h = harness({ prisma, store });

    const res = await h.post(slug, h.body(slug, { password: PASSWORD }));

    expect(res.status).toBe(503);
    expect(await stored(eventId)).toEqual(NOTHING);
  });
});

describe("the mail of one address across events", () => {
  it("still mails the link for a fourth event after three others have mailed the address that day", async () => {
    const store = new SelectiveStore();
    const h = harness({ prisma, store });
    const email = nextEmail("target");
    const mails: number[] = [];

    for (let i = 0; i < 4; i += 1) {
      const slug = nextSlug("four");
      const eventId = await seeder.addEvent(slug);
      expect((await h.post(slug, h.body(slug, { email }))).status).toBe(200);
      mails.push(await prisma.registrationMail.count({ where: { event_id: eventId } }));
    }

    expect(mails).toEqual([1, 1, 1, 1]);
  });
});
