import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma, PrismaClient } from "@admitto/db";
import { createTestPrismaClient } from "@admitto/db/testing";
import { hashPassword } from "@admitto/auth";
import { buildTestApp } from "../helpers/build-test-app.js";
import { enrollConfirmedTotp } from "../helpers/enroll-confirmed-totp.js";
import { createAdminAndOp } from "../helpers/seed-org-and-event.js";
import { bootSingleOrgFixture } from "../helpers/boot-single-org-fixture.js";

/**
 * The answer types, the format rules, the icon, the suggestions and the claim of the company account of a custom field, and
 * whose answer a question asks for. The list, create, update, delete and order routes are in event-custom-fields-routes.test.ts.
 */
const adminDistRoot = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/admin-dist");
const sameOrigin = { Origin: "http://localhost" };

const ORG_CF = "org-custom-fields-types";
const EVENT_CF = "evt-custom-fields-types";
const EVENT_CF_OTHER = "evt-custom-fields-types-other";
// The registration form's fields (0.8): one event for order and reorder tests, three that differ
// only in their registration settings (a mode, a settings row with mode null, an archived event).
const EVENT_CF_ORDER = "evt-custom-fields-types-order";
const EVENT_CF_REG = "evt-custom-fields-types-registration";
const EVENT_CF_REG_OFF = "evt-custom-fields-types-registration-off";
const EVENT_CF_ARCHIVED = "evt-custom-fields-types-archived";

const EMAIL_ADMIN = "custom-fields-types-admin@example.com";
const EMAIL_OP = "custom-fields-types-op@example.com";
const PASSWORD = "custom-fields-pass-123";

let prisma: PrismaClient;
let app: ReturnType<typeof buildTestApp>;
let adminId: string;
let opId: string;
let adminCookie = "";
let opCookie = "";

// The events of the registration form, deleted with EVENT_CF and EVENT_CF_OTHER at the start of each run.
const EXTRA_FIXTURE_EVENT_IDS = [EVENT_CF_ORDER, EVENT_CF_REG, EVENT_CF_REG_OFF, EVENT_CF_ARCHIVED];

async function seed(client: PrismaClient) {
  const fixtureEventIds = [EVENT_CF, EVENT_CF_OTHER, ...EXTRA_FIXTURE_EVENT_IDS];
  // Attendee has an FK to Event, so this must run before the event.deleteMany below.
  await client.attendee.deleteMany({ where: { event_id: { in: fixtureEventIds } } });
  await client.eventItem.deleteMany({ where: { event_id: { in: fixtureEventIds } } });
  await client.eventCustomField.deleteMany({ where: { event_id: { in: fixtureEventIds } } });
  await client.roleAssignment.deleteMany({ where: { scope_id: { in: [ORG_CF, EVENT_CF, EVENT_CF_OTHER] } } });
  await client.session.deleteMany({ where: { user: { email: { in: [EMAIL_ADMIN, EMAIL_OP] } } } });
  await client.userMfaMethod.deleteMany({ where: { user: { email: EMAIL_ADMIN } } });
  await client.user.deleteMany({ where: { email: { in: [EMAIL_ADMIN, EMAIL_OP] } } });
  await client.event.deleteMany({ where: { id: { in: fixtureEventIds } } });
  await client.organization.deleteMany({ where: { id: ORG_CF } });

  const password_hash = await hashPassword(PASSWORD);
  await client.organization.create({ data: { id: ORG_CF, name: "Custom Fields Org", slug: "custom-fields-types-org" } });
  await client.event.createMany({
    data: [
      {
        id: EVENT_CF,
        title: "Custom Fields Event",
        slug: "custom-fields-types-event",
        date: new Date("2026-10-01"),
        organization_id: ORG_CF,
      },
      {
        id: EVENT_CF_OTHER,
        title: "Custom Fields Other Event",
        slug: "custom-fields-types-other-event",
        date: new Date("2026-10-02"),
        organization_id: ORG_CF,
      },
      {
        id: EVENT_CF_ORDER,
        title: "Custom Fields Order Event",
        slug: "custom-fields-types-order-event",
        date: new Date("2026-10-03"),
        organization_id: ORG_CF,
      },
      {
        id: EVENT_CF_REG,
        title: "Custom Fields Registration Event",
        slug: "custom-fields-types-registration-event",
        date: new Date("2026-10-04"),
        organization_id: ORG_CF,
      },
      {
        id: EVENT_CF_REG_OFF,
        title: "Custom Fields Registration Off Event",
        slug: "custom-fields-types-registration-off-event",
        date: new Date("2026-10-05"),
        organization_id: ORG_CF,
      },
      {
        id: EVENT_CF_ARCHIVED,
        title: "Custom Fields Archived Event",
        slug: "custom-fields-types-archived-event",
        date: new Date("2026-10-06"),
        archived_at: new Date("2026-10-07"),
        organization_id: ORG_CF,
      },
    ],
  });
  // Registration is on for EVENT_CF_REG only. EVENT_CF_REG_OFF has a settings row whose mode is
  // null (off), and every other event has no row at all: both must behave as before the form.
  await client.eventRegistrationSettings.createMany({
    data: [
      { event_id: EVENT_CF_REG, mode: "automatic", access_methods: ["link"] },
      { event_id: EVENT_CF_REG_OFF, mode: null },
    ],
  });

  ({ adminId, opId } = await createAdminAndOp(client, { adminEmail: EMAIL_ADMIN, opEmail: EMAIL_OP, passwordHash: password_hash, orgId: ORG_CF, eventId: EVENT_CF }));

  await enrollConfirmedTotp(client, adminId);
}

beforeAll(async () => {
  prisma = createTestPrismaClient();
  await seed(prisma);
  ({ app, adminCookie, opCookie } = await bootSingleOrgFixture({ prisma, adminId, opId, checkinToken: "custom-fields-types-checkin-token-32-chr!", adminDistRoot }));
});

afterAll(async () => {
  // The registration settings rows are instance-wide state (the Health check counts them): leave none behind.
  await prisma?.eventRegistrationSettings.deleteMany({ where: { event_id: { in: [EVENT_CF_REG, EVENT_CF_REG_OFF] } } });
  await prisma?.$disconnect();
});

type FieldItem = {
  id: string;
  source_field: string;
  label: string;
  required: boolean;
  show_on_form: boolean;
  display_order: number | null;
};

const jsonAdmin = () => ({ Cookie: adminCookie, "Content-Type": "application/json", ...sameOrigin });

async function listItems(eventId: string): Promise<FieldItem[]> {
  const res = await app.request(`/api/admin/events/${eventId}/custom-fields`, { headers: { Cookie: adminCookie } });
  expect(res.status).toBe(200);
  return ((await res.json()) as { items: FieldItem[] }).items;
}

function createField(eventId: string, body: Record<string, unknown>): Promise<Response> {
  return Promise.resolve(
    app.request(`/api/admin/events/${eventId}/custom-fields`, {
      method: "POST",
      headers: jsonAdmin(),
      body: JSON.stringify({ label: `Field ${String(body.source_field)}`, ...body }),
    }),
  );
}

function patchField(eventId: string, fieldId: string, body: Record<string, unknown>): Promise<Response> {
  return Promise.resolve(
    app.request(`/api/admin/events/${eventId}/custom-fields/${fieldId}`, {
      method: "PATCH",
      headers: jsonAdmin(),
      body: JSON.stringify(body),
    }),
  );
}

/** The registration-form tests start from an event with no fields and no reorder in its audit log. */
async function resetFormFixtures(): Promise<void> {
  await prisma.eventCustomField.deleteMany({ where: { event_id: { in: [EVENT_CF_ORDER, EVENT_CF_REG, EVENT_CF_REG_OFF] } } });
  await prisma.attendeeActionLog.deleteMany({ where: { event_id: EVENT_CF_ORDER } });
}

type TypedFieldItem = FieldItem & { type: string; rules: Record<string, unknown> | null };

async function readField(res: Response): Promise<TypedFieldItem> {
  return (await res.json()) as TypedFieldItem;
}

/** What the rules column holds: "none" for the SQL NULL, never a JSON null. */
async function storedRules(id: string): Promise<{ isNull: boolean; rules: unknown }> {
  const [row] = await prisma.$queryRaw<{ is_null: boolean; rules: unknown }[]>`
    SELECT "rules" IS NULL AS is_null, "rules" FROM "EventCustomField" WHERE "id" = ${id}
  `;
  return { isNull: row!.is_null, rules: row!.rules };
}

async function errorOf(res: Response): Promise<string> {
  return ((await res.json()) as { error: string }).error;
}

const fieldCount = () => prisma.eventCustomField.count({ where: { event_id: EVENT_CF_ORDER } });

describe("the answer types of a field", () => {
  beforeEach(resetFormFixtures);

  it.each(["long_text", "date", "datetime", "phone"])("creates a %s field, with no rules", async (type) => {
    const res = await createField(EVENT_CF_ORDER, { source_field: `answer_${type}`, type, required: true });
    expect(res.status).toBe(201);
    const field = await readField(res);
    expect(field).toMatchObject({ type, required: true, rules: null });
    expect(await storedRules(field.id)).toEqual({ isNull: true, rules: null });
    expect((await listItems(EVENT_CF_ORDER)).map((item) => item.source_field)).toEqual([`answer_${type}`]);
  });

  it("keeps creating the three types it always had", async () => {
    expect((await readField(await createField(EVENT_CF_ORDER, { source_field: "t" }))).type).toBe("text");
    expect((await readField(await createField(EVENT_CF_ORDER, { source_field: "s", type: "select", options: ["A"] }))).type).toBe("select");
    expect((await readField(await createField(EVENT_CF_ORDER, { source_field: "b", type: "boolean" }))).type).toBe("boolean");
  });

  it("refuses a type it does not know, on create and on PATCH", async () => {
    for (const type of ["number", "multi_select", "email", "TEXT", "", null, 5]) {
      const res = await createField(EVENT_CF_ORDER, { source_field: "odd", type });
      expect(res.status, String(type)).toBe(400);
    }
    const created = await readField(await createField(EVENT_CF_ORDER, { source_field: "stays_text" }));
    expect((await patchField(EVENT_CF_ORDER, created.id, { type: "number" })).status).toBe(400);
    expect(await fieldCount()).toBe(1);
  });

  it("changes the type of an existing field to a new one, and back", async () => {
    const created = await readField(await createField(EVENT_CF_ORDER, { source_field: "retype" }));
    for (const type of ["long_text", "date", "datetime", "phone", "text"]) {
      const res = await patchField(EVENT_CF_ORDER, created.id, { type });
      expect(res.status, type).toBe(200);
      expect((await readField(res)).type).toBe(type);
    }
  });
});

describe("the format rules of a field", () => {
  beforeEach(resetFormFixtures);

  const RULES = { min_length: 3, max_length: 9, digits_only: true, example: "  600100200 " };

  it.each(["text", "long_text", "phone"])("stores the rules of a %s field and lists them", async (type) => {
    const res = await createField(EVENT_CF_ORDER, { source_field: "ruled", type, rules: RULES });
    expect(res.status).toBe(201);
    const field = await readField(res);
    expect(field.rules).toEqual({ min_length: 3, max_length: 9, digits_only: true, example: "600100200" });
    expect(await storedRules(field.id)).toEqual({
      isNull: false,
      rules: { min_length: 3, max_length: 9, digits_only: true, example: "600100200" },
    });
    expect((await listItems(EVENT_CF_ORDER))[0]).toMatchObject({ source_field: "ruled", rules: field.rules });
  });

  it("stores each rule on its own", async () => {
    let n = 0;
    for (const rules of [{ min_length: 4 }, { max_length: 4 }, { digits_only: true }, { example: "AB 12" }]) {
      n += 1;
      const field = await readField(await createField(EVENT_CF_ORDER, { source_field: `single_${n}`, rules }));
      expect(field.rules).toEqual(rules);
    }
  });

  it("stores no rules as the SQL NULL: left out, null, or an object with no rule", async () => {
    let n = 0;
    for (const body of [{}, { rules: null }, { rules: {} }]) {
      n += 1;
      const res = await createField(EVENT_CF_ORDER, { source_field: `none_${n}`, ...body });
      expect(res.status).toBe(201);
      const field = await readField(res);
      expect(field.rules).toBeNull();
      expect(await storedRules(field.id)).toEqual({ isNull: true, rules: null });
    }
  });

  it("refuses a shape that is not a rules object with 400, and creates nothing", async () => {
    for (const rules of [
      { pattern: "^[0-9]+$" },
      { regex: "a" },
      { suggestion: ["Vegan"] },
      { allow_other: true },
      { min_length: 3, unknown_rule: 1 },
      { min_length: 0 },
      { min_length: 1.5 },
      { min_length: "3" },
      { max_length: 1001 },
      { max_length: -1 },
      { min_length: 10, max_length: 9 },
      { digits_only: "yes" },
      { example: "" },
      { example: "x".repeat(101) },
      { example: "two\nlines" },
      { example: "nul\u0000" },
      "digits_only",
      ["min_length"],
      5,
      true,
    ]) {
      const res = await createField(EVENT_CF_ORDER, { source_field: "bad_rules", rules });
      expect(res.status, JSON.stringify(rules)).toBe(400);
      expect(await errorOf(res)).toBe("validation_failed");
    }
    expect(await fieldCount()).toBe(0);
  });

  it("refuses rules on a type that takes none with 422 invalid_field_rules, and creates nothing", async () => {
    for (const body of [
      { type: "date", rules: { example: "2026-11-04" } },
      { type: "datetime", rules: { digits_only: true } },
      { type: "boolean", rules: { min_length: 1 } },
      { type: "select", options: ["A", "B"], rules: { max_length: 5 } },
    ]) {
      const res = await createField(EVENT_CF_ORDER, { source_field: "no_rules_here", ...body });
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(await errorOf(res)).toBe("invalid_field_rules");
    }
    expect(await fieldCount()).toBe(0);
  });

  it("refuses a length longer than the type can hold (100 for text, 16 for phone, 1000 for long text), and phone rules no number can meet", async () => {
    const cases = [
      ["text", { max_length: 100 }, 201],
      ["text", { max_length: 101 }, 422],
      ["text", { min_length: 101 }, 422],
      ["long_text", { max_length: 1000 }, 201],
      ["phone", { max_length: 16 }, 201],
      ["phone", { max_length: 17 }, 422],
      ["phone", { min_length: 17 }, 422],
      ["phone", { max_length: 2 }, 422],
      ["phone", { max_length: 3 }, 201],
      ["phone", { digits_only: true, min_length: 16 }, 422],
      ["phone", { min_length: 16 }, 201],
    ] as const;
    for (const [index, [type, rules, status]] of cases.entries()) {
      const res = await createField(EVENT_CF_ORDER, { source_field: `cap_${index}`, type, rules });
      expect(res.status, `${type} ${JSON.stringify(rules)}`).toBe(status);
      if (status === 422) expect(await errorOf(res)).toBe("invalid_field_rules");
    }
  });

  it("sets, replaces and clears the rules of an existing field with a PATCH", async () => {
    const created = await readField(await createField(EVENT_CF_ORDER, { source_field: "patched", type: "text" }));

    const set = await patchField(EVENT_CF_ORDER, created.id, { rules: { digits_only: true, min_length: 3 } });
    expect(set.status).toBe(200);
    expect((await readField(set)).rules).toEqual({ digits_only: true, min_length: 3 });

    // An object replaces the rules, it does not merge into them.
    const replaced = await patchField(EVENT_CF_ORDER, created.id, { rules: { max_length: 4 } });
    expect(replaced.status).toBe(200);
    expect((await readField(replaced)).rules).toEqual({ max_length: 4 });
    expect((await storedRules(created.id)).rules).toEqual({ max_length: 4 });

    // A PATCH that leaves the key out leaves the rules alone.
    expect((await readField(await patchField(EVENT_CF_ORDER, created.id, { label: "Renamed" }))).rules).toEqual({ max_length: 4 });

    const cleared = await readField(await patchField(EVENT_CF_ORDER, created.id, { rules: null }));
    expect(cleared.rules).toBeNull();
    expect(await storedRules(created.id)).toEqual({ isNull: true, rules: null });

    await patchField(EVENT_CF_ORDER, created.id, { rules: { example: "x" } });
    expect((await readField(await patchField(EVENT_CF_ORDER, created.id, { rules: {} }))).rules).toBeNull();
    expect((await storedRules(created.id)).isNull).toBe(true);
  });

  it("refuses a PATCH with a bad rules shape with 400, or rules the type does not take with 422, and changes nothing", async () => {
    const text = await readField(await createField(EVENT_CF_ORDER, { source_field: "keeps_rules", rules: { max_length: 5 } }));
    const date = await readField(await createField(EVENT_CF_ORDER, { source_field: "a_date", type: "date" }));

    expect((await patchField(EVENT_CF_ORDER, text.id, { rules: { pattern: "a" } })).status).toBe(400);
    expect((await patchField(EVENT_CF_ORDER, text.id, { rules: { min_length: 9, max_length: 2 } })).status).toBe(400);
    const tooLong = await patchField(EVENT_CF_ORDER, text.id, { rules: { max_length: 101 } });
    expect(tooLong.status).toBe(422);
    expect(await errorOf(tooLong)).toBe("invalid_field_rules");
    const onDate = await patchField(EVENT_CF_ORDER, date.id, { rules: { digits_only: true } });
    expect(onDate.status).toBe(422);

    expect((await storedRules(text.id)).rules).toEqual({ max_length: 5 });
    expect((await storedRules(date.id)).isNull).toBe(true);
  });

  it("judges the type and the rules as they will be once the PATCH is applied", async () => {
    const text = await readField(await createField(EVENT_CF_ORDER, { source_field: "retyped", rules: { max_length: 50, digits_only: true } }));

    // To a type that takes no rules, while the field still has them: refused, and nothing changes.
    for (const type of ["date", "datetime", "select", "boolean"]) {
      const body = type === "select" ? { type, options: ["A"] } : { type };
      const res = await patchField(EVENT_CF_ORDER, text.id, body);
      expect(res.status, type).toBe(422);
    }
    expect(await storedRules(text.id)).toEqual({ isNull: false, rules: { max_length: 50, digits_only: true } });
    expect((await prisma.eventCustomField.findUniqueOrThrow({ where: { id: text.id } })).type).toBe("text");

    // The same PATCH with the rules cleared goes through.
    const moved = await patchField(EVENT_CF_ORDER, text.id, { type: "date", rules: null });
    expect(moved.status).toBe(200);
    expect(await readField(moved)).toMatchObject({ type: "date", rules: null });

    // Between types that take rules, the rules that fit the new type are kept.
    await patchField(EVENT_CF_ORDER, text.id, { type: "text", rules: { max_length: 50 } });
    const longer = await patchField(EVENT_CF_ORDER, text.id, { type: "long_text", rules: { max_length: 500 } });
    expect(await readField(longer)).toMatchObject({ type: "long_text", rules: { max_length: 500 } });
    const kept = await patchField(EVENT_CF_ORDER, text.id, { type: "phone", rules: { max_length: 16 } });
    expect((await readField(kept)).rules).toEqual({ max_length: 16 });
  });

  it("refuses to turn a long text with a long maximum back into a text it cannot hold, unless the rules change with it", async () => {
    const long = await readField(await createField(EVENT_CF_ORDER, { source_field: "essay", type: "long_text", rules: { max_length: 500 } }));
    const back = await patchField(EVENT_CF_ORDER, long.id, { type: "text" });
    expect(back.status).toBe(422);
    expect((await prisma.eventCustomField.findUniqueOrThrow({ where: { id: long.id } })).type).toBe("long_text");
    expect((await patchField(EVENT_CF_ORDER, long.id, { type: "text", rules: { max_length: 80 } })).status).toBe(200);
  });

  it("reads rules a hand edit left unreadable as none, so the list still loads", async () => {
    const created = await readField(await createField(EVENT_CF_ORDER, { source_field: "tampered" }));
    await prisma.$executeRaw`UPDATE "EventCustomField" SET "rules" = '{"pattern": "^a$"}'::jsonb WHERE "id" = ${created.id}`;
    expect((await listItems(EVENT_CF_ORDER))[0]).toMatchObject({ source_field: "tampered", rules: null });
  });

  it("keeps the audit entry of a save free of the rules and the example", async () => {
    await prisma.attendeeActionLog.deleteMany({ where: { event_id: EVENT_CF_ORDER } });
    const created = await readField(await createField(EVENT_CF_ORDER, { source_field: "audited", rules: { example: "AB 12345" } }));
    await patchField(EVENT_CF_ORDER, created.id, { rules: { example: "CD 67890" } });
    const logs = await prisma.attendeeActionLog.findMany({
      where: { event_id: EVENT_CF_ORDER, action_type: { in: ["event_custom_field_created", "event_custom_field_updated"] } },
    });
    expect(logs).toHaveLength(2);
    for (const log of logs) expect(log.metadata).toEqual({ source_field: "audited" });
  });
});

// ---------------------------------------------------------------------------------------------
// The rules of the registration form: an icon, suggestions and a condition between fields (v0.8).
// ---------------------------------------------------------------------------------------------

/** Creates a field and expects it to be created. */
async function makeField(eventId: string, body: Record<string, unknown>): Promise<TypedFieldItem> {
  const res = await createField(eventId, body);
  expect(res.status, JSON.stringify(body)).toBe(201);
  return readField(res);
}

const whenParking = { show_when: { field: "parking", value: true } };
/** What the stored rows say about the field: its rules and its flags, for a check that a refusal changed nothing. */
async function stored(fieldId: string) {
  const row = await prisma.eventCustomField.findUniqueOrThrow({ where: { id: fieldId } });
  return { type: row.type, options: row.options, rules: row.rules, show_on_form: row.show_on_form, applies_to: row.applies_to };
}

/** The status and the error code of an answer. */
async function refusal(res: Response): Promise<[number, string]> {
  return [res.status, await errorOf(res)];
}

describe("the icon and the suggestions of a field", () => {
  beforeEach(resetFormFixtures);

  it("stores an icon on a field of every type, and lists it", async () => {
    for (const type of ["text", "long_text", "date", "datetime", "phone", "boolean"]) {
      const field = await makeField(EVENT_CF_ORDER, { source_field: `icon_${type}`, type, rules: { icon: "car" } });
      expect(field.rules, type).toEqual({ icon: "car" });
      expect((await storedRules(field.id)).rules).toEqual({ icon: "car" });
    }
    const select = await makeField(EVENT_CF_ORDER, { source_field: "icon_select", type: "select", options: ["A"], rules: { icon: "bed" } });
    expect(select.rules).toEqual({ icon: "bed" });
    expect((await listItems(EVENT_CF_ORDER)).every((item) => (item as TypedFieldItem).rules !== null)).toBe(true);
  });

  it("refuses an icon that is not on the list with 400, and creates nothing", async () => {
    for (const icon of ["rocket", "Parking", "map-pin", "", 5, null, ["car"]]) {
      const res = await createField(EVENT_CF_ORDER, { source_field: "odd_icon", rules: { icon } });
      expect([res.status, await errorOf(res)], JSON.stringify(icon)).toEqual([400, "validation_failed"]);
    }
    expect(await fieldCount()).toBe(0);
  });

  it("sets, replaces and clears an icon with a PATCH, and keeps the format rules next to it", async () => {
    const created = await makeField(EVENT_CF_ORDER, { source_field: "iconic", rules: { max_length: 20, icon: "food" } });
    expect(created.rules).toEqual({ max_length: 20, icon: "food" });
    const replaced = await patchField(EVENT_CF_ORDER, created.id, { rules: { max_length: 20, icon: "users" } });
    expect((await readField(replaced)).rules).toEqual({ max_length: 20, icon: "users" });
    const without = await patchField(EVENT_CF_ORDER, created.id, { rules: { max_length: 20 } });
    expect((await readField(without)).rules).toEqual({ max_length: 20 });
  });

  it("stores the suggestions of a text field, trimmed, in the order given", async () => {
    const field = await makeField(EVENT_CF_ORDER, {
      source_field: "diet",
      rules: { icon: "food", suggestions: ["  Vegan ", "Vegetarian", "Gluten-free"] },
    });
    expect(field.rules).toEqual({ icon: "food", suggestions: ["Vegan", "Vegetarian", "Gluten-free"] });
    expect((await storedRules(field.id)).rules).toEqual({ icon: "food", suggestions: ["Vegan", "Vegetarian", "Gluten-free"] });
  });

  it("refuses suggestions on every type but text with 422 invalid_field_rules, and creates nothing", async () => {
    for (const body of [
      { type: "long_text" },
      { type: "date" },
      { type: "datetime" },
      { type: "phone" },
      { type: "boolean" },
      { type: "select", options: ["A"] },
    ]) {
      const res = await createField(EVENT_CF_ORDER, { source_field: "no_suggestions", ...body, rules: { suggestions: ["Vegan"] } });
      expect(await refusal(res), JSON.stringify(body)).toEqual([422, "invalid_field_rules"]);
    }
    expect(await fieldCount()).toBe(0);
  });

  it("refuses a list that is empty, long, too long in an entry, or has an entry twice, with 400", async () => {
    const thirtyOne = Array.from({ length: 31 }, (_, index) => `Choice ${index}`);
    for (const suggestions of [[], thirtyOne, ["a".repeat(101)], ["Vegan", "vegan"], ["Vegan", " VEGAN "], [""], ["   "], "Vegan"]) {
      const res = await createField(EVENT_CF_ORDER, { source_field: "bad_list", rules: { suggestions } });
      expect(res.status, JSON.stringify(suggestions).slice(0, 40)).toBe(400);
    }
    const ok = await createField(EVENT_CF_ORDER, { source_field: "thirty", rules: { suggestions: thirtyOne.slice(0, 30) } });
    expect(ok.status).toBe(201);
  });

  it("judges the suggestions on the type the field will have: a text field with a list cannot become another type", async () => {
    const text = await makeField(EVENT_CF_ORDER, { source_field: "diet_text", rules: { suggestions: ["Vegan"] } });
    for (const type of ["long_text", "date", "phone"]) {
      expect(await refusal(await patchField(EVENT_CF_ORDER, text.id, { type })), type).toEqual([422, "invalid_field_rules"]);
    }
    expect(await refusal(await patchField(EVENT_CF_ORDER, text.id, { type: "select", options: ["A"] }))).toEqual([422, "invalid_field_rules"]);
    expect((await stored(text.id)).type).toBe("text");
    // With the list left out of the same PATCH, the type changes.
    const moved = await patchField(EVENT_CF_ORDER, text.id, { type: "long_text", rules: { icon: "food" } });
    expect(await readField(moved)).toMatchObject({ type: "long_text", rules: { icon: "food" } });
    // And a list cannot be added to a field that is not a text.
    expect(await refusal(await patchField(EVENT_CF_ORDER, text.id, { rules: { suggestions: ["Vegan"] } }))).toEqual([422, "invalid_field_rules"]);
  });

  it("keeps an icon when the type changes, and refuses format rules the new type does not take", async () => {
    const text = await makeField(EVENT_CF_ORDER, { source_field: "retype_icon", rules: { icon: "mail", max_length: 20 } });
    expect(await refusal(await patchField(EVENT_CF_ORDER, text.id, { type: "date" }))).toEqual([422, "invalid_field_rules"]);
    const moved = await patchField(EVENT_CF_ORDER, text.id, { type: "date", rules: { icon: "mail" } });
    expect(await readField(moved)).toMatchObject({ type: "date", rules: { icon: "mail" } });
  });
});

describe("the claim of the company account that fills a question", () => {
  beforeEach(resetFormFixtures);

  it("stores the claim in the rules of a short text question about the guest, trimmed, next to the other rules, and lists it", async () => {
    const field = await makeField(EVENT_CF_ORDER, { source_field: "job_title", rules: { icon: "users", max_length: 50, sso_claim: "  jobTitle " } });
    expect(field.rules).toEqual({ icon: "users", max_length: 50, sso_claim: "jobTitle" });
    expect((await storedRules(field.id)).rules).toEqual({ icon: "users", max_length: 50, sso_claim: "jobTitle" });
    expect((await listItems(EVENT_CF_ORDER)).find((item) => item.id === field.id)).toMatchObject({ rules: { sso_claim: "jobTitle" } });
  });

  it("refuses a name that no claim could have with 400, and creates nothing", async () => {
    for (const sso_claim of ["", "job title", "a".repeat(101), 5, null, ["jobTitle"]]) {
      const res = await createField(EVENT_CF_ORDER, { source_field: "job_title", rules: { sso_claim } });
      expect(res.status, JSON.stringify(sso_claim)).toBe(400);
    }
    expect(await fieldCount()).toBe(0);
  });

  it("refuses the claim on every type but text with 422 invalid_field_rules", async () => {
    for (const body of [{ type: "long_text" }, { type: "phone" }, { type: "date" }, { type: "boolean" }, { type: "select", options: ["A"] }]) {
      const res = await createField(EVENT_CF_ORDER, { source_field: "job_title", ...body, rules: { sso_claim: "jobTitle" } });
      expect(await refusal(res), JSON.stringify(body)).toEqual([422, "invalid_field_rules"]);
    }
    expect(await fieldCount()).toBe(0);
  });

  it("refuses the claim on a question about the guest's companion, who has no account, and on a sensitive question, each with a code of its own", async () => {
    for (const [body, code] of [
      [{ applies_to: "companion" }, "sso_claim_not_for_companion"],
      [{ sensitive: true }, "sso_claim_not_for_sensitive"],
    ] as const) {
      const res = await createField(EVENT_CF_ORDER, { source_field: "job_title", ...body, rules: { sso_claim: "jobTitle" } });
      expect(await refusal(res), JSON.stringify(body)).toEqual([422, code]);
    }
    // A question that is both is refused for the companion first: a companion's question is not about an account at all.
    const both = await createField(EVENT_CF_ORDER, { source_field: "job_title", applies_to: "companion", sensitive: true, rules: { sso_claim: "jobTitle" } });
    expect(await refusal(both)).toEqual([422, "sso_claim_not_for_companion"]);
    expect(await fieldCount()).toBe(0);
  });

  it("keeps a question that was made about the guest and not sensitive that way while it has the claim, and lets it go with the claim", async () => {
    const field = await makeField(EVENT_CF_ORDER, { source_field: "job_title", rules: { sso_claim: "jobTitle" } });
    for (const [body, code] of [
      [{ applies_to: "companion" }, "sso_claim_not_for_companion"],
      [{ sensitive: true }, "sso_claim_not_for_sensitive"],
    ] as const) {
      expect(await refusal(await patchField(EVENT_CF_ORDER, field.id, body)), JSON.stringify(body)).toEqual([422, code]);
    }
    // A type that cannot take the claim is the other refusal: the rules do not fit the field.
    expect(await refusal(await patchField(EVENT_CF_ORDER, field.id, { type: "long_text" }))).toEqual([422, "invalid_field_rules"]);
    expect((await stored(field.id)).applies_to).toBe("guest");
    // With the claim taken off in the same save, the question can become anything.
    const moved = await patchField(EVENT_CF_ORDER, field.id, { applies_to: "companion", rules: { icon: "users" } });
    expect(await readField(moved)).toMatchObject({ applies_to: "companion", rules: { icon: "users" } });
  });

  it("sets, replaces and clears the claim with a PATCH, and keeps the other rules next to it", async () => {
    const created = await makeField(EVENT_CF_ORDER, { source_field: "job_title", rules: { max_length: 20 } });
    const set = await patchField(EVENT_CF_ORDER, created.id, { rules: { max_length: 20, sso_claim: "jobTitle" } });
    expect((await readField(set)).rules).toEqual({ max_length: 20, sso_claim: "jobTitle" });
    const replaced = await patchField(EVENT_CF_ORDER, created.id, { rules: { max_length: 20, sso_claim: "title" } });
    expect((await readField(replaced)).rules).toEqual({ max_length: 20, sso_claim: "title" });
    const cleared = await patchField(EVENT_CF_ORDER, created.id, { rules: { max_length: 20 } });
    expect((await readField(cleared)).rules).toEqual({ max_length: 20 });
  });

  it("lets five questions of an event have a claim and refuses the sixth with 422 sso_question_limit_reached, on create and on PATCH", async () => {
    for (let index = 0; index < 5; index += 1) await makeField(EVENT_CF_ORDER, { source_field: `claimed_${index}`, rules: { sso_claim: `claim${index}` } });
    const plain = await makeField(EVENT_CF_ORDER, { source_field: "plain" });

    const sixth = await createField(EVENT_CF_ORDER, { source_field: "claimed_5", rules: { sso_claim: "claim5" } });
    expect(await refusal(sixth)).toEqual([422, "sso_question_limit_reached"]);
    expect(await refusal(await patchField(EVENT_CF_ORDER, plain.id, { rules: { sso_claim: "claim5" } }))).toEqual([422, "sso_question_limit_reached"]);
    expect(await fieldCount()).toBe(6);
    // A question that has a claim already may change it, and another may take the room of one that let it go.
    const first = (await listItems(EVENT_CF_ORDER)).find((item) => item.source_field === "claimed_0") as TypedFieldItem;
    expect((await patchField(EVENT_CF_ORDER, first.id, { rules: { sso_claim: "other" } })).status).toBe(200);
    expect((await patchField(EVENT_CF_ORDER, first.id, { rules: {} })).status).toBe(200);
    expect((await patchField(EVENT_CF_ORDER, plain.id, { rules: { sso_claim: "claim5" } })).status).toBe(200);
  });

  it("counts only the questions of its own event", async () => {
    for (let index = 0; index < 5; index += 1) await makeField(EVENT_CF_ORDER, { source_field: `claimed_${index}`, rules: { sso_claim: `claim${index}` } });

    const other = await createField(EVENT_CF, { source_field: "claimed_0", rules: { sso_claim: "claim0" } });

    expect(other.status).toBe(201);
    await prisma.eventCustomField.delete({ where: { id: (await readField(other)).id } });
  });
});

describe("whose answer a question asks for", () => {
  beforeEach(resetFormFixtures);

  type Recipient = { applies_to: string };
  const recipientOf = async (res: Response): Promise<string> => ((await res.json()) as Recipient).applies_to;
  const makeCompanionQuestion = (body: Record<string, unknown>) => makeField(EVENT_CF_ORDER, { applies_to: "companion", ...body });

  it("is the guest's, and listed so, when the request names no recipient", async () => {
    const created = await createField(EVENT_CF_ORDER, { source_field: "shirt" });
    expect(created.status).toBe(201);
    expect(await recipientOf(created)).toBe("guest");
    expect((await prisma.eventCustomField.findFirstOrThrow({ where: { event_id: EVENT_CF_ORDER } })).applies_to).toBe("guest");
  });

  it("is the companion's when the request says so: stored, answered, and listed next to the guest's own", async () => {
    await makeField(EVENT_CF_ORDER, { source_field: "shirt" });
    const created = await createField(EVENT_CF_ORDER, { source_field: "badge", applies_to: "companion" });
    expect(created.status).toBe(201);
    const field = (await readField(created)) as TypedFieldItem & Recipient;
    expect(field.applies_to).toBe("companion");
    expect((await stored(field.id)).applies_to).toBe("companion");

    const listed = (await listItems(EVENT_CF_ORDER)) as (FieldItem & Recipient)[];
    expect(listed.map((item) => [item.source_field, item.applies_to])).toEqual([
      ["shirt", "guest"],
      ["badge", "companion"],
    ]);
  });

  it.each([["someone_else"], [null], [7], [""]])("refuses the recipient %j with 400, and creates nothing", async (appliesTo) => {
    const res = await createField(EVENT_CF_ORDER, { source_field: "badge", applies_to: appliesTo });
    expect(await refusal(res)).toEqual([400, "validation_failed"]);
    expect(await fieldCount()).toBe(0);
  });

  it("moves a question that nothing depends on to the other recipient, and back", async () => {
    const field = await makeField(EVENT_CF_ORDER, { source_field: "badge" });

    expect(await recipientOf(await patchField(EVENT_CF_ORDER, field.id, { applies_to: "companion" }))).toBe("companion");
    expect((await stored(field.id)).applies_to).toBe("companion");
    expect(await recipientOf(await patchField(EVENT_CF_ORDER, field.id, { applies_to: "guest" }))).toBe("guest");
    expect((await stored(field.id)).applies_to).toBe("guest");
  });

  it("refuses to move a question that an item shows to the companion, with 409 field_in_use, and lets it move once no item shows it", async () => {
    const field = await makeField(EVENT_CF_ORDER, { source_field: "badge_name" });
    await prisma.eventItem.upsert({
      where: { event_id_key: { event_id: EVENT_CF_ORDER, key: "badge_item" } },
      create: { event_id: EVENT_CF_ORDER, key: "badge_item", label: "Badge", config: { content_fields: ["badge_name"] } },
      update: { config: { content_fields: ["badge_name"] } },
    });

    expect(await refusal(await patchField(EVENT_CF_ORDER, field.id, { applies_to: "companion" }))).toEqual([409, "field_in_use"]);
    expect((await stored(field.id)).applies_to).toBe("guest");

    await prisma.eventItem.update({ where: { event_id_key: { event_id: EVENT_CF_ORDER, key: "badge_item" } }, data: { config: { content_fields: [] } } });
    expect(await recipientOf(await patchField(EVENT_CF_ORDER, field.id, { applies_to: "companion" }))).toBe("companion");
    await prisma.eventItem.delete({ where: { event_id_key: { event_id: EVENT_CF_ORDER, key: "badge_item" } } });
  });

  it("refuses to make a question sensitive while an item shows it, with 409 field_in_use, and lets it once no item shows it (D-E6)", async () => {
    const field = await makeField(EVENT_CF_ORDER, { source_field: "badge_name" });
    await prisma.eventItem.upsert({
      where: { event_id_key: { event_id: EVENT_CF_ORDER, key: "badge_item" } },
      create: { event_id: EVENT_CF_ORDER, key: "badge_item", label: "Badge", config: { content_fields: ["badge_name"] } },
      update: { config: { content_fields: ["badge_name"] } },
    });

    expect(await refusal(await patchField(EVENT_CF_ORDER, field.id, { sensitive: true }))).toEqual([409, "field_in_use"]);
    expect((await prisma.eventCustomField.findUniqueOrThrow({ where: { id: field.id } })).sensitive).toBe(false);
    // Another change of the same question is not held up by the item.
    expect((await patchField(EVENT_CF_ORDER, field.id, { label: "Badge name" })).status).toBe(200);

    await prisma.eventItem.update({ where: { event_id_key: { event_id: EVENT_CF_ORDER, key: "badge_item" } }, data: { config: { content_fields: [] } } });
    expect((await patchField(EVENT_CF_ORDER, field.id, { sensitive: true })).status).toBe(200);
    expect((await prisma.eventCustomField.findUniqueOrThrow({ where: { id: field.id } })).sensitive).toBe(true);
    await prisma.eventItem.delete({ where: { event_id_key: { event_id: EVENT_CF_ORDER, key: "badge_item" } } });
  });

  describe("a question that the wallet field mapping names (D-E6)", () => {
    const setMapping = (mapping: Record<string, string> | null) =>
      prisma.event.update({ where: { id: EVENT_CF_ORDER }, data: { wallet_field_mapping: mapping ?? Prisma.JsonNull } });
    const isSensitive = async (id: string) => (await prisma.eventCustomField.findUniqueOrThrow({ where: { id } })).sensitive;
    afterEach(() => setMapping(null));

    it("refuses sensitive with 409 field_in_wallet_mapping, leaves the question as it was, and lets it once the mapping drops it", async () => {
      const field = await makeField(EVENT_CF_ORDER, { source_field: "badge_name" });
      // The mapping names two questions, and the property is not called after the question: the name of the question decides.
      await setMapping({ shirt: "custom:other_field", pass_badge: "custom:badge_name" });

      expect(await refusal(await patchField(EVENT_CF_ORDER, field.id, { sensitive: true }))).toEqual([409, "field_in_wallet_mapping"]);
      expect(await isSensitive(field.id)).toBe(false);
      // Another change of the same question is not held up by the mapping.
      expect((await patchField(EVENT_CF_ORDER, field.id, { label: "Badge name" })).status).toBe(200);

      await setMapping({ shirt: "custom:other_field" });
      expect((await patchField(EVENT_CF_ORDER, field.id, { sensitive: true })).status).toBe(200);
      expect(await isSensitive(field.id)).toBe(true);
    });

    it("does not refuse a question the mapping does not name, a lookalike property, or an event without a mapping", async () => {
      const lookalike = await makeField(EVENT_CF_ORDER, { source_field: "badge_name" });
      const other = await makeField(EVENT_CF_ORDER, { source_field: "diet" });
      await setMapping({ badge_name: "first_name", diet_card: "custom:diet_card" });
      expect((await patchField(EVENT_CF_ORDER, lookalike.id, { sensitive: true })).status).toBe(200);
      expect((await patchField(EVENT_CF_ORDER, other.id, { sensitive: true })).status).toBe(200);
    });

    it("does not look at the mapping for a question that is sensitive already, or when it is turned off", async () => {
      const field = await makeField(EVENT_CF_ORDER, { source_field: "badge_name", sensitive: true });
      await setMapping({ pass_badge: "custom:badge_name" });

      expect((await patchField(EVENT_CF_ORDER, field.id, { sensitive: true, label: "Badge name" })).status).toBe(200);
      expect((await patchField(EVENT_CF_ORDER, field.id, { sensitive: false })).status).toBe(200);
      expect(await isSensitive(field.id)).toBe(false);
    });

    it("lets a failure that is not a known refusal through as a 500, and changes nothing", async () => {
      const field = await makeField(EVENT_CF_ORDER, { source_field: "badge_name" });
      // $transaction itself, so the rejection reaches the handler's own catch, which maps the refusals it knows and rethrows the rest.
      const transactionSpy = vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(new Error("unexpected"));
      try {
        expect(await refusal(await patchField(EVENT_CF_ORDER, field.id, { sensitive: true }))).toEqual([500, "internal_error"]);
      } finally {
        transactionSpy.mockRestore();
      }
      expect(await isSensitive(field.id)).toBe(false);
    });
  });

  it("does not look at the items when the recipient stays the same, or when a question moves back to the guest", async () => {
    const field = await makeField(EVENT_CF_ORDER, { source_field: "badge_name" });
    await prisma.eventItem.upsert({
      where: { event_id_key: { event_id: EVENT_CF_ORDER, key: "badge_item" } },
      create: { event_id: EVENT_CF_ORDER, key: "badge_item", label: "Badge", config: { content_fields: ["badge_name"] } },
      update: { config: { content_fields: ["badge_name"] } },
    });

    expect(await recipientOf(await patchField(EVENT_CF_ORDER, field.id, { applies_to: "guest", label: "Badge name" }))).toBe("guest");
    await prisma.eventCustomField.update({ where: { id: field.id }, data: { applies_to: "companion" } });
    expect(await recipientOf(await patchField(EVENT_CF_ORDER, field.id, { applies_to: "guest" }))).toBe("guest");
    await prisma.eventItem.delete({ where: { event_id_key: { event_id: EVENT_CF_ORDER, key: "badge_item" } } });
  });

  it("changes nothing else when only the recipient is sent, and keeps the recipient when the same one is sent again", async () => {
    const field = await makeField(EVENT_CF_ORDER, { source_field: "badge", label: "Badge name", description: "On the badge", required: true, show_on_form: true });
    const kept = async () => {
      const { label, description, type, required, show_on_form, options, rules, display_order } = await prisma.eventCustomField.findUniqueOrThrow({ where: { id: field.id } });
      return { label, description, type, required, show_on_form, options, rules, display_order };
    };
    const before = await kept();

    expect((await patchField(EVENT_CF_ORDER, field.id, { applies_to: "guest" })).status).toBe(200);
    expect((await stored(field.id)).applies_to).toBe("guest");
    expect(await kept()).toEqual(before);

    expect((await patchField(EVENT_CF_ORDER, field.id, { applies_to: "companion" })).status).toBe(200);
    expect((await stored(field.id)).applies_to).toBe("companion");
    expect(await kept()).toEqual(before);
  });

  it("refuses to move a question that others are shown by, with 409 field_controls_others, and changes nothing", async () => {
    const parking = await makeField(EVENT_CF_ORDER, { source_field: "parking", type: "boolean" });
    await makeField(EVENT_CF_ORDER, { source_field: "plate", rules: whenParking });
    const before = await stored(parking.id);

    expect(await refusal(await patchField(EVENT_CF_ORDER, parking.id, { applies_to: "companion" }))).toEqual([409, "field_controls_others"]);
    expect(await stored(parking.id)).toEqual(before);
  });

  it("refuses it for a question of the companion that other questions of the companion wait for, and lets it move once they are free", async () => {
    const parking = await makeCompanionQuestion({ source_field: "parking", type: "boolean", show_on_form: true });
    const plate = await makeCompanionQuestion({ source_field: "plate", show_on_form: true, rules: whenParking });

    expect(await refusal(await patchField(EVENT_CF_ORDER, parking.id, { applies_to: "guest" }))).toEqual([409, "field_controls_others"]);
    expect((await stored(parking.id)).applies_to).toBe("companion");

    expect((await patchField(EVENT_CF_ORDER, plate.id, { rules: null })).status).toBe(200);
    expect(await recipientOf(await patchField(EVENT_CF_ORDER, parking.id, { applies_to: "guest" }))).toBe("guest");
  });

  it("refuses to move a question that waits for another to the other recipient, with 422 invalid_show_when, and changes nothing", async () => {
    await makeField(EVENT_CF_ORDER, { source_field: "parking", type: "boolean" });
    const plate = await makeField(EVENT_CF_ORDER, { source_field: "plate", rules: whenParking });
    const before = await stored(plate.id);

    expect(await refusal(await patchField(EVENT_CF_ORDER, plate.id, { applies_to: "companion" }))).toEqual([422, "invalid_show_when"]);
    expect(await stored(plate.id)).toEqual(before);
  });

  it("moves a question and its condition together to the other recipient when the same save does both", async () => {
    await makeCompanionQuestion({ source_field: "parking", type: "boolean" });
    const plate = await makeField(EVENT_CF_ORDER, { source_field: "plate" });

    expect(await refusal(await patchField(EVENT_CF_ORDER, plate.id, { rules: whenParking }))).toEqual([422, "invalid_show_when"]);
    expect((await patchField(EVENT_CF_ORDER, plate.id, { applies_to: "companion", rules: whenParking })).status).toBe(200);
    expect(await stored(plate.id)).toMatchObject({ applies_to: "companion", rules: whenParking });
  });

  it("judges the condition of a new question by its recipient: one about the companion may wait for another about the companion, and not for one about the guest", async () => {
    await makeField(EVENT_CF_ORDER, { source_field: "parking", type: "boolean", show_on_form: true });
    await makeCompanionQuestion({ source_field: "pet", type: "boolean", show_on_form: true });
    const whenPet = { show_when: { field: "pet", value: true } };

    expect(await refusal(await createField(EVENT_CF_ORDER, { source_field: "plate", applies_to: "companion", show_on_form: true, rules: whenParking }))).toEqual([422, "invalid_show_when"]);
    expect(await refusal(await createField(EVENT_CF_ORDER, { source_field: "leash", show_on_form: true, rules: whenPet }))).toEqual([422, "invalid_show_when"]);
    expect(await fieldCount()).toBe(2);

    const leash = await makeField(EVENT_CF_ORDER, { source_field: "leash", applies_to: "companion", show_on_form: true, rules: whenPet });
    expect(leash.rules).toEqual(whenPet);
    const plate = await makeField(EVENT_CF_ORDER, { source_field: "plate", show_on_form: true, rules: whenParking });
    expect(plate.rules).toEqual(whenParking);
  });

  it("asks of a question about the companion what it asks of any question: a Required one must be on the form", async () => {
    for (const body of [
      { source_field: "needed", required: true, applies_to: "companion" },
      { source_field: "needed", required: true, show_on_form: false, applies_to: "companion" },
    ]) {
      expect(await refusal(await createField(EVENT_CF_REG, body))).toEqual([422, "required_field_not_on_form"]);
    }
    expect(await prisma.eventCustomField.count({ where: { event_id: EVENT_CF_REG } })).toBe(0);
    expect((await createField(EVENT_CF_REG, { source_field: "asked", required: true, show_on_form: true, applies_to: "companion" })).status).toBe(201);

    const hidden = await prisma.eventCustomField.create({
      data: { event_id: EVENT_CF_REG, source_field: "hidden", label: "Hidden", show_on_form: false, applies_to: "companion" },
    });
    expect(await refusal(await patchField(EVENT_CF_REG, hidden.id, { required: true }))).toEqual([422, "required_field_not_on_form"]);
    // Moving it to the guest does not make it ask for what it does not ask for.
    expect((await patchField(EVENT_CF_REG, hidden.id, { applies_to: "guest" })).status).toBe(200);
  });

  it("counts the questions of both recipients against the limit of the event", async () => {
    const rows = Array.from({ length: 19 }, (_, index) => ({
      event_id: EVENT_CF_ORDER,
      source_field: `q${index}`,
      label: `Question ${index}`,
      applies_to: index % 2 === 0 ? "guest" : "companion",
    }));
    await prisma.eventCustomField.createMany({ data: rows });

    expect((await createField(EVENT_CF_ORDER, { source_field: "twentieth", applies_to: "companion" })).status).toBe(201);
    expect(await refusal(await createField(EVENT_CF_ORDER, { source_field: "twenty_first", applies_to: "companion" }))).toEqual([422, "field_limit_reached"]);
    expect(await refusal(await createField(EVENT_CF_ORDER, { source_field: "twenty_first", applies_to: "guest" }))).toEqual([422, "field_limit_reached"]);
  });

  it("is refused for an operator, and on an archived event, as every change of a field is", async () => {
    const field = await makeField(EVENT_CF_ORDER, { source_field: "badge" });
    const asOperator = await app.request(`/api/admin/events/${EVENT_CF_ORDER}/custom-fields/${field.id}`, {
      method: "PATCH",
      headers: { Cookie: opCookie, "Content-Type": "application/json", ...sameOrigin },
      body: JSON.stringify({ applies_to: "companion" }),
    });
    expect(asOperator.status).toBe(403);
    expect((await stored(field.id)).applies_to).toBe("guest");

    const archived = await prisma.eventCustomField.create({ data: { event_id: EVENT_CF_ARCHIVED, source_field: "badge", label: "Badge" } });
    try {
      const refused = await patchField(EVENT_CF_ARCHIVED, archived.id, { applies_to: "companion" });
      expect([refused.status, await refused.json()]).toEqual([403, { code: "event_archived" }]);
      expect((await stored(archived.id)).applies_to).toBe("guest");
      const createdThere = await createField(EVENT_CF_ARCHIVED, { source_field: "other", applies_to: "companion" });
      expect(createdThere.status).toBe(403);
    } finally {
      await prisma.eventCustomField.deleteMany({ where: { event_id: EVENT_CF_ARCHIVED } });
    }
  });
});
