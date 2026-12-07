import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { Prisma, PrismaClient } from "@admitto/db";
import { createTestPrismaClient } from "@admitto/db/testing";
import { createSession, hashPassword, SESSION_STAGE } from "@admitto/auth";
import { encryptToString } from "@admitto/crypto";
import { setMailSettings } from "@admitto/mailer-config";
import {
  drainWalletCleanupJobs,
  generateToken,
  getAttendeeCard,
  hashToken,
  voidOneWalletPassAtProvider,
  WALLET_REMOVE_INACTIVE_GRACE_MS,
} from "@admitto/tickets";
import { PassCreatorClient, WalletProviderError } from "@admitto/wallet";
import * as ticketOperations from "@admitto/tickets";
import * as mailDelivery from "@admitto/mail-delivery";
import type { ExportPayload } from "@admitto/mailer";
import { getDefaultStorage } from "@admitto/storage";
import { drainExportJobs } from "@admitto/tickets";
import { createApp } from "../../src/app.js";
import {
  handleBulkRevokeAttendeeItems,
  handleBulkSetAttendeeField,
  handleDeleteAttendeeNote,
  handlePatchAttendeeNote,
  handleRefreshAttendeeWalletStatus,
} from "../../src/admin/attendees-api-routes.js";
import { WALLET_MESSAGE_SEND_BODY_MAX_BYTES } from "../../src/admin/wallet-message-routes.js";
import { handleTriggerEventWideWalletPush } from "../../src/admin/wallet-push-routes.js";
import { handleTriggerEventWideWalletRefreshStatus } from "../../src/admin/wallet-refresh-status-routes.js";
import {
  handleGetWalletCleanupJob,
  handleTriggerEventWideWalletRemoveInactive,
  handleTriggerEventWideWalletVoidActive,
} from "../../src/admin/wallet-cleanup-routes.js";
import { createRateLimitStore, InMemoryRateLimitStore } from "../../src/rate-limit/index.js";
import { CAPACITY_EXCLUDED_STATUSES } from "../../src/admin/event-capacity.js";
import { querySystemLogs, resetSystemLogBufferForTest } from "@admitto/shared/system-log";
import { SYNTHETIC_COMPANIES } from "@admitto/shared/synthetic-data";
import { sessionCookieFor } from "../helpers/session-cookie.js";
import { seedOrgAndEvent, createAdminAndOp } from "../helpers/seed-org-and-event.js";
import { walletSnapshot } from "../helpers/wallet-snapshot.js";
import { enrollConfirmedTotp } from "../helpers/enroll-confirmed-totp.js";

const adminDistRoot = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/admin-dist");
const sameOrigin = { Origin: "http://localhost" };
const CHECKIN_TOKEN = "admin-attendees-checkin-token-32chars!";
const exported: ExportPayload[] = [];

const ORG_A = "org-admin-att-a";
const ORG_B = "org-admin-att-b";
const EVENT_A = "evt-admin-att-a";
const EVENT_B = "evt-admin-att-b";

const EMAIL_ADMIN = "admin-attendees-admin@example.com";
const EMAIL_OP = "admin-attendees-op@example.com";
const PASSWORD = "admin-att-pass-123";

const ATT_A1 = "att-admin-a1";
const ATT_A2 = "att-admin-a2";
const ATT_RL = "att-admin-a-rl";
const ATT_B1 = "att-admin-b1";

let prisma: PrismaClient;
let app: ReturnType<typeof createApp>;
let rateLimitStore: InMemoryRateLimitStore;
let adminId: string;
let opId: string;
let adminCookie = "";
let opCookie = "";

/**
 * One-shot hook for simulating a concurrent write racing a route handler's own
 * `tx.attendee.findMany` mid-transaction (TOCTOU tests below). Prisma v7 removed `$use`
 * middleware in favor of `$extends`, which returns a new client instead of mutating one in
 * place - since `createApp` below captures `prisma` once, this hook is wired into the extended
 * client from the start, and individual `it()` blocks arm it right before issuing their request.
 * Query extensions run for queries issued inside `$transaction` callbacks too, so this still
 * intercepts the route handler's own `tx.attendee.findMany`.
 */
let onAttendeeFindMany: (() => Promise<void>) | null = null;

function buildNoEmailBulkHarness() {
  const harness = new Hono();
  harness.post("/api/admin/events/:eventId/attendees/bulk-revoke-items", (c) => {
    c.set("auth", { userId: adminId });
    return handleBulkRevokeAttendeeItems(c, prisma);
  });
  return harness;
}

/** Exercises note handlers after route authentication has established an operator identity.
 * The full app rejects operators in middleware, so this harness covers the handlers' own
 * authorization-return path as defence in depth. */
function buildOperatorNoteHarness() {
  const harness = new Hono();
  harness.patch("/api/admin/events/:eventId/attendees/:id/notes/:noteId", (c) => {
    c.set("auth", { userId: opId });
    return handlePatchAttendeeNote(c, prisma);
  });
  harness.delete("/api/admin/events/:eventId/attendees/:id/notes/:noteId", (c) => {
    c.set("auth", { userId: opId });
    return handleDeleteAttendeeNote(c, prisma);
  });
  return harness;
}

async function seed(client: PrismaClient) {
  await client.attendeeActionLog.deleteMany({
    where: { event_id: { in: [EVENT_A, EVENT_B] } },
  });
  await client.emailDelivery.deleteMany({
    where: { event_id: { in: [EVENT_A, EVENT_B] } },
  });
  await client.attendee.deleteMany({ where: { event_id: { in: [EVENT_A, EVENT_B] } } });
  await client.eventItem.deleteMany({ where: { event_id: { in: [EVENT_A, EVENT_B] } } });
  await client.roleAssignment.deleteMany({
    where: { OR: [{ scope_id: { in: [ORG_A, ORG_B, EVENT_A, EVENT_B] } }] },
  });
  await client.session.deleteMany({
    where: { user: { email: { in: [EMAIL_ADMIN, EMAIL_OP] } } },
  });
  await client.userMfaMethod.deleteMany({
    where: { user: { email: { in: [EMAIL_ADMIN] } } },
  });
  await client.user.deleteMany({ where: { email: { in: [EMAIL_ADMIN, EMAIL_OP] } } });
  await client.event.deleteMany({ where: { id: { in: [EVENT_A, EVENT_B] } } });
  await client.organization.deleteMany({ where: { id: { in: [ORG_A, ORG_B] } } });

  const password_hash = await hashPassword(PASSWORD);

  await Promise.all([seedOrgAndEvent(client, { id: ORG_A, name: "Org A", slug: "admin-att-a" }, { id: EVENT_A, title: "Event A", slug: "event-admin-att-a", date: "2026-10-01", organizationId: ORG_A }), seedOrgAndEvent(client, { id: ORG_B, name: "Org B", slug: "admin-att-b" }, { id: EVENT_B, title: "Event B", slug: "event-admin-att-b", date: "2026-11-01", organizationId: ORG_B })]);

  ({ adminId, opId } = await createAdminAndOp(client, { adminEmail: EMAIL_ADMIN, opEmail: EMAIL_OP, passwordHash: password_hash, orgId: ORG_A, eventId: EVENT_A }));
  await enrollConfirmedTotp(client, adminId);

  await setMailSettings(
    { scopeType: "organization", scopeId: ORG_A },
    { provider: "export_only", fromAddress: "events@example.com" },
    client,
  );

  await client.eventItem.create({
    data: {
      event_id: EVENT_A,
      key: "giftbag",
      label: "Gift bag",
    },
  });
  await client.eventCustomField.create({
    data: { event_id: EVENT_A, source_field: "shirt_size", label: "Shirt size" },
  });
  await client.ticketType.createMany({
    data: [
      { event_id: EVENT_A, key: "vip", label: "VIP", color: "purple" },
      { event_id: EVENT_A, key: "standard", label: "Standard", color: "gray", sort_order: 1 },
    ],
  });

  const token = generateToken();
  const tokenEnc = encryptToString(token);
  await client.attendee.createMany({
    data: [
      {
        id: ATT_A1,
        event_id: EVENT_A,
        email: "anna@example.com",
        name: "Anna Alpha",
        company: "Alpha Corp",
        ticket_type: "vip",
        token_hash: hashToken(token),
        token_enc: tokenEnc,
        admitted_at: new Date("2026-10-01T10:00:00Z"),
      },
      {
        id: ATT_A2,
        event_id: EVENT_A,
        email: "bob@example.com",
        name: "Bob Beta",
        first_name: "Bob",
        last_name: "Beta",
        company: "Beta Ltd",
        ticket_type: "standard",
        token_hash: hashToken(generateToken()),
        token_enc: encryptToString(generateToken()),
      },
      {
        id: ATT_RL,
        event_id: EVENT_A,
        email: "rate@example.com",
        name: "Rate Limit",
        token_hash: hashToken(generateToken()),
        token_enc: encryptToString(generateToken()),
      },
      {
        id: ATT_B1,
        event_id: EVENT_B,
        email: "carol@example.com",
        name: "Carol Cross",
        company: "Cross Org",
      },
    ],
  });

  await client.emailDelivery.create({
    data: {
      organization_id: ORG_A,
      event_id: EVENT_A,
      attendee_id: ATT_A1,
      purpose: "initial",
      provider: "export_only",
      status: "sent",
      recipient_email: "anna@example.com",
      rendered_subject: "Your ticket",
      rendered_html: "<p>ticket</p>",
      sent_at: new Date("2026-09-01T12:00:00Z"),
    },
  });
}

/** Runs `fn` with a session cookie for a temporary superadmin, reassigning the sole existing
 * superadmin role row to it for the duration (RoleAssignment_single_superadmin_key allows only
 * one superadmin instance-wide) and restoring the prior assignment afterwards - same pattern as
 * "POST create allows superadmin force when at capacity" below. Confirmed TOTP is required here
 * (unlike opCookie's operator, which isn't in the MFA-required role set): validateSession's
 * assertFullSessionMfaPolicy rejects full sessions for MFA-required roles without a confirmed
 * TOTP method, regardless of session stage. */
async function withSuperadminCookie(fn: (cookie: string) => Promise<void>): Promise<void> {
  const superEmail = "admin-attendees-notes-super@example.com";
  await prisma.session.deleteMany({ where: { user: { email: superEmail } } });
  await prisma.roleAssignment.deleteMany({ where: { user: { email: superEmail } } });
  await prisma.user.deleteMany({ where: { email: superEmail } });

  const password_hash = await hashPassword(PASSWORD);
  const priorSuper = await prisma.roleAssignment.findFirst({
    where: { role: "superadmin", scope_type: "instance" },
    select: { id: true, user_id: true },
  });
  const superUser = await prisma.user.create({ data: { email: superEmail, password_hash } });
  try {
    await enrollConfirmedTotp(prisma, superUser.id);
    if (priorSuper) {
      await prisma.roleAssignment.update({
        where: { id: priorSuper.id },
        data: { user_id: superUser.id },
      });
    } else {
      await prisma.roleAssignment.create({
        data: { user_id: superUser.id, role: "superadmin", scope_type: "instance", scope_id: null },
      });
    }
    await fn(await sessionCookieFor(prisma, superUser.id));
  } finally {
    if (priorSuper) {
      await prisma.roleAssignment.update({
        where: { id: priorSuper.id },
        data: { user_id: priorSuper.user_id },
      });
    } else {
      await prisma.roleAssignment.deleteMany({
        where: { user_id: superUser.id, role: "superadmin", scope_type: "instance" },
      });
    }
    await prisma.session.deleteMany({ where: { user_id: superUser.id } });
    await prisma.roleAssignment.deleteMany({ where: { user_id: superUser.id } });
    await prisma.user.delete({ where: { id: superUser.id } });
  }
}

beforeAll(async () => {
  // `$on`/`$connect` aren't preserved on extended clients' types (Prisma's client-extensions
  // docs: "client-level methods do not necessarily exist on extended clients") - this file never
  // calls those on `prisma`, so the cast back to `PrismaClient` is safe.
  prisma = createTestPrismaClient().$extends({
    query: {
      attendee: {
        async findMany({ args, query }) {
          const result = await query(args);
          if (onAttendeeFindMany) {
            const hook = onAttendeeFindMany;
            onAttendeeFindMany = null;
            await hook();
          }
          return result;
        },
      },
    },
  }) as PrismaClient;
  await seed(prisma);
  rateLimitStore = createRateLimitStore() as InMemoryRateLimitStore;
  app = createApp({
    prisma,
    checkinToken: CHECKIN_TOKEN,
    allowCheckinBearer: true,
    baseUrl: "https://tickets.example.com",
    rateLimitStore,
    skipCheckinBootValidation: true,
    adminDistRoot,
    mailDeliveryDeps: { exportSink: (p) => { exported.push(p); } },
  });
  adminCookie = await sessionCookieFor(prisma, adminId);
  opCookie = await sessionCookieFor(prisma, opId);
});

afterAll(async () => {
  await prisma?.$disconnect();
});

describe("GET /api/admin/events/:eventId/attendees", () => {
  // Safety net for the company-sort regression fixture below: if that test times out, its own
  // try/finally never gets to run (the abandoned promise's `finally` fires whenever the request
  // eventually settles, which can be well after later tests have already read the table) - a
  // leftover "Zack Sort" row then pollutes whichever test runs next. deleteMany is a no-op for
  // every other test in this block, so this is safe to run unconditionally after each one.
  afterEach(async () => {
    await prisma.attendee.deleteMany({ where: { id: "att-admin-company-regression" } });
  });

  it("returns paginated list without token fields", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees?page=1&pageSize=1`, {
      headers: { Cookie: adminCookie },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    const body = (await res.json()) as {
      items: { status: string; updated_at: string; last_mail_status: string; check_in_status: string }[];
      total: number;
      page: number;
      pageSize: number;
    };
    expect(body.total).toBe(3);
    expect(body.page).toBe(1);
    expect(body.pageSize).toBe(1);
    expect(body.items).toHaveLength(1);
    const item = body.items[0]!;
    expect(item).not.toHaveProperty("token_hash");
    expect(item).not.toHaveProperty("token_enc");
    expect(item).not.toHaveProperty("qr_payload");
    expect(item.last_mail_status).toBe("sent");
    expect(item.check_in_status).toBe("admitted");
    expect(item.status).toBe("registered");
    expect(new Date(item.updated_at).toISOString()).toBe(item.updated_at);
  });

  it("tells whether the last mail of a row failed and is still to be retried", async () => {
    const delivery = await prisma.emailDelivery.create({
      data: {
        organization_id: ORG_A,
        event_id: EVENT_A,
        attendee_id: ATT_A2,
        purpose: "initial",
        provider: "export_only",
        status: "failed",
        retryable: true,
        recipient_email: "bob@example.com",
        rendered_subject: "Your ticket",
        rendered_html: "<p>ticket</p>",
        failed_at: new Date(),
      },
    });
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, { headers: { Cookie: adminCookie } });
      const body = (await res.json()) as {
        items: { id: string; last_mail_status: string | null; last_mail_retryable: boolean | null }[];
      };
      const byId = new Map(body.items.map((item) => [item.id, item]));
      expect(byId.get(ATT_A2)).toMatchObject({ last_mail_status: "failed", last_mail_retryable: true });
      // A mail that went out has no retry state.
      expect(byId.get(ATT_A1)).toMatchObject({ last_mail_status: "sent", last_mail_retryable: null });
    } finally {
      await prisma.emailDelivery.delete({ where: { id: delivery.id } });
    }
  });

  it("returns an empty items array (and does not query per-attendee lookups) when nothing matches", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees?q=no-such-attendee-zzz`, {
      headers: { Cookie: adminCookie },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: unknown[]; total: number };
    expect(body.items).toEqual([]);
    expect(body.total).toBe(0);
  });

  it("filters by q and status", async () => {
    const search = await app.request(
      `/api/admin/events/${EVENT_A}/attendees?q=anna&status=all`,
      { headers: { Cookie: adminCookie } },
    );
    expect(search.status).toBe(200);
    const searchBody = (await search.json()) as {
      items: { email: string; status: string; updated_at: string }[];
    };
    expect(searchBody.items).toHaveLength(1);
    expect(searchBody.items[0]!.email).toBe("anna@example.com");
    expect(searchBody.items[0]!.status).toBe("registered");
    expect(new Date(searchBody.items[0]!.updated_at).toISOString()).toBe(searchBody.items[0]!.updated_at);

    const admitted = await app.request(
      `/api/admin/events/${EVENT_A}/attendees?status=admitted`,
      { headers: { Cookie: adminCookie } },
    );
    const admittedBody = (await admitted.json()) as { items: { id: string }[] };
    expect(admittedBody.items.every((i) => i.id === ATT_A1)).toBe(true);

    const notAdmitted = await app.request(
      `/api/admin/events/${EVENT_A}/attendees?status=not_admitted`,
      { headers: { Cookie: adminCookie } },
    );
    const notBody = (await notAdmitted.json()) as { items: { id: string }[] };
    expect(notBody.items.some((i) => i.id === ATT_A2)).toBe(true);
  });

  describe("cf_<source_field> custom-field filters", () => {
    const FIELD_ID = "custom-field-filter-test-region";
    // Deliberately contains a comma - proves a repeated `cf_region=` query param (one occurrence
    // per selected value, `URLSearchParams.getAll` server-side) survives a real select option
    // that has one, instead of a comma-joined value mistaking it for two separate selections.
    const OPTION_WITH_COMMA = "Sales, EMEA";
    const OPTION_PLAIN = "Support";

    beforeEach(async () => {
      await prisma.eventCustomField.create({
        data: {
          id: FIELD_ID,
          event_id: EVENT_A,
          source_field: "region",
          label: "Region",
          type: "select",
          options: [OPTION_WITH_COMMA, OPTION_PLAIN],
        },
      });
      await prisma.attendee.update({
        where: { id: ATT_A1 },
        data: { custom_data: { region: OPTION_WITH_COMMA } },
      });
      await prisma.attendee.update({
        where: { id: ATT_A2 },
        data: { custom_data: { region: OPTION_PLAIN } },
      });
    });

    afterEach(async () => {
      await prisma.eventCustomField.delete({ where: { id: FIELD_ID } });
      await prisma.attendee.update({ where: { id: ATT_A1 }, data: { custom_data: Prisma.JsonNull } });
      await prisma.attendee.update({ where: { id: ATT_A2 }, data: { custom_data: Prisma.JsonNull } });
    });

    it("matches a select option value that itself contains a comma", async () => {
      const qs = new URLSearchParams();
      qs.append("cf_region", OPTION_WITH_COMMA);
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees?${qs.toString()}`, {
        headers: { Cookie: adminCookie },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { items: { id: string }[]; total: number };
      expect(body.total).toBe(1);
      expect(body.items[0]!.id).toBe(ATT_A1);
    });

    it("matches several repeated cf_region occurrences, one of which itself contains a comma", async () => {
      const qs = new URLSearchParams();
      qs.append("cf_region", OPTION_WITH_COMMA);
      qs.append("cf_region", OPTION_PLAIN);
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees?${qs.toString()}`, {
        headers: { Cookie: adminCookie },
      });
      const body = (await res.json()) as { items: { id: string }[]; total: number };
      expect(body.total).toBe(2);
      expect(body.items.map((i) => i.id).sort()).toEqual([ATT_A1, ATT_A2].sort());
    });

    it("silently drops a value that is not one of the field's configured options", async () => {
      const res = await app.request(
        `/api/admin/events/${EVENT_A}/attendees?cf_region=not-a-real-option`,
        { headers: { Cookie: adminCookie } },
      );
      expect(res.status).toBe(200);
      // Every value was rejected, so this behaves as no filter at all - not a filter that
      // (incorrectly) matches nothing, and not an error.
      const body = (await res.json()) as { total: number };
      expect(body.total).toBe(3);
    });

    it("ignores a cf_ param for a source_field that isn't a real field on this event", async () => {
      const res = await app.request(
        `/api/admin/events/${EVENT_A}/attendees?cf_not_a_real_field=anything`,
        { headers: { Cookie: adminCookie } },
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { total: number };
      expect(body.total).toBe(3);
    });
  });

  describe("cf_<source_field> boolean and text custom-field filters", () => {
    const BOOLEAN_FIELD_ID = "custom-field-filter-test-dinner";
    const TEXT_FIELD_ID = "custom-field-filter-test-notes";

    beforeEach(async () => {
      await prisma.eventCustomField.create({
        data: {
          id: BOOLEAN_FIELD_ID,
          event_id: EVENT_A,
          source_field: "dinner",
          label: "Dinner",
          type: "boolean",
        },
      });
      await prisma.eventCustomField.create({
        data: { id: TEXT_FIELD_ID, event_id: EVENT_A, source_field: "notes", label: "Notes", type: "text" },
      });
      await prisma.attendee.update({ where: { id: ATT_A1 }, data: { custom_data: { dinner: "true" } } });
      await prisma.attendee.update({ where: { id: ATT_A2 }, data: { custom_data: { dinner: "false" } } });
    });

    afterEach(async () => {
      await prisma.eventCustomField.delete({ where: { id: BOOLEAN_FIELD_ID } });
      await prisma.eventCustomField.delete({ where: { id: TEXT_FIELD_ID } });
      await prisma.attendee.update({ where: { id: ATT_A1 }, data: { custom_data: Prisma.JsonNull } });
      await prisma.attendee.update({ where: { id: ATT_A2 }, data: { custom_data: Prisma.JsonNull } });
    });

    it("only accepts exactly true/false for a boolean field, dropping anything else", async () => {
      const valid = await app.request(`/api/admin/events/${EVENT_A}/attendees?cf_dinner=false`, {
        headers: { Cookie: adminCookie },
      });
      const validBody = (await valid.json()) as { items: { id: string }[]; total: number };
      expect(validBody.total).toBe(1);
      expect(validBody.items[0]!.id).toBe(ATT_A2);

      const invalid = await app.request(`/api/admin/events/${EVENT_A}/attendees?cf_dinner=maybe`, {
        headers: { Cookie: adminCookie },
      });
      const invalidBody = (await invalid.json()) as { total: number };
      expect(invalidBody.total).toBe(3);
    });

    it("clamps a text filter to 200 characters", async () => {
      const longNote = "x".repeat(50);
      await prisma.attendee.update({
        where: { id: ATT_A1 },
        data: { custom_data: { notes: longNote.repeat(5) } },
      });
      const qs = new URLSearchParams({ cf_notes: longNote.repeat(6) });
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees?${qs.toString()}`, {
        headers: { Cookie: adminCookie },
      });
      expect(res.status).toBe(200);
      // The 300-char search term is clamped to 200 before it reaches SQL - since the stored
      // value is only 250 "x"s, an unclamped ILIKE '%<300 x's>%' could never match it, while the
      // clamped 200-char pattern is a substring of it and does.
      const body = (await res.json()) as { items: { id: string }[]; total: number };
      expect(body.total).toBe(1);
      expect(body.items[0]!.id).toBe(ATT_A1);
    });
  });

  it("sorts by name ascending (default) and descending", async () => {
    const asc = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
      headers: { Cookie: adminCookie },
    });
    const ascBody = (await asc.json()) as { items: { name: string }[] };
    expect(ascBody.items.map((i) => i.name)).toEqual(["Anna Alpha", "Bob Beta", "Rate Limit"]);

    const desc = await app.request(`/api/admin/events/${EVENT_A}/attendees?sortDir=desc`, {
      headers: { Cookie: adminCookie },
    });
    const descBody = (await desc.json()) as { items: { name: string }[] };
    expect(descBody.items.map((i) => i.name)).toEqual(["Rate Limit", "Bob Beta", "Anna Alpha"]);
  });

  it("sorts ticket type by the catalog's curated order, not alphabetically", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees?sortBy=ticket_type`, {
      headers: { Cookie: adminCookie },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { ticket_type: string | null }[] };
    // "vip" has sort_order 0, "standard" has sort_order 1 - vip sorts first despite "standard"
    // < "vip" alphabetically, proving this follows the catalog order, not A-Z.
    expect(body.items.map((i) => i.ticket_type)).toEqual(["vip", "standard", null]);
  });

  it("sorts ticket type by catalog order through the search branch too (raw-SQL join)", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/attendees?sortBy=ticket_type&q=a`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { ticket_type: string | null }[] };
    expect(body.items.map((i) => i.ticket_type)).toEqual(["vip", "standard", null]);
  });

  it("sorts by company with nulls last regardless of direction", async () => {
    const asc = await app.request(`/api/admin/events/${EVENT_A}/attendees?sortBy=company`, {
      headers: { Cookie: adminCookie },
    });
    const ascBody = (await asc.json()) as { items: { name: string }[] };
    expect(ascBody.items.map((i) => i.name)).toEqual(["Anna Alpha", "Bob Beta", "Rate Limit"]);

    const desc = await app.request(
      `/api/admin/events/${EVENT_A}/attendees?sortBy=company&sortDir=desc`,
      { headers: { Cookie: adminCookie } },
    );
    const descBody = (await desc.json()) as { items: { name: string }[] };
    // Beta Ltd > Alpha Corp descending, but Rate Limit (no company) still sorts last, not first.
    expect(descBody.items.map((i) => i.name)).toEqual(["Bob Beta", "Anna Alpha", "Rate Limit"]);
  });

  it("sorts by company using the displayed value, not the raw column, when custom_data overrides it (regression)", async () => {
    // resolveCompanyDepartment prefers custom_data.company over the scalar column - the ORDER BY
    // has to follow the same precedence, or an attendee could sort in a position that doesn't
    // match the company value actually shown for them in the same response.
    await prisma.attendee.create({
      data: {
        id: "att-admin-company-regression",
        event_id: EVENT_A,
        email: "company-regression@example.com",
        name: "Zack Sort",
        company: null,
        custom_data: { company: "Aaa Corp" },
      },
    });
    // Cleanup is the describe block's afterEach above, not a local finally - see its comment.
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees?sortBy=company`, {
      headers: { Cookie: adminCookie },
    });
    const body = (await res.json()) as { items: { name: string; company: string | null }[] };
    // "Aaa Corp" (from custom_data; the scalar column is null) sorts before "Alpha Corp" - if
    // the ORDER BY used only the null scalar column, this attendee would sort last instead.
    expect(body.items[0]).toMatchObject({ name: "Zack Sort", company: "Aaa Corp" });
  }, 10000);

  it("sorts by admitted_at with nulls last regardless of direction", async () => {
    const asc = await app.request(`/api/admin/events/${EVENT_A}/attendees?sortBy=admitted_at`, {
      headers: { Cookie: adminCookie },
    });
    const ascBody = (await asc.json()) as { items: { name: string }[] };
    expect(ascBody.items[0]!.name).toBe("Anna Alpha");

    const desc = await app.request(
      `/api/admin/events/${EVENT_A}/attendees?sortBy=admitted_at&sortDir=desc`,
      { headers: { Cookie: adminCookie } },
    );
    const descBody = (await desc.json()) as { items: { name: string }[] };
    expect(descBody.items[0]!.name).toBe("Anna Alpha");
  });

  it("uses name as a stable tiebreak when the sort column has identical values", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/attendees?sortBy=status&sortDir=desc`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { name: string }[] };
    // every seeded attendee has status "registered" - desc on an all-equal column falls through
    // to the name-asc tiebreak, proving pagination stays stable across ties.
    expect(body.items.map((i) => i.name)).toEqual(["Anna Alpha", "Bob Beta", "Rate Limit"]);
  });

  it("falls back to name asc for an unknown sortBy/sortDir", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/attendees?sortBy=bogus&sortDir=bogus`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { name: string }[] };
    expect(body.items.map((i) => i.name)).toEqual(["Anna Alpha", "Bob Beta", "Rate Limit"]);
  });

  it("sorts name case-insensitively, not by raw byte order", async () => {
    await prisma.attendee.update({ where: { id: ATT_RL }, data: { name: "aaron lowercase" } });
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
        headers: { Cookie: adminCookie },
      });
      const body = (await res.json()) as { items: { name: string }[] };
      // "aaron lowercase" sorts right before "Anna Alpha" under a human-friendly,
      // case-insensitive comparison; a case-sensitive byte-order compare would instead put it
      // dead last, since every uppercase-starting name sorts before every lowercase one.
      expect(body.items.map((i) => i.name)).toEqual(["aaron lowercase", "Anna Alpha", "Bob Beta"]);
    } finally {
      await prisma.attendee.update({ where: { id: ATT_RL }, data: { name: "Rate Limit" } });
    }
  });

  it("finds attendees by company stored only in custom_data", async () => {
    await prisma.attendee.update({
      where: { id: ATT_A2 },
      data: {
        company: null,
        custom_data: { company: "JSON Only Corp" },
      },
    });

    const res = await app.request(
      `/api/admin/events/${EVENT_A}/attendees?q=JSON+Only`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: { id: string; company: string | null; status: string; updated_at: string }[];
    };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]!.id).toBe(ATT_A2);
    expect(body.items[0]!.company).toBe("JSON Only Corp");
    expect(body.items[0]!.status).toBe("registered");
    expect(typeof body.items[0]!.updated_at).toBe("string");
  });

  it("rejects operator", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
      headers: { Cookie: opCookie },
    });
    expect(res.status).toBe(403);
  });

  it("reports has_issued_items per attendee, for the Attendees list's bulk Revoke items hint", async () => {
    const giftbag = await prisma.eventItem.findFirstOrThrow({
      where: { event_id: EVENT_A, key: "giftbag" },
      select: { id: true },
    });
    await prisma.attendeeItemState.upsert({
      where: { attendee_id_event_item_id: { attendee_id: ATT_A1, event_item_id: giftbag.id } },
      create: { attendee_id: ATT_A1, event_item_id: giftbag.id, state: "issued" },
      update: { state: "issued" },
    });
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
        headers: { Cookie: adminCookie },
      });
      const body = (await res.json()) as { items: { id: string; has_issued_items: boolean }[] };
      const a1 = body.items.find((i) => i.id === ATT_A1);
      const a2 = body.items.find((i) => i.id === ATT_A2);
      expect(a1?.has_issued_items).toBe(true);
      expect(a2?.has_issued_items).toBe(false);
    } finally {
      await prisma.attendeeItemState.update({
        where: { attendee_id_event_item_id: { attendee_id: ATT_A1, event_item_id: giftbag.id } },
        data: { state: "pending" },
      });
    }
  });
});

describe("GET /api/admin/events/:eventId/attendees/:id", () => {
  it("returns detail with deliveries", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A1}`, {
      headers: { Cookie: adminCookie },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = (await res.json()) as {
      email: string;
      created_at: string;
      deliveries: { purpose: string; rendered_subject: string | null }[];
    };
    expect(body.email).toBe("anna@example.com");
    // #365: read off directly from the Attendee row, not derived from action log.
    expect(new Date(body.created_at).toString()).not.toBe("Invalid Date");
    expect(body.deliveries.length).toBeGreaterThanOrEqual(1);
    expect(body.deliveries[0]!.purpose).toBe("initial");
  });

  it("returns 403 for cross-event attendee", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_B1}`, {
      headers: { Cookie: adminCookie },
    });
    expect(res.status).toBe(403);
  });

  it("rejects operator", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A1}`, {
      headers: { Cookie: opCookie },
    });
    expect(res.status).toBe(403);
  });

  it("lists an item for guests with a companion only for an attendee who has a companion, and the item names no companion", async () => {
    await prisma.eventItem.create({
      data: {
        event_id: EVENT_A,
        key: "companion",
        label: "Companion",
        config: { audience: "with_companion", requires_return: false, issue_on_checkin: false },
      },
    });
    await prisma.attendeeCompanion.create({ data: { attendee_id: ATT_A1, slot: 1, name: "Zzyzx Companion Name" } });
    try {
      const detailOf = async (id: string) => {
        const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${id}`, { headers: { Cookie: adminCookie } });
        expect(res.status).toBe(200);
        return res.text();
      };
      const items = (text: string) => (JSON.parse(text) as { event_items: { key: string; state: string }[] }).event_items;
      const companionOf = (text: string) => (JSON.parse(text) as { companion: { name: string } | null }).companion;

      const withCompanion = await detailOf(ATT_A1);
      // Not issued yet, and no state row made by reading: the summary reads, it does not write.
      expect(items(withCompanion)).toEqual([
        { key: "companion", label: "Companion", icon: null, state: "pending" },
        expect.objectContaining({ key: "giftbag" }),
      ]);
      // The item is the same for every companion; the person is in the card of the detail (`companion`), not in the list of items.
      expect(JSON.stringify(items(withCompanion))).not.toContain("Zzyzx Companion Name");
      expect(companionOf(withCompanion)?.name).toBe("Zzyzx Companion Name");
      const withoutCompanion = await detailOf(ATT_A2);
      expect(items(withoutCompanion).map((item) => item.key)).toEqual(["giftbag"]);
      expect(companionOf(withoutCompanion)).toBeNull();
      expect(await prisma.attendeeItemState.count({ where: { attendee_id: { in: [ATT_A1, ATT_A2] }, event_item: { key: "companion" } } })).toBe(0);
    } finally {
      await prisma.attendeeCompanion.deleteMany({ where: { attendee_id: ATT_A1 } });
      await prisma.eventItem.deleteMany({ where: { event_id: EVENT_A, key: "companion" } });
    }
  });
});

describe("the removed hard-delete routes", () => {
  // "Remove from event" (…/remove and …/bulk-remove, tested in attendee-erase-api.test.ts) replaced
  // them: a hard delete now needs a reason, and an archived event refuses it. A stale tab or a script
  // that still calls the old routes is refused too, and nothing is deleted.
  it("answers 404 to DELETE …/attendees/:id and leaves the attendee alone", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "DELETE",
      headers: { Cookie: adminCookie, ...sameOrigin },
    });

    expect(res.status).toBe(404);
    expect(await prisma.attendee.findUnique({ where: { id: ATT_A2 } })).not.toBeNull();
  });

  it("answers 404 to POST …/attendees/bulk-delete and leaves the attendees alone", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-delete`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: [ATT_A2] }),
    });

    expect(res.status).toBe(404);
    expect(await prisma.attendee.findUnique({ where: { id: ATT_A2 } })).not.toBeNull();
  });
});

describe("removing attendees: wallet pass deletion at the provider", () => {
  const WALLET_ERASE_EVENT = "evt-admin-att-wallet-erase";
  let deleteSpy: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    await prisma.event.create({
      data: {
        id: WALLET_ERASE_EVENT,
        title: "Wallet Erase Event",
        slug: "wallet-erase-event",
        date: new Date("2026-09-01"),
        organization_id: ORG_A,
        wallet_template_id: "tmpl-erase",
        wallet_api_key_enc: encryptToString("erase-api-key"),
      },
    });
  });

  // The suite-level seed() doesn't know about this block's own event - without this, it's left
  // behind for the next test run and later blocks seed()'s organization.deleteMany() with a
  // dangling Event_organization_id_fkey violation (every attendee under it is already gone, each
  // test's own removal call deletes it as the very thing under test).
  afterAll(async () => {
    await prisma.event.deleteMany({ where: { id: WALLET_ERASE_EVENT } });
  });

  // vi.spyOn reuses the same mock across repeat calls on the same method rather than resetting
  // it, so each test both re-establishes a clean default implementation and clears call history
  // left over from the previous test's assertions. A fresh request budget as well: a removal
  // spends the wallet-action budget of this event, which every test below shares.
  beforeEach(() => {
    rateLimitStore.reset();
    deleteSpy = vi.spyOn(PassCreatorClient.prototype, "deletePass").mockClear().mockResolvedValue(undefined);
  });

  async function seedWalletAttendee(id: string, providerPassId: string | null): Promise<void> {
    await prisma.attendee.create({
      data: {
        id,
        event_id: WALLET_ERASE_EVENT,
        email: `${id}@example.com`,
        name: "Wallet Erase",
        token_hash: hashToken(generateToken()),
        token_enc: encryptToString(generateToken()),
      },
    });
    if (providerPassId !== null) {
      await prisma.walletPass.create({
        data: { attendee_id: id, provider: "passcreator", provider_pass_id: providerPassId, status: "active" },
      });
    }
  }

  const remove = (attendeeId: string) =>
    app.request(`/api/admin/events/${WALLET_ERASE_EVENT}/attendees/${attendeeId}/remove`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "duplicate" }),
    });

  it("remove calls the provider's deletePass with the pass's provider_pass_id, then removes locally", async () => {
    const attendeeId = "att-wallet-erase-single";
    await seedWalletAttendee(attendeeId, "pc-erase-single");

    const res = await remove(attendeeId);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ removed: 1, not_found: 0 });
    expect(deleteSpy).toHaveBeenCalledWith("pc-erase-single");
    expect(await prisma.attendee.findUnique({ where: { id: attendeeId } })).toBeNull();
  });

  it("remove still removes the attendee locally when the provider delete fails", async () => {
    const attendeeId = "att-wallet-erase-fail";
    await seedWalletAttendee(attendeeId, "pc-erase-fail");
    deleteSpy.mockRejectedValueOnce(new Error("network down"));

    const res = await remove(attendeeId);

    expect(res.status).toBe(200);
    expect(await prisma.attendee.findUnique({ where: { id: attendeeId } })).toBeNull();
  });

  it("remove does not call deletePass when the attendee has no wallet pass yet", async () => {
    const attendeeId = "att-wallet-erase-none";
    await seedWalletAttendee(attendeeId, null);

    const res = await remove(attendeeId);

    expect(res.status).toBe(200);
    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it("remove still calls deletePass when wallet issuance is disabled but credentials are still configured (CodeRabbit review, GDPR)", async () => {
    const attendeeId = "att-wallet-erase-disabled";
    await seedWalletAttendee(attendeeId, "pc-erase-disabled");
    await prisma.event.update({ where: { id: WALLET_ERASE_EVENT }, data: { wallet_enabled: false } });
    try {
      const res = await remove(attendeeId);

      expect(res.status).toBe(200);
      expect(deleteSpy).toHaveBeenCalledWith("pc-erase-disabled");
      expect(await prisma.attendee.findUnique({ where: { id: attendeeId } })).toBeNull();
    } finally {
      await prisma.event.update({ where: { id: WALLET_ERASE_EVENT }, data: { wallet_enabled: true } });
    }
  });

  it("bulk-remove calls deletePass for every selected attendee that has a wallet pass", async () => {
    const ids = ["att-wallet-erase-bulk-1", "att-wallet-erase-bulk-2"];
    await seedWalletAttendee(ids[0]!, "pc-erase-bulk-1");
    await seedWalletAttendee(ids[1]!, "pc-erase-bulk-2");

    const res = await app.request(`/api/admin/events/${WALLET_ERASE_EVENT}/attendees/bulk-remove`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: ids, reason: "wrong_import" }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ removed: 2, not_found: 0 });
    expect(deleteSpy).toHaveBeenCalledTimes(2);
    expect(deleteSpy.mock.calls.map((call: unknown[]) => call[0]).sort()).toEqual(["pc-erase-bulk-1", "pc-erase-bulk-2"]);
  });
});

describe("attendee wallet actions — void/restore/reissue", () => {
  const WALLET_ACTION_EVENT = "evt-admin-att-wallet-action";
  const WALLET_ACTION_EVENT_UNCONFIGURED = "evt-admin-att-wallet-action-unconfigured";
  // admin:wallet-action is scoped per user+event (10/min) - this block's many tests (single
  // void/restore/reissue/delete and their bulk-wallet-* siblings) all reuse WALLET_ACTION_EVENT,
  // same convention as the PATCH block's own reset below (bot review's rate-limit fix, PR3).
  beforeEach(() => rateLimitStore.reset());
  let voidSpy: ReturnType<typeof vi.spyOn>;
  let restoreSpy: ReturnType<typeof vi.spyOn>;
  let updateSpy: ReturnType<typeof vi.spyOn>;
  let deleteSpy: ReturnType<typeof vi.spyOn>;
  let getPassSnapshotSpy: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    await prisma.event.create({
      data: {
        id: WALLET_ACTION_EVENT,
        title: "Wallet Action Event",
        slug: "wallet-action-event",
        date: new Date("2099-09-01"), // far ahead: Restore is refused once the event is over
        organization_id: ORG_A,
        wallet_template_id: "tmpl-action",
        wallet_api_key_enc: encryptToString("action-api-key"),
      },
    });
    await prisma.event.create({
      data: {
        id: WALLET_ACTION_EVENT_UNCONFIGURED,
        title: "Wallet Action Event (unconfigured)",
        slug: "wallet-action-event-unconfigured",
        date: new Date("2026-09-01"),
        organization_id: ORG_A,
      },
    });
  });

  afterAll(async () => {
    const eventIds = [WALLET_ACTION_EVENT, WALLET_ACTION_EVENT_UNCONFIGURED];
    // Unlike the erasure block above, void/restore/reissue don't delete the attendee - each
    // test's own row (and its wallet pass) is still there afterward and must be cleared first.
    await prisma.walletPass.deleteMany({ where: { attendee: { event_id: { in: eventIds } } } });
    await prisma.attendee.deleteMany({ where: { event_id: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
  });

  // Same reason as the erasure block above: vi.spyOn reuses the same mock across repeat calls
  // instead of resetting it.
  beforeEach(() => {
    voidSpy = vi.spyOn(PassCreatorClient.prototype, "voidPass").mockClear().mockResolvedValue(undefined);
    restoreSpy = vi.spyOn(PassCreatorClient.prototype, "restorePass").mockClear().mockResolvedValue(undefined);
    deleteSpy = vi.spyOn(PassCreatorClient.prototype, "deletePass").mockClear().mockResolvedValue(undefined);
    updateSpy = vi.spyOn(PassCreatorClient.prototype, "updatePass").mockClear().mockResolvedValue({
      providerPassId: "pc-default",
      downloadUrl: "https://pc.test/p/default",
      appleUrl: "https://pc.test/apple/default",
      androidUrl: "https://pc.test/android/default",
    });
    getPassSnapshotSpy = vi
      .spyOn(PassCreatorClient.prototype, "getPassSnapshot")
      .mockClear()
      .mockResolvedValue(null);
  });

  async function seedActionAttendee(
    id: string,
    eventId: string,
    opts: {
      withPass?: boolean;
      userProvidedId?: string;
      passStatus?: string;
      providerCommandedAt?: Date;
      firstConfirmedAt?: Date;
      userAgent?: string;
      userAgentCapturedAt?: Date;
    } = {},
  ): Promise<void> {
    await prisma.attendee.create({
      data: {
        id,
        event_id: eventId,
        email: `${id}@example.com`,
        name: "Wallet Action",
        token_hash: hashToken(generateToken()),
        token_enc: encryptToString(generateToken()),
      },
    });
    if (opts.withPass) {
      await prisma.walletPass.create({
        data: {
          attendee_id: id,
          provider: "passcreator",
          provider_pass_id: `pc-${id}`,
          status: opts.passStatus ?? "active",
          provider_commanded_at: opts.providerCommandedAt,
          apple_url: "https://pc.test/apple/old",
          android_url: "https://pc.test/android/old",
          user_provided_id: opts.userProvidedId,
          first_confirmed_at: opts.firstConfirmedAt,
          user_agent: opts.userAgent,
          user_agent_captured_at: opts.userAgentCapturedAt,
        },
      });
    }
  }

  describe("void", () => {
    it("voids the pass at the provider and marks it voided locally", async () => {
      const attendeeId = "att-wallet-action-void";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/void`,
        { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
      );

      expect(res.status).toBe(200);
      expect(voidSpy).toHaveBeenCalledWith(`pc-${attendeeId}`);
      const body = (await res.json()) as { status: string; voided_at: string | null };
      expect(body.status).toBe("voided");
      expect(body.voided_at).not.toBeNull();
      const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
      expect(row?.status).toBe("voided");
      // Marks the command, so a stale read of the provider right after it can't be mistaken for a
      // change the provider made on its own.
      expect(row?.provider_commanded_at).not.toBeNull();

      const audit = await prisma.attendeeActionLog.findFirst({
        where: { event_id: WALLET_ACTION_EVENT, attendee_id: attendeeId, action_type: "wallet_pass_voided" },
      });
      expect(audit).not.toBeNull();
      expect(audit!.metadata).toMatchObject({ previous_status: "active" });
    });

    it("serializes first_confirmed_at and user_agent_captured_at as ISO strings when the pass has a confirmed device", async () => {
      const attendeeId = "att-wallet-action-void-confirmed-device";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, {
        withPass: true,
        firstConfirmedAt: new Date("2026-02-01T00:00:00.000Z"),
        userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15",
        userAgentCapturedAt: new Date("2026-02-01T00:00:00.000Z"),
      });
      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/void`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );

        expect(res.status).toBe(200);
        const body = (await res.json()) as {
          first_confirmed_at: string | null;
          user_agent: string | null;
          user_agent_captured_at: string | null;
        };
        expect(body.first_confirmed_at).toBe("2026-02-01T00:00:00.000Z");
        expect(body.user_agent).toBe("Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15");
        expect(body.user_agent_captured_at).toBe("2026-02-01T00:00:00.000Z");
      } finally {
        // Keep this describe's total WALLET_ACTION_EVENT attendee count from drifting past what
        // the later "wallet_status on GET list" block's unfiltered (25-per-page) list call expects.
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("returns 404 when the attendee has no wallet pass yet", async () => {
      const attendeeId = "att-wallet-action-void-none";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT);

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/void`,
        { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
      );

      expect(res.status).toBe(404);
      expect(voidSpy).not.toHaveBeenCalled();
    });

    it("returns 409 when the event's wallet isn't configured", async () => {
      const attendeeId = "att-wallet-action-void-unconfigured";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT_UNCONFIGURED, { withPass: true });

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT_UNCONFIGURED}/attendees/${attendeeId}/wallet/void`,
        { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
      );

      expect(res.status).toBe(409);
      expect(voidSpy).not.toHaveBeenCalled();
    });

    it("returns 502 with the provider's error code when the provider call fails, without changing local status", async () => {
      const attendeeId = "att-wallet-action-void-fail";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });
      voidSpy.mockRejectedValueOnce(new WalletProviderError("wallet_provider_unauthorized", "bad key"));

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/void`,
        { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
      );

      expect(res.status).toBe(502);
      expect(await res.json()).toEqual({ error: "wallet_provider_unauthorized" });
      const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
      expect(row?.status).toBe("active");
      expect(
        await prisma.attendeeActionLog.count({
          where: { attendee_id: attendeeId, action_type: "wallet_pass_voided" },
        }),
      ).toBe(0);
    });

    it("rejects operator", async () => {
      const attendeeId = "att-wallet-action-void-op";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/void`,
        { method: "POST", headers: { Cookie: opCookie, ...sameOrigin } },
      );

      expect(res.status).toBe(403);
      expect(voidSpy).not.toHaveBeenCalled();
    });

    it("still works on an archived event - Void is archive-exempt (plan v4.2 PR 3)", async () => {
      const attendeeId = "att-wallet-action-void-archived";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });
      await prisma.event.update({ where: { id: WALLET_ACTION_EVENT }, data: { archived_at: new Date() } });
      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/void`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );
        expect(res.status).toBe(200);
        expect(voidSpy).toHaveBeenCalled();
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.status).toBe("voided");
      } finally {
        await prisma.event.update({ where: { id: WALLET_ACTION_EVENT }, data: { archived_at: null } });
      }
    });
  });

  describe("restore", () => {
    it("restores the pass at the provider and marks it active locally, clearing voided_at", async () => {
      const attendeeId = "att-wallet-action-restore";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });
      await prisma.walletPass.update({
        where: { attendee_id: attendeeId },
        data: { status: "voided", voided_at: new Date() },
      });

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/restore`,
        { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
      );

      expect(res.status).toBe(200);
      expect(restoreSpy).toHaveBeenCalledWith(`pc-${attendeeId}`);
      const body = (await res.json()) as { status: string; voided_at: string | null };
      expect(body.status).toBe("active");
      expect(body.voided_at).toBeNull();
      const restored = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
      // The provider may keep serving "voided" for a while after a Restore (its search index lags);
      // this marker is what lets the next reconciliation ignore that stale read.
      expect(restored?.provider_commanded_at).not.toBeNull();

      const audit = await prisma.attendeeActionLog.findFirst({
        where: { event_id: WALLET_ACTION_EVENT, attendee_id: attendeeId, action_type: "wallet_pass_restored" },
      });
      expect(audit).not.toBeNull();
      expect(audit!.metadata).toMatchObject({ previous_status: "voided" });
    });

    it("returns 502 with the provider's error code when the provider call fails, without changing local status", async () => {
      const attendeeId = "att-wallet-action-restore-fail";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });
      await prisma.walletPass.update({
        where: { attendee_id: attendeeId },
        data: { status: "voided", voided_at: new Date() },
      });
      restoreSpy.mockRejectedValueOnce(new WalletProviderError("wallet_provider_unauthorized", "bad key"));

      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/restore`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );

        expect(res.status).toBe(502);
        expect(await res.json()).toEqual({ error: "wallet_provider_unauthorized" });
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.status).toBe("voided");
        expect(
          await prisma.attendeeActionLog.count({
            where: { attendee_id: attendeeId, action_type: "wallet_pass_restored" },
          }),
        ).toBe(0);
      } finally {
        // Unlike the rest of this describe block (which leaves rows for afterAll to sweep up),
        // this test's fixture must not linger past this point - the "wallet_status on GET list"
        // block below fetches the default (unfiltered, 25-per-page) attendee list and expects its
        // own single seeded attendee to still be on page 1.
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });
  });

  describe("restore once the event is over", () => {
    async function endEvent(run: () => Promise<void>) {
      await prisma.event.update({ where: { id: WALLET_ACTION_EVENT }, data: { date: new Date("2020-01-01") } });
      try {
        await run();
      } finally {
        await prisma.event.update({ where: { id: WALLET_ACTION_EVENT }, data: { date: new Date("2099-09-01") } });
      }
    }

    it("answers 409 wallet_restore_closed and never reaches the provider", async () => {
      const attendeeId = "att-wallet-action-restore-ended";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true, passStatus: "voided" });
      try {
        await endEvent(async () => {
          const res = await app.request(
            `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/restore`,
            { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
          );
          expect(res.status).toBe(409);
          expect(await res.json()).toEqual({ error: "wallet_restore_closed" });
          expect(restoreSpy).not.toHaveBeenCalled();
          const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
          expect(row?.status).toBe("voided");
        });
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("the attendee revoke/restore cascade leaves a voided pass voided too", async () => {
      const attendeeId = "att-wallet-action-restore-ended-cascade";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true, passStatus: "voided" });
      await prisma.attendee.update({ where: { id: attendeeId }, data: { status: "revoked" } });
      const before = await prisma.attendee.findUniqueOrThrow({ where: { id: attendeeId } });
      try {
        await endEvent(async () => {
          const res = await app.request(`/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}`, {
            method: "PATCH",
            headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
            body: JSON.stringify({ status: "registered", expected_updated_at: before.updated_at.toISOString() }),
          });
          expect(res.status).toBe(200);
          expect(restoreSpy).not.toHaveBeenCalled();
          const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
          expect(row?.status).toBe("voided");
        });
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });
  });

  describe("restore once the pass's own canonical expiry has passed (plan v4.2 step 6)", () => {
    it("answers 409 wallet_restore_expired and never reaches the provider, even though the event itself is still upcoming", async () => {
      const attendeeId = "att-wallet-action-restore-expired";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true, passStatus: "voided" });
      await prisma.walletPass.update({
        where: { attendee_id: attendeeId },
        data: { expires_at: new Date("2020-01-01") },
      });
      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/restore`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );
        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({ error: "wallet_restore_expired" });
        expect(restoreSpy).not.toHaveBeenCalled();
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.status).toBe("voided");
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("the attendee revoke/restore cascade leaves an expired pass voided too", async () => {
      const attendeeId = "att-wallet-action-restore-expired-cascade";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true, passStatus: "voided" });
      await prisma.walletPass.update({
        where: { attendee_id: attendeeId },
        data: { expires_at: new Date("2020-01-01") },
      });
      await prisma.attendee.update({ where: { id: attendeeId }, data: { status: "revoked" } });
      const before = await prisma.attendee.findUniqueOrThrow({ where: { id: attendeeId } });
      try {
        const res = await app.request(`/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}`, {
          method: "PATCH",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ status: "registered", expected_updated_at: before.updated_at.toISOString() }),
        });
        expect(res.status).toBe(200);
        expect(restoreSpy).not.toHaveBeenCalled();
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.status).toBe("voided");
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });
  });

  describe("reissue", () => {
    it("rebuilds the pass from current attendee data, reusing the attendee's own token as the barcode", async () => {
      const attendeeId = "att-wallet-action-reissue";
      const token = generateToken();
      await prisma.attendee.create({
        data: {
          id: attendeeId,
          event_id: WALLET_ACTION_EVENT,
          email: `${attendeeId}@example.com`,
          name: "Wallet Reissue",
          token_hash: hashToken(token),
          token_enc: encryptToString(token),
        },
      });
      await prisma.walletPass.create({
        data: { attendee_id: attendeeId, provider: "passcreator", provider_pass_id: `pc-${attendeeId}`, status: "active" },
      });
      updateSpy.mockResolvedValueOnce({
        providerPassId: `pc-${attendeeId}`,
        downloadUrl: "https://pc.test/p/new",
        appleUrl: "https://pc.test/apple/new",
        androidUrl: "https://pc.test/android/new",
      });

      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/reissue`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );

        expect(res.status).toBe(200);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(updateSpy.mock.calls[0]?.[0]).toBe(`pc-${attendeeId}`);
        expect(updateSpy.mock.calls[0]?.[1]).toMatchObject({ barcodeValue: token, attendeeName: "Wallet Reissue" });
        const body = (await res.json()) as { status: string; apple_url: string | null; android_url: string | null };
        expect(body.status).toBe("active");
        expect(body.apple_url).toBe("https://pc.test/apple/new");
        expect(body.android_url).toBe("https://pc.test/android/new");

        const audit = await prisma.attendeeActionLog.findFirst({
          where: { event_id: WALLET_ACTION_EVENT, attendee_id: attendeeId, action_type: "wallet_pass_reissued" },
        });
        expect(audit).not.toBeNull();
      } finally {
        // Same reasoning as the restore-failure test above: keep this describe's total
        // WALLET_ACTION_EVENT attendee count from drifting past what the later
        // "wallet_status on GET list" block's unfiltered (25-per-page) list call expects.
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    // Regression (CodeRabbit review, plan v4.2 step 6): this route duplicates
    // reissueOneWalletPass's own provider push (updatePass with the same buildWalletPassInput
    // computed expirationDate) but had drifted from also keeping the local expires_at column in
    // sync with what was actually sent - the provider got a real expirationDate while Admitto's
    // own record silently stayed null (or vice versa once the mode is later disabled).
    it("keeps expires_at in sync with the expirationDate just pushed to the provider (plan v4.2 step 6)", async () => {
      const attendeeId = "att-wallet-action-reissue-expiration";
      const token = generateToken();
      await prisma.attendee.create({
        data: {
          id: attendeeId,
          event_id: WALLET_ACTION_EVENT,
          email: `${attendeeId}@example.com`,
          name: "Wallet Reissue Expiration",
          token_hash: hashToken(token),
          token_enc: encryptToString(token),
        },
      });
      await prisma.walletPass.create({
        data: { attendee_id: attendeeId, provider: "passcreator", provider_pass_id: `pc-${attendeeId}`, status: "active" },
      });
      await prisma.event.update({ where: { id: WALLET_ACTION_EVENT }, data: { wallet_expiration_mode: "event_end" } });
      updateSpy.mockResolvedValueOnce({
        providerPassId: `pc-${attendeeId}`,
        downloadUrl: "https://pc.test/p/new",
        appleUrl: "https://pc.test/apple/new",
        androidUrl: "https://pc.test/android/new",
      });

      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/reissue`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );

        expect(res.status).toBe(200);
        // No end time on WALLET_ACTION_EVENT - rolls over to next-day midnight, UTC (schema default).
        expect(updateSpy.mock.calls[0]?.[1]).toMatchObject({ expirationDate: "2099-09-02 00:00" });
        const saved = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(saved?.expires_at).toEqual(new Date("2099-09-02T00:00:00.000Z"));
      } finally {
        await prisma.event.update({ where: { id: WALLET_ACTION_EVENT }, data: { wallet_expiration_mode: "none" } });
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("keeps an already-voided pass voided - updatePass never restores the provider's voided flag", async () => {
      const attendeeId = "att-wallet-action-reissue-voided";
      const token = generateToken();
      await prisma.attendee.create({
        data: {
          id: attendeeId,
          event_id: WALLET_ACTION_EVENT,
          email: `${attendeeId}@example.com`,
          name: "Wallet Reissue Voided",
          token_hash: hashToken(token),
          token_enc: encryptToString(token),
        },
      });
      await prisma.walletPass.create({
        data: {
          attendee_id: attendeeId,
          provider: "passcreator",
          provider_pass_id: `pc-${attendeeId}`,
          status: "voided",
          voided_at: new Date(),
        },
      });
      updateSpy.mockResolvedValueOnce({
        providerPassId: `pc-${attendeeId}`,
        downloadUrl: "https://pc.test/p/new",
        appleUrl: "https://pc.test/apple/new",
        androidUrl: "https://pc.test/android/new",
      });

      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/reissue`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );

        expect(res.status).toBe(200);
        const body = (await res.json()) as { status: string };
        expect(body.status).toBe("voided");
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.status).toBe("voided");
        expect(row?.voided_at).not.toBeNull();
        expect(row?.apple_url).toBe("https://pc.test/apple/new");
      } finally {
        // Same reasoning as the restore-failure test above: keep this describe's total
        // WALLET_ACTION_EVENT attendee count from drifting past what the later
        // "wallet_status on GET list" block's unfiltered (25-per-page) list call expects.
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("returns 409 when the attendee has never been issued a ticket", async () => {
      const attendeeId = "att-wallet-action-reissue-unissued";
      await prisma.attendee.create({
        data: {
          id: attendeeId,
          event_id: WALLET_ACTION_EVENT,
          email: `${attendeeId}@example.com`,
          name: "Wallet Unissued",
        },
      });
      await prisma.walletPass.create({
        data: { attendee_id: attendeeId, provider: "passcreator", provider_pass_id: `pc-${attendeeId}`, status: "active" },
      });

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/reissue`,
        { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
      );

      expect(res.status).toBe(409);
    });

    it("returns 409 (not a bare 500) when token_enc can't be decrypted and there's no other identifier", async () => {
      const attendeeId = "att-wallet-action-reissue-corrupt-token";
      await prisma.attendee.create({
        data: {
          id: attendeeId,
          event_id: WALLET_ACTION_EVENT,
          email: `${attendeeId}@example.com`,
          name: "Wallet Corrupt Token",
          token_hash: hashToken(generateToken()),
          token_enc: "not-valid-encrypted-payload",
        },
      });
      await prisma.walletPass.create({
        data: { attendee_id: attendeeId, provider: "passcreator", provider_pass_id: `pc-${attendeeId}`, status: "active" },
      });

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/reissue`,
        { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
      );

      expect(res.status).toBe(409);
      expect(updateSpy).not.toHaveBeenCalled();
    });

    it("returns 502 and records the provider's error code as last_error_code when updatePass fails", async () => {
      const attendeeId = "att-wallet-action-reissue-fail";
      const token = generateToken();
      await prisma.attendee.create({
        data: {
          id: attendeeId,
          event_id: WALLET_ACTION_EVENT,
          email: `${attendeeId}@example.com`,
          name: "Wallet Reissue Fail",
          token_hash: hashToken(token),
          token_enc: encryptToString(token),
        },
      });
      await prisma.walletPass.create({
        data: { attendee_id: attendeeId, provider: "passcreator", provider_pass_id: `pc-${attendeeId}`, status: "active" },
      });
      updateSpy.mockRejectedValueOnce(new WalletProviderError("wallet_provider_unauthorized", "bad key"));

      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/reissue`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );

        expect(res.status).toBe(502);
        expect(await res.json()).toEqual({ error: "wallet_provider_unauthorized" });
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.status).toBe("active");
        expect(row?.last_error_code).toBe("wallet_provider_unauthorized");
        expect(
          await prisma.attendeeActionLog.count({
            where: { attendee_id: attendeeId, action_type: "wallet_pass_reissued" },
          }),
        ).toBe(0);
      } finally {
        // Same reasoning as the restore-failure test above: keep this describe's total
        // WALLET_ACTION_EVENT attendee count from drifting past what the later
        // "wallet_status on GET list" block's unfiltered (25-per-page) list call expects.
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });
  });

  describe("refresh-status", () => {
    // Every test here cleans up its own attendee/pass in a finally block (same reasoning as the
    // reissue-failure test above): this describe runs before delete/bulk-* below, and the later
    // "wallet_status on GET list" block relies on an unfiltered, default-page-size attendee list
    // still finding its own fixture on page 1 - five more uncleaned rows here would risk pushing
    // it off.
    it("pulls the current registration status from the provider and writes it locally", async () => {
      const attendeeId = "att-wallet-action-refresh";
      try {
        await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, {
          withPass: true,
          userProvidedId: `admitto:${WALLET_ACTION_EVENT}:${attendeeId}`,
        });
        getPassSnapshotSpy.mockResolvedValueOnce(
          walletSnapshot({ appleActive: 1 }, { firstDownloadedAt: "2026-08-25 09:00" }),
        );

        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/refresh-status`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );

        expect(res.status).toBe(200);
        expect(getPassSnapshotSpy).toHaveBeenCalledWith(
          expect.objectContaining({ userProvidedId: `admitto:${WALLET_ACTION_EVENT}:${attendeeId}` }),
        );
        const body = (await res.json()) as { apple_active_registrations: number | null };
        expect(body.apple_active_registrations).toBe(1);
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.apple_active_registrations).toBe(1);
        expect(row?.first_downloaded_at).toBe("2026-08-25 09:00");
        expect(row?.registration_checked_at).not.toBeNull();
        // Must match syncOne's own success write (registration-sync.ts) - the periodic worker
        // selects its next batch by this field, not registration_checked_at, so a manual refresh
        // that left it untouched would look never-synced and get re-picked on the very next tick
        // (bot review).
        expect(row?.registration_sync_attempted_at).not.toBeNull();
        // Read-only at the provider - unlike void/restore/reissue/delete, no operator action log.
        expect(await prisma.attendeeActionLog.count({ where: { attendee_id: attendeeId } })).toBe(0);
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("retries once and recovers when the provider reports no match on the first attempt (search-index lag, bot review)", async () => {
      const attendeeId = "att-wallet-action-refresh-lag";
      try {
        await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, {
          withPass: true,
          userProvidedId: `admitto:${WALLET_ACTION_EVENT}:${attendeeId}`,
        });
        getPassSnapshotSpy
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(walletSnapshot({ appleActive: 1 }, { firstDownloadedAt: "2026-08-25 09:00" }));

        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/refresh-status`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );

        expect(res.status).toBe(200);
        expect(getPassSnapshotSpy).toHaveBeenCalledTimes(2);
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.apple_active_registrations).toBe(1);
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("leaves existing counts untouched and reports the check as failed when the provider still reports no match after the retry (bot review)", async () => {
      const attendeeId = "att-wallet-action-refresh-notfound";
      try {
        await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, {
          withPass: true,
          userProvidedId: `admitto:${WALLET_ACTION_EVENT}:${attendeeId}`,
        });
        await prisma.walletPass.update({
          where: { attendee_id: attendeeId },
          data: { apple_active_registrations: 3 },
        });
        getPassSnapshotSpy.mockResolvedValue(null);

        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/refresh-status`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );

        expect(res.status).toBe(502);
        expect(await res.json()).toEqual({ error: "wallet_status_check_inconclusive" });
        expect(getPassSnapshotSpy).toHaveBeenCalledTimes(2);
        // The transient miss must not silently wipe a previously-known, real registration count.
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.apple_active_registrations).toBe(3);
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("returns 409 without writing when the pass is deleted and re-added at the provider while the status check is in flight (bot review)", async () => {
      const attendeeId = "att-wallet-action-refresh-replaced";
      try {
        await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, {
          withPass: true,
          userProvidedId: `admitto:${WALLET_ACTION_EVENT}:${attendeeId}`,
        });
        getPassSnapshotSpy.mockImplementationOnce(async () => {
          // Simulates a concurrent delete+re-add landing between loadWalletActionContext's read
          // and this handler's own write - the row now belongs to a different provider pass.
          await prisma.walletPass.update({
            where: { attendee_id: attendeeId },
            data: { provider_pass_id: "pc-replaced-mid-flight", user_provided_id: "admitto:replaced" },
          });
          return walletSnapshot({ appleActive: 1 });
        });

        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/refresh-status`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );

        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({ error: "wallet_pass_changed" });
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        // The replacement row (provider_pass_id/user_provided_id from mid-flight) must be
        // untouched by the stale response for the old pass.
        expect(row?.provider_pass_id).toBe("pc-replaced-mid-flight");
        expect(row?.apple_active_registrations).toBeNull();
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("does not let an older 'voided' observation overwrite a newer one that landed while the provider call was in flight", async () => {
      const attendeeId = "att-wallet-action-refresh-out-of-order";
      try {
        await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, {
          withPass: true,
          userProvidedId: `admitto:${WALLET_ACTION_EVENT}:${attendeeId}`,
        });
        getPassSnapshotSpy.mockImplementationOnce(async () => {
          // A newer read of the same pass (say the worker's tick, or another Refresh) is stored
          // while this slower one is still in flight - lifecycle_observed_at is the one column a
          // snapshot write orders itself on.
          await prisma.walletPass.update({
            where: { attendee_id: attendeeId },
            data: { lifecycle_observed_at: new Date(), apple_active_registrations: 5 },
          });
          return walletSnapshot(
            { appleActive: 1 },
            {
              observedAt: new Date(Date.now() - 10_000),
              validity: { voided: true, expirationRaw: null, expiresAt: null },
            },
          );
        });

        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/refresh-status`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );

        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({ error: "wallet_pass_changed" });
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        // The stale "voided" must not stick: nothing polls a voided pass again to correct it.
        expect(row?.status).toBe("active");
        expect(row?.apple_active_registrations).toBe(5);
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("returns 409 without calling the provider when the pass has no user_provided_id to look up", async () => {
      const attendeeId = "att-wallet-action-refresh-no-upid";
      try {
        await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });

        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/refresh-status`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );

        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({ error: "wallet_pass_not_refreshable" });
        expect(getPassSnapshotSpy).not.toHaveBeenCalled();
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("returns 404 when the attendee has no wallet pass yet", async () => {
      const attendeeId = "att-wallet-action-refresh-none";
      try {
        await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT);

        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/refresh-status`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );

        expect(res.status).toBe(404);
        expect(getPassSnapshotSpy).not.toHaveBeenCalled();
      } finally {
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("returns the provider's error code and leaves existing counts untouched when the provider call fails", async () => {
      const attendeeId = "att-wallet-action-refresh-fail";
      try {
        await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, {
          withPass: true,
          userProvidedId: `admitto:${WALLET_ACTION_EVENT}:${attendeeId}`,
        });
        await prisma.walletPass.update({
          where: { attendee_id: attendeeId },
          data: { apple_active_registrations: 2 },
        });
        getPassSnapshotSpy.mockRejectedValueOnce(new WalletProviderError("wallet_provider_unauthorized", "bad key"));

        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/refresh-status`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );

        expect(res.status).toBe(502);
        expect(await res.json()).toEqual({ error: "wallet_provider_unauthorized" });
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.apple_active_registrations).toBe(2);
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it.each(["voided", "expired"])(
      "returns 409 wallet_pass_inactive for a %s pass without calling the provider: it is Admitto's own recorded state and is never read again",
      async (passStatus) => {
        const attendeeId = `att-wallet-action-refresh-${passStatus}`;
        try {
          await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, {
            withPass: true,
            passStatus,
            userProvidedId: `admitto:${WALLET_ACTION_EVENT}:${attendeeId}`,
          });

          const res = await app.request(
            `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/refresh-status`,
            { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
          );

          expect(res.status).toBe(409);
          expect(await res.json()).toEqual({ error: "wallet_pass_inactive" });
          expect(getPassSnapshotSpy).not.toHaveBeenCalled();
        } finally {
          await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
          await prisma.attendee.delete({ where: { id: attendeeId } });
        }
      },
    );

    it("records a void the provider now reports, freezing the counts of that same read", async () => {
      const attendeeId = "att-wallet-action-refresh-observed-void";
      try {
        await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, {
          withPass: true,
          userProvidedId: `admitto:${WALLET_ACTION_EVENT}:${attendeeId}`,
        });
        getPassSnapshotSpy.mockResolvedValueOnce(
          walletSnapshot({ appleActive: 1 }, { validity: { voided: true, expirationRaw: null, expiresAt: null } }),
        );

        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/refresh-status`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );

        expect(res.status).toBe(200);
        expect(((await res.json()) as { status: string }).status).toBe("voided");
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.status).toBe("voided");
        expect(row?.voided_at).not.toBeNull();
        expect(row?.apple_active_registrations).toBe(1);
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("does not undo a Restore made moments ago with a stale 'voided' read from the provider", async () => {
      const attendeeId = "att-wallet-action-refresh-stale-void";
      try {
        await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, {
          withPass: true,
          providerCommandedAt: new Date(Date.now() - 60_000),
          userProvidedId: `admitto:${WALLET_ACTION_EVENT}:${attendeeId}`,
        });
        getPassSnapshotSpy.mockResolvedValueOnce(
          walletSnapshot(
            { appleActive: 1 },
            { observedAt: new Date(), validity: { voided: true, expirationRaw: null, expiresAt: null } },
          ),
        );

        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/refresh-status`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );

        expect(res.status).toBe(200);
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.status).toBe("active");
        expect(row?.apple_active_registrations).toBe(1);
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("still works on an archived event with the wallet master switch off: a status read changes nothing at the provider", async () => {
      const attendeeId = "att-wallet-action-refresh-archived-off";
      try {
        await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, {
          withPass: true,
          userProvidedId: `admitto:${WALLET_ACTION_EVENT}:${attendeeId}`,
        });
        getPassSnapshotSpy.mockResolvedValueOnce(walletSnapshot({ appleActive: 1 }));
        await prisma.event.update({
          where: { id: WALLET_ACTION_EVENT },
          data: { archived_at: new Date(), wallet_enabled: false },
        });
        try {
          const res = await app.request(
            `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/refresh-status`,
            { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
          );
          expect(res.status).toBe(200);
          const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
          expect(row?.apple_active_registrations).toBe(1);
        } finally {
          await prisma.event.update({
            where: { id: WALLET_ACTION_EVENT },
            data: { archived_at: null, wallet_enabled: true },
          });
        }
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("Void also works on an archived event with the wallet master switch off (plan v4.2 PR 3 - archive/switch-off-exempt)", async () => {
      const attendeeId = "att-wallet-action-void-archived-still";
      try {
        await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, {
          withPass: true,
          userProvidedId: `admitto:${WALLET_ACTION_EVENT}:${attendeeId}`,
        });
        await prisma.event.update({
          where: { id: WALLET_ACTION_EVENT },
          data: { archived_at: new Date(), wallet_enabled: false },
        });
        try {
          const res = await app.request(
            `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/void`,
            { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
          );
          expect(res.status).toBe(200);
          const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
          expect(row?.status).toBe("voided");
        } finally {
          await prisma.event.update({
            where: { id: WALLET_ACTION_EVENT },
            data: { archived_at: null, wallet_enabled: true },
          });
        }
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("returns 400 when the eventId route param is missing", async () => {
      // The real route always has :eventId as a required segment, so this can't happen through
      // the full app - mount the handler on its own optional-param route to exercise
      // requireEventId's guard directly, same pattern as admin-communication.test.ts's
      // guardTestApp() for the sibling delivery-log routes.
      const miniApp = new Hono();
      miniApp.post("/refresh-status/:eventId?", (c) => handleRefreshAttendeeWalletStatus(c, prisma));

      const res = await miniApp.request("/refresh-status", { method: "POST" });

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "eventId required" });
      expect(getPassSnapshotSpy).not.toHaveBeenCalled();
    });
  });

  describe("delete", () => {
    it("deletes the pass at the provider and removes the local WalletPass row", async () => {
      const attendeeId = "att-wallet-action-delete";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/delete`,
        { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
      );

      expect(res.status).toBe(200);
      expect(deleteSpy).toHaveBeenCalledWith(`pc-${attendeeId}`);
      const body = (await res.json()) as { deleted: boolean };
      expect(body.deleted).toBe(true);
      const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
      expect(row).toBeNull();

      const audit = await prisma.attendeeActionLog.findFirst({
        where: { event_id: WALLET_ACTION_EVENT, attendee_id: attendeeId, action_type: "wallet_pass_deleted" },
      });
      expect(audit).not.toBeNull();
    });

    it("keeps the mark of a pass left behind in an account the event no longer uses: the row is replaced by one that holds only it", async () => {
      const attendeeId = "att-wallet-action-delete-marked";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });
      await prisma.walletPass.update({ where: { attendee_id: attendeeId }, data: { left_behind_pass_id: "pc-old-account" } });
      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/delete`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );

        expect(res.status).toBe(200);
        expect(deleteSpy).toHaveBeenCalledWith(`pc-${attendeeId}`);
        // Never added a pass as far as the attendee is concerned (no ids, no links), and the mark is all that is left.
        expect(await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } })).toMatchObject({
          status: "pending",
          provider_pass_id: null,
          user_provided_id: null,
          apple_url: null,
          provider_removed_at: null,
          left_behind_pass_id: "pc-old-account",
        });
      } finally {
        // The "wallet_status on GET list" block below expects its own attendees on page 1 of the 25-per-page list.
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("returns 404 and does not call the provider when the attendee has no wallet pass", async () => {
      const attendeeId = "att-wallet-action-delete-none";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT);

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/delete`,
        { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
      );

      expect(res.status).toBe(404);
      expect(deleteSpy).not.toHaveBeenCalled();
    });

    it("leaves the WalletPass row untouched when the provider call fails", async () => {
      const attendeeId = "att-wallet-action-delete-fail";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });
      deleteSpy.mockRejectedValueOnce(new Error("network down"));

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/delete`,
        { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
      );

      expect(res.status).toBeGreaterThanOrEqual(400);
      const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
      expect(row).not.toBeNull();
    });

    it("still works on an archived event with the wallet master switch off (archive/switch-off-exempt, plan v4.2 PR 3)", async () => {
      const attendeeId = "att-wallet-action-delete-archived";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });
      await prisma.event.update({
        where: { id: WALLET_ACTION_EVENT },
        data: { archived_at: new Date(), wallet_enabled: false },
      });
      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/delete`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );
        expect(res.status).toBe(200);
        expect(deleteSpy).toHaveBeenCalledWith(`pc-${attendeeId}`);
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row).toBeNull();
      } finally {
        await prisma.event.update({
          where: { id: WALLET_ACTION_EVENT },
          data: { archived_at: null, wallet_enabled: true },
        });
        // Delete already wiped the WalletPass row above; only the attendee itself is left to
        // clean up here - see the "remove" describe block's own comment on why this matters.
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });
  });

  describe("remove", () => {
    // Every test in this block deletes its own attendee (cascades its WalletPass row) before
    // returning - unlike most of this describe's siblings, which leave theirs for afterAll to
    // sweep up at the end. The "wallet_status on GET list" block further down relies on an
    // unfiltered, default-page-size (25) attendee list still finding its own two attendees on
    // page 1; this whole "remove"/"bulk-wallet-remove" block's several extra attendees would
    // otherwise push those off it (see that block's own comment).
    it("removes a voided pass at the provider, keeping the local row and its history", async () => {
      const attendeeId = "att-wallet-action-remove-voided";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true, passStatus: "voided" });
      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/remove`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );

        expect(res.status).toBe(200);
        expect(deleteSpy).toHaveBeenCalledWith(`pc-${attendeeId}`);
        const body = (await res.json()) as { status: string; provider_removed_at: string | null };
        expect(body.status).toBe("voided");
        expect(body.provider_removed_at).not.toBeNull();
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row).not.toBeNull();
        expect(row?.status).toBe("voided");
        expect(row?.provider_removed_at).not.toBeNull();

        const audit = await prisma.attendeeActionLog.findFirst({
          where: { event_id: WALLET_ACTION_EVENT, attendee_id: attendeeId, action_type: "wallet_pass_removed" },
        });
        expect(audit).not.toBeNull();
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("removes an expired pass too", async () => {
      const attendeeId = "att-wallet-action-remove-expired";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true, passStatus: "expired" });
      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/remove`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );

        expect(res.status).toBe(200);
        expect(deleteSpy).toHaveBeenCalledWith(`pc-${attendeeId}`);
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.status).toBe("expired");
        expect(row?.provider_removed_at).not.toBeNull();
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("returns 409 without touching the provider for an active pass", async () => {
      const attendeeId = "att-wallet-action-remove-active";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });
      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/remove`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );

        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({ error: "wallet_pass_not_removable" });
        expect(deleteSpy).not.toHaveBeenCalled();
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.provider_removed_at).toBeNull();
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("returns 404 and does not call the provider when the attendee has no wallet pass", async () => {
      const attendeeId = "att-wallet-action-remove-none";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT);
      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/remove`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );

        expect(res.status).toBe(404);
        expect(deleteSpy).not.toHaveBeenCalled();
      } finally {
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("rejects operator, and never reaches the provider", async () => {
      const attendeeId = "att-wallet-action-remove-op";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true, passStatus: "voided" });
      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/remove`,
          { method: "POST", headers: { Cookie: opCookie, ...sameOrigin } },
        );
        expect(res.status).toBe(403);
        const bulk = await app.request(`/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-remove`, {
          method: "POST",
          headers: { Cookie: opCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: [attendeeId] }),
        });
        expect(bulk.status).toBe(403);
        expect(deleteSpy).not.toHaveBeenCalled();
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.provider_removed_at).toBeNull();
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("cannot reach an attendee of another event through this event's URL, single or bulk", async () => {
      const attendeeId = "att-wallet-action-remove-cross-event";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT_UNCONFIGURED, { withPass: true, passStatus: "voided" });
      try {
        const single = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/remove`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );
        expect(single.status).toBe(403);
        const bulk = await app.request(`/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-remove`, {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: [attendeeId] }),
        });
        expect(bulk.status).toBe(200);
        expect(await bulk.json()).toEqual({ removed: 0, skipped: 1, errored: 0 });
        expect(deleteSpy).not.toHaveBeenCalled();
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.provider_removed_at).toBeNull();
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("is idempotent: a second call still returns 200 without calling the provider again", async () => {
      const attendeeId = "att-wallet-action-remove-twice";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true, passStatus: "voided" });
      try {
        const first = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/remove`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );
        expect(first.status).toBe(200);
        expect(deleteSpy).toHaveBeenCalledTimes(1);

        const second = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/remove`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );
        expect(second.status).toBe(200);
        expect(deleteSpy).toHaveBeenCalledTimes(1);
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("still works on an archived event with the wallet master switch off (archive/switch-off-exempt, plan v4.2 PR 3)", async () => {
      const attendeeId = "att-wallet-action-remove-archived";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true, passStatus: "voided" });
      await prisma.event.update({
        where: { id: WALLET_ACTION_EVENT },
        data: { archived_at: new Date(), wallet_enabled: false },
      });
      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}/wallet/remove`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );
        expect(res.status).toBe(200);
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.provider_removed_at).not.toBeNull();
      } finally {
        await prisma.event.update({
          where: { id: WALLET_ACTION_EVENT },
          data: { archived_at: null, wallet_enabled: true },
        });
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });
  });

  describe("bulk-wallet-void", () => {
    it("voids every active wallet pass in the selection and skips the rest", async () => {
      const activeId = "att-bulk-wallet-void-active";
      const alreadyVoidedId = "att-bulk-wallet-void-already";
      const noPassId = "att-bulk-wallet-void-none";
      await seedActionAttendee(activeId, WALLET_ACTION_EVENT, { withPass: true });
      await seedActionAttendee(alreadyVoidedId, WALLET_ACTION_EVENT, { withPass: true });
      await prisma.walletPass.update({
        where: { attendee_id: alreadyVoidedId },
        data: { status: "voided", voided_at: new Date() },
      });
      await seedActionAttendee(noPassId, WALLET_ACTION_EVENT);

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-void`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: [activeId, alreadyVoidedId, noPassId] }),
        },
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as { voided: number; skipped: number; errored: number };
      expect(body).toEqual({ voided: 1, skipped: 2, errored: 0 });
      expect(voidSpy).toHaveBeenCalledTimes(1);
      expect(voidSpy).toHaveBeenCalledWith(`pc-${activeId}`);
      const activeRow = await prisma.walletPass.findUnique({ where: { attendee_id: activeId } });
      expect(activeRow?.status).toBe("voided");
      expect(activeRow?.provider_commanded_at).not.toBeNull();
    });

    it("returns 409 without calling the provider when the event's wallet isn't configured", async () => {
      const attendeeId = "att-bulk-wallet-void-unconfigured";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT_UNCONFIGURED, { withPass: true });

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT_UNCONFIGURED}/attendees/bulk-wallet-void`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: [attendeeId] }),
        },
      );

      expect(res.status).toBe(409);
      expect(voidSpy).not.toHaveBeenCalled();
    });

    it("counts a per-attendee provider failure as errored without failing the whole batch", async () => {
      const okId = "att-bulk-wallet-void-ok";
      const failId = "att-bulk-wallet-void-fail";
      await seedActionAttendee(okId, WALLET_ACTION_EVENT, { withPass: true });
      await seedActionAttendee(failId, WALLET_ACTION_EVENT, { withPass: true });
      voidSpy.mockImplementation(async (providerPassId: string) => {
        if (providerPassId === `pc-${failId}`) throw new Error("network down");
      });

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-void`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: [okId, failId] }),
        },
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as { voided: number; skipped: number; errored: number };
      expect(body).toEqual({ voided: 1, skipped: 0, errored: 1 });
    });

    it("still works on an archived event - Void is archive-exempt (plan v4.2 PR 3)", async () => {
      const attendeeId = "att-bulk-wallet-void-archived";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });
      await prisma.event.update({ where: { id: WALLET_ACTION_EVENT }, data: { archived_at: new Date() } });
      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-void`,
          {
            method: "POST",
            headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
            body: JSON.stringify({ attendeeIds: [attendeeId] }),
          },
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as { voided: number; skipped: number; errored: number };
        expect(body).toEqual({ voided: 1, skipped: 0, errored: 0 });
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.status).toBe("voided");
      } finally {
        await prisma.event.update({ where: { id: WALLET_ACTION_EVENT }, data: { archived_at: null } });
      }
    });

    it("returns 400 without touching the provider when the request body isn't valid JSON", async () => {
      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-void`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: "not json",
        },
      );

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid json" });
      expect(voidSpy).not.toHaveBeenCalled();
    });

    it("returns 500 and records a failure when loading the selection's wallet passes throws", async () => {
      const attendeeId = "att-bulk-wallet-void-server-error";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });
      resetSystemLogBufferForTest();
      const spy = vi.spyOn(prisma.walletPass, "findMany").mockRejectedValueOnce(new Error("db down"));
      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-void`,
          {
            method: "POST",
            headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
            body: JSON.stringify({ attendeeIds: [attendeeId] }),
          },
        );

        expect(res.status).toBe(500);
        expect(await res.json()).toEqual({ error: "server error" });
        expect(voidSpy).not.toHaveBeenCalled();
        const [entry] = querySystemLogs({ source: "admin", search: "bulk_attendee_action_failed" });
        expect(entry).toMatchObject({
          fields: { eventId: WALLET_ACTION_EVENT, attendeeCount: 1, action: "wallet_void" },
        });
      } finally {
        spy.mockRestore();
        // Same reasoning as the restore/reissue-failure tests above: keep this describe's total
        // WALLET_ACTION_EVENT attendee count from drifting past what the later
        // "wallet_status on GET list" block's unfiltered (25-per-page) list call expects.
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });
  });

  describe("bulk-wallet-reissue", () => {
    it("rebuilds each selected attendee's pass and skips one with no resolvable ticket", async () => {
      const issuedId = "att-bulk-wallet-reissue-issued";
      const unissuedId = "att-bulk-wallet-reissue-unissued";
      const token = generateToken();
      await prisma.attendee.create({
        data: {
          id: issuedId,
          event_id: WALLET_ACTION_EVENT,
          email: `${issuedId}@example.com`,
          name: "Bulk Reissue Issued",
          token_hash: hashToken(token),
          token_enc: encryptToString(token),
        },
      });
      await prisma.walletPass.create({
        data: { attendee_id: issuedId, provider: "passcreator", provider_pass_id: `pc-${issuedId}`, status: "active" },
      });
      await seedActionAttendee(unissuedId, WALLET_ACTION_EVENT, { withPass: true });
      updateSpy.mockResolvedValueOnce({
        providerPassId: `pc-${issuedId}`,
        downloadUrl: "https://pc.test/p/bulk",
        appleUrl: "https://pc.test/apple/bulk",
        androidUrl: "https://pc.test/android/bulk",
      });

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-reissue`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: [issuedId, unissuedId] }),
        },
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as { reissued: number; skipped: number; errored: number };
      expect(body).toEqual({ reissued: 1, skipped: 1, errored: 0 });
      expect(updateSpy).toHaveBeenCalledTimes(1);
      expect(updateSpy.mock.calls[0]?.[0]).toBe(`pc-${issuedId}`);
      const row = await prisma.walletPass.findUnique({ where: { attendee_id: issuedId } });
      expect(row?.apple_url).toBe("https://pc.test/apple/bulk");
    });

    it("keeps an already-voided pass voided - updatePass never restores the provider's voided flag", async () => {
      const attendeeId = "att-bulk-wallet-reissue-voided";
      const token = generateToken();
      await prisma.attendee.create({
        data: {
          id: attendeeId,
          event_id: WALLET_ACTION_EVENT,
          email: `${attendeeId}@example.com`,
          name: "Bulk Reissue Voided",
          token_hash: hashToken(token),
          token_enc: encryptToString(token),
        },
      });
      await prisma.walletPass.create({
        data: {
          attendee_id: attendeeId,
          provider: "passcreator",
          provider_pass_id: `pc-${attendeeId}`,
          status: "voided",
          voided_at: new Date(),
        },
      });
      updateSpy.mockResolvedValueOnce({
        providerPassId: `pc-${attendeeId}`,
        downloadUrl: "https://pc.test/p/bulk-voided",
        appleUrl: "https://pc.test/apple/bulk-voided",
        androidUrl: "https://pc.test/android/bulk-voided",
      });

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-reissue`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: [attendeeId] }),
        },
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as { reissued: number; skipped: number; errored: number };
      expect(body).toEqual({ reissued: 1, skipped: 0, errored: 0 });
      const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
      expect(row?.status).toBe("voided");
      expect(row?.voided_at).not.toBeNull();
      expect(row?.apple_url).toBe("https://pc.test/apple/bulk-voided");
    });
  });

  describe("bulk-wallet-refresh-status", () => {
    // Each test below cleans up its own attendee/pass in a finally block, same reasoning as the
    // single-attendee "refresh-status" describe above: this block runs before the later
    // "wallet_status on GET list" block, which relies on an unfiltered, default-page-size
    // attendee list still finding its own fixture on page 1.
    it("pulls the current status for each selected pass with a known device-registration id, skipping the rest", async () => {
      const knownId = "att-bulk-wallet-refresh-known";
      const noUpidId = "att-bulk-wallet-refresh-no-upid";
      try {
        await seedActionAttendee(knownId, WALLET_ACTION_EVENT, {
          withPass: true,
          userProvidedId: `admitto:${WALLET_ACTION_EVENT}:${knownId}`,
        });
        // Has a pass, but never registered a device - nothing this endpoint can look up.
        await seedActionAttendee(noUpidId, WALLET_ACTION_EVENT, { withPass: true });
        getPassSnapshotSpy.mockResolvedValueOnce(
          walletSnapshot({ appleActive: 2 }, { firstDownloadedAt: "2026-08-25 09:00" }),
        );

        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-refresh-status`,
          {
            method: "POST",
            headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
            body: JSON.stringify({ attendeeIds: [knownId, noUpidId] }),
          },
        );

        expect(res.status).toBe(200);
        const body = (await res.json()) as { refreshed: number; skipped: number; errored: number };
        expect(body).toEqual({ refreshed: 1, skipped: 1, errored: 0 });
        expect(getPassSnapshotSpy).toHaveBeenCalledTimes(1);
        expect(getPassSnapshotSpy).toHaveBeenCalledWith(
          expect.objectContaining({ userProvidedId: `admitto:${WALLET_ACTION_EVENT}:${knownId}` }),
        );
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: knownId } });
        expect(row?.apple_active_registrations).toBe(2);
        // Read-only at the provider - same convention as the single-attendee route, no action log.
        expect(await prisma.attendeeActionLog.count({ where: { attendee_id: knownId } })).toBe(0);
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: { in: [knownId, noUpidId] } } });
        await prisma.attendee.deleteMany({ where: { id: { in: [knownId, noUpidId] } } });
      }
    });

    it("counts a 'suppressed' outcome as refreshed, not skipped - the registration counts were still written, only the lifecycle transition was held back", async () => {
      const attendeeId = "att-bulk-wallet-refresh-suppressed";
      try {
        await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, {
          withPass: true,
          providerCommandedAt: new Date(Date.now() - 60_000),
          userProvidedId: `admitto:${WALLET_ACTION_EVENT}:${attendeeId}`,
        });
        getPassSnapshotSpy.mockResolvedValueOnce(
          walletSnapshot({ appleActive: 1 }, { validity: { voided: true, expirationRaw: null, expiresAt: null } }),
        );

        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-refresh-status`,
          {
            method: "POST",
            headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
            body: JSON.stringify({ attendeeIds: [attendeeId] }),
          },
        );

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ refreshed: 1, skipped: 0, errored: 0 });
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.status).toBe("active");
        expect(row?.apple_active_registrations).toBe(1);
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("counts a pass replaced mid-flight (a CAS conflict) as skipped, not errored", async () => {
      const attendeeId = "att-bulk-wallet-refresh-replaced";
      try {
        await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, {
          withPass: true,
          userProvidedId: `admitto:${WALLET_ACTION_EVENT}:${attendeeId}`,
        });
        getPassSnapshotSpy.mockImplementationOnce(async () => {
          // Simulates a concurrent delete+re-add landing between loadBulkWalletTargets's read and
          // refreshOneWalletPassStatus's own write - the row now belongs to a different pass.
          await prisma.walletPass.update({
            where: { attendee_id: attendeeId },
            data: { provider_pass_id: "pc-bulk-replaced-mid-flight", user_provided_id: "admitto:bulk-replaced" },
          });
          return walletSnapshot({ appleActive: 1 });
        });

        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-refresh-status`,
          {
            method: "POST",
            headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
            body: JSON.stringify({ attendeeIds: [attendeeId] }),
          },
        );

        expect(res.status).toBe(200);
        const body = (await res.json()) as { refreshed: number; skipped: number; errored: number };
        expect(body).toEqual({ refreshed: 0, skipped: 1, errored: 0 });
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        // The replacement row (provider_pass_id/user_provided_id from mid-flight) must be
        // untouched by the stale response for the old pass.
        expect(row?.provider_pass_id).toBe("pc-bulk-replaced-mid-flight");
        expect(row?.apple_active_registrations).toBeNull();
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("counts a still-inconclusive check (no match after the retry) as errored, not skipped", async () => {
      const attendeeId = "att-bulk-wallet-refresh-inconclusive";
      try {
        await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, {
          withPass: true,
          userProvidedId: `admitto:${WALLET_ACTION_EVENT}:${attendeeId}`,
        });
        getPassSnapshotSpy.mockResolvedValue(null);

        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-refresh-status`,
          {
            method: "POST",
            headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
            body: JSON.stringify({ attendeeIds: [attendeeId] }),
          },
        );

        expect(res.status).toBe(200);
        const body = (await res.json()) as { refreshed: number; skipped: number; errored: number };
        expect(body).toEqual({ refreshed: 0, skipped: 0, errored: 1 });
        expect(getPassSnapshotSpy).toHaveBeenCalledTimes(2);
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("still refreshes on an archived event: reading what the provider says changes nothing there, and is what an operator does after the event", async () => {
      const attendeeId = "att-bulk-wallet-refresh-archived";
      try {
        await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, {
          withPass: true,
          userProvidedId: `admitto:${WALLET_ACTION_EVENT}:${attendeeId}`,
        });
        getPassSnapshotSpy.mockResolvedValueOnce(walletSnapshot({ appleActive: 1 }));
        await prisma.event.update({ where: { id: WALLET_ACTION_EVENT }, data: { archived_at: new Date() } });
        try {
          const res = await app.request(
            `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-refresh-status`,
            {
              method: "POST",
              headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
              body: JSON.stringify({ attendeeIds: [attendeeId] }),
            },
          );
          expect(res.status).toBe(200);
          expect(await res.json()).toEqual({ refreshed: 1, skipped: 0, errored: 0 });
        } finally {
          await prisma.event.update({ where: { id: WALLET_ACTION_EVENT }, data: { archived_at: null } });
        }
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("still refreshes with the wallet master switch off, but never a voided or expired pass: those count as skipped without a provider call", async () => {
      const activeId = "att-bulk-wallet-refresh-off-active";
      const voidedId = "att-bulk-wallet-refresh-off-voided";
      const expiredId = "att-bulk-wallet-refresh-off-expired";
      try {
        for (const [id, passStatus] of [
          [activeId, "active"],
          [voidedId, "voided"],
          [expiredId, "expired"],
        ] as const) {
          await seedActionAttendee(id, WALLET_ACTION_EVENT, {
            withPass: true,
            passStatus,
            userProvidedId: `admitto:${WALLET_ACTION_EVENT}:${id}`,
          });
        }
        getPassSnapshotSpy.mockResolvedValueOnce(walletSnapshot({ appleActive: 1 }));
        await prisma.event.update({ where: { id: WALLET_ACTION_EVENT }, data: { wallet_enabled: false } });
        try {
          const res = await app.request(
            `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-refresh-status`,
            {
              method: "POST",
              headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
              body: JSON.stringify({ attendeeIds: [activeId, voidedId, expiredId] }),
            },
          );
          expect(res.status).toBe(200);
          expect(await res.json()).toEqual({ refreshed: 1, skipped: 2, errored: 0 });
          expect(getPassSnapshotSpy).toHaveBeenCalledTimes(1);
        } finally {
          await prisma.event.update({ where: { id: WALLET_ACTION_EVENT }, data: { wallet_enabled: true } });
        }
      } finally {
        const ids = [activeId, voidedId, expiredId];
        await prisma.walletPass.deleteMany({ where: { attendee_id: { in: ids } } });
        await prisma.attendee.deleteMany({ where: { id: { in: ids } } });
      }
    });
  });

  describe("POST /api/admin/events/:eventId/wallet-refresh-status (manual event-wide trigger)", () => {
    afterEach(async () => {
      await prisma.adminJob.deleteMany({ where: { type: "wallet_refresh_status", event_id: WALLET_ACTION_EVENT } });
    });

    function postManualRefreshStatus(eventId: string) {
      return app.request(`/api/admin/events/${eventId}/wallet-refresh-status`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: "{}",
      });
    }

    it("enqueues an event-wide wallet_refresh_status job and returns its id", async () => {
      const res = await postManualRefreshStatus(WALLET_ACTION_EVENT);

      expect(res.status).toBe(200);
      const body = (await res.json()) as { jobId: string };
      expect(body.jobId).toBeTruthy();

      const job = await prisma.adminJob.findUnique({ where: { id: body.jobId } });
      expect(job?.type).toBe("wallet_refresh_status");
      expect(job?.status).toBe("pending");
      expect(job?.result_json).toMatchObject({ request: { eventId: WALLET_ACTION_EVENT } });
    });

    it("reuses an already-pending event-wide job instead of creating a second one", async () => {
      const first = await postManualRefreshStatus(WALLET_ACTION_EVENT);
      const firstBody = (await first.json()) as { jobId: string };

      const second = await postManualRefreshStatus(WALLET_ACTION_EVENT);
      const secondBody = (await second.json()) as { jobId: string };

      expect(second.status).toBe(200);
      expect(secondBody.jobId).toBe(firstBody.jobId);
      const jobs = await prisma.adminJob.findMany({
        where: { event_id: WALLET_ACTION_EVENT, type: "wallet_refresh_status" },
      });
      expect(jobs).toHaveLength(1);
    });

    it("returns 409 without enqueuing when the event's wallet isn't configured", async () => {
      const res = await postManualRefreshStatus(WALLET_ACTION_EVENT_UNCONFIGURED);

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "wallet_not_configured" });
      const jobs = await prisma.adminJob.findMany({
        where: { event_id: WALLET_ACTION_EVENT_UNCONFIGURED, type: "wallet_refresh_status" },
      });
      expect(jobs).toHaveLength(0);
    });

    it("still enqueues on an archived event and with the wallet master switch off: a status read changes nothing at the provider", async () => {
      await prisma.event.update({
        where: { id: WALLET_ACTION_EVENT },
        data: { archived_at: new Date(), wallet_enabled: false },
      });
      try {
        const res = await postManualRefreshStatus(WALLET_ACTION_EVENT);
        expect(res.status).toBe(200);
        const body = (await res.json()) as { jobId: string };
        expect(body.jobId).toBeTruthy();
      } finally {
        await prisma.event.update({
          where: { id: WALLET_ACTION_EVENT },
          data: { archived_at: null, wallet_enabled: true },
        });
      }
    });

    it("returns 403 for an admin outside the event's organization", async () => {
      const res = await postManualRefreshStatus(EVENT_B);
      expect(res.status).toBe(403);
    });

    it("returns 400 when the eventId route param is missing", async () => {
      const miniApp = new Hono();
      miniApp.post("/wallet-refresh-status/:eventId?", (c) => handleTriggerEventWideWalletRefreshStatus(c, prisma));

      const res = await miniApp.request("/wallet-refresh-status", { method: "POST" });

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "eventId required" });
    });
  });

  describe("POST /api/admin/events/:eventId/wallet-void-active (event-wide trigger)", () => {
    afterEach(async () => {
      await prisma.adminJob.deleteMany({ where: { type: "wallet_void_active", event_id: WALLET_ACTION_EVENT } });
    });

    function postVoidActive(eventId: string, cookie = adminCookie) {
      return app.request(`/api/admin/events/${eventId}/wallet-void-active`, {
        method: "POST",
        headers: { Cookie: cookie, ...sameOrigin, "Content-Type": "application/json" },
        body: "{}",
      });
    }

    it("enqueues an event-wide wallet_void_active job, recording who asked for it", async () => {
      const res = await postVoidActive(WALLET_ACTION_EVENT);

      expect(res.status).toBe(200);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      const { jobId } = (await res.json()) as { jobId: string };
      const job = await prisma.adminJob.findUnique({ where: { id: jobId } });
      expect(job).toMatchObject({
        type: "wallet_void_active",
        status: "pending",
        event_id: WALLET_ACTION_EVENT,
        result_json: { request: { eventId: WALLET_ACTION_EVENT } },
      });
      expect(job?.actor_user_id).not.toBeNull();
    });

    it("reuses the pending job for the same event instead of queueing a second one", async () => {
      const first = (await (await postVoidActive(WALLET_ACTION_EVENT)).json()) as { jobId: string };
      const second = (await (await postVoidActive(WALLET_ACTION_EVENT)).json()) as { jobId: string };

      expect(second.jobId).toBe(first.jobId);
      expect(
        await prisma.adminJob.count({ where: { event_id: WALLET_ACTION_EVENT, type: "wallet_void_active" } }),
      ).toBe(1);
    });

    // The worker voids EVERY active pass of the event, so these two tests get an event of their own:
    // passes other tests in this file leave active under WALLET_ACTION_EVENT must not be swept up
    // (or have their state changed under them).
    const VOID_ALL_EVENT = "evt-void-all-e2e";

    async function withVoidAllEvent(run: () => Promise<void>) {
      await prisma.event.create({
        data: {
          id: VOID_ALL_EVENT,
          title: "Void All Event",
          slug: "void-all-event",
          date: new Date("2099-09-01"),
          organization_id: ORG_A,
          wallet_template_id: "tmpl-void-all",
          wallet_api_key_enc: encryptToString("void-all-api-key"),
        },
      });
      try {
        await run();
      } finally {
        await prisma.adminJob.deleteMany({ where: { event_id: VOID_ALL_EVENT } });
        await prisma.walletPass.deleteMany({ where: { attendee: { event_id: VOID_ALL_EVENT } } });
        await prisma.attendee.deleteMany({ where: { event_id: VOID_ALL_EVENT } });
        await prisma.event.delete({ where: { id: VOID_ALL_EVENT } });
      }
    }

    it("end to end: the worker voids every still-active pass of the event, leaves the others alone, and logs each one", () =>
      withVoidAllEvent(async () => {
        const active = ["att-void-all-1", "att-void-all-2"];
        const voidedId = "att-void-all-already";
        const removedId = "att-void-all-removed";
        const ids = [...active, voidedId, removedId];
        for (const id of active) await seedActionAttendee(id, VOID_ALL_EVENT, { withPass: true });
        await seedActionAttendee(voidedId, VOID_ALL_EVENT, { withPass: true, passStatus: "voided" });
        await seedActionAttendee(removedId, VOID_ALL_EVENT, { withPass: true, passStatus: "voided" });
        await prisma.walletPass.update({
          where: { attendee_id: removedId },
          data: { provider_removed_at: new Date("2026-09-20T10:00:00Z") },
        });
        const { jobId } = (await (await postVoidActive(VOID_ALL_EVENT)).json()) as { jobId: string };

        const drained = await drainWalletCleanupJobs(prisma, { limit: 1 });

        expect(drained).toMatchObject({ claimed: 1, succeeded: 1, failed: 0 });
        expect((voidSpy.mock.calls as string[][]).map((call) => call[0]).sort()).toEqual(
          active.map((id) => `pc-${id}`),
        );
        for (const id of active) {
          const row = await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: id } });
          expect(row.status).toBe("voided");
          expect(row.voided_at).not.toBeNull();
          expect(row.provider_commanded_at).not.toBeNull();
        }
        const removedRow = await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: removedId } });
        expect(removedRow.provider_removed_at).not.toBeNull();
        const logs = await prisma.attendeeActionLog.findMany({
          where: { attendee_id: { in: ids }, action_type: "wallet_pass_voided" },
        });
        expect(logs.map((log) => log.attendee_id).sort()).toEqual(active);
        expect(logs[0]?.metadata).toEqual({ bulk: true, event_wide: true });
        expect(logs[0]?.actor_user_id).not.toBeNull();
        const job = await prisma.adminJob.findUniqueOrThrow({ where: { id: jobId } });
        expect(job).toMatchObject({ status: "succeeded", progress_total: 2, progress_done: 2 });
        expect(job.result_json).toMatchObject({ done: 2, skipped: 0, errored: 0 });
      }));

    it("skips a pass that changed after the job's snapshot: voided and restored since (its command stamp moved), and expired since", () =>
      withVoidAllEvent(async () => {
        const restoredId = "att-void-all-restored";
        const expiredId = "att-void-all-expired";
        for (const id of [restoredId, expiredId]) await seedActionAttendee(id, VOID_ALL_EVENT, { withPass: true });
        const snapshot = (id: string) => ({
          attendeeId: id,
          providerPassId: `pc-${id}`,
          status: "active",
          providerRemovedAt: null,
          providerCommandedAt: null,
        });
        // Another operator voided and restored the first pass after the snapshot was taken, and the
        // periodic sync recorded the second as expired.
        await prisma.walletPass.update({
          where: { attendee_id: restoredId },
          data: { status: "active", provider_commanded_at: new Date() },
        });
        await prisma.walletPass.update({ where: { attendee_id: expiredId }, data: { status: "expired" } });
        const provider = { voidPass: vi.fn(async () => undefined) };

        const results = await Promise.all(
          [restoredId, expiredId].map((id) =>
            voidOneWalletPassAtProvider(prisma, VOID_ALL_EVENT, snapshot(id), provider as never, {}),
          ),
        );

        expect(results).toEqual(["skipped", "skipped"]);
        expect(provider.voidPass).not.toHaveBeenCalled();
        expect((await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: restoredId } })).status).toBe("active");
        expect((await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: expiredId } })).status).toBe("expired");
        expect(await prisma.attendeeActionLog.count({ where: { event_id: VOID_ALL_EVENT } })).toBe(0);
      }));

    it("a Restore that lands while the void is in flight wins: the pass stays active here and is restored at the provider again", () =>
      withVoidAllEvent(async () => {
        const id = "att-void-all-racing";
        await seedActionAttendee(id, VOID_ALL_EVENT, { withPass: true });
        const provider = {
          voidPass: vi.fn(async () => {
            // The pass is restored (its command stamp moves) while the void is being sent.
            await prisma.walletPass.update({ where: { attendee_id: id }, data: { provider_commanded_at: new Date(Date.now() - 5000) } });
          }),
          restorePass: vi.fn(async () => undefined),
        };

        const result = await voidOneWalletPassAtProvider(
          prisma,
          VOID_ALL_EVENT,
          { attendeeId: id, providerPassId: `pc-${id}`, status: "active", providerRemovedAt: null, providerCommandedAt: null },
          provider as never,
          {},
        );

        expect(result).toBe("skipped");
        expect(provider.restorePass).toHaveBeenCalledWith(`pc-${id}`);
        const row = await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: id } });
        expect(row.status).toBe("active");
        // The stamp was refreshed by the realignment, so a stale "voided" read is not taken for a void.
        expect(row.provider_commanded_at!.getTime()).toBeGreaterThan(Date.now() - 4000);
        expect(await prisma.attendeeActionLog.count({ where: { event_id: VOID_ALL_EVENT } })).toBe(0);
      }));

    it("a pass that expires while the void is in flight is left as expired, with no restore sent", () =>
      withVoidAllEvent(async () => {
        const id = "att-void-all-expiring";
        await seedActionAttendee(id, VOID_ALL_EVENT, { withPass: true });
        const provider = {
          voidPass: vi.fn(async () => {
            await prisma.walletPass.update({ where: { attendee_id: id }, data: { status: "expired" } });
          }),
          restorePass: vi.fn(async () => undefined),
        };

        const result = await voidOneWalletPassAtProvider(
          prisma,
          VOID_ALL_EVENT,
          { attendeeId: id, providerPassId: `pc-${id}`, status: "active", providerRemovedAt: null, providerCommandedAt: null },
          provider as never,
          {},
        );

        expect(result).toBe("skipped");
        expect(provider.restorePass).not.toHaveBeenCalled();
        expect((await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: id } })).status).toBe("expired");
      }));

    it("end to end: a provider failure on one pass leaves it active for a later run, and the rest are still voided", () =>
      withVoidAllEvent(async () => {
        const ids = ["att-void-all-fail", "att-void-all-ok"];
        for (const id of ids) await seedActionAttendee(id, VOID_ALL_EVENT, { withPass: true });
        voidSpy.mockImplementation(async (passId: string) => {
          if (passId === "pc-att-void-all-fail") throw new Error("provider down");
        });
        await postVoidActive(VOID_ALL_EVENT);

        const drained = await drainWalletCleanupJobs(prisma, { limit: 1 });

        expect(drained).toMatchObject({ claimed: 1, succeeded: 1, failed: 0 });
        expect((await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: "att-void-all-fail" } })).status).toBe(
          "active",
        );
        expect((await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: "att-void-all-ok" } })).status).toBe(
          "voided",
        );
        const job = await prisma.adminJob.findFirstOrThrow({ where: { event_id: VOID_ALL_EVENT, type: "wallet_void_active" } });
        expect(job.result_json).toMatchObject({ done: 1, skipped: 0, errored: 1 });
      }));

    it("does not reuse a job that is already running (it took its list of passes when it started): 409 with that job's id", async () => {
      const running = await prisma.adminJob.create({
        data: {
          type: "wallet_void_active",
          status: "running",
          started_at: new Date(),
          organization_id: ORG_A,
          event_id: WALLET_ACTION_EVENT,
          result_json: { request: { eventId: WALLET_ACTION_EVENT } },
        },
      });

      const res = await postVoidActive(WALLET_ACTION_EVENT);

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "wallet_cleanup_already_running", jobId: running.id });
      expect(
        await prisma.adminJob.count({ where: { event_id: WALLET_ACTION_EVENT, type: "wallet_void_active" } }),
      ).toBe(1);
    });

    it("also answers 409 when the job that won the enqueue race is already running", async () => {
      const running = await prisma.adminJob.create({
        data: {
          type: "wallet_void_active",
          status: "running",
          started_at: new Date(),
          organization_id: ORG_A,
          event_id: WALLET_ACTION_EVENT,
          result_json: { request: { eventId: WALLET_ACTION_EVENT } },
        },
      });
      // The first lookup sees nothing (the race), the insert then hits the unique index, and the
      // winner lookup finds the running job.
      const findFirst = vi.spyOn(prisma.adminJob, "findFirst").mockResolvedValueOnce(null);
      try {
        const res = await postVoidActive(WALLET_ACTION_EVENT);

        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({ error: "wallet_cleanup_already_running", jobId: running.id });
      } finally {
        findFirst.mockRestore();
      }
    });

    it("surfaces an unexpected enqueue failure instead of swallowing it", async () => {
      const create = vi.spyOn(prisma.adminJob, "create").mockRejectedValueOnce(new Error("db down"));
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const res = await postVoidActive(WALLET_ACTION_EVENT);

        expect(res.status).toBe(500);
      } finally {
        create.mockRestore();
        errSpy.mockRestore();
      }
    });

    it("rethrows a unique-index conflict when the job that caused it is already gone", async () => {
      const findFirst = vi.spyOn(prisma.adminJob, "findFirst").mockResolvedValue(null);
      const create = vi.spyOn(prisma.adminJob, "create").mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "test" }),
      );
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const res = await postVoidActive(WALLET_ACTION_EVENT);

        expect(res.status).toBe(500);
      } finally {
        findFirst.mockRestore();
        create.mockRestore();
        errSpy.mockRestore();
      }
    });

    it("answers 404 when the event disappears between the access check and the lookup", async () => {
      // Both the access check and the handler read only `organization_id`: the first read passes
      // through, the second (the handler's own lookup) finds the event gone.
      const realFindUnique = prisma.event.findUnique.bind(prisma.event);
      let orgOnlyReads = 0;
      const findUnique = vi.spyOn(prisma.event, "findUnique").mockImplementation(((args: { select?: Record<string, boolean> }) => {
        const keys = Object.keys(args.select ?? {});
        const orgOnly = keys.length === 1 && keys[0] === "organization_id";
        return orgOnly && ++orgOnlyReads > 1 ? Promise.resolve(null) : realFindUnique(args as never);
      }) as never);
      try {
        const res = await postVoidActive(WALLET_ACTION_EVENT);

        expect(res.status).toBe(404);
        expect(await res.json()).toEqual({ error: "not_found" });
      } finally {
        findUnique.mockRestore();
      }
    });

    it("keeps one pending job when two requests race past the check (the partial unique index decides)", async () => {
      const [a, b] = await Promise.all([postVoidActive(WALLET_ACTION_EVENT), postVoidActive(WALLET_ACTION_EVENT)]);

      expect([a.status, b.status]).toEqual([200, 200]);
      expect(
        await prisma.adminJob.count({ where: { event_id: WALLET_ACTION_EVENT, type: "wallet_void_active" } }),
      ).toBe(1);
    });

    it("returns 409 without enqueuing when the event's wallet isn't configured", async () => {
      const res = await postVoidActive(WALLET_ACTION_EVENT_UNCONFIGURED);

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "wallet_not_configured" });
      expect(
        await prisma.adminJob.count({ where: { event_id: WALLET_ACTION_EVENT_UNCONFIGURED, type: "wallet_void_active" } }),
      ).toBe(0);
    });

    it("still enqueues on an archived event and with the wallet master switch off: winding passes down is what this is for", async () => {
      await prisma.event.update({
        where: { id: WALLET_ACTION_EVENT },
        data: { archived_at: new Date(), wallet_enabled: false },
      });
      try {
        const res = await postVoidActive(WALLET_ACTION_EVENT);
        expect(res.status).toBe(200);
      } finally {
        await prisma.event.update({
          where: { id: WALLET_ACTION_EVENT },
          data: { archived_at: null, wallet_enabled: true },
        });
      }
    });

    it("returns 403 for an admin outside the event's organization and for an operator", async () => {
      expect((await postVoidActive(EVENT_B)).status).toBe(403);
      expect((await postVoidActive(WALLET_ACTION_EVENT, opCookie)).status).toBe(403);
    });

    it("returns 400 when the eventId route param is missing", async () => {
      const miniApp = new Hono();
      miniApp.post("/wallet-void-active/:eventId?", (c) => handleTriggerEventWideWalletVoidActive(c, prisma));

      const res = await miniApp.request("/wallet-void-active", { method: "POST" });

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "eventId required" });
    });
  });

  describe("POST /api/admin/events/:eventId/wallet-remove-inactive (event-wide trigger)", () => {
    afterEach(async () => {
      await prisma.adminJob.deleteMany({ where: { type: "wallet_remove_inactive", event_id: WALLET_ACTION_EVENT } });
    });

    function postRemoveInactive(eventId: string) {
      return app.request(`/api/admin/events/${eventId}/wallet-remove-inactive`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: "{}",
      });
    }

    it("enqueues an event-wide wallet_remove_inactive job, recording who asked for it", async () => {
      const res = await postRemoveInactive(WALLET_ACTION_EVENT);

      expect(res.status).toBe(200);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      const { jobId } = (await res.json()) as { jobId: string };
      const job = await prisma.adminJob.findUnique({ where: { id: jobId } });
      expect(job).toMatchObject({
        type: "wallet_remove_inactive",
        status: "pending",
        event_id: WALLET_ACTION_EVENT,
        result_json: { request: { eventId: WALLET_ACTION_EVENT } },
      });
      expect(job?.actor_user_id).not.toBeNull();
    });

    it("reuses the pending job for the same event instead of queueing a second one", async () => {
      const first = (await (await postRemoveInactive(WALLET_ACTION_EVENT)).json()) as { jobId: string };
      const second = (await (await postRemoveInactive(WALLET_ACTION_EVENT)).json()) as { jobId: string };

      expect(second.jobId).toBe(first.jobId);
      expect(
        await prisma.adminJob.count({ where: { event_id: WALLET_ACTION_EVENT, type: "wallet_remove_inactive" } }),
      ).toBe(1);
    });

    it("does not reuse a job that is already running: 409 with that job's id", async () => {
      const running = await prisma.adminJob.create({
        data: {
          type: "wallet_remove_inactive",
          status: "running",
          started_at: new Date(),
          organization_id: ORG_A,
          event_id: WALLET_ACTION_EVENT,
          result_json: { request: { eventId: WALLET_ACTION_EVENT } },
        },
      });

      const res = await postRemoveInactive(WALLET_ACTION_EVENT);

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "wallet_cleanup_already_running", jobId: running.id });
    });

    // Own scoped event, same reasoning as VOID_ALL_EVENT above: the worker acts on every eligible
    // pass of the event, so it must not reach passes other tests in this file leave under
    // WALLET_ACTION_EVENT.
    const REMOVE_ALL_EVENT = "evt-remove-inactive-e2e";
    const GRACED = new Date(Date.now() - WALLET_REMOVE_INACTIVE_GRACE_MS - 60 * 60 * 1000); // 25h ago
    const WITHIN_GRACE = new Date(Date.now() - 60 * 60 * 1000); // 1h ago

    async function withRemoveAllEvent(run: () => Promise<void>) {
      await prisma.event.create({
        data: {
          id: REMOVE_ALL_EVENT,
          title: "Remove Inactive Event",
          slug: "remove-inactive-event",
          date: new Date("2099-09-01"),
          organization_id: ORG_A,
          wallet_template_id: "tmpl-remove-all",
          wallet_api_key_enc: encryptToString("remove-all-api-key"),
        },
      });
      try {
        await run();
      } finally {
        await prisma.adminJob.deleteMany({ where: { event_id: REMOVE_ALL_EVENT } });
        await prisma.walletPass.deleteMany({ where: { attendee: { event_id: REMOVE_ALL_EVENT } } });
        await prisma.attendee.deleteMany({ where: { event_id: REMOVE_ALL_EVENT } });
        await prisma.event.delete({ where: { id: REMOVE_ALL_EVENT } });
      }
    }

    it("end to end: the worker removes only voided passes past their grace period, leaving everything else alone", () =>
      withRemoveAllEvent(async () => {
        const graced = ["att-remove-all-1", "att-remove-all-2"];
        const withinGraceId = "att-remove-all-recent";
        const activeId = "att-remove-all-active";
        const expiredId = "att-remove-all-expired-not-graced";
        const alreadyRemovedId = "att-remove-all-already-removed";
        for (const id of [...graced, withinGraceId, activeId, expiredId, alreadyRemovedId]) {
          await seedActionAttendee(id, REMOVE_ALL_EVENT, { withPass: true });
        }
        for (const id of graced) {
          await prisma.walletPass.update({ where: { attendee_id: id }, data: { status: "voided", voided_at: GRACED } });
        }
        await prisma.walletPass.update({
          where: { attendee_id: withinGraceId },
          data: { status: "voided", voided_at: WITHIN_GRACE },
        });
        // Expired: not eligible for this job at all (no grace reference point yet), regardless of
        // how long ago it happened - only Remove from provider on that attendee reaches it.
        await prisma.walletPass.update({ where: { attendee_id: expiredId }, data: { status: "expired" } });
        await prisma.walletPass.update({
          where: { attendee_id: alreadyRemovedId },
          data: { status: "voided", voided_at: GRACED, provider_removed_at: new Date("2026-09-20T10:00:00Z") },
        });
        const { jobId } = (await (await postRemoveInactive(REMOVE_ALL_EVENT)).json()) as { jobId: string };

        const drained = await drainWalletCleanupJobs(prisma, { limit: 1 });

        expect(drained).toMatchObject({ claimed: 1, succeeded: 1, failed: 0 });
        expect((deleteSpy.mock.calls as string[][]).map((call) => call[0]).sort()).toEqual(
          graced.map((id) => `pc-${id}`),
        );
        for (const id of graced) {
          expect(
            (await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: id } })).provider_removed_at,
          ).not.toBeNull();
        }
        for (const id of [withinGraceId, activeId, expiredId]) {
          expect(
            (await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: id } })).provider_removed_at,
          ).toBeNull();
        }
        const logs = await prisma.attendeeActionLog.findMany({
          where: { attendee_id: { in: graced }, action_type: "wallet_pass_removed" },
        });
        expect(logs.map((log) => log.attendee_id).sort()).toEqual(graced);
        expect(logs[0]?.metadata).toEqual({ event_wide: true });
        expect(logs[0]?.actor_user_id).not.toBeNull();
        const job = await prisma.adminJob.findUniqueOrThrow({ where: { id: jobId } });
        expect(job).toMatchObject({ status: "succeeded", progress_total: 2, progress_done: 2 });
        expect(job.result_json).toMatchObject({ done: 2, skipped: 0, errored: 0 });
      }));

    it("skips a pass that was restored (back to active) since the job's snapshot, without calling the provider", () =>
      withRemoveAllEvent(async () => {
        const id = "att-remove-all-restored";
        await seedActionAttendee(id, REMOVE_ALL_EVENT, { withPass: true });
        await prisma.walletPass.update({ where: { attendee_id: id }, data: { status: "voided", voided_at: GRACED } });
        await postRemoveInactive(REMOVE_ALL_EVENT);
        // Restored after the job listed its targets but before the worker reached this pass.
        await prisma.walletPass.update({ where: { attendee_id: id }, data: { status: "active", voided_at: null } });

        const drained = await drainWalletCleanupJobs(prisma, { limit: 1 });

        expect(drained).toMatchObject({ claimed: 1, succeeded: 1 });
        expect(deleteSpy).not.toHaveBeenCalled();
        expect((await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: id } })).status).toBe("active");
      }));

    it("end to end: a provider failure on one pass leaves it un-removed for a later run, and the rest are still removed", () =>
      withRemoveAllEvent(async () => {
        const ids = ["att-remove-all-fail", "att-remove-all-ok"];
        for (const id of ids) {
          await seedActionAttendee(id, REMOVE_ALL_EVENT, { withPass: true });
          await prisma.walletPass.update({ where: { attendee_id: id }, data: { status: "voided", voided_at: GRACED } });
        }
        deleteSpy.mockImplementation(async (passId: string) => {
          if (passId === "pc-att-remove-all-fail") throw new Error("provider down");
        });
        await postRemoveInactive(REMOVE_ALL_EVENT);

        const drained = await drainWalletCleanupJobs(prisma, { limit: 1 });

        expect(drained).toMatchObject({ claimed: 1, succeeded: 1, failed: 0 });
        expect(
          (await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: "att-remove-all-fail" } }))
            .provider_removed_at,
        ).toBeNull();
        expect(
          (await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: "att-remove-all-ok" } }))
            .provider_removed_at,
        ).not.toBeNull();
        const job = await prisma.adminJob.findFirstOrThrow({
          where: { event_id: REMOVE_ALL_EVENT, type: "wallet_remove_inactive" },
        });
        expect(job.result_json).toMatchObject({ done: 1, skipped: 0, errored: 1 });
      }));

    it("returns 400 when the eventId route param is missing", async () => {
      const miniApp = new Hono();
      miniApp.post("/wallet-remove-inactive/:eventId?", (c) => handleTriggerEventWideWalletRemoveInactive(c, prisma));

      const res = await miniApp.request("/wallet-remove-inactive", { method: "POST" });

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "eventId required" });
    });
  });

  describe("bulk-wallet-delete", () => {
    it("deletes every wallet pass in the selection at the provider and locally, skipping the rest", async () => {
      const withPassId = "att-bulk-wallet-delete-with-pass";
      const noPassId = "att-bulk-wallet-delete-none";
      await seedActionAttendee(withPassId, WALLET_ACTION_EVENT, { withPass: true });
      await seedActionAttendee(noPassId, WALLET_ACTION_EVENT);

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-delete`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: [withPassId, noPassId] }),
        },
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as { deleted: number; skipped: number; errored: number };
      expect(body).toEqual({ deleted: 1, skipped: 1, errored: 0 });
      expect(deleteSpy).toHaveBeenCalledTimes(1);
      expect(deleteSpy).toHaveBeenCalledWith(`pc-${withPassId}`);
      const row = await prisma.walletPass.findUnique({ where: { attendee_id: withPassId } });
      expect(row).toBeNull();
    });

    it("keeps the mark of a pass left behind in an account the event no longer uses on the row that is left", async () => {
      const markedId = "att-bulk-wallet-delete-marked";
      const plainId = "att-bulk-wallet-delete-plain";
      await seedActionAttendee(markedId, WALLET_ACTION_EVENT, { withPass: true });
      await seedActionAttendee(plainId, WALLET_ACTION_EVENT, { withPass: true });
      await prisma.walletPass.update({ where: { attendee_id: markedId }, data: { left_behind_pass_id: "pc-old-account" } });
      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-delete`,
          {
            method: "POST",
            headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
            body: JSON.stringify({ attendeeIds: [markedId, plainId] }),
          },
        );

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ deleted: 2, skipped: 0, errored: 0 });
        expect(await prisma.walletPass.findUnique({ where: { attendee_id: markedId } })).toMatchObject({
          status: "pending",
          provider_pass_id: null,
          left_behind_pass_id: "pc-old-account",
        });
        expect(await prisma.walletPass.findUnique({ where: { attendee_id: plainId } })).toBeNull();
      } finally {
        // See the single delete test above: the later list block counts the attendees of this event.
        await prisma.walletPass.deleteMany({ where: { attendee_id: { in: [markedId, plainId] } } });
        await prisma.attendee.deleteMany({ where: { id: { in: [markedId, plainId] } } });
      }
    });

    it("returns 409 without calling the provider when the event's wallet isn't configured", async () => {
      const attendeeId = "att-bulk-wallet-delete-unconfigured";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT_UNCONFIGURED, { withPass: true });

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT_UNCONFIGURED}/attendees/bulk-wallet-delete`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: [attendeeId] }),
        },
      );

      expect(res.status).toBe(409);
      expect(deleteSpy).not.toHaveBeenCalled();
    });

    it("counts a per-attendee provider failure as errored without failing the whole batch", async () => {
      const okId = "att-bulk-wallet-delete-ok";
      const failId = "att-bulk-wallet-delete-fail";
      await seedActionAttendee(okId, WALLET_ACTION_EVENT, { withPass: true });
      await seedActionAttendee(failId, WALLET_ACTION_EVENT, { withPass: true });
      deleteSpy.mockImplementation(async (providerPassId: string) => {
        if (providerPassId === `pc-${failId}`) throw new Error("network down");
      });

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-delete`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: [okId, failId] }),
        },
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as { deleted: number; skipped: number; errored: number };
      expect(body).toEqual({ deleted: 1, skipped: 0, errored: 1 });
      const failRow = await prisma.walletPass.findUnique({ where: { attendee_id: failId } });
      expect(failRow).not.toBeNull();
    });

    it("still works on an archived event with the wallet master switch off (archive/switch-off-exempt, plan v4.2 PR 3)", async () => {
      const attendeeId = "att-bulk-wallet-delete-archived";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });
      await prisma.event.update({
        where: { id: WALLET_ACTION_EVENT },
        data: { archived_at: new Date(), wallet_enabled: false },
      });
      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-delete`,
          {
            method: "POST",
            headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
            body: JSON.stringify({ attendeeIds: [attendeeId] }),
          },
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as { deleted: number; skipped: number; errored: number };
        expect(body).toEqual({ deleted: 1, skipped: 0, errored: 0 });
      } finally {
        await prisma.event.update({
          where: { id: WALLET_ACTION_EVENT },
          data: { archived_at: null, wallet_enabled: true },
        });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });
  });

  describe("bulk-wallet-remove", () => {
    // Every test in this block deletes its own attendees before returning - see the "remove"
    // describe block's own comment on why.
    it("removes every voided/expired wallet pass in the selection at the provider, skipping the rest", async () => {
      const voidedId = "att-bulk-wallet-remove-voided";
      const activeId = "att-bulk-wallet-remove-active";
      const noPassId = "att-bulk-wallet-remove-none";
      await seedActionAttendee(voidedId, WALLET_ACTION_EVENT, { withPass: true, passStatus: "voided" });
      await seedActionAttendee(activeId, WALLET_ACTION_EVENT, { withPass: true });
      await seedActionAttendee(noPassId, WALLET_ACTION_EVENT);
      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-remove`,
          {
            method: "POST",
            headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
            body: JSON.stringify({ attendeeIds: [voidedId, activeId, noPassId] }),
          },
        );

        expect(res.status).toBe(200);
        const body = (await res.json()) as { removed: number; skipped: number; errored: number };
        expect(body).toEqual({ removed: 1, skipped: 2, errored: 0 });
        expect(deleteSpy).toHaveBeenCalledTimes(1);
        expect(deleteSpy).toHaveBeenCalledWith(`pc-${voidedId}`);
        const voidedRow = await prisma.walletPass.findUnique({ where: { attendee_id: voidedId } });
        expect(voidedRow?.provider_removed_at).not.toBeNull();
        const activeRow = await prisma.walletPass.findUnique({ where: { attendee_id: activeId } });
        expect(activeRow?.provider_removed_at).toBeNull();
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: { in: [voidedId, activeId, noPassId] } } });
        await prisma.attendee.deleteMany({ where: { id: { in: [voidedId, activeId, noPassId] } } });
      }
    });

    it("returns 409 without calling the provider when the event's wallet isn't configured", async () => {
      const attendeeId = "att-bulk-wallet-remove-unconfigured";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT_UNCONFIGURED, { withPass: true, passStatus: "voided" });
      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT_UNCONFIGURED}/attendees/bulk-wallet-remove`,
          {
            method: "POST",
            headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
            body: JSON.stringify({ attendeeIds: [attendeeId] }),
          },
        );

        expect(res.status).toBe(409);
        expect(deleteSpy).not.toHaveBeenCalled();
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("counts a per-attendee provider failure as errored without failing the whole batch", async () => {
      const okId = "att-bulk-wallet-remove-ok";
      const failId = "att-bulk-wallet-remove-fail";
      await seedActionAttendee(okId, WALLET_ACTION_EVENT, { withPass: true, passStatus: "voided" });
      await seedActionAttendee(failId, WALLET_ACTION_EVENT, { withPass: true, passStatus: "voided" });
      deleteSpy.mockImplementation(async (providerPassId: string) => {
        if (providerPassId === `pc-${failId}`) throw new Error("network down");
      });
      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-remove`,
          {
            method: "POST",
            headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
            body: JSON.stringify({ attendeeIds: [okId, failId] }),
          },
        );

        expect(res.status).toBe(200);
        const body = (await res.json()) as { removed: number; skipped: number; errored: number };
        expect(body).toEqual({ removed: 1, skipped: 0, errored: 1 });
        const failRow = await prisma.walletPass.findUnique({ where: { attendee_id: failId } });
        expect(failRow?.provider_removed_at).toBeNull();
      } finally {
        await prisma.walletPass.deleteMany({ where: { attendee_id: { in: [okId, failId] } } });
        await prisma.attendee.deleteMany({ where: { id: { in: [okId, failId] } } });
      }
    });

    it("still works on an archived event with the wallet master switch off (archive/switch-off-exempt, plan v4.2 PR 3)", async () => {
      const attendeeId = "att-bulk-wallet-remove-archived";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true, passStatus: "voided" });
      await prisma.event.update({
        where: { id: WALLET_ACTION_EVENT },
        data: { archived_at: new Date(), wallet_enabled: false },
      });
      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-remove`,
          {
            method: "POST",
            headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
            body: JSON.stringify({ attendeeIds: [attendeeId] }),
          },
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as { removed: number; skipped: number; errored: number };
        expect(body).toEqual({ removed: 1, skipped: 0, errored: 0 });
      } finally {
        await prisma.event.update({
          where: { id: WALLET_ACTION_EVENT },
          data: { archived_at: null, wallet_enabled: true },
        });
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });
  });

  describe("POST /api/admin/events/:eventId/wallet-push (manual event-wide trigger)", () => {
    afterEach(async () => {
      await prisma.adminJob.deleteMany({ where: { type: "wallet_push", event_id: WALLET_ACTION_EVENT } });
    });

    function postManualPush(eventId: string) {
      return app.request(`/api/admin/events/${eventId}/wallet-push`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: "{}",
      });
    }

    it("enqueues an event-wide wallet_push job with reason 'manual' and returns its id", async () => {
      const res = await postManualPush(WALLET_ACTION_EVENT);

      expect(res.status).toBe(200);
      const body = (await res.json()) as { jobId: string };
      expect(body.jobId).toBeTruthy();

      const job = await prisma.adminJob.findUnique({ where: { id: body.jobId } });
      expect(job?.type).toBe("wallet_push");
      expect(job?.status).toBe("pending");
      expect(job?.result_json).toMatchObject({
        request: { kind: "event_wide", eventId: WALLET_ACTION_EVENT, reason: "manual" },
      });
    });

    it("reuses an already-pending event-wide job instead of creating a second one", async () => {
      const first = await postManualPush(WALLET_ACTION_EVENT);
      const firstBody = (await first.json()) as { jobId: string };

      const second = await postManualPush(WALLET_ACTION_EVENT);
      const secondBody = (await second.json()) as { jobId: string };

      expect(second.status).toBe(200);
      expect(secondBody.jobId).toBe(firstBody.jobId);
      const jobs = await prisma.adminJob.findMany({ where: { event_id: WALLET_ACTION_EVENT, type: "wallet_push" } });
      expect(jobs).toHaveLength(1);
    });

    it("returns 409 without silently coalescing when an event-wide job is already running (bot review)", async () => {
      const running = await prisma.adminJob.create({
        data: {
          type: "wallet_push",
          status: "running",
          organization_id: ORG_A,
          event_id: WALLET_ACTION_EVENT,
          result_json: { request: { kind: "event_wide", eventId: WALLET_ACTION_EVENT, reason: "settings" } },
        },
      });

      const res = await postManualPush(WALLET_ACTION_EVENT);

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "wallet_push_already_running", jobId: running.id });
      const jobs = await prisma.adminJob.findMany({ where: { event_id: WALLET_ACTION_EVENT, type: "wallet_push" } });
      expect(jobs).toHaveLength(1);
      // A running job may have already read its target set (or even be mid-write of its own final
      // result_json) - the reason-upgrade below only ever applies to a still-pending job, never one
      // already running, so this one's original reason must survive untouched.
      const after = await prisma.adminJob.findUniqueOrThrow({ where: { id: running.id } });
      expect(after.result_json).toMatchObject({
        request: { kind: "event_wide", eventId: WALLET_ACTION_EVENT, reason: "settings" },
      });
    });

    it("upgrades a still-pending automatic job's reason to 'manual' instead of leaving the operator's click invisible in history (bot review)", async () => {
      const pending = await prisma.adminJob.create({
        data: {
          type: "wallet_push",
          status: "pending",
          organization_id: ORG_A,
          event_id: WALLET_ACTION_EVENT,
          result_json: { request: { kind: "event_wide", eventId: WALLET_ACTION_EVENT, reason: "settings" } },
        },
      });

      const res = await postManualPush(WALLET_ACTION_EVENT);

      expect(res.status).toBe(200);
      const body = (await res.json()) as { jobId: string };
      expect(body.jobId).toBe(pending.id);
      const jobs = await prisma.adminJob.findMany({ where: { event_id: WALLET_ACTION_EVENT, type: "wallet_push" } });
      expect(jobs).toHaveLength(1);
      const after = await prisma.adminJob.findUniqueOrThrow({ where: { id: pending.id } });
      expect(after.status).toBe("pending");
      expect(after.result_json).toMatchObject({
        request: { kind: "event_wide", eventId: WALLET_ACTION_EVENT, reason: "manual" },
      });
    });

    it("does not touch a pending job that's already reason 'manual' from an earlier manual click", async () => {
      const pending = await prisma.adminJob.create({
        data: {
          type: "wallet_push",
          status: "pending",
          organization_id: ORG_A,
          event_id: WALLET_ACTION_EVENT,
          result_json: { request: { kind: "event_wide", eventId: WALLET_ACTION_EVENT, reason: "manual" } },
        },
      });
      const updateSpy = vi.spyOn(prisma.adminJob, "updateMany");

      const res = await postManualPush(WALLET_ACTION_EVENT);

      expect(res.status).toBe(200);
      const body = (await res.json()) as { jobId: string };
      expect(body.jobId).toBe(pending.id);
      expect(updateSpy).not.toHaveBeenCalled();
      updateSpy.mockRestore();
    });

    it("returns 409 without enqueuing when the event's wallet isn't configured", async () => {
      const res = await postManualPush(WALLET_ACTION_EVENT_UNCONFIGURED);

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "wallet_not_configured" });
      const jobs = await prisma.adminJob.findMany({
        where: { event_id: WALLET_ACTION_EVENT_UNCONFIGURED, type: "wallet_push" },
      });
      expect(jobs).toHaveLength(0);
    });

    it("returns 403 when the event is archived", async () => {
      await prisma.event.update({ where: { id: WALLET_ACTION_EVENT }, data: { archived_at: new Date() } });
      try {
        const res = await postManualPush(WALLET_ACTION_EVENT);
        expect(res.status).toBe(403);
        const body = (await res.json()) as { code: string };
        expect(body.code).toBe("event_archived");
      } finally {
        await prisma.event.update({ where: { id: WALLET_ACTION_EVENT }, data: { archived_at: null } });
      }
    });

    it("returns 403 for an admin outside the event's organization", async () => {
      const res = await postManualPush(EVENT_B);
      expect(res.status).toBe(403);
    });

    it("returns 400 when the eventId route param is missing", async () => {
      const miniApp = new Hono();
      miniApp.post("/wallet-push/:eventId?", (c) => handleTriggerEventWideWalletPush(c, prisma));

      const res = await miniApp.request("/wallet-push", { method: "POST" });

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "eventId required" });
    });
  });

  describe("admin:wallet-action rate limit", () => {
    it("returns 429 after 10 single-attendee wallet actions per minute for the same event", async () => {
      // A nonexistent attendee id still runs the full middleware chain (403 forbidden from the
      // handler) before returning, so the rate limit is exercised without needing real passes.
      for (let i = 0; i < 10; i++) {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/att-wallet-action-rl-nonexistent/wallet/void`,
          { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
        );
        expect(res.status).toBe(403);
      }

      const limited = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/att-wallet-action-rl-nonexistent/wallet/void`,
        { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
      );
      expect(limited.status).toBe(429);
      const body = (await limited.json()) as { error: string };
      expect(body.error).toBe("too many requests");

      // Same event, same admin, but the on-demand refresh-status route - proves the budget is
      // shared with its void/restore/reissue/delete siblings rather than reset per route (own
      // re-audit: this route also calls the provider once per request, getPassSnapshot,
      // but was missing this rate limit entirely when first added in a later PR - fixed here).
      const refreshAlsoLimited = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/att-wallet-action-rl-nonexistent/wallet/refresh-status`,
        { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin } },
      );
      expect(refreshAlsoLimited.status).toBe(429);

      // The bulk sibling route has its own, separate (and much stricter) budget - a single-attendee
      // action hitting its limit must not also block a fresh bulk request for the same user+event.
      const bulkStillAllowed = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-void`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: ["att-wallet-action-rl-nonexistent"] }),
        },
      );
      expect(bulkStillAllowed.status).not.toBe(429);
    });
  });

  describe("admin:wallet-action-bulk rate limit", () => {
    it("returns 429 after 10 bulk wallet actions per 10 minutes for the same event (bot review follow-up on the shared PassCreator budget, PR4)", async () => {
      // Each bulk-wallet-* request can fan out to up to WALLET_BULK_SEND_LIMIT (100) PassCreator
      // calls - this route group gets its own, much stricter per-request budget than the
      // single-attendee wallet routes (see policies.ts comment for the PassCreator-rate-limit math).
      for (let i = 0; i < 10; i++) {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-void`,
          {
            method: "POST",
            headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
            body: JSON.stringify({ attendeeIds: ["att-wallet-action-rl-nonexistent"] }),
          },
        );
        expect(res.status).not.toBe(429);
      }

      const limited = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-void`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: ["att-wallet-action-rl-nonexistent"] }),
        },
      );
      expect(limited.status).toBe(429);
      const body = (await limited.json()) as { error: string };
      expect(body.error).toBe("too many requests");

      // Same event, same admin, but a different bulk-wallet-* route - proves the budget is shared
      // across all three bulk wallet routes rather than reset per route.
      const reissueAlsoLimited = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-reissue`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: ["att-wallet-action-rl-nonexistent"] }),
        },
      );
      expect(reissueAlsoLimited.status).toBe(429);
    });

    it("returns 429 for a bulk wallet action while another one for the same event is still in flight (concurrency guard, bot review round 2)", async () => {
      // At the raised 10/10min ceiling, N genuinely concurrent 100-attendee requests can queue
      // N x 100 calls onto the shared ~150ms-paced PassCreator stream - long enough for the last
      // one to outlive a proxy read timeout. acquireBulkWalletActionSlot/releaseBulkWalletActionSlot
      // (attendees-api-routes.ts) cap this process to 1 in-flight bulk-wallet request per
      // user+event regardless of the request-count budget above.
      const attendeeId = "att-bulk-concurrency-1";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });
      try {
        let releaseFirstCall: () => void = () => {};
        const firstCallGate = new Promise<void>((resolve) => {
          releaseFirstCall = resolve;
        });
        voidSpy.mockImplementationOnce(async () => {
          await firstCallGate;
        });

        const firstRequest = app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-void`,
          {
            method: "POST",
            headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
            body: JSON.stringify({ attendeeIds: [attendeeId] }),
          },
        );

        // Give the first request's handler a tick to actually start (and acquire its slot)
        // before the second one is sent, so the two genuinely race instead of both starting cold.
        await new Promise((resolve) => setTimeout(resolve, 20));

        const secondResponse = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-void`,
          {
            method: "POST",
            headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
            body: JSON.stringify({ attendeeIds: [attendeeId] }),
          },
        );
        expect(secondResponse.status).toBe(429);
        const secondBody = (await secondResponse.json()) as { error: string };
        expect(secondBody.error).toBe("bulk_wallet_action_in_progress");

        releaseFirstCall();
        const firstResponse = await firstRequest;
        expect(firstResponse.status).not.toBe(429);

        // The slot is released once the in-flight request finishes - a fresh request right after
        // must not still be blocked by a leaked slot.
        const thirdResponse = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-void`,
          {
            method: "POST",
            headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
            body: JSON.stringify({ attendeeIds: [attendeeId] }),
          },
        );
        expect(thirdResponse.status).not.toBe(429);
      } finally {
        // WALLET_ACTION_EVENT's attendees are only swept in this block's afterAll - a later test
        // in this file (wallet_status on GET list) expects its own single seeded attendee to
        // still be on page 1 of the default, unfiltered, 25-per-page attendee list, so this test
        // must not leave an extra attendee lingering past this point. WalletPass has no cascade
        // delete, so it goes first.
        await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });

    it("rejects more than WALLET_BULK_SEND_LIMIT (100) attendee ids, smaller than the generic bulk cap (bot review, PR #1064 round 3)", async () => {
      // Deliberately smaller than the generic BULK_SEND_LIMIT (500) other bulk routes allow -
      // every outbound PassCreator call is now paced, so a full 500-target request could outlive
      // the reverse proxy's read timeout (see WALLET_BULK_SEND_LIMIT's own comment).
      const tooMany = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-void`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({
            attendeeIds: Array.from({ length: 101 }, (_, i) => `att-wallet-bulk-limit-${i}`),
          }),
        },
      );
      expect(tooMany.status).toBe(400);
      expect(await tooMany.json()).toMatchObject({ error: "validation_failed" });
    });

    it("also rejects more than WALLET_BULK_SEND_LIMIT (100) attendee ids for bulk-remove and bulk-revoke-pass, once the event has wallet configured (own re-audit after PR #1064 round 3, before any bot flagged it)", async () => {
      // bulk-remove/bulk-revoke-pass's own body schema still allows the generic BULK_SEND_LIMIT
      // (500) - the round-3 fix only shrank the 3 dedicated wallet-bulk routes' schemas, missing
      // that these share the identical per-attendee PassCreator fan-out once the event has
      // wallet configured (deleteWalletPassesBestEffort / syncWalletPassOnStatusChangeBestEffort).
      // assertWalletBulkSelectionWithinLimit closes that gap without touching either schema.
      const tooManyIds = Array.from({ length: 101 }, (_, i) => `att-wallet-bulk-remove-toomany-${i}`);

      const bulkRemoveRes = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-remove`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: tooManyIds, reason: "duplicate" }),
        },
      );
      expect(bulkRemoveRes.status).toBe(400);
      expect(await bulkRemoveRes.json()).toMatchObject({ error: "validation_failed" });

      const bulkRevokePassRes = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-revoke-pass`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: tooManyIds }),
        },
      );
      expect(bulkRevokePassRes.status).toBe(400);
      expect(await bulkRevokePassRes.json()).toMatchObject({ error: "validation_failed" });
    });

    it("does not shrink bulk-remove/bulk-revoke-pass below the generic BULK_SEND_LIMIT (500) on an event with no wallet configured", async () => {
      // Same over-100 selection as above, but against the unconfigured event - since
      // deleteWalletPassesBestEffort/syncWalletPassOnStatusChangeBestEffort can never reach
      // PassCreator for this event, the smaller wallet-only cap must not apply here.
      const overWalletLimitIds = Array.from(
        { length: 101 },
        (_, i) => `att-nowallet-bulk-remove-toomany-${i}`,
      );

      const bulkRemoveRes = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT_UNCONFIGURED}/attendees/bulk-remove`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: overWalletLimitIds, reason: "duplicate" }),
        },
      );
      expect(bulkRemoveRes.status).not.toBe(400);

      const bulkRevokePassRes = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT_UNCONFIGURED}/attendees/bulk-revoke-pass`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: overWalletLimitIds }),
        },
      );
      expect(bulkRevokePassRes.status).not.toBe(400);
    });

    it("does not charge the wallet-bulk budget for bulk-remove or bulk-revoke-pass on an event with no wallet configured (bot review, PR #1064 round 3)", async () => {
      // 11 bulk-remove requests in a row against a non-wallet event - if this route still charged
      // the wallet-bulk budget (10/10min) unconditionally, the 11th would 429. It shouldn't,
      // because deleteWalletPassesBestEffort can never actually call PassCreator for this event.
      for (let i = 0; i < 11; i++) {
        const id = `att-nowallet-bulk-remove-${i}`;
        await seedActionAttendee(id, WALLET_ACTION_EVENT_UNCONFIGURED);
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT_UNCONFIGURED}/attendees/bulk-remove`,
          {
            method: "POST",
            headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
            body: JSON.stringify({ attendeeIds: [id], reason: "duplicate" }),
          },
        );
        expect(res.status).not.toBe(429);
      }
    });

    it("still charges the wallet-bulk budget for bulk-remove on an event that does have wallet configured, even before checking the specific selection", async () => {
      // Conservative-but-cheap check: gated on the *event's* wallet config, not on whether the
      // specific submitted ids actually have a wallet pass (that would need a body-aware lookup
      // inside the rate-limit middleware itself) - so this still applies even to a selection of
      // attendees who happen to have no wallet pass, as long as the event has wallet configured.
      for (let i = 0; i < 10; i++) {
        const id = `att-wallet-bulk-remove-budget-${i}`;
        await seedActionAttendee(id, WALLET_ACTION_EVENT);
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-remove`,
          {
            method: "POST",
            headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
            body: JSON.stringify({ attendeeIds: [id], reason: "duplicate" }),
          },
        );
        expect(res.status).not.toBe(429);
      }

      const id = "att-wallet-bulk-remove-budget-limited";
      await seedActionAttendee(id, WALLET_ACTION_EVENT);
      try {
        const limited = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-remove`,
          {
            method: "POST",
            headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
            body: JSON.stringify({ attendeeIds: [id], reason: "duplicate" }),
          },
        );
        expect(limited.status).toBe(429);
      } finally {
        // The 429 means bulk-remove never ran for this attendee, unlike the 10 above - clean it up
        // ourselves so it doesn't linger past this point (see the "wallet_status on GET list"
        // block below, which expects its own single seeded attendee to still be on page 1 of the
        // default, unfiltered, 25-per-page attendee list).
        await prisma.attendee.delete({ where: { id } });
      }
    });
  });

  describe("wallet_apple_link / wallet_google_link on GET detail", () => {
    it("returns on-demand wallet links even when the attendee has never added a pass (PO review, 2026-08-13)", async () => {
      const attendeeId = "att-wallet-links-none";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT);

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}`,
        { headers: { Cookie: adminCookie } },
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        wallet_pass: unknown;
        wallet_apple_link: string | null;
        wallet_google_link: string | null;
      };
      expect(body.wallet_pass).toBeNull();
      expect(body.wallet_apple_link).toMatch(/\/wallet\/apple$/);
      expect(body.wallet_google_link).toMatch(/\/wallet\/google$/);
    });

    it("returns null links when the event's wallet isn't configured", async () => {
      const attendeeId = "att-wallet-links-unconfigured";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT_UNCONFIGURED);

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT_UNCONFIGURED}/attendees/${attendeeId}`,
        { headers: { Cookie: adminCookie } },
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as { wallet_apple_link: string | null; wallet_google_link: string | null };
      expect(body.wallet_apple_link).toBeNull();
      expect(body.wallet_google_link).toBeNull();
    });

    it("issues a ticket at creation time so wallet links are available immediately, without a mutating GET", async () => {
      const res = await app.request(`/api/admin/events/${WALLET_ACTION_EVENT}/attendees`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "wallet-links-created@example.com",
          first_name: "Wallet",
          last_name: "Links",
        }),
      });
      expect(res.status).toBe(201);
      const created = (await res.json()) as {
        id: string;
        updated_at: string;
        wallet_apple_link: string | null;
        wallet_google_link: string | null;
      };
      expect(created.wallet_apple_link).toMatch(/\/wallet\/apple$/);
      expect(created.wallet_google_link).toMatch(/\/wallet\/google$/);

      try {
        const row = await prisma.attendee.findUniqueOrThrow({ where: { id: created.id } });
        expect(row.token_hash).not.toBeNull();
        const mintedAt = row.updated_at;

        // The 201 response's own `updated_at` must reflect the post-mint row, not a pre-mint
        // snapshot (code review, 2026-08-24) - otherwise the very next optimistic-concurrency
        // PATCH built from this response's `updated_at` would spuriously fail as a stale write.
        expect(created.updated_at).toBe(mintedAt.toISOString());
        const patchRes = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${created.id}`,
          {
            method: "PATCH",
            headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
            body: JSON.stringify({ company: "Updated Co", expected_updated_at: created.updated_at }),
          },
        );
        expect(patchRes.status).toBe(200);
        const afterPatch = await prisma.attendee.findUniqueOrThrow({ where: { id: created.id } });

        // GET must be a pure read - opening the detail page again must not re-mutate the row
        // (security review, 2026-08-24: minting as a side effect of GET would be exploitable via
        // a cross-site top-level navigation, since this route carries no CSRF guard by design).
        const getRes = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${created.id}`,
          { headers: { Cookie: adminCookie } },
        );
        expect(getRes.status).toBe(200);
        const getBody = (await getRes.json()) as {
          wallet_apple_link: string | null;
          wallet_google_link: string | null;
        };
        expect(getBody.wallet_apple_link).toMatch(/\/wallet\/apple$/);
        expect(getBody.wallet_google_link).toMatch(/\/wallet\/google$/);

        const rowAfterGet = await prisma.attendee.findUniqueOrThrow({ where: { id: created.id } });
        expect(rowAfterGet.updated_at.getTime()).toBe(afterPatch.updated_at.getTime());
      } finally {
        // Same reasoning as the reissue tests above: keep this describe's total
        // WALLET_ACTION_EVENT attendee count from drifting past what the later
        // "wallet_status on GET list" block's unfiltered (25-per-page) list call expects.
        await prisma.attendee.delete({ where: { id: created.id } });
      }
    });

    it("still returns null links for a cancelled attendee, which can never be issued a ticket", async () => {
      const attendeeId = "att-wallet-links-cancelled";
      await prisma.attendee.create({
        data: {
          id: attendeeId,
          event_id: WALLET_ACTION_EVENT,
          email: `${attendeeId}@example.com`,
          name: "Cancelled",
          status: "cancelled",
        },
      });
      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}`,
          { headers: { Cookie: adminCookie } },
        );

        expect(res.status).toBe(200);
        const body = (await res.json()) as { wallet_apple_link: string | null; wallet_google_link: string | null };
        expect(body.wallet_apple_link).toBeNull();
        expect(body.wallet_google_link).toBeNull();
      } finally {
        await prisma.attendee.delete({ where: { id: attendeeId } });
      }
    });
  });

  describe("wallet_status on GET list", () => {
    it("returns null when the attendee has no WalletPass row", async () => {
      const attendeeId = "att-wallet-status-none";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT);

      const res = await app.request(`/api/admin/events/${WALLET_ACTION_EVENT}/attendees`, {
        headers: { Cookie: adminCookie },
      });

      expect(res.status).toBe(200);
      const body = (await res.json()) as { items: { id: string; wallet_status: unknown }[] };
      const row = body.items.find((item) => item.id === attendeeId);
      expect(row?.wallet_status).toBeNull();
    });

    it("returns the per-platform registration counts once a WalletPass row exists", async () => {
      const attendeeId = "att-wallet-status-registered";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });
      await prisma.walletPass.update({
        where: { attendee_id: attendeeId },
        data: {
          apple_active_registrations: 1,
          apple_inactive_registrations: 0,
          google_active_registrations: 0,
          google_inactive_registrations: 2,
          samsung_active_registrations: 3,
          samsung_inactive_registrations: 0,
        },
      });

      const res = await app.request(`/api/admin/events/${WALLET_ACTION_EVENT}/attendees`, {
        headers: { Cookie: adminCookie },
      });

      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        items: {
          id: string;
          wallet_status: {
            apple_active_registrations: number | null;
            apple_inactive_registrations: number | null;
            google_active_registrations: number | null;
            google_inactive_registrations: number | null;
            samsung_active_registrations: number | null;
            samsung_inactive_registrations: number | null;
            provider_removed_at: string | null;
          } | null;
        }[];
      };
      const row = body.items.find((item) => item.id === attendeeId);
      expect(row?.wallet_status).toEqual({
        apple_active_registrations: 1,
        apple_inactive_registrations: 0,
        google_active_registrations: 0,
        google_inactive_registrations: 2,
        samsung_active_registrations: 3,
        samsung_inactive_registrations: 0,
        provider_removed_at: null,
      });
    });
  });

  describe("revoking/restoring an attendee's pass cascades to their wallet pass", () => {
    it("voids the wallet pass when the attendee's own pass is revoked via PATCH", async () => {
      const attendeeId = "att-wallet-status-cascade-revoke";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });
      const before = await prisma.attendee.findUniqueOrThrow({ where: { id: attendeeId } });

      const res = await app.request(`/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}`, {
        method: "PATCH",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ status: "revoked", expected_updated_at: before.updated_at.toISOString() }),
      });

      expect(res.status).toBe(200);
      expect(voidSpy).toHaveBeenCalledWith(`pc-${attendeeId}`);
      const pass = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
      expect(pass?.status).toBe("voided");
      expect(pass?.provider_commanded_at).not.toBeNull();
      // The cascade runs after `updated` was already selected inside the PATCH's own transaction -
      // the response body itself must reflect the post-cascade state, not that stale pre-cascade
      // snapshot (CodeRabbit review: the detail page installs this response directly via
      // setDetail(), so a stale wallet_pass here would show the wrong badge/action until reload).
      const body = (await res.json()) as { wallet_pass: { status: string } | null };
      expect(body.wallet_pass?.status).toBe("voided");
    });

    it("restores the wallet pass when the attendee's own pass is restored via PATCH", async () => {
      const attendeeId = "att-wallet-status-cascade-restore";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });
      await prisma.walletPass.update({
        where: { attendee_id: attendeeId },
        data: { status: "voided", voided_at: new Date() },
      });
      await prisma.attendee.update({ where: { id: attendeeId }, data: { status: "revoked" } });
      const before = await prisma.attendee.findUniqueOrThrow({ where: { id: attendeeId } });

      const res = await app.request(`/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}`, {
        method: "PATCH",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ status: "registered", expected_updated_at: before.updated_at.toISOString() }),
      });

      expect(res.status).toBe(200);
      expect(restoreSpy).toHaveBeenCalledWith(`pc-${attendeeId}`);
      const pass = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
      expect(pass?.status).toBe("active");
      expect(pass?.provider_commanded_at).not.toBeNull();
      const body = (await res.json()) as { wallet_pass: { status: string } | null };
      expect(body.wallet_pass?.status).toBe("active");
    });

    it("voids the wallet pass for each attendee included in a bulk pass revoke", async () => {
      const attendeeId = "att-wallet-status-cascade-bulk";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });

      const res = await app.request(
        `/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-revoke-pass`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: [attendeeId] }),
        },
      );

      expect(res.status).toBe(200);
      expect(voidSpy).toHaveBeenCalledWith(`pc-${attendeeId}`);
      const pass = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
      expect(pass?.status).toBe("voided");
    });

    it("does not call the provider a second time when the wallet pass is already voided", async () => {
      const attendeeId = "att-wallet-status-cascade-noop";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });
      await prisma.walletPass.update({
        where: { attendee_id: attendeeId },
        data: { status: "voided", voided_at: new Date() },
      });
      const before = await prisma.attendee.findUniqueOrThrow({ where: { id: attendeeId } });

      const res = await app.request(`/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}`, {
        method: "PATCH",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ status: "revoked", expected_updated_at: before.updated_at.toISOString() }),
      });

      expect(res.status).toBe(200);
      expect(voidSpy).not.toHaveBeenCalled();
    });

    it("does not fail the parent request when the provider call fails during the cascade (best-effort)", async () => {
      const attendeeId = "att-wallet-status-cascade-provider-fail";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });
      const before = await prisma.attendee.findUniqueOrThrow({ where: { id: attendeeId } });
      voidSpy.mockRejectedValueOnce(new Error("provider down"));
      resetSystemLogBufferForTest();

      const res = await app.request(`/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}`, {
        method: "PATCH",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ status: "revoked", expected_updated_at: before.updated_at.toISOString() }),
      });

      expect(res.status).toBe(200);
      const attendee = await prisma.attendee.findUniqueOrThrow({ where: { id: attendeeId } });
      expect(attendee.status).toBe("revoked");
      const pass = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
      expect(pass?.status).toBe("active");
      const [entry] = querySystemLogs({ source: "admin", search: "wallet_pass_status_cascade_failed" });
      expect(entry).toMatchObject({
        fields: { eventId: WALLET_ACTION_EVENT, attendeeId, statusChange: "revoked" },
      });
    });
  });

  describe("a pass that is removed at the provider, or is being removed, is never touched again", () => {
    // Own attendees, cleaned up in each test: the "wallet_status on GET list" block above relies on
    // an unfiltered, default-page-size attendee list (see the "remove" block's comment).
    async function seedRemovedPass(attendeeId: string, passStatus = "voided") {
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true, passStatus });
      await prisma.walletPass.update({
        where: { attendee_id: attendeeId },
        data: { provider_removed_at: new Date("2026-09-20T10:00:00.000Z") },
      });
    }
    // An attendee whose ticket can actually be rebuilt (matching token hash and encrypted token),
    // which the reissue paths need before they reach the provider.
    async function seedIssuedActivePass(attendeeId: string) {
      const token = generateToken();
      await prisma.attendee.create({
        data: {
          id: attendeeId,
          event_id: WALLET_ACTION_EVENT,
          email: `${attendeeId}@example.com`,
          name: "Wallet Reissue",
          token_hash: hashToken(token),
          token_enc: encryptToString(token),
        },
      });
      await prisma.walletPass.create({
        data: { attendee_id: attendeeId, provider: "passcreator", provider_pass_id: `pc-${attendeeId}`, status: "active" },
      });
    }
    async function dropAttendee(attendeeId: string) {
      await prisma.walletPass.deleteMany({ where: { attendee_id: attendeeId } });
      await prisma.attendee.deleteMany({ where: { id: attendeeId } });
    }
    function post(path: string) {
      return app.request(`/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${path}`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin },
      });
    }

    it("Void, Restore and Push updates answer 409 wallet_pass_removed and never reach the provider", async () => {
      const attendeeId = "att-removed-guard-single";
      await seedRemovedPass(attendeeId);
      try {
        for (const action of ["void", "restore", "reissue"]) {
          const res = await post(`${attendeeId}/wallet/${action}`);
          expect(res.status).toBe(409);
          expect(await res.json()).toEqual({ error: "wallet_pass_removed" });
        }
        expect(voidSpy).not.toHaveBeenCalled();
        expect(restoreSpy).not.toHaveBeenCalled();
        expect(updateSpy).not.toHaveBeenCalled();
      } finally {
        await dropAttendee(attendeeId);
      }
    });

    it("Delete of a removed pass skips the provider call and still erases the local row", async () => {
      const attendeeId = "att-removed-guard-delete";
      await seedRemovedPass(attendeeId);
      try {
        const res = await post(`${attendeeId}/wallet/delete`);
        expect(res.status).toBe(200);
        expect(deleteSpy).not.toHaveBeenCalled();
        expect(await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } })).toBeNull();
      } finally {
        await dropAttendee(attendeeId);
      }
    });

    it("a Void whose provider call lands after a removal answers 409 instead of marking a removed pass voided", async () => {
      const attendeeId = "att-removed-guard-void-race";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true });
      voidSpy.mockImplementationOnce(async () => {
        await prisma.walletPass.update({
          where: { attendee_id: attendeeId },
          data: { status: "voided", provider_removed_at: new Date() },
        });
      });
      try {
        const res = await post(`${attendeeId}/wallet/void`);
        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({ error: "wallet_pass_removed" });
        const audit = await prisma.attendeeActionLog.findFirst({
          where: { attendee_id: attendeeId, action_type: "wallet_pass_voided" },
        });
        expect(audit).toBeNull();
      } finally {
        await dropAttendee(attendeeId);
      }
    });

    it("a Restore whose provider call lands after a removal answers 409 and leaves the pass voided", async () => {
      const attendeeId = "att-removed-guard-restore-race";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true, passStatus: "voided" });
      restoreSpy.mockImplementationOnce(async () => {
        await prisma.walletPass.update({
          where: { attendee_id: attendeeId },
          data: { provider_removed_at: new Date() },
        });
      });
      try {
        const res = await post(`${attendeeId}/wallet/restore`);
        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({ error: "wallet_pass_removed" });
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.status).toBe("voided");
      } finally {
        await dropAttendee(attendeeId);
      }
    });

    it("a Remove whose provider call lands after the row was replaced by another pass answers 409 wallet_pass_changed", async () => {
      const attendeeId = "att-removed-guard-changed";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true, passStatus: "voided" });
      deleteSpy.mockImplementationOnce(async () => {
        await prisma.walletPass.update({
          where: { attendee_id: attendeeId },
          data: { provider_pass_id: "pc-replacement" },
        });
      });
      try {
        const res = await post(`${attendeeId}/wallet/remove`);
        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({ error: "wallet_pass_changed" });
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.provider_removed_at).toBeNull();
      } finally {
        await dropAttendee(attendeeId);
      }
    });

    it("a Remove whose provider call lands after the row was erased answers 404 no_wallet_pass", async () => {
      const attendeeId = "att-removed-guard-erased";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true, passStatus: "voided" });
      deleteSpy.mockImplementationOnce(async () => {
        await prisma.walletPass.delete({ where: { attendee_id: attendeeId } });
      });
      try {
        const res = await post(`${attendeeId}/wallet/remove`);
        expect(res.status).toBe(404);
        expect(await res.json()).toEqual({ error: "no_wallet_pass" });
      } finally {
        await dropAttendee(attendeeId);
      }
    });

    it("a Remove that races a Restore leaves the pass removed and voided, never active with nothing behind it", async () => {
      const attendeeId = "att-removed-guard-restore-vs-remove";
      await seedActionAttendee(attendeeId, WALLET_ACTION_EVENT, { withPass: true, passStatus: "voided" });
      deleteSpy.mockImplementationOnce(async () => {
        await prisma.walletPass.update({
          where: { attendee_id: attendeeId },
          data: { status: "active", voided_at: null },
        });
      });
      try {
        const res = await post(`${attendeeId}/wallet/remove`);
        expect(res.status).toBe(200);
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.status).toBe("voided");
        expect(row?.voided_at).not.toBeNull();
        expect(row?.provider_removed_at).not.toBeNull();
        const audit = await prisma.attendeeActionLog.findFirst({
          where: { attendee_id: attendeeId, action_type: "wallet_pass_removed" },
        });
        expect(audit?.metadata).toMatchObject({ status_reset: true });
      } finally {
        await dropAttendee(attendeeId);
      }
    });

    it("a Push updates whose provider call lands after a removal answers 409 and records nothing on the frozen row", async () => {
      const attendeeId = "att-removed-guard-reissue-race";
      await seedIssuedActivePass(attendeeId);
      const before = await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: attendeeId } });
      updateSpy.mockImplementationOnce(async () => {
        await prisma.walletPass.update({
          where: { attendee_id: attendeeId },
          data: { status: "voided", provider_removed_at: new Date() },
        });
        return {
          providerPassId: `pc-${attendeeId}`,
          downloadUrl: "https://pc.test/p/new",
          appleUrl: "https://pc.test/apple/new",
          androidUrl: "https://pc.test/android/new",
        };
      });
      try {
        const res = await post(`${attendeeId}/wallet/reissue`);
        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({ error: "wallet_pass_removed" });
        const row = await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: attendeeId } });
        expect(row.apple_url).toBe(before.apple_url);
        const audit = await prisma.attendeeActionLog.findFirst({
          where: { attendee_id: attendeeId, action_type: "wallet_pass_reissued" },
        });
        expect(audit).toBeNull();
      } finally {
        await dropAttendee(attendeeId);
      }
    });

    it("a failed Push updates does not write its error code onto a pass removed in the meantime", async () => {
      const attendeeId = "att-removed-guard-reissue-error";
      await seedIssuedActivePass(attendeeId);
      updateSpy.mockImplementationOnce(async () => {
        await prisma.walletPass.update({
          where: { attendee_id: attendeeId },
          data: { status: "voided", provider_removed_at: new Date() },
        });
        throw new Error("pass gone");
      });
      try {
        const res = await post(`${attendeeId}/wallet/reissue`);
        expect(res.status).toBe(502);
        const row = await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: attendeeId } });
        expect(row.last_error_code).toBeNull();
      } finally {
        await dropAttendee(attendeeId);
      }
    });

    it("bulk Push updates skips a removed pass without calling the provider for it", async () => {
      const removedId = "att-removed-guard-bulk-reissue-removed";
      await seedRemovedPass(removedId);
      try {
        const res = await app.request(`/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-reissue`, {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: [removedId] }),
        });
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ reissued: 0, skipped: 1, errored: 0 });
        expect(updateSpy).not.toHaveBeenCalled();
      } finally {
        await dropAttendee(removedId);
      }
    });

    it("bulk Void skips a removed pass and one that is removed while the selection is processed", async () => {
      const removedId = "att-removed-guard-bulk-void-removed";
      const racedId = "att-removed-guard-bulk-void-raced";
      await seedRemovedPass(removedId, "active");
      await seedActionAttendee(racedId, WALLET_ACTION_EVENT, { withPass: true });
      voidSpy.mockImplementationOnce(async () => {
        await prisma.walletPass.update({
          where: { attendee_id: racedId },
          data: { status: "voided", provider_removed_at: new Date() },
        });
      });
      try {
        const res = await app.request(`/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-void`, {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: [removedId, racedId] }),
        });
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ voided: 0, skipped: 2, errored: 0 });
        expect(voidSpy).toHaveBeenCalledTimes(1);
      } finally {
        await dropAttendee(removedId);
        await dropAttendee(racedId);
      }
    });

    it("bulk Delete erases a removed pass locally without calling the provider for it", async () => {
      const removedId = "att-removed-guard-bulk-delete-removed";
      const liveId = "att-removed-guard-bulk-delete-live";
      await seedRemovedPass(removedId);
      await seedActionAttendee(liveId, WALLET_ACTION_EVENT, { withPass: true });
      try {
        const res = await app.request(`/api/admin/events/${WALLET_ACTION_EVENT}/attendees/bulk-wallet-delete`, {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: [removedId, liveId] }),
        });
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ deleted: 2, skipped: 0, errored: 0 });
        expect(deleteSpy).toHaveBeenCalledTimes(1);
        expect(deleteSpy).toHaveBeenCalledWith(`pc-${liveId}`);
      } finally {
        await dropAttendee(removedId);
        await dropAttendee(liveId);
      }
    });

    it("restoring the attendee's own pass does not try to restore a wallet pass that is already removed", async () => {
      const attendeeId = "att-removed-guard-cascade";
      await seedRemovedPass(attendeeId);
      await prisma.attendee.update({ where: { id: attendeeId }, data: { status: "revoked" } });
      const before = await prisma.attendee.findUniqueOrThrow({ where: { id: attendeeId } });
      try {
        const res = await app.request(`/api/admin/events/${WALLET_ACTION_EVENT}/attendees/${attendeeId}`, {
          method: "PATCH",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ status: "registered", expected_updated_at: before.updated_at.toISOString() }),
        });
        expect(res.status).toBe(200);
        expect(restoreSpy).not.toHaveBeenCalled();
        const row = await prisma.walletPass.findUnique({ where: { attendee_id: attendeeId } });
        expect(row?.status).toBe("voided");
      } finally {
        await dropAttendee(attendeeId);
      }
    });

    it("lists provider_removed_at on the Attendees list once a pass is removed", async () => {
      const attendeeId = "att-removed-guard-list";
      await seedRemovedPass(attendeeId);
      try {
        const res = await app.request(
          `/api/admin/events/${WALLET_ACTION_EVENT}/attendees?q=${attendeeId}`,
          { headers: { Cookie: adminCookie } },
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
          items: { id: string; wallet_status: { provider_removed_at: string | null } | null }[];
        };
        const row = body.items.find((item) => item.id === attendeeId);
        expect(row?.wallet_status?.provider_removed_at).toBe("2026-09-20T10:00:00.000Z");
      } finally {
        await dropAttendee(attendeeId);
      }
    });
  });
});

describe("POST /api/admin/events/:eventId/attendees/bulk-checkin", () => {
  // admin:attendee-bulk-mutation is scoped per user+event (20/min) - this block's tests all
  // reuse EVENT_A, same convention as the PATCH block's own reset below (bot review's rate-limit
  // fix, PR3).
  beforeEach(() => rateLimitStore.reset());

  // The suite-level seed() doesn't clean up after this block, and later describes in this same
  // file (e.g. bulk-resend) count *every* attendee in EVENT_A - leaving our seeded rows behind
  // would skew those counts. Delete CheckIn rows before Attendee rows (FK constraint), matching
  // revoke-checkin's own fixture below.
  afterAll(async () => {
    await prisma.checkIn.deleteMany({ where: { attendee_id: { startsWith: "att-bulk-checkin-" } } });
    await prisma.attendee.deleteMany({ where: { id: { startsWith: "att-bulk-checkin-" } } });
  });

  async function seedCheckable(ids: string[], overrides: Partial<{ admitted_at: Date }> = {}) {
    await prisma.attendee.createMany({
      data: ids.map((id) => ({
        id,
        event_id: EVENT_A,
        email: `${id}@example.com`,
        name: `Bulk Checkin ${id}`,
        token_hash: hashToken(generateToken()),
        token_enc: encryptToString(generateToken()),
        ...overrides,
      })),
    });
  }

  it("checks in every requested attendee, updates admitted_at, and writes per-attendee check_in logs", async () => {
    const ids = ["att-bulk-checkin-1", "att-bulk-checkin-2"];
    await seedCheckable(ids);

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-checkin`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: ids }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ checkedIn: 2, alreadyCheckedIn: 0, revoked: 0, invalid: 0, errored: 0 });

    const after = await prisma.attendee.findMany({
      where: { id: { in: ids } },
      select: { admitted_at: true },
    });
    expect(after.every((a) => a.admitted_at !== null)).toBe(true);

    const logs = await prisma.attendeeActionLog.findMany({
      where: { attendee_id: { in: ids }, action_type: "check_in" },
    });
    expect(logs).toHaveLength(2);

    const checkIns = await prisma.checkIn.findMany({
      where: { attendee_id: { in: ids }, status: "VALID", source: "manual" },
    });
    expect(checkIns).toHaveLength(2);
  });

  it("records an unexpected per-attendee failure with staff accountability and no PII", async () => {
    const id = "att-bulk-checkin-log-failure";
    await seedCheckable([id]);
    resetSystemLogBufferForTest();
    const spy = vi.spyOn(ticketOperations, "admitAttendee").mockRejectedValueOnce(
      new Error("database failed for attendee@example.com"),
    );
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-checkin`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ attendeeIds: [id] }),
      });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ checkedIn: 0, alreadyCheckedIn: 0, revoked: 0, invalid: 0, errored: 1 });
      const [entry] = querySystemLogs({ source: "admin", search: "bulk_attendee_action_failed" });
      expect(entry).toMatchObject({
        level: "error",
        source: "admin",
        message: "bulk_attendee_action_failed",
        fields: {
          eventId: EVENT_A,
          attendeeId: id,
          action: "checkin",
          errorKind: "unexpected",
          actorUserId: adminId,
          actorEmail: EMAIL_ADMIN,
        },
      });
      expect(JSON.stringify(entry)).not.toContain("database failed");
      expect(JSON.stringify(entry)).not.toContain(`${id}@example.com`);
    } finally {
      spy.mockRestore();
    }
  });

  it("reuses the authenticated staff email across per-attendee failures", async () => {
    const ids = ["att-bulk-checkin-log-lookup-1", "att-bulk-checkin-log-lookup-2"];
    await seedCheckable(ids);
    const userLookupSpy = vi.spyOn(prisma.user, "findUnique");
    const operationSpy = vi.spyOn(ticketOperations, "admitAttendee")
      .mockRejectedValueOnce(new Error("database failed"))
      .mockRejectedValueOnce(new Error("database failed"));
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-checkin`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ attendeeIds: ids }),
      });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ checkedIn: 0, alreadyCheckedIn: 0, revoked: 0, invalid: 0, errored: 2 });
      // StaffAdminGate loads the verified account once for its password-change guard. The
      // per-attendee failure recorder must not add a lookup for every rejected operation.
      expect(userLookupSpy).toHaveBeenCalledTimes(1);
    } finally {
      operationSpy.mockRestore();
      userLookupSpy.mockRestore();
    }
  });

  it("records a whole-request check-in lookup failure without attendee data", async () => {
    resetSystemLogBufferForTest();
    const spy = vi.spyOn(prisma.attendee, "findMany").mockRejectedValueOnce(
      new Error("database failed for attendee@example.com"),
    );
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-checkin`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ attendeeIds: [ATT_A1] }),
      });

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "server error" });
      const [entry] = querySystemLogs({ source: "admin", search: "bulk_attendee_action_failed" });
      expect(entry).toMatchObject({
        fields: {
          eventId: EVENT_A,
          attendeeCount: 1,
          action: "checkin",
          actorUserId: adminId,
          actorEmail: EMAIL_ADMIN,
        },
      });
      expect(JSON.stringify(entry)).not.toContain("database failed");
      expect(JSON.stringify(entry)).not.toContain("attendee@example.com");
    } finally {
      spy.mockRestore();
    }
  });

  it("spans more than one bounded-concurrency chunk and sums counts correctly across chunks", async () => {
    // BULK_CHECKIN_CONCURRENCY is 10 - 12 ids force exactly two chunks (10 + 2), exercising the
    // outer `for (const batch of chunk(...))` accumulation that every other test in this block
    // (2 ids or fewer) never reaches.
    const ids = Array.from({ length: 12 }, (_, i) => `att-bulk-checkin-chunk-${i}`);
    await seedCheckable(ids);

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-checkin`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: ids }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ checkedIn: 12, alreadyCheckedIn: 0, revoked: 0, invalid: 0, errored: 0 });

    const after = await prisma.attendee.findMany({ where: { id: { in: ids } }, select: { admitted_at: true } });
    expect(after).toHaveLength(12);
    expect(after.every((a) => a.admitted_at !== null)).toBe(true);
  });

  it("counts a cancelled attendee's ticket as revoked instead of admitting them", async () => {
    const id = "att-bulk-checkin-revoked";
    await prisma.attendee.create({
      data: {
        id,
        event_id: EVENT_A,
        email: `${id}@example.com`,
        name: `Bulk Checkin ${id}`,
        token_hash: hashToken(generateToken()),
        token_enc: encryptToString(generateToken()),
        status: "cancelled",
      },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-checkin`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: [id] }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ checkedIn: 0, alreadyCheckedIn: 0, revoked: 1, invalid: 0, errored: 0 });
    const after = await prisma.attendee.findUnique({ where: { id } });
    expect(after?.admitted_at).toBeNull();
  });

  it("rejects a malformed JSON body", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-checkin`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: "{not json",
    });

    expect(res.status).toBe(400);
  });

  it("returns 403 for an admin outside the event's organization", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_B}/attendees/bulk-checkin`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: ["att-does-not-matter"] }),
    });

    expect(res.status).toBe(403);
  });

  it("counts an already-admitted attendee separately without failing the request", async () => {
    const freshId = "att-bulk-checkin-mixed-fresh";
    const admittedId = "att-bulk-checkin-mixed-admitted";
    await seedCheckable([freshId]);
    await seedCheckable([admittedId], { admitted_at: new Date("2026-10-01T10:00:00Z") });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-checkin`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: [freshId, admittedId] }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ checkedIn: 1, alreadyCheckedIn: 1, revoked: 0, invalid: 0, errored: 0 });
  });

  it("silently ignores an id from a different event instead of failing the whole request", async () => {
    const ownId = "att-bulk-checkin-own";
    await seedCheckable([ownId]);

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-checkin`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: [ownId, ATT_B1] }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ checkedIn: 1, alreadyCheckedIn: 0, revoked: 0, invalid: 0, errored: 0 });
    const other = await prisma.attendee.findUnique({ where: { id: ATT_B1 } });
    expect(other?.admitted_at).toBeNull();
  });

  it("rejects an empty selection", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-checkin`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: [] }),
    });

    expect(res.status).toBe(400);
  });

  it("rejects operator", async () => {
    const ids = ["att-bulk-checkin-op"];
    await seedCheckable(ids);

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-checkin`, {
      method: "POST",
      headers: { Cookie: opCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: ids }),
    });

    expect(res.status).toBe(403);
    const after = await prisma.attendee.findUnique({ where: { id: ids[0] } });
    expect(after?.admitted_at).toBeNull();
  });

  it("returns 403 when the event is archived", async () => {
    const ids = ["att-bulk-checkin-archived"];
    await seedCheckable(ids);
    await prisma.event.update({ where: { id: EVENT_A }, data: { archived_at: new Date() } });
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-checkin`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ attendeeIds: ids }),
      });
      expect(res.status).toBe(403);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe("event_archived");
      const after = await prisma.attendee.findUnique({ where: { id: ids[0] } });
      expect(after?.admitted_at).toBeNull();
    } finally {
      await prisma.event.update({ where: { id: EVENT_A }, data: { archived_at: null } });
    }
  });

  it("returns 429 after 20 bulk-attendee mutations per minute for the same event", async () => {
    // An id that doesn't belong to this event is silently ignored (0 checked in), so the request
    // still runs the full middleware chain and returns 200 without seeding real attendees.
    for (let i = 0; i < 20; i++) {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-checkin`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ attendeeIds: ["att-bulk-checkin-rl-nonexistent"] }),
      });
      expect(res.status).toBe(200);
    }

    const limited = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-checkin`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: ["att-bulk-checkin-rl-nonexistent"] }),
    });
    expect(limited.status).toBe(429);
    const body429 = (await limited.json()) as { error: string };
    expect(body429.error).toBe("too many requests");

    // Same event, same admin, but a different bulk-mutation sibling route - proves the budget is
    // shared per user+event rather than reset per route.
    const siblingLimited = await app.request(
      `/api/admin/events/${EVENT_A}/attendees/bulk-revoke-pass`,
      {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ attendeeIds: ["att-bulk-checkin-rl-nonexistent"] }),
      },
    );
    expect(siblingLimited.status).toBe(429);
  });
});

describe("POST /api/admin/events/:eventId/attendees/bulk-revoke-checkin", () => {
  // admin:attendee-bulk-mutation is scoped per user+event (20/min) - this block's tests all
  // reuse EVENT_A, same convention as the PATCH block's own reset below (bot review's rate-limit
  // fix, PR3).
  beforeEach(() => rateLimitStore.reset());

  afterAll(async () => {
    await prisma.attendeeActionLog.deleteMany({ where: { attendee_id: { startsWith: "att-bulk-revoke-checkin-" } } });
    await prisma.checkIn.deleteMany({ where: { attendee_id: { startsWith: "att-bulk-revoke-checkin-" } } });
    await prisma.attendee.deleteMany({ where: { id: { startsWith: "att-bulk-revoke-checkin-" } } });
  });

  async function seedAdmitted(ids: string[]) {
    await prisma.attendee.createMany({
      data: ids.map((id) => ({
        id,
        event_id: EVENT_A,
        email: `${id}@example.com`,
        name: `Bulk Revoke Checkin ${id}`,
        token_hash: hashToken(generateToken()),
        token_enc: encryptToString(generateToken()),
        admitted_at: new Date("2026-10-01T10:00:00Z"),
      })),
    });
  }

  it("revokes check-in for every requested attendee, clears admitted_at, and writes per-attendee check_in_revoked logs", async () => {
    const ids = ["att-bulk-revoke-checkin-1", "att-bulk-revoke-checkin-2"];
    await seedAdmitted(ids);

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-checkin`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: ids }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revoked: 2, notAdmitted: 0, blocked: 0, errored: 0 });

    const after = await prisma.attendee.findMany({
      where: { id: { in: ids } },
      select: { admitted_at: true },
    });
    expect(after.every((a) => a.admitted_at === null)).toBe(true);

    const logs = await prisma.attendeeActionLog.findMany({
      where: { attendee_id: { in: ids }, action_type: "check_in_revoked" },
    });
    expect(logs).toHaveLength(2);
  });

  it("records an unexpected revoke-checkin failure without the exception or attendee email", async () => {
    const id = "att-bulk-revoke-checkin-log-failure";
    await seedAdmitted([id]);
    resetSystemLogBufferForTest();
    const spy = vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(new Error("database failed for attendee@example.com"));
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-checkin`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ attendeeIds: [id] }),
      });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ revoked: 0, notAdmitted: 0, blocked: 0, errored: 1 });
      const [entry] = querySystemLogs({ source: "admin", search: "bulk_attendee_action_failed" });
      expect(entry).toMatchObject({
        fields: {
          eventId: EVENT_A,
          attendeeId: id,
          action: "revoke_checkin",
          actorUserId: adminId,
          actorEmail: EMAIL_ADMIN,
        },
      });
      expect(JSON.stringify(entry)).not.toContain("database failed");
      expect(JSON.stringify(entry)).not.toContain(`${id}@example.com`);
    } finally {
      spy.mockRestore();
    }
  });

  it("records a whole-request revoke-checkin lookup failure without attendee data", async () => {
    resetSystemLogBufferForTest();
    const spy = vi.spyOn(prisma.attendee, "findMany").mockRejectedValueOnce(
      new Error("database failed for attendee@example.com"),
    );
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-checkin`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ attendeeIds: [ATT_A1] }),
      });

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "server error" });
      const [entry] = querySystemLogs({ source: "admin", search: "bulk_attendee_action_failed" });
      expect(entry).toMatchObject({
        fields: {
          eventId: EVENT_A,
          attendeeCount: 1,
          action: "revoke_checkin",
          actorUserId: adminId,
          actorEmail: EMAIL_ADMIN,
        },
      });
      expect(JSON.stringify(entry)).not.toContain("database failed");
      expect(JSON.stringify(entry)).not.toContain("attendee@example.com");
    } finally {
      spy.mockRestore();
    }
  });

  it("counts an attendee who wasn't checked in as notAdmitted instead of failing the request", async () => {
    const admittedId = "att-bulk-revoke-checkin-mixed-admitted";
    const freshId = "att-bulk-revoke-checkin-mixed-fresh";
    await seedAdmitted([admittedId]);
    await prisma.attendee.create({
      data: {
        id: freshId,
        event_id: EVENT_A,
        email: `${freshId}@example.com`,
        name: "Bulk Revoke Checkin fresh",
        token_hash: hashToken(generateToken()),
        token_enc: encryptToString(generateToken()),
      },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-checkin`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: [admittedId, freshId] }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revoked: 1, notAdmitted: 1, blocked: 0, errored: 0 });
  });

  // Same guard as the single-attendee revoke-checkin route (resetItems: true cascades into
  // isAdmittable check) - a bulk selection that happens to include a blocked attendee must not
  // fail the whole request, and must not touch that attendee's admission or issued item.
  it("counts an attendee with a blocked pass as blocked, without touching their admission or issued item", async () => {
    const attId = "att-bulk-revoke-checkin-blocked-pass";
    await prisma.attendee.create({
      data: {
        id: attId,
        event_id: EVENT_A,
        email: `${attId}@example.com`,
        name: "Blocked Pass Bulk Revoke",
        token_hash: hashToken(generateToken()),
        status: "cancelled",
        admitted_at: new Date("2026-10-01T10:00:00Z"),
      },
    });
    await getAttendeeCard(EVENT_A, attId, prisma);
    const giftbag = await prisma.eventItem.findFirstOrThrow({
      where: { event_id: EVENT_A, key: "giftbag" },
    });
    await prisma.attendeeItemState.update({
      where: { attendee_id_event_item_id: { attendee_id: attId, event_item_id: giftbag.id } },
      data: { state: "issued" },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-checkin`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: [attId] }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revoked: 0, notAdmitted: 0, blocked: 1, errored: 0 });

    const after = await prisma.attendee.findUniqueOrThrow({ where: { id: attId } });
    expect(after.admitted_at).not.toBeNull();
    const item = await prisma.attendeeItemState.findFirst({
      where: { attendee_id: attId, event_item: { key: "giftbag" } },
    });
    expect(item?.state).toBe("issued");
  });

  it("rejects a malformed JSON body", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-checkin`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: "{not json",
    });

    expect(res.status).toBe(400);
  });

  it("rejects an empty selection", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-checkin`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: [] }),
    });

    expect(res.status).toBe(400);
  });

  it("returns 403 for an admin outside the event's organization", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_B}/attendees/bulk-revoke-checkin`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: ["att-does-not-matter"] }),
    });

    expect(res.status).toBe(403);
  });

  it("rejects operator", async () => {
    const ids = ["att-bulk-revoke-checkin-op"];
    await seedAdmitted(ids);

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-checkin`, {
      method: "POST",
      headers: { Cookie: opCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: ids }),
    });

    expect(res.status).toBe(403);
    const after = await prisma.attendee.findUnique({ where: { id: ids[0] } });
    expect(after?.admitted_at).not.toBeNull();
  });

  it("returns 403 when the event is archived", async () => {
    const ids = ["att-bulk-revoke-checkin-archived"];
    await seedAdmitted(ids);
    await prisma.event.update({ where: { id: EVENT_A }, data: { archived_at: new Date() } });
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-checkin`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ attendeeIds: ids }),
      });
      expect(res.status).toBe(403);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe("event_archived");
      const after = await prisma.attendee.findUnique({ where: { id: ids[0] } });
      expect(after?.admitted_at).not.toBeNull();
    } finally {
      await prisma.event.update({ where: { id: EVENT_A }, data: { archived_at: null } });
    }
  });
});

describe("POST /api/admin/events/:eventId/attendees/bulk-revoke-items", () => {
  // admin:attendee-bulk-mutation is scoped per user+event (20/min) - this block's tests all
  // reuse EVENT_A, same convention as the PATCH block's own reset below (bot review's rate-limit
  // fix, PR3).
  beforeEach(() => rateLimitStore.reset());

  afterAll(async () => {
    await prisma.attendeeActionLog.deleteMany({ where: { attendee_id: { startsWith: "att-bulk-revoke-items-" } } });
    await prisma.attendeeItemState.deleteMany({ where: { attendee_id: { startsWith: "att-bulk-revoke-items-" } } });
    await prisma.attendee.deleteMany({ where: { id: { startsWith: "att-bulk-revoke-items-" } } });
  });

  async function seedWithIssuedGiftbag(id: string, overrides: Partial<{ status: string }> = {}) {
    await prisma.attendee.create({
      data: {
        id,
        event_id: EVENT_A,
        email: `${id}@example.com`,
        name: `Bulk Revoke Items ${id}`,
        token_hash: hashToken(generateToken()),
        token_enc: encryptToString(generateToken()),
        ...overrides,
      },
    });
    await getAttendeeCard(EVENT_A, id, prisma);
    const giftbag = await prisma.eventItem.findFirstOrThrow({ where: { event_id: EVENT_A, key: "giftbag" } });
    await prisma.attendeeItemState.update({
      where: { attendee_id_event_item_id: { attendee_id: id, event_item_id: giftbag.id } },
      data: { state: "issued" },
    });
    return giftbag.id;
  }

  it("resets every issued item for the selected attendees back to pending", async () => {
    const ids = ["att-bulk-revoke-items-1", "att-bulk-revoke-items-2"];
    await Promise.all(ids.map((id) => seedWithIssuedGiftbag(id)));

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-items`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: ids }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revokedCount: 2 });

    const states = await prisma.attendeeItemState.findMany({
      where: { attendee_id: { in: ids }, event_item: { key: "giftbag" } },
    });
    expect(states.every((s) => s.state === "pending")).toBe(true);
  });

  it("returns a generic 500 and records a failed bulk item revoke", async () => {
    const id = "att-bulk-revoke-items-log-failure";
    await seedWithIssuedGiftbag(id);
    resetSystemLogBufferForTest();
    const spy = vi.spyOn(ticketOperations, "revokeItemsForAttendees").mockRejectedValueOnce(
      new Error("database failed for attendee@example.com"),
    );
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-items`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ attendeeIds: [id] }),
      });

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "server error" });
      const [entry] = querySystemLogs({ source: "admin", search: "bulk_attendee_action_failed" });
      expect(entry).toMatchObject({
        fields: {
          eventId: EVENT_A,
          attendeeCount: 1,
          action: "revoke_items",
          actorUserId: adminId,
          actorEmail: EMAIL_ADMIN,
        },
      });
      expect(JSON.stringify(entry)).not.toContain("database failed");
      expect(JSON.stringify(entry)).not.toContain(`${id}@example.com`);
    } finally {
      spy.mockRestore();
    }
  });

  it("omits actorEmail when a bulk-failure context has no pre-resolved staff email", async () => {
    resetSystemLogBufferForTest();
    const spy = vi.spyOn(ticketOperations, "revokeItemsForAttendees").mockRejectedValueOnce(
      new Error("database failed for attendee@example.com"),
    );
    try {
      const res = await buildNoEmailBulkHarness().request(
        `/api/admin/events/${EVENT_A}/attendees/bulk-revoke-items`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ attendeeIds: [ATT_A1] }),
        },
      );

      expect(res.status).toBe(500);
      const [entry] = querySystemLogs({ source: "admin", search: "bulk_attendee_action_failed" });
      expect(entry).toMatchObject({
        fields: { eventId: EVENT_A, attendeeCount: 1, action: "revoke_items", actorUserId: adminId },
      });
      expect(entry?.fields).not.toHaveProperty("actorEmail");
      expect(JSON.stringify(entry)).not.toContain("database failed");
    } finally {
      spy.mockRestore();
    }
  });

  it("only resets items for the selected attendees, leaving an unselected attendee's issued item untouched", async () => {
    const selectedId = "att-bulk-revoke-items-selected";
    const otherId = "att-bulk-revoke-items-other";
    await seedWithIssuedGiftbag(selectedId);
    await seedWithIssuedGiftbag(otherId);

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-items`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: [selectedId] }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revokedCount: 1 });

    const otherState = await prisma.attendeeItemState.findFirst({
      where: { attendee_id: otherId, event_item: { key: "giftbag" } },
    });
    expect(otherState?.state).toBe("issued");
  });

  it("does not check in status - resets items independently of check-in state", async () => {
    const id = "att-bulk-revoke-items-checked-in";
    await prisma.attendee.create({
      data: {
        id,
        event_id: EVENT_A,
        email: `${id}@example.com`,
        name: "Bulk Revoke Items checked in",
        token_hash: hashToken(generateToken()),
        token_enc: encryptToString(generateToken()),
        admitted_at: new Date("2026-10-01T10:00:00Z"),
      },
    });
    await getAttendeeCard(EVENT_A, id, prisma);
    const giftbag = await prisma.eventItem.findFirstOrThrow({ where: { event_id: EVENT_A, key: "giftbag" } });
    await prisma.attendeeItemState.update({
      where: { attendee_id_event_item_id: { attendee_id: id, event_item_id: giftbag.id } },
      data: { state: "issued" },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-items`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: [id] }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revokedCount: 1 });

    const after = await prisma.attendee.findUniqueOrThrow({ where: { id } });
    expect(after.admitted_at).not.toBeNull();
  });

  it("skips a selected attendee whose pass is blocked, without touching their issued item", async () => {
    const id = "att-bulk-revoke-items-blocked";
    await seedWithIssuedGiftbag(id, { status: "revoked" });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-items`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: [id] }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revokedCount: 0 });

    const state = await prisma.attendeeItemState.findFirst({
      where: { attendee_id: id, event_item: { key: "giftbag" } },
    });
    expect(state?.state).toBe("issued");
  });

  it("rejects a malformed JSON body", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-items`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: "{not json",
    });

    expect(res.status).toBe(400);
  });

  it("rejects an empty selection", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-items`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: [] }),
    });

    expect(res.status).toBe(400);
  });

  it("returns 403 for an admin outside the event's organization", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_B}/attendees/bulk-revoke-items`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: ["att-does-not-matter"] }),
    });

    expect(res.status).toBe(403);
  });

  it("rejects operator", async () => {
    const id = "att-bulk-revoke-items-op";
    await seedWithIssuedGiftbag(id);

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-items`, {
      method: "POST",
      headers: { Cookie: opCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: [id] }),
    });

    expect(res.status).toBe(403);
    const state = await prisma.attendeeItemState.findFirst({
      where: { attendee_id: id, event_item: { key: "giftbag" } },
    });
    expect(state?.state).toBe("issued");
  });

  it("returns 403 when the event is archived", async () => {
    const id = "att-bulk-revoke-items-archived";
    await seedWithIssuedGiftbag(id);
    await prisma.event.update({ where: { id: EVENT_A }, data: { archived_at: new Date() } });
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-items`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ attendeeIds: [id] }),
      });
      expect(res.status).toBe(403);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe("event_archived");
      const state = await prisma.attendeeItemState.findFirst({
        where: { attendee_id: id, event_item: { key: "giftbag" } },
      });
      expect(state?.state).toBe("issued");
    } finally {
      await prisma.event.update({ where: { id: EVENT_A }, data: { archived_at: null } });
    }
  });
});

describe("POST /api/admin/events/:eventId/attendees/bulk-revoke-pass", () => {
  // admin:attendee-bulk-mutation is scoped per user+event (20/min) - this block's tests all
  // reuse EVENT_A, same convention as the PATCH block's own reset below (bot review's rate-limit
  // fix, PR3).
  beforeEach(() => rateLimitStore.reset());

  afterAll(async () => {
    await prisma.attendeeActionLog.deleteMany({ where: { attendee_id: { startsWith: "att-bulk-revoke-pass-" } } });
    await prisma.checkIn.deleteMany({ where: { attendee_id: { startsWith: "att-bulk-revoke-pass-" } } });
    await prisma.attendeeItemState.deleteMany({ where: { attendee_id: { startsWith: "att-bulk-revoke-pass-" } } });
    await prisma.attendee.deleteMany({ where: { id: { startsWith: "att-bulk-revoke-pass-" } } });
  });

  async function seedRegistered(ids: string[], overrides: Partial<{ admitted_at: Date; status: string }> = {}) {
    await prisma.attendee.createMany({
      data: ids.map((id) => ({
        id,
        event_id: EVENT_A,
        email: `${id}@example.com`,
        name: `Bulk Revoke Pass ${id}`,
        token_hash: hashToken(generateToken()),
        token_enc: encryptToString(generateToken()),
        ...overrides,
      })),
    });
  }

  it("revokes the pass for every requested attendee and writes per-attendee pass_revoked logs", async () => {
    const ids = ["att-bulk-revoke-pass-1", "att-bulk-revoke-pass-2"];
    await seedRegistered(ids);

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-pass`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: ids }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revoked: 2, skipped: 0, errored: 0 });

    const after = await prisma.attendee.findMany({ where: { id: { in: ids } }, select: { status: true } });
    expect(after.every((a) => a.status === "revoked")).toBe(true);

    const logs = await prisma.attendeeActionLog.findMany({
      where: { attendee_id: { in: ids }, action_type: "pass_revoked" },
    });
    expect(logs).toHaveLength(2);
  });

  it("records an unexpected pass-revoke failure without raw error data", async () => {
    const id = "att-bulk-revoke-pass-log-failure";
    await seedRegistered([id]);
    resetSystemLogBufferForTest();
    const spy = vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(new Error("database failed for attendee@example.com"));
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-pass`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ attendeeIds: [id] }),
      });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ revoked: 0, skipped: 0, errored: 1 });
      const [entry] = querySystemLogs({ source: "admin", search: "bulk_attendee_action_failed" });
      expect(entry).toMatchObject({
        fields: {
          eventId: EVENT_A,
          attendeeId: id,
          action: "revoke_pass",
          actorUserId: adminId,
          actorEmail: EMAIL_ADMIN,
        },
      });
      expect(JSON.stringify(entry)).not.toContain("database failed");
      expect(JSON.stringify(entry)).not.toContain(`${id}@example.com`);
    } finally {
      spy.mockRestore();
    }
  });

  it("records a whole-request pass-revoke lookup failure without attendee data", async () => {
    resetSystemLogBufferForTest();
    const spy = vi.spyOn(prisma.attendee, "findMany").mockRejectedValueOnce(
      new Error("database failed for attendee@example.com"),
    );
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-pass`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ attendeeIds: [ATT_A1] }),
      });

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "server error" });
      const [entry] = querySystemLogs({ source: "admin", search: "bulk_attendee_action_failed" });
      expect(entry).toMatchObject({
        fields: {
          eventId: EVENT_A,
          attendeeCount: 1,
          action: "revoke_pass",
          actorUserId: adminId,
          actorEmail: EMAIL_ADMIN,
        },
      });
      expect(JSON.stringify(entry)).not.toContain("database failed");
      expect(JSON.stringify(entry)).not.toContain("attendee@example.com");
    } finally {
      spy.mockRestore();
    }
  });

  it("clears a stale admission when revoking the pass of a currently-admitted attendee, but leaves issued items alone", async () => {
    const attId = "att-bulk-revoke-pass-admitted";
    await seedRegistered([attId], { admitted_at: new Date("2026-10-01T10:00:00Z") });
    await getAttendeeCard(EVENT_A, attId, prisma);
    const giftbag = await prisma.eventItem.findFirstOrThrow({ where: { event_id: EVENT_A, key: "giftbag" } });
    await prisma.attendeeItemState.update({
      where: { attendee_id_event_item_id: { attendee_id: attId, event_item_id: giftbag.id } },
      data: { state: "issued" },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-pass`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: [attId] }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revoked: 1, skipped: 0, errored: 0 });

    const after = await prisma.attendee.findUniqueOrThrow({ where: { id: attId } });
    expect(after.status).toBe("revoked");
    expect(after.admitted_at).toBeNull();
    // Unlike bulk-revoke-checkin, revoking the pass alone must not sweep up already-handed-out
    // items (bot review, #457) - only the explicit "Revoke check-in" action does that.
    const item = await prisma.attendeeItemState.findFirst({
      where: { attendee_id: attId, event_item: { key: "giftbag" } },
    });
    expect(item?.state).toBe("issued");
  });

  it("counts an already-revoked or cancelled attendee as skipped instead of failing the request", async () => {
    const revokedId = "att-bulk-revoke-pass-already-revoked";
    const cancelledId = "att-bulk-revoke-pass-cancelled";
    const freshId = "att-bulk-revoke-pass-fresh";
    await seedRegistered([revokedId], { status: "revoked" });
    await seedRegistered([cancelledId], { status: "cancelled" });
    await seedRegistered([freshId]);

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-pass`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: [revokedId, cancelledId, freshId] }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revoked: 1, skipped: 2, errored: 0 });

    const cancelled = await prisma.attendee.findUniqueOrThrow({ where: { id: cancelledId } });
    expect(cancelled.status).toBe("cancelled");
  });

  it("rejects a malformed JSON body", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-pass`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: "{not json",
    });

    expect(res.status).toBe(400);
  });

  it("rejects an empty selection", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-pass`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: [] }),
    });

    expect(res.status).toBe(400);
  });

  it("returns 403 for an admin outside the event's organization", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_B}/attendees/bulk-revoke-pass`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: ["att-does-not-matter"] }),
    });

    expect(res.status).toBe(403);
  });

  it("rejects operator", async () => {
    const ids = ["att-bulk-revoke-pass-op"];
    await seedRegistered(ids);

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-pass`, {
      method: "POST",
      headers: { Cookie: opCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ attendeeIds: ids }),
    });

    expect(res.status).toBe(403);
    const after = await prisma.attendee.findUnique({ where: { id: ids[0] } });
    expect(after?.status).toBe("registered");
  });

  it("returns 403 when the event is archived", async () => {
    const ids = ["att-bulk-revoke-pass-archived"];
    await seedRegistered(ids);
    await prisma.event.update({ where: { id: EVENT_A }, data: { archived_at: new Date() } });
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-revoke-pass`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ attendeeIds: ids }),
      });
      expect(res.status).toBe(403);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe("event_archived");
      const after = await prisma.attendee.findUnique({ where: { id: ids[0] } });
      expect(after?.status).toBe("registered");
    } finally {
      await prisma.event.update({ where: { id: EVENT_A }, data: { archived_at: null } });
    }
  });
});

describe("PATCH /api/admin/events/:eventId/attendees/:id", () => {
  // admin:attendee-patch is scoped per-attendee (20/min) - this block's many tests reuse a
  // handful of shared fixture attendees (ATT_A2 etc.) across dozens of PATCH calls, which would
  // otherwise trip the limit purely as an artifact of running the whole suite back-to-back, not
  // from anything resembling real traffic (bot review's own rate-limit fix, PR3).
  beforeEach(() => rateLimitStore.reset());

  async function currentUpdatedAt(attendeeId: string): Promise<string> {
    const row = await prisma.attendee.findUniqueOrThrow({
      where: { id: attendeeId },
      select: { updated_at: true },
    });
    return row.updated_at.toISOString();
  }

  /** A bare attendee for the address tests: the only custom field of the event at this point of the file (shirt size)
   * is not required, so an attendee without answers can be saved. Later tests need that field, so it stays. */
  async function addAttendeeWithAddress(id: string, email: string): Promise<void> {
    await prisma.attendee.create({
      data: { id, event_id: EVENT_A, email, name: "Case Test", first_name: "Case", last_name: "Test" },
    });
  }

  it("returns 403 without updating a cross-event attendee", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_B1}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ first_name: "Must Not Update" }),
    });

    expect(res.status).toBe(403);
    expect(await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_B1 } })).toMatchObject({
      name: "Carol Cross",
    });
  });

  it("updates attendee and writes audit without leaking the new name value (PII-safe)", async () => {
    const expectedUpdatedAt = await currentUpdatedAt(ATT_A2);
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        first_name: "Bob Updated",
        expected_updated_at: expectedUpdatedAt,
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { name: string };
    // last_name "Beta" is untouched by this first_name-only patch and stays in `name`.
    expect(body.name).toBe("Bob Updated Beta");

    const log = await prisma.attendeeActionLog.findFirst({
      where: { attendee_id: ATT_A2, action_type: "attendee_edited" },
      orderBy: { created_at: "desc" },
    });
    expect(log).not.toBeNull();
    const meta = log!.metadata as { fields?: string[] };
    // Only first_name was patched - last_name must not appear, or the activity timeline
    // (which renders every entry in metadata.fields) falsely implies it changed too (bot
    // review).
    expect(meta.fields).toContain("first_name");
    expect(meta.fields).not.toContain("last_name");
    // first_name/last_name are deliberately never in LOGGED_VALUE_FIELDS - only the fixed
    // business/contact fields below (email/company/department/ticket_type) get their value
    // logged (PO review).
    expect(JSON.stringify(meta)).not.toContain("Bob Updated");
  });

  it("updates attendee when only last_name is patched (first_name untouched)", async () => {
    const created = await prisma.attendee.create({
      data: {
        id: "att-admin-last-name-only",
        event_id: EVENT_A,
        email: "last-name-only@example.com",
        name: "Original Guest",
        first_name: "Original",
        last_name: "Guest",
      },
    });
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${created.id}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        last_name: "UpdatedGuest",
        expected_updated_at: created.updated_at.toISOString(),
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { name: string; first_name: string; last_name: string };
    expect(body.first_name).toBe("Original");
    expect(body.last_name).toBe("UpdatedGuest");
    expect(body.name).toBe("Original UpdatedGuest");

    // Only last_name actually changed - the audit trail (and the activity timeline that
    // renders it) must not claim first_name changed too (bot review).
    const log = await prisma.attendeeActionLog.findFirst({
      where: { attendee_id: created.id, action_type: "attendee_edited" },
      orderBy: { created_at: "desc" },
    });
    const meta = log!.metadata as { fields?: string[] };
    expect(meta.fields).toContain("last_name");
    expect(meta.fields).not.toContain("first_name");
  });

  it("rejects a partial name patch on a legacy attendee (both split fields still null) - would silently drop half of `name` (Codex review, PR790)", async () => {
    const legacy = await prisma.attendee.create({
      data: {
        id: "att-admin-legacy-name-partial",
        event_id: EVENT_A,
        email: "legacy-partial@example.com",
        name: "Zhang Wei",
        first_name: null,
        last_name: null,
      },
    });
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${legacy.id}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        first_name: "Wei",
        expected_updated_at: legacy.updated_at.toISOString(),
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("legacy_name_requires_both_fields");

    const after = await prisma.attendee.findUniqueOrThrow({ where: { id: legacy.id } });
    expect(after.name).toBe("Zhang Wei");
    expect(after.first_name).toBeNull();
    expect(after.last_name).toBeNull();
  });

  it("migrates a legacy attendee when both first_name and last_name are patched together", async () => {
    const legacy = await prisma.attendee.create({
      data: {
        id: "att-admin-legacy-name-full",
        event_id: EVENT_A,
        email: "legacy-full@example.com",
        name: "Zhang Wei",
        first_name: null,
        last_name: null,
      },
    });
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${legacy.id}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        first_name: "Wei",
        last_name: "Zhang",
        expected_updated_at: legacy.updated_at.toISOString(),
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { name: string; first_name: string; last_name: string };
    expect(body.first_name).toBe("Wei");
    expect(body.last_name).toBe("Zhang");
    expect(body.name).toBe("Wei Zhang");
  });

  it("logs before/after values for the approved safe subset - email/company/department/ticket_type (PO review)", async () => {
    // Explicit known starting state, not whatever earlier tests in this file left ATT_A2 in -
    // company/department can resolve from custom_data (operator-parity sync), so a value read
    // straight off the scalar columns wouldn't reliably match what computePatchChanges compares.
    await prisma.attendee.update({
      where: { id: ATT_A2 },
      data: {
        email: "bob@example.com",
        company: "Beta Ltd",
        custom_data: { company: "Beta Ltd" },
        department: null,
        ticket_type: "standard",
      },
    });
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "bob-value-logged@example.com",
        company: "Beta Value-Logged Co",
        department: "Value-Logged Dept",
        ticket_type: "vip",
        expected_updated_at: await currentUpdatedAt(ATT_A2),
      }),
    });
    expect(res.status).toBe(200);

    const log = await prisma.attendeeActionLog.findFirst({
      where: { attendee_id: ATT_A2, action_type: "attendee_edited" },
      orderBy: { created_at: "desc" },
    });
    expect(log).not.toBeNull();
    const meta = log!.metadata as {
      field_changes?: Record<string, { from: string | null; to: string | null }>;
    };
    expect(meta.field_changes?.email).toEqual({
      from: "bob@example.com",
      to: "bob-value-logged@example.com",
    });
    expect(meta.field_changes?.company).toEqual({ from: "Beta Ltd", to: "Beta Value-Logged Co" });
    expect(meta.field_changes?.department).toEqual({ from: null, to: "Value-Logged Dept" });
    expect(meta.field_changes?.ticket_type).toEqual({ from: "standard", to: "vip" });
    // custom_data field edits stay values-never-logged even in the same request shape -
    // covered by "audits custom_data field names without PII values" below.
    expect(meta.field_changes?.name).toBeUndefined();
  });

  it("returns 409 on email conflict", async () => {
    const expectedUpdatedAt = await currentUpdatedAt(ATT_A2);
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "anna@example.com",
        expected_updated_at: expectedUpdatedAt,
      }),
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("email_conflict");
  });

  it("saves a changed address in lower case, without the spaces around it", async () => {
    await addAttendeeWithAddress("att-admin-case-lower", "case-lower@example.com");
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/att-admin-case-lower`, {
        method: "PATCH",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({
          email: " Case.Changed@Example.COM ",
          expected_updated_at: await currentUpdatedAt("att-admin-case-lower"),
        }),
      });
      expect(res.status).toBe(200);
      expect(((await res.json()) as { email: string }).email).toBe("case.changed@example.com");
      const stored = await prisma.attendee.findUniqueOrThrow({ where: { id: "att-admin-case-lower" } });
      expect(stored.email).toBe("case.changed@example.com");
    } finally {
      await prisma.attendee.deleteMany({ where: { id: "att-admin-case-lower" } });
    }
  });

  it("returns 409 for an address that another attendee holds in other letters", async () => {
    // Saved before addresses were lower-cased: the unique index sees another spelling, so only the check can refuse it.
    await addAttendeeWithAddress("att-admin-case-legacy", "Case.Legacy@Example.com");
    await addAttendeeWithAddress("att-admin-case-target", "case-target@example.com");
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/att-admin-case-target`, {
        method: "PATCH",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "case.legacy@example.com",
          expected_updated_at: await currentUpdatedAt("att-admin-case-target"),
        }),
      });
      expect(res.status).toBe(409);
      expect(((await res.json()) as { error: string }).error).toBe("email_conflict");
      const stored = await prisma.attendee.findUniqueOrThrow({ where: { id: "att-admin-case-target" } });
      expect(stored.email).toBe("case-target@example.com");
    } finally {
      await prisma.attendee.deleteMany({ where: { id: { in: ["att-admin-case-legacy", "att-admin-case-target"] } } });
    }
  });

  it("does not take an underscore in a new address for any other character", async () => {
    // A case-insensitive match written as a pattern (ILIKE) would read `wild_card` as `wildxcard`.
    await addAttendeeWithAddress("att-admin-wild-other", "wildxcard@example.com");
    await addAttendeeWithAddress("att-admin-wild-target", "wild-target@example.com");
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/att-admin-wild-target`, {
        method: "PATCH",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "wild_card@example.com",
          expected_updated_at: await currentUpdatedAt("att-admin-wild-target"),
        }),
      });
      expect(res.status).toBe(200);
      const stored = await prisma.attendee.findUniqueOrThrow({ where: { id: "att-admin-wild-target" } });
      expect(stored.email).toBe("wild_card@example.com");
    } finally {
      await prisma.attendee.deleteMany({ where: { id: { in: ["att-admin-wild-other", "att-admin-wild-target"] } } });
    }
  });

  it("lets an attendee whose address has capitals save it in lower case", async () => {
    // The check leaves the attendee itself out: tidying one's own address is not a conflict.
    await addAttendeeWithAddress("att-admin-case-self", "Case.Self@Example.com");
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/att-admin-case-self`, {
        method: "PATCH",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "case.self@example.com",
          expected_updated_at: await currentUpdatedAt("att-admin-case-self"),
        }),
      });
      expect(res.status).toBe(200);
      const stored = await prisma.attendee.findUniqueOrThrow({ where: { id: "att-admin-case-self" } });
      expect(stored.email).toBe("case.self@example.com");
    } finally {
      await prisma.attendee.deleteMany({ where: { id: "att-admin-case-self" } });
    }
  });

  it("rejects a ticket_type not in the event's catalog (batch 04 / #351)", async () => {
    // Asserts the row is unchanged, not any specific value - other tests in this file mutate
    // ATT_A2's ticket_type, so hardcoding an expected "before" value here is order-dependent.
    const before = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_A2 } });
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        ticket_type: "bogus-type",
        expected_updated_at: await currentUpdatedAt(ATT_A2),
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("unknown_ticket_type");

    const row = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_A2 } });
    expect(row.ticket_type).toBe(before.ticket_type);
  });

  it("clears ticket_type to null instead of persisting an empty string (CodeRabbit review)", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        ticket_type: "",
        expected_updated_at: await currentUpdatedAt(ATT_A2),
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ticket_type: string | null };
    expect(body.ticket_type).toBeNull();

    const row = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_A2 } });
    expect(row.ticket_type).toBeNull();
  });

  it("preserves extra custom_data keys when custom attribute is edited", async () => {
    await prisma.attendee.update({
      where: { id: ATT_A2 },
      data: {
        custom_data: { agency_ref: "REF-001", shirt_size: "M" },
      },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        custom_data_fields: { shirt_size: "L" },
        expected_updated_at: await currentUpdatedAt(ATT_A2),
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { custom_data: { shirt_size?: string; agency_ref?: string } };
    expect(body.custom_data.shirt_size).toBe("L");

    const row = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_A2 } });
    const cd = row.custom_data as { agency_ref?: string; shirt_size?: string };
    expect(cd.agency_ref).toBe("REF-001");
    expect(cd.shirt_size).toBe("L");
  });

  it("accepts custom_data_fields values up to 100 characters", async () => {
    const longValue = "x".repeat(100);
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        custom_data_fields: { shirt_size: longValue },
        expected_updated_at: await currentUpdatedAt(ATT_A2),
      }),
    });
    expect(res.status).toBe(200);
  });

  it("rejects an email in the namespace reserved for erased attendees, on edit and on create", async () => {
    const patch = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "erased-someone@erased.invalid", expected_updated_at: await currentUpdatedAt(ATT_A2) }),
    });
    expect(patch.status).toBe(400);
    expect(await patch.json()).toMatchObject({ error: "validation_failed" });

    const create = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "Erased-X@erased.invalid", first_name: "Re", last_name: "Served" }),
    });
    expect(create.status).toBe(400);
  });

  it("rejects custom_data_fields values over 100 characters", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        custom_data_fields: { shirt_size: "x".repeat(101) },
        expected_updated_at: await currentUpdatedAt(ATT_A2),
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("validation_failed");
  });

  it.each([
    ["uppercase", { Shirt_size: "M" }],
    ["hyphenated", { "shirt-size": "M" }],
    ["over 60 chars", { ["a".repeat(61)]: "M" }],
  ])("rejects custom_data_fields with invalid key (%s)", async (_label, custom_data_fields) => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        custom_data_fields,
        expected_updated_at: await currentUpdatedAt(ATT_A2),
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("validation_failed");
  });

  it("writes jacket_size under correct key and check-in card shows parity", async () => {
    await prisma.eventCustomField.upsert({
      where: { event_id_source_field: { event_id: EVENT_A, source_field: "jacket_size" } },
      create: { event_id: EVENT_A, source_field: "jacket_size", label: "Jacket size" },
      update: {},
    });
    await prisma.eventItem.updateMany({
      where: { event_id: EVENT_A, key: "giftbag" },
      data: {
        config: { content_fields: ["jacket_size"] },
      },
    });
    await prisma.attendee.update({
      where: { id: ATT_A2 },
      data: { custom_data: { jacket_size: "M" } },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        custom_data_fields: { jacket_size: "L" },
        expected_updated_at: await currentUpdatedAt(ATT_A2),
      }),
    });
    expect(res.status).toBe(200);

    const row = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_A2 } });
    const cd = row.custom_data as { jacket_size?: string; shirt_size?: string };
    expect(cd.jacket_size).toBe("L");
    expect(cd.shirt_size).toBeUndefined();

    const card = await getAttendeeCard(EVENT_A, ATT_A2, prisma);
    const giftbag = card!.items.find((i) => i.key === "giftbag");
    expect(giftbag?.detail).toBe("Jacket size: L");
  });

  it("returns 400 for unknown custom_data_fields key", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        custom_data_fields: { hacker_field: "x" },
        expected_updated_at: await currentUpdatedAt(ATT_A2),
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("unknown_custom_data_field");
  });

  it("rejects invalid select option and missing required field", async () => {
    await prisma.eventCustomField.update({
      where: { event_id_source_field: { event_id: EVENT_A, source_field: "shirt_size" } },
      data: { label: "Size", type: "select", required: true, options: ["S", "M", "L"] },
    });

    const invalidOption = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        custom_data_fields: { shirt_size: "XL" },
        expected_updated_at: await currentUpdatedAt(ATT_A2),
      }),
    });
    expect(invalidOption.status).toBe(400);
    expect((await invalidOption.json()) as { error: string; field?: string }).toEqual({
      error: "validation_failed",
      field: "shirt_size",
    });

    const clearRequired = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        custom_data_fields: { shirt_size: null },
        expected_updated_at: await currentUpdatedAt(ATT_A2),
      }),
    });
    expect(clearRequired.status).toBe(400);
    expect((await clearRequired.json()) as { error: string; field?: string }).toEqual({
      error: "required_custom_data_field_missing",
      field: "shirt_size",
    });
  });

  it("removes an optional custom attribute when the operator clears it", async () => {
    await prisma.eventCustomField.update({
      where: { event_id_source_field: { event_id: EVENT_A, source_field: "shirt_size" } },
      data: { required: false },
    });
    await prisma.eventCustomField.upsert({
      where: { event_id_source_field: { event_id: EVENT_A, source_field: "accessibility_note" } },
      create: {
        event_id: EVENT_A,
        source_field: "accessibility_note",
        label: "Accessibility note",
      },
      update: { required: false },
    });
    await prisma.attendee.update({
      where: { id: ATT_A2 },
      data: { custom_data: { accessibility_note: "Step-free access", agency_ref: "REF-001" } },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        custom_data_fields: { accessibility_note: null },
        expected_updated_at: await currentUpdatedAt(ATT_A2),
      }),
    });

    expect(res.status).toBe(200);
    const row = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_A2 } });
    expect(row.custom_data).toEqual({ agency_ref: "REF-001" });
  });

  it("rejects profile-only PATCH when required custom_data is missing", async () => {
    await prisma.eventCustomField.update({
      where: { event_id_source_field: { event_id: EVENT_A, source_field: "shirt_size" } },
      data: { label: "Size", type: "select", required: true, options: ["S", "M", "L"] },
    });
    await prisma.attendee.update({
      where: { id: ATT_A2 },
      data: { custom_data: {} },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        first_name: "Bob Renamed",
        expected_updated_at: await currentUpdatedAt(ATT_A2),
      }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()) as { error: string; field?: string }).toEqual({
      error: "required_custom_data_field_missing",
      field: "shirt_size",
    });
  });

  it("rejects RSVP-only PATCH when required custom_data is missing", async () => {
    await prisma.eventCustomField.update({
      where: { event_id_source_field: { event_id: EVENT_A, source_field: "shirt_size" } },
      data: { label: "Size", type: "select", required: true, options: ["S", "M", "L"] },
    });
    await prisma.attendee.update({
      where: { id: ATT_A2 },
      data: { custom_data: {}, rsvp_status: "none" },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        rsvp_status: "confirmed",
        expected_updated_at: await currentUpdatedAt(ATT_A2),
      }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()) as { error: string; field?: string }).toEqual({
      error: "required_custom_data_field_missing",
      field: "shirt_size",
    });
  });

  it("rejects profile-only PATCH when stored custom_data is invalid for config", async () => {
    await prisma.eventCustomField.update({
      where: { event_id_source_field: { event_id: EVENT_A, source_field: "shirt_size" } },
      data: { label: "Size", type: "select", required: true, options: ["S", "M", "L"] },
    });
    await prisma.attendee.update({
      where: { id: ATT_A2 },
      data: { custom_data: { shirt_size: "XL" } },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        first_name: "Bob With Legacy Size",
        expected_updated_at: await currentUpdatedAt(ATT_A2),
      }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()) as { error: string; field?: string }).toEqual({
      error: "validation_failed",
      field: "shirt_size",
    });

    await prisma.eventCustomField.update({
      where: { event_id_source_field: { event_id: EVENT_A, source_field: "shirt_size" } },
      data: { required: false },
    });
    await prisma.attendee.update({ where: { id: ATT_A2 }, data: { custom_data: {} } });
  });

  it("PATCH normalizes boolean custom_data aliases to true/false", async () => {
    await prisma.eventCustomField.upsert({
      where: { event_id_source_field: { event_id: EVENT_A, source_field: "lunch" } },
      create: { event_id: EVENT_A, source_field: "lunch", label: "Lunch", type: "boolean" },
      update: {},
    });
    await prisma.attendee.update({
      where: { id: ATT_A1 },
      data: { custom_data: { lunch: "false" } },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A1}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        expected_updated_at: await currentUpdatedAt(ATT_A1),
        custom_data_fields: { lunch: "yes" },
      }),
    });
    expect(res.status).toBe(200);
    const row = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_A1 } });
    expect((row.custom_data as { lunch?: string }).lunch).toBe("true");
  });

  it("audits custom_data field names without PII values", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        custom_data_fields: { jacket_size: "SecretSize" },
        expected_updated_at: await currentUpdatedAt(ATT_A2),
      }),
    });
    expect(res.status).toBe(200);

    const log = await prisma.attendeeActionLog.findFirst({
      where: { attendee_id: ATT_A2, action_type: "attendee_edited" },
      orderBy: { created_at: "desc" },
    });
    const meta = log!.metadata as { fields?: string[] };
    expect(meta.fields).toContain("jacket_size");
    expect(JSON.stringify(meta)).not.toContain("SecretSize");
  });

  it("includes registry fields not referenced by any item's content_fields", async () => {
    await prisma.eventCustomField.create({
      data: { event_id: EVENT_A, source_field: "sock_size", label: "Socks size" },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        custom_data_fields: { sock_size: "42" },
        expected_updated_at: await currentUpdatedAt(ATT_A2),
      }),
    });
    expect(res.status).toBe(200);

    const row = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_A2 } });
    const cd = row.custom_data as { sock_size?: string };
    expect(cd.sock_size).toBe("42");
  });

  it("syncs company edits into custom_data for operator parity", async () => {
    await prisma.attendee.update({
      where: { id: ATT_A2 },
      data: { company: null, custom_data: { company: "Old JSON Co" } },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        company: "New Admin Co",
        expected_updated_at: await currentUpdatedAt(ATT_A2),
      }),
    });
    expect(res.status).toBe(200);

    const row = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_A2 } });
    expect(row.company).toBe("New Admin Co");
    const cd = row.custom_data as { company?: string };
    expect(cd.company).toBe("New Admin Co");
  });

  describe("a company or a department over 200 characters", () => {
    const ATT_LONG = "att-admin-over-limit";
    // The catalog holds a value of exactly 200 characters; one more is derived.
    const atTheLimit = SYNTHETIC_COMPANIES.max200;
    const overTheLimit = `${SYNTHETIC_COMPANIES.max200}x`;

    beforeEach(async () => {
      // What a file import stored before it checked the length.
      await prisma.attendee.create({
        data: {
          id: ATT_LONG,
          event_id: EVENT_A,
          email: "over-limit@example.com",
          name: "Over Limit",
          first_name: "Over",
          last_name: "Limit",
          company: overTheLimit,
          department: overTheLimit,
        },
      });
    });

    afterEach(async () => {
      await prisma.attendee.deleteMany({ where: { id: ATT_LONG } });
    });

    async function patchLong(body: Record<string, unknown>): Promise<Response> {
      return app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_LONG}`, {
        method: "PATCH",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, expected_updated_at: await currentUpdatedAt(ATT_LONG) }),
      });
    }

    it("still lets staff edit the attendee when the edit leaves the long values alone", async () => {
      const res = await patchLong({ first_name: "Renamed" });

      expect(res.status).toBe(200);
      const row = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_LONG } });
      expect(row).toMatchObject({ first_name: "Renamed", company: overTheLimit, department: overTheLimit });
    });

    it("refuses an edit that keeps a company or a department over the limit, and changes nothing", async () => {
      for (const body of [{ company: overTheLimit }, { department: overTheLimit }]) {
        const res = await patchLong(body);
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ error: "validation_failed" });
      }
      const row = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_LONG } });
      expect(row).toMatchObject({ company: overTheLimit, department: overTheLimit });
    });

    it("takes a company and a department cut to exactly 200 characters", async () => {
      const res = await patchLong({ company: atTheLimit, department: atTheLimit });

      expect(res.status).toBe(200);
      const row = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_LONG } });
      expect(row).toMatchObject({ company: atTheLimit, department: atTheLimit });
    });

    it("counts an emoji as one character, the way the import does", async () => {
      const rocket = "\u{1F680}";
      expect((await patchLong({ company: rocket.repeat(201) })).status).toBe(400);
      expect((await patchLong({ company: rocket.repeat(200) })).status).toBe(200);
    });
  });

  it("returns 409 stale_write when expected_updated_at is stale", async () => {
    const staleUpdatedAt = await currentUpdatedAt(ATT_A2);

    const first = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        first_name: "Stale Test First",
        expected_updated_at: staleUpdatedAt,
      }),
    });
    expect(first.status).toBe(200);

    const second = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        first_name: "Stale Test Second",
        expected_updated_at: staleUpdatedAt,
      }),
    });
    expect(second.status).toBe(409);
    const body = (await second.json()) as { error: string };
    expect(body.error).toBe("stale_write");

    const row = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_A2 } });
    // last_name "Beta" is untouched by this first_name-only patch and stays in `name`.
    expect(row.name).toBe("Stale Test First Beta");
  });

  it("allows no-op PATCH without expected_updated_at", async () => {
    const beforeLogs = await prisma.attendeeActionLog.count({
      where: { attendee_id: ATT_A2, action_type: "attendee_edited" },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);

    const afterLogs = await prisma.attendeeActionLog.count({
      where: { attendee_id: ATT_A2, action_type: "attendee_edited" },
    });
    expect(afterLogs).toBe(beforeLogs);
  });

  it("allows no-op PATCH with only expected_updated_at", async () => {
    const expectedUpdatedAt = await currentUpdatedAt(ATT_A2);
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ expected_updated_at: expectedUpdatedAt }),
    });
    expect(res.status).toBe(200);
  });

  it("returns 400 when expected_updated_at is missing for a real change", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ department: "Ops" }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("validation_failed");
  });

  describe("auto-push to the already-issued wallet pass on save", () => {
    const WP_EVENT = "evt-admin-att-wallet-push";
    const WP_ATTENDEE = "att-admin-att-wallet-push";
    const WP_PROVIDER_PASS_ID = `pc-${WP_ATTENDEE}`;

    beforeAll(async () => {
      const token = generateToken();
      await prisma.event.create({
        data: {
          id: WP_EVENT,
          title: "Attendee Wallet Push Gala",
          slug: "attendee-wallet-push-gala",
          date: new Date("2026-11-01"),
          organization_id: ORG_A,
          wallet_template_id: "tmpl-attendee-push",
          wallet_api_key_enc: encryptToString("attendee-push-api-key"),
          // Maps first_name -> first_name so this describe block's first_name-change tests below
          // stay true-positive under the new isWalletFieldMappingRelevant gate in
          // pushWalletUpdateOnAttendeeChangeBestEffort (a wallet-relevant field only actually
          // pushes once an admin has mapped its placeholder to a PassCreator field).
          wallet_field_mapping: { fn: "first_name" },
        },
      });
      await prisma.attendee.create({
        data: {
          id: WP_ATTENDEE,
          event_id: WP_EVENT,
          email: "attendee-wallet-push@example.com",
          name: "Wallet Push Attendee",
          first_name: "Wallet",
          last_name: "Push Attendee",
          token_hash: hashToken(token),
          token_enc: encryptToString(token),
        },
      });
    });

    afterAll(async () => {
      await prisma.walletPass.deleteMany({ where: { attendee_id: WP_ATTENDEE } });
      await prisma.attendee.deleteMany({ where: { id: WP_ATTENDEE } });
      await prisma.event.deleteMany({ where: { id: WP_EVENT } });
    });

    // Restores both the event's wallet config and the pass's status to a known-good baseline
    // before every test - individual tests below deliberately flip one or the other to exercise
    // a specific guard branch.
    beforeEach(async () => {
      await prisma.walletPass.upsert({
        where: { attendee_id: WP_ATTENDEE },
        create: {
          attendee_id: WP_ATTENDEE,
          provider: "passcreator",
          provider_pass_id: WP_PROVIDER_PASS_ID,
          status: "active",
        },
        update: { status: "active", provider_pass_id: WP_PROVIDER_PASS_ID, last_error_code: null },
      });
      await prisma.event.update({
        where: { id: WP_EVENT },
        data: {
          wallet_enabled: true,
          wallet_template_id: "tmpl-attendee-push",
          wallet_api_key_enc: encryptToString("attendee-push-api-key"),
        },
      });
    });

    async function patchWpAttendee(body: Record<string, unknown>) {
      const expectedUpdatedAt = await currentUpdatedAt(WP_ATTENDEE);
      return app.request(`/api/admin/events/${WP_EVENT}/attendees/${WP_ATTENDEE}`, {
        method: "PATCH",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, expected_updated_at: expectedUpdatedAt }),
      });
    }

    it("pushes to the already-issued active pass when a wallet-relevant field (first_name) changes", async () => {
      const updateSpy = vi.spyOn(PassCreatorClient.prototype, "updatePass").mockResolvedValue({
        providerPassId: WP_PROVIDER_PASS_ID,
        appleUrl: "https://pc.test/apple/attendee-pushed",
        androidUrl: "https://pc.test/android/attendee-pushed",
      });
      try {
        const res = await patchWpAttendee({ first_name: "Renamed" });
        expect(res.status).toBe(200);
        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(updateSpy.mock.calls[0]?.[0]).toBe(WP_PROVIDER_PASS_ID);

        // Awaited synchronously (not job-based, unlike the event-wide triggers) - the response
        // already reflects the fresh push, no polling needed. Asserted on the response body
        // itself (not just the DB row) - walletPassMaybeStale's re-read is what makes this true;
        // a regression there would leave the response showing the pre-push snapshot even though
        // the DB is correct (bot review, mirroring the existing statusChange-cascade coverage).
        const body = (await res.json()) as { wallet_pass: { apple_url: string | null } | null };
        expect(body.wallet_pass?.apple_url).toBe("https://pc.test/apple/attendee-pushed");

        const pass = await prisma.walletPass.findUnique({ where: { attendee_id: WP_ATTENDEE } });
        expect(pass?.apple_url).toBe("https://pc.test/apple/attendee-pushed");
      } finally {
        updateSpy.mockRestore();
      }
    });

    // Regression (bot review): Attendee.name (fed into the full_name placeholder) is rebuilt from
    // first_name/last_name on every split-name edit - a template mapping only full_name (the
    // common case) must still see a first_name-only edit as relevant, not just one that maps
    // first_name itself.
    it("pushes when first_name changes even though only full_name (not first_name) is mapped", async () => {
      await prisma.event.update({ where: { id: WP_EVENT }, data: { wallet_field_mapping: { n: "full_name" } } });
      const updateSpy = vi.spyOn(PassCreatorClient.prototype, "updatePass").mockResolvedValue({
        providerPassId: WP_PROVIDER_PASS_ID,
        appleUrl: "https://pc.test/apple/full-name-only",
        androidUrl: "https://pc.test/android/full-name-only",
      });
      try {
        const res = await patchWpAttendee({ first_name: "Renamed Again" });
        expect(res.status).toBe(200);
        expect(updateSpy).toHaveBeenCalledTimes(1);
      } finally {
        updateSpy.mockRestore();
        await prisma.event.update({ where: { id: WP_EVENT }, data: { wallet_field_mapping: { fn: "first_name" } } });
      }
    });

    it("still pushes the content change when the same PATCH also revokes the pass (bot review, Codex)", async () => {
      // Regression for a race Codex flagged: the status cascade (revoke) runs before the
      // content-push guard, so a plain active-only check would see the pass as already voided by
      // the time it re-reads it and silently drop the content change - leaving the pass stale
      // forever, since a later status-only restore never rebuilds content either. The fix lets the
      // content push through when this same request is the one that just voided the pass.
      const voidSpy = vi.spyOn(PassCreatorClient.prototype, "voidPass").mockResolvedValue(undefined);
      const updateSpy = vi.spyOn(PassCreatorClient.prototype, "updatePass").mockResolvedValue({
        providerPassId: WP_PROVIDER_PASS_ID,
        appleUrl: "https://pc.test/apple/pushed-while-revoking",
        androidUrl: "https://pc.test/android/pushed-while-revoking",
      });
      try {
        const res = await patchWpAttendee({ status: "revoked", first_name: "Renamed While Revoking" });
        expect(res.status).toBe(200);
        expect(voidSpy).toHaveBeenCalledWith(WP_PROVIDER_PASS_ID);
        expect(updateSpy).toHaveBeenCalledWith(WP_PROVIDER_PASS_ID, expect.anything());

        const body = (await res.json()) as {
          wallet_pass: { status: string; apple_url: string | null } | null;
        };
        expect(body.wallet_pass?.status).toBe("voided");
        expect(body.wallet_pass?.apple_url).toBe("https://pc.test/apple/pushed-while-revoking");

        const pass = await prisma.walletPass.findUnique({ where: { attendee_id: WP_ATTENDEE } });
        expect(pass?.status).toBe("voided");
        expect(pass?.apple_url).toBe("https://pc.test/apple/pushed-while-revoking");
      } finally {
        voidSpy.mockRestore();
        updateSpy.mockRestore();
        await prisma.attendee.update({ where: { id: WP_ATTENDEE }, data: { status: "registered" } });
      }
    });

    it("never calls the provider for a pass removed at the provider, even when the same PATCH revokes the attendee and renames them", async () => {
      // A removed pass no longer exists at the provider. The "revoked in this request" override that
      // lets a content change through for a just-voided pass must not apply to it: there is nothing
      // to void (the cascade skips it) and nothing to update.
      // The PATCH below must really revoke: without a registered attendee to start from, it would
      // carry no status change, the "revoked in this request" override would stay off, and the test
      // would pass without the fix (a preceding test can leave the attendee revoked).
      await prisma.attendee.update({ where: { id: WP_ATTENDEE }, data: { status: "registered" } });
      await prisma.walletPass.update({
        where: { attendee_id: WP_ATTENDEE },
        data: { status: "voided", voided_at: new Date(), provider_removed_at: new Date("2026-09-20T10:00:00Z") },
      });
      const voidSpy = vi.spyOn(PassCreatorClient.prototype, "voidPass").mockResolvedValue(undefined);
      const updateSpy = vi.spyOn(PassCreatorClient.prototype, "updatePass").mockResolvedValue({
        providerPassId: WP_PROVIDER_PASS_ID,
        appleUrl: "https://pc.test/apple/should-not-happen",
        androidUrl: "https://pc.test/android/should-not-happen",
      });
      try {
        const res = await patchWpAttendee({ status: "revoked", first_name: "Renamed After Removal" });

        expect(res.status).toBe(200);
        // Proof that the revoke really happened in this request.
        expect((await prisma.attendee.findUniqueOrThrow({ where: { id: WP_ATTENDEE } })).status).toBe("revoked");
        expect(voidSpy).not.toHaveBeenCalled();
        expect(updateSpy).not.toHaveBeenCalled();
        const pass = await prisma.walletPass.findUniqueOrThrow({ where: { attendee_id: WP_ATTENDEE } });
        expect(pass.status).toBe("voided");
        expect(pass.provider_removed_at).not.toBeNull();
        expect(pass.apple_url).not.toBe("https://pc.test/apple/should-not-happen");
      } finally {
        voidSpy.mockRestore();
        updateSpy.mockRestore();
        await prisma.walletPass.update({ where: { attendee_id: WP_ATTENDEE }, data: { provider_removed_at: null } });
        await prisma.attendee.update({ where: { id: WP_ATTENDEE }, data: { status: "registered" } });
      }
    });

    it("does not push when only an unrelated field (rsvp_status) changes", async () => {
      const updateSpy = vi.spyOn(PassCreatorClient.prototype, "updatePass").mockResolvedValue({
        providerPassId: WP_PROVIDER_PASS_ID,
        appleUrl: "https://pc.test/apple/unexpected",
        androidUrl: "https://pc.test/android/unexpected",
      });
      try {
        const res = await patchWpAttendee({ rsvp_status: "confirmed" });
        expect(res.status).toBe(200);
        expect(updateSpy).not.toHaveBeenCalled();
      } finally {
        updateSpy.mockRestore();
      }
    });

    it("does not push when a wallet-relevant field changes but its placeholder isn't mapped (department, only first_name mapped)", async () => {
      const updateSpy = vi.spyOn(PassCreatorClient.prototype, "updatePass").mockResolvedValue({
        providerPassId: WP_PROVIDER_PASS_ID,
        appleUrl: "https://pc.test/apple/unexpected",
        androidUrl: "https://pc.test/android/unexpected",
      });
      try {
        const res = await patchWpAttendee({ department: "Ops" });
        expect(res.status).toBe(200);
        expect(updateSpy).not.toHaveBeenCalled();
      } finally {
        updateSpy.mockRestore();
      }
    });

    it("does not push when the wallet pass is voided", async () => {
      await prisma.walletPass.update({ where: { attendee_id: WP_ATTENDEE }, data: { status: "voided" } });
      const updateSpy = vi.spyOn(PassCreatorClient.prototype, "updatePass").mockResolvedValue({
        providerPassId: WP_PROVIDER_PASS_ID,
        appleUrl: "https://pc.test/apple/unexpected",
        androidUrl: "https://pc.test/android/unexpected",
      });
      try {
        const res = await patchWpAttendee({ first_name: "Should Not Push" });
        expect(res.status).toBe(200);
        expect(updateSpy).not.toHaveBeenCalled();
      } finally {
        updateSpy.mockRestore();
      }
    });

    it.each([
      ["wallet_enabled is false", { wallet_enabled: false }],
      ["wallet_template_id is missing", { wallet_template_id: null }],
      ["wallet_api_key_enc is missing", { wallet_api_key_enc: null }],
    ])("does not push when %s (guard)", async (_label, unconfigured) => {
      await prisma.event.update({ where: { id: WP_EVENT }, data: unconfigured });
      const updateSpy = vi.spyOn(PassCreatorClient.prototype, "updatePass").mockResolvedValue({
        providerPassId: WP_PROVIDER_PASS_ID,
        appleUrl: "https://pc.test/apple/unexpected",
        androidUrl: "https://pc.test/android/unexpected",
      });
      try {
        const res = await patchWpAttendee({ first_name: "Should Not Push Either" });
        expect(res.status).toBe(200);
        expect(updateSpy).not.toHaveBeenCalled();
      } finally {
        updateSpy.mockRestore();
      }
    });

    it("still saves the field change (200) when the push itself fails", async () => {
      resetSystemLogBufferForTest();
      const updateSpy = vi
        .spyOn(PassCreatorClient.prototype, "updatePass")
        .mockRejectedValue(new Error("provider outage"));
      try {
        const res = await patchWpAttendee({ first_name: "Still Saved" });
        expect(res.status).toBe(200);
        const body = (await res.json()) as { first_name: string };
        expect(body.first_name).toBe("Still Saved");

        const [entry] = querySystemLogs({ source: "admin", search: "wallet_attendee_change_push_failed" });
        expect(entry).toMatchObject({
          level: "error",
          source: "admin",
          message: "wallet_attendee_change_push_failed",
          fields: { eventId: WP_EVENT, attendeeId: WP_ATTENDEE },
        });
      } finally {
        updateSpy.mockRestore();
      }
    });
  });
});

describe("POST /api/admin/events/:eventId/attendees/:id/resend", () => {
  it("creates resend delivery and audit; alternate to does not change email", async () => {
    const before = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_A1 } });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A1}/resend`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ to: "alt@example.com" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { purpose: string; recipient_email: string | null };
    expect(body.purpose).toBe("resend");
    expect(body.recipient_email).toBe("alt@example.com");

    const after = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_A1 } });
    expect(after.email).toBe(before.email);

    const log = await prisma.attendeeActionLog.findFirst({
      where: { attendee_id: ATT_A1, action_type: "ticket_resent" },
      orderBy: { created_at: "desc" },
    });
    expect(log).not.toBeNull();
    const meta = log!.metadata as { alternate?: boolean; to?: string };
    expect(meta.to).toBeUndefined();
    expect(meta.alternate).toBe(true);
  });

  it("rejects operator", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A1}/resend`, {
      method: "POST",
      headers: { Cookie: opCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(403);
  });

  it("returns 403 for a cross-event attendee", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_B1}/resend`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    expect(res.status).toBe(403);
  });

  it("accepts empty POST body without JSON payload", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A1}/resend`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
    });
    expect(res.status).toBe(200);
  });

  it("returns 422 when resend is skipped (cancelled attendee)", async () => {
    await prisma.attendee.update({
      where: { id: ATT_A2 },
      data: { status: "cancelled" },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}/resend`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: string; reason?: string };
    expect(body.error).toBe("resend_skipped");
    expect(body.reason).toBe("cancelled");

    await prisma.attendee.update({
      where: { id: ATT_A2 },
      data: { status: "registered" },
    });
  });

  it("returns 422 mail_not_configured instead of a raw 500 when no mail transport is set up", async () => {
    // Prior successful resends in this describe share ATT_A1's per-attendee bucket
    // (5/min). Reset so these mapper assertions are not flaky 429s.
    rateLimitStore.reset();
    const spy = vi
      .spyOn(mailDelivery, "resendTicketEmail")
      .mockRejectedValueOnce(new Error("Cannot resolve mail provider: not set in env"));
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A1}/resend`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(422);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("mail_not_configured");
    } finally {
      spy.mockRestore();
    }
  });

  it("returns 422 mail_destination_blocked when SMTP host fails SSRF checks", async () => {
    const { MailDestinationError } = await import("@admitto/mailer");
    const spy = vi.spyOn(mailDelivery, "resendTicketEmail").mockRejectedValueOnce(
      new MailDestinationError(
        "mail_destination_blocked",
        "hostname must not resolve to a private or link-local address",
      ),
    );
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A1}/resend`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(422);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("mail_destination_blocked");
    } finally {
      spy.mockRestore();
    }
  });

  it("returns 422 mail_destination_unresolved when the mail host cannot be resolved", async () => {
    const { MailDestinationError } = await import("@admitto/mailer");
    const spy = vi.spyOn(mailDelivery, "resendTicketEmail").mockRejectedValueOnce(
      new MailDestinationError("mail_destination_unresolved", "hostname could not be resolved"),
    );
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A1}/resend`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(422);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("mail_destination_unresolved");
    } finally {
      spy.mockRestore();
    }
  });

  it("does not remap an unrelated send failure to mail setup codes (JSON internal_error instead)", async () => {
    const spy = vi
      .spyOn(mailDelivery, "resendTicketEmail")
      .mockRejectedValueOnce(new Error("boom: provider timed out"));
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A1}/resend`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      // Not caught by mailTransportSetupErrorResponse — falls through to the framework's
      // generic unhandled-error response (JSON { error: "internal_error" }).
      expect(res.status).toBe(500);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("internal_error");
    } finally {
      spy.mockRestore();
    }
  });

  it("returns 429 after 5 resends per minute for the same attendee", async () => {
    for (let i = 0; i < 5; i++) {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_RL}/resend`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(200);
    }

    const limited = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_RL}/resend`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(limited.status).toBe(429);
    const body = (await limited.json()) as { error: string };
    expect(body.error).toBe("too many requests");
  });
});

describe("POST /api/admin/events/:eventId/attendees/:id/ticket-link", () => {
  it("returns the ticket URL and writes an audit log entry", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A1}/ticket-link`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { url: string };
    expect(body.url).toMatch(/^https:\/\/tickets\.example\.com\/t\/.+/);

    const log = await prisma.attendeeActionLog.findFirst({
      where: { attendee_id: ATT_A1, action_type: "ticket_link_retrieved" },
      orderBy: { created_at: "desc" },
    });
    expect(log).not.toBeNull();
  });

  it("rejects operator", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A1}/ticket-link`, {
      method: "POST",
      headers: { Cookie: opCookie, ...sameOrigin, "Content-Type": "application/json" },
    });
    expect(res.status).toBe(403);
  });

  it("returns 403 for a cross-event attendee", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_B1}/ticket-link`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
    });
    expect(res.status).toBe(403);
  });

  it("issues a ticket on demand and returns its URL when the attendee has never been sent one", async () => {
    const unissued = await prisma.attendee.create({
      data: {
        id: "att-admin-ticket-link-unissued",
        event_id: EVENT_A,
        email: "unissued@example.com",
        name: "Not Issued",
      },
    });
    try {
      const res = await app.request(
        `/api/admin/events/${EVENT_A}/attendees/${unissued.id}/ticket-link`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        },
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { url: string };
      expect(body.url).toMatch(/^https:\/\/tickets\.example\.com\/t\/.+/);

      const row = await prisma.attendee.findUniqueOrThrow({ where: { id: unissued.id } });
      expect(row.token_hash).not.toBeNull();
      expect(row.token_enc).not.toBeNull();

      const log = await prisma.attendeeActionLog.findFirst({
        where: { attendee_id: unissued.id, action_type: "ticket_link_retrieved" },
      });
      expect(log).not.toBeNull();
    } finally {
      await prisma.attendee.delete({ where: { id: unissued.id } });
    }
  });

  it("returns 422 for a cancelled attendee, which can never be issued a ticket", async () => {
    const cancelled = await prisma.attendee.create({
      data: {
        id: "att-admin-ticket-link-cancelled",
        event_id: EVENT_A,
        email: "cancelled@example.com",
        name: "Cancelled Attendee",
        status: "cancelled",
      },
    });
    try {
      const res = await app.request(
        `/api/admin/events/${EVENT_A}/attendees/${cancelled.id}/ticket-link`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        },
      );
      expect(res.status).toBe(422);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("ticket_not_issued");
    } finally {
      await prisma.attendee.delete({ where: { id: cancelled.id } });
    }
  });

  it("returns 422, not a stale working link, for a cancelled attendee that already had a token before cancellation", async () => {
    const cancelled = await prisma.attendee.create({
      data: {
        id: "att-admin-ticket-link-cancelled-with-token",
        event_id: EVENT_A,
        email: "cancelled-with-token@example.com",
        name: "Cancelled After Issuance",
        status: "cancelled",
        token_hash: hashToken(generateToken()),
        token_enc: encryptToString(generateToken()),
      },
    });
    try {
      const res = await app.request(
        `/api/admin/events/${EVENT_A}/attendees/${cancelled.id}/ticket-link`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        },
      );
      expect(res.status).toBe(422);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("ticket_not_issued");
    } finally {
      await prisma.attendee.delete({ where: { id: cancelled.id } });
    }
  });

  it("returns 500 (not 422) when token_enc exists but can't be decrypted", async () => {
    const corrupt = await prisma.attendee.create({
      data: {
        id: "att-admin-ticket-link-corrupt-token",
        event_id: EVENT_A,
        email: "corrupt-token@example.com",
        name: "Corrupt Token",
        token_hash: hashToken(generateToken()),
        token_enc: "not-valid-encrypted-payload",
      },
    });
    try {
      const res = await app.request(
        `/api/admin/events/${EVENT_A}/attendees/${corrupt.id}/ticket-link`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        },
      );
      expect(res.status).toBe(500);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("internal_error");
    } finally {
      await prisma.attendee.delete({ where: { id: corrupt.id } });
    }
  });

  it("returns 422 for an agency-import attendee missing public_ref, same as an unissued Mode A ticket", async () => {
    const agency = await prisma.attendee.create({
      data: {
        id: "att-admin-ticket-link-agency-no-ref",
        event_id: EVENT_A,
        email: "agency-no-ref@example.com",
        name: "Agency No Ref",
        external_uuid: "agency-external-uuid-1",
      },
    });
    try {
      const res = await app.request(
        `/api/admin/events/${EVENT_A}/attendees/${agency.id}/ticket-link`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        },
      );
      expect(res.status).toBe(422);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("ticket_not_issued");
    } finally {
      await prisma.attendee.delete({ where: { id: agency.id } });
    }
  });
});

describe("POST /api/admin/events/:eventId/attendees/:id/resend with templateId", () => {
  // Dedicated attendee/template so these don't share ATT_A1's per-attendee resend rate-limit
  // bucket with the describe block above.
  const ATT_RESEND_TPL = "att-admin-resend-templateid-target";
  const TEMPLATE_RESEND = "tpl-admin-resend-templateid";

  beforeAll(async () => {
    const token = generateToken();
    await prisma.attendee.upsert({
      where: { id: ATT_RESEND_TPL },
      create: {
        id: ATT_RESEND_TPL,
        event_id: EVENT_A,
        email: "resend-templateid-target@example.com",
        name: "Resend TemplateId Target",
        token_hash: hashToken(token),
        token_enc: encryptToString(token),
      },
      update: {},
    });
    await prisma.mailTemplate.upsert({
      where: { id: TEMPLATE_RESEND },
      create: {
        id: TEMPLATE_RESEND,
        scope_type: "event",
        scope_id: EVENT_A,
        name: "reminder",
        label: "Reminder",
        subject_template: "Reminder for {{event_name}}",
        body_template: "<p>Reminder</p>",
        template_format: "html",
        compiled_html_template: "<p>Reminder</p>",
      },
      update: {},
    });
  });

  afterAll(async () => {
    await prisma.emailDelivery.deleteMany({ where: { attendee_id: ATT_RESEND_TPL } });
    await prisma.attendee.delete({ where: { id: ATT_RESEND_TPL } });
    await prisma.mailTemplate.delete({ where: { id: TEMPLATE_RESEND } });
  });

  it("resends the specific template instead of the event's current default", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_RESEND_TPL}/resend`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ templateId: TEMPLATE_RESEND }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { template_id: string | null; template_name: string | null };
    expect(body.template_id).toBe(TEMPLATE_RESEND);
    expect(body.template_name).toBe("Reminder");
  });

  it("returns 404 template_not_found for a nonexistent templateId", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_RESEND_TPL}/resend`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ templateId: "tpl-does-not-exist" }),
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("template_not_found");
  });
});

describe("POST /api/admin/events/:eventId/attendees/:id/dismiss-bounce", () => {
  const ATT_DISMISS = "att-admin-dismiss-bounce-target";

  beforeAll(async () => {
    const token = generateToken();
    await prisma.attendee.upsert({
      where: { id: ATT_DISMISS },
      create: {
        id: ATT_DISMISS,
        event_id: EVENT_A,
        email: "dismiss-bounce-target@example.com",
        name: "Dismiss Bounce Target",
        token_hash: hashToken(token),
        token_enc: encryptToString(token),
      },
      update: { email_bounce_dismissed_at: null },
    });
  });

  afterAll(async () => {
    await prisma.attendee.delete({ where: { id: ATT_DISMISS } });
  });

  it("sets email_bounce_dismissed_at and writes an audit log entry", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/attendees/${ATT_DISMISS}/dismiss-bounce`,
      { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { email_bounce_dismissed_at: string };
    expect(body.email_bounce_dismissed_at).toBeTruthy();

    const attendee = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_DISMISS } });
    expect(attendee.email_bounce_dismissed_at?.toISOString()).toBe(body.email_bounce_dismissed_at);

    const log = await prisma.attendeeActionLog.findFirst({
      where: { attendee_id: ATT_DISMISS, action_type: "bounce_dismissed" },
      orderBy: { created_at: "desc" },
    });
    expect(log).not.toBeNull();
  });

  it("rejects operator", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/attendees/${ATT_DISMISS}/dismiss-bounce`,
      { method: "POST", headers: { Cookie: opCookie, ...sameOrigin, "Content-Type": "application/json" } },
    );
    expect(res.status).toBe(403);
  });

  it("returns 403 for a cross-event attendee", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/attendees/${ATT_B1}/dismiss-bounce`,
      { method: "POST", headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" } },
    );
    expect(res.status).toBe(403);
  });
});

describe("POST /api/admin/events/:eventId/attendees/:id/revoke-checkin", () => {
  const ATT_REVOKE = "att-admin-revoke-target";

  beforeAll(async () => {
    const token = generateToken();
    await prisma.attendee.upsert({
      where: { id: ATT_REVOKE },
      create: {
        id: ATT_REVOKE,
        event_id: EVENT_A,
        email: "revoke-target@example.com",
        name: "Revoke Target",
        token_hash: hashToken(token),
        admitted_at: new Date("2026-10-01T10:00:00Z"),
      },
      update: { admitted_at: new Date("2026-10-01T10:00:00Z"), admitted_by: null },
    });
  });

  // bulk-resend below counts EVENT_A's attendees — don't leak this fixture into it.
  afterAll(async () => {
    await prisma.attendeeActionLog.deleteMany({ where: { attendee_id: ATT_REVOKE } });
    await prisma.checkIn.deleteMany({ where: { attendee_id: ATT_REVOKE } });
    await prisma.attendee.delete({ where: { id: ATT_REVOKE } });
  });

  it("rejects operator", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/attendees/${ATT_REVOKE}/revoke-checkin`,
      {
        method: "POST",
        headers: { Cookie: opCookie, ...sameOrigin, "Content-Type": "application/json" },
      },
    );
    expect(res.status).toBe(403);
    const after = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_REVOKE } });
    expect(after.admitted_at).not.toBeNull();
  });

  it("admin un-admits the attendee and logs check_in_revoked", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/attendees/${ATT_REVOKE}/revoke-checkin`,
      {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { card: { check_in_status: string } };
    expect(body.card.check_in_status).toBe("not_admitted");

    const after = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_REVOKE } });
    expect(after.admitted_at).toBeNull();

    const log = await prisma.attendeeActionLog.findFirst({
      where: { attendee_id: ATT_REVOKE, action_type: "check_in_revoked" },
      orderBy: { created_at: "desc" },
    });
    expect(log).not.toBeNull();
  });

  it("returns 409 when the attendee is not currently admitted", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/attendees/${ATT_REVOKE}/revoke-checkin`,
      {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      },
    );
    expect(res.status).toBe(409);
    // The actual reason, not a fixed "not_admitted" code — distinguishes
    // this from losing a concurrent-revoke race (review finding).
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("Attendee is not currently admitted");
  });

  it("returns 403 for an unknown attendee id (no existence oracle, matches sibling attendee routes)", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/attendees/does-not-exist/revoke-checkin`,
      {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      },
    );
    expect(res.status).toBe(403);
  });

  // Revoke-checkin always cascades into resetItems:true (revokeCheckInTx), which now enforces
  // the same "pass must be admittable" guard as the single-item revoke path (packages/tickets
  // item-states.ts isAdmittable check, closed as part of the bulk-revoke danger-zone review).
  // Regression: that guard throws IllegalItemTransitionError, which this handler must map to a
  // 409 like its handleRevokeAttendeeItem sibling does, not let fall through to a raw 500.
  it("returns 409 (not 500) when revoking check-in for an admitted attendee whose pass is blocked", async () => {
    const attId = "att-admin-revoke-checkin-blocked-pass";
    try {
      await prisma.attendee.upsert({
        where: { id: attId },
        create: {
          id: attId,
          event_id: EVENT_A,
          email: "revoke-checkin-blocked@example.com",
          name: "Blocked Pass Revoke",
          token_hash: hashToken(generateToken()),
          status: "cancelled",
          admitted_at: new Date("2026-10-01T10:00:00Z"),
        },
        update: { status: "cancelled", admitted_at: new Date("2026-10-01T10:00:00Z") },
      });
      await getAttendeeCard(EVENT_A, attId, prisma);
      const giftbag = await prisma.eventItem.findFirstOrThrow({
        where: { event_id: EVENT_A, key: "giftbag" },
      });
      await prisma.attendeeItemState.update({
        where: { attendee_id_event_item_id: { attendee_id: attId, event_item_id: giftbag.id } },
        data: { state: "issued" },
      });

      const res = await app.request(
        `/api/admin/events/${EVENT_A}/attendees/${attId}/revoke-checkin`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        },
      );
      expect(res.status).toBe(409);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("Attendee's pass is not active");

      // Neither the admission nor the issued item should have been touched by the failed attempt.
      const after = await prisma.attendee.findUniqueOrThrow({ where: { id: attId } });
      expect(after.admitted_at).not.toBeNull();
      const item = await prisma.attendeeItemState.findFirst({
        where: { attendee_id: attId, event_item: { key: "giftbag" } },
      });
      expect(item?.state).toBe("issued");
    } finally {
      await prisma.attendeeActionLog.deleteMany({ where: { attendee_id: attId } });
      await prisma.attendeeItemState.deleteMany({ where: { attendee_id: attId } });
      await prisma.checkIn.deleteMany({ where: { attendee_id: attId } });
      await prisma.attendee.delete({ where: { id: attId } });
    }
  });
});

describe("POST /api/admin/events/:eventId/attendees/:id/items/:itemKey/revoke", () => {
  const ATT_ITEM_REVOKE = "att-admin-item-revoke-target";

  // Lazily create the item-state rows (getAttendeeCard does this), then force
  // giftbag to "issued" so there's something to revoke.
  async function setGiftbagIssued() {
    await getAttendeeCard(EVENT_A, ATT_ITEM_REVOKE, prisma);
    const giftbag = await prisma.eventItem.findFirstOrThrow({
      where: { event_id: EVENT_A, key: "giftbag" },
    });
    await prisma.attendeeItemState.update({
      where: {
        attendee_id_event_item_id: { attendee_id: ATT_ITEM_REVOKE, event_item_id: giftbag.id },
      },
      data: { state: "issued" },
    });
  }

  beforeAll(async () => {
    await prisma.attendee.upsert({
      where: { id: ATT_ITEM_REVOKE },
      create: {
        id: ATT_ITEM_REVOKE,
        event_id: EVENT_A,
        email: "item-revoke-target@example.com",
        name: "Item Revoke Target",
        token_hash: hashToken(generateToken()),
      },
      update: {},
    });
  });

  // bulk-resend below counts EVENT_A's attendees — don't leak this fixture.
  afterAll(async () => {
    await prisma.attendeeActionLog.deleteMany({ where: { attendee_id: ATT_ITEM_REVOKE } });
    await prisma.attendeeItemState.deleteMany({ where: { attendee_id: ATT_ITEM_REVOKE } });
    await prisma.attendee.delete({ where: { id: ATT_ITEM_REVOKE } });
  });

  it("rejects operator (server enforces admin/superadmin, not just frontend hiding)", async () => {
    await setGiftbagIssued();
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/attendees/${ATT_ITEM_REVOKE}/items/giftbag/revoke`,
      {
        method: "POST",
        headers: { Cookie: opCookie, ...sameOrigin, "Content-Type": "application/json" },
      },
    );
    expect(res.status).toBe(403);
    const after = await prisma.attendeeItemState.findFirst({
      where: { attendee_id: ATT_ITEM_REVOKE, event_item: { key: "giftbag" } },
    });
    expect(after?.state).toBe("issued");
  });

  it("admin resets the item to pending, logs item_revoked, and returns the refreshed card", async () => {
    await setGiftbagIssued();
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/attendees/${ATT_ITEM_REVOKE}/items/giftbag/revoke`,
      {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      card: { items: { key: string; state: string; actions: string[] }[] };
    };
    const giftbag = body.card.items.find((i) => i.key === "giftbag");
    expect(giftbag?.state).toBe("pending");
    expect(giftbag?.actions).toContain("issued");

    const after = await prisma.attendeeItemState.findFirst({
      where: { attendee_id: ATT_ITEM_REVOKE, event_item: { key: "giftbag" } },
    });
    expect(after?.state).toBe("pending");

    const log = await prisma.attendeeActionLog.findFirst({
      where: { attendee_id: ATT_ITEM_REVOKE, action_type: "item_revoked" },
      orderBy: { created_at: "desc" },
    });
    expect(log).not.toBeNull();
    expect(log?.metadata).toMatchObject({ event_item_key: "giftbag", from_state: "issued" });
  });

  it("returns 409 for an unknown item key", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/attendees/${ATT_ITEM_REVOKE}/items/does-not-exist/revoke`,
      {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      },
    );
    expect(res.status).toBe(409);
  });

  it("returns 403 for an unknown attendee id (no existence oracle, matches sibling routes)", async () => {
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/attendees/does-not-exist/items/giftbag/revoke`,
      {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      },
    );
    expect(res.status).toBe(403);
  });

  it("returns a generic 500 without leaking the underlying error for an unexpected failure", async () => {
    await setGiftbagIssued();
    // revokeItemState runs inside prisma.$transaction — spying on a model
    // method directly (e.g. prisma.attendeeItemState.findUnique) doesn't
    // intercept the transaction-scoped `tx` client Prisma creates internally,
    // so the mock has to sit on $transaction itself.
    const spy = vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(new Error("db exploded"));
    try {
      const res = await app.request(
        `/api/admin/events/${EVENT_A}/attendees/${ATT_ITEM_REVOKE}/items/giftbag/revoke`,
        {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        },
      );
      expect(res.status).toBe(500);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("server error");
    } finally {
      spy.mockRestore();
    }
  });
});

describe("POST /api/admin/events/:eventId/attendees/:id/notes", () => {
  const ATT_NOTE = "att-admin-note-target";

  beforeAll(async () => {
    await prisma.attendee.upsert({
      where: { id: ATT_NOTE },
      create: {
        id: ATT_NOTE,
        event_id: EVENT_A,
        email: "note-target@example.com",
        name: "Note Target",
        token_hash: hashToken(generateToken()),
      },
      update: {},
    });
  });

  // bulk-resend below counts EVENT_A's attendees — don't leak this fixture.
  afterAll(async () => {
    await prisma.attendeeActionLog.deleteMany({ where: { attendee_id: ATT_NOTE } });
    await prisma.attendeeNote.deleteMany({ where: { attendee_id: ATT_NOTE } });
    await prisma.attendee.delete({ where: { id: ATT_NOTE } });
  });

  it("rejects operator (server enforces admin/superadmin, not just frontend hiding)", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_NOTE}/notes`, {
      method: "POST",
      headers: { Cookie: opCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ body: "Should not be saved" }),
    });
    expect(res.status).toBe(403);
    const count = await prisma.attendeeNote.count({ where: { attendee_id: ATT_NOTE } });
    expect(count).toBe(0);
  });

  it("admin adds a note, logs note_added, and returns the refreshed detail with the note", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_NOTE}/notes`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ body: "Arrived early, seated at table 4." }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      notes: {
        id: string;
        body: string;
        author_display: string;
        author_user_id: string;
        author_role: string | null;
        created_at: string;
      }[];
    };
    expect(body.notes[0]?.body).toBe("Arrived early, seated at table 4.");
    expect(body.notes[0]?.author_display).toBe(EMAIL_ADMIN);
    expect(body.notes[0]?.author_user_id).toBe(adminId);
    expect(body.notes[0]?.author_role).toBe("admin");

    const row = await prisma.attendeeNote.findFirst({ where: { attendee_id: ATT_NOTE } });
    expect(row?.body).toBe("Arrived early, seated at table 4.");
    expect(row?.author_user_id).toBe(adminId);

    const log = await prisma.attendeeActionLog.findFirst({
      where: { attendee_id: ATT_NOTE, action_type: "note_added" },
      orderBy: { created_at: "desc" },
    });
    expect(log).not.toBeNull();
    expect(log?.metadata).toMatchObject({ note_id: row!.id });
  });

  it("rejects a blank body", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_NOTE}/notes`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ body: "   " }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects malformed JSON before attempting to create a note", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_NOTE}/notes`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: "{not json",
    });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "body required" });
  });

  it("rejects a note body over 2000 characters", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_NOTE}/notes`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ body: "x".repeat(2001) }),
    });
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: string };
    expect(json.error).toMatch(/too long/i);
  });

  it("returns a generic 500 without leaking an unexpected note-create failure", async () => {
    const transactionSpy = vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(new Error("db exploded"));
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_NOTE}/notes`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ body: "Will not be stored" }),
      });
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "server error" });
    } finally {
      transactionSpy.mockRestore();
      consoleSpy.mockRestore();
    }
  });

  it("returns 403 for an unknown attendee id (no existence oracle, matches sibling routes)", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/does-not-exist/notes`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ body: "hello" }),
    });
    expect(res.status).toBe(403);
  });

  it("paginates notes and returns their total instead of silently truncating the list", async () => {
    await prisma.attendeeNote.deleteMany({ where: { attendee_id: ATT_NOTE } });
    await prisma.attendeeNote.createMany({
      data: Array.from({ length: 51 }, (_, index) => ({
        attendee_id: ATT_NOTE,
        event_id: EVENT_A,
        author_user_id: adminId,
        body: `Paginated note ${index + 1}`,
      })),
    });

    const firstPage = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_NOTE}`, {
      headers: { Cookie: adminCookie },
    });
    expect(firstPage.status).toBe(200);
    expect((await firstPage.json()) as { notes: unknown[]; notes_total: number; notes_page: number; notes_page_size: number }).toMatchObject({
      notes_total: 51,
      notes_page: 1,
      notes_page_size: 50,
    });

    const secondPage = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_NOTE}?notes_page=2`, {
      headers: { Cookie: adminCookie },
    });
    expect(secondPage.status).toBe(200);
    const body = (await secondPage.json()) as { notes: { body: string }[]; notes_total: number; notes_page: number };
    expect(body.notes_total).toBe(51);
    expect(body.notes_page).toBe(2);
    expect(body.notes).toHaveLength(1);
  });

  it("paginates the activity log newest-first and reports the oldest action_type across all pages", async () => {
    await prisma.attendeeActionLog.deleteMany({ where: { attendee_id: ATT_NOTE } });
    const base = Date.UTC(2026, 0, 1);
    await prisma.attendeeActionLog.createMany({
      data: Array.from({ length: 26 }, (_, index) => ({
        event_id: EVENT_A,
        attendee_id: ATT_NOTE,
        // Entry 0 is the oldest and the only creation event; 1..25 are newer copies.
        action_type: index === 0 ? "attendees_imported" : "ticket_link_retrieved",
        created_at: new Date(base + index * 60_000),
      })),
    });

    const get = async (query: string) => {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_NOTE}${query}`, {
        headers: { Cookie: adminCookie },
      });
      expect(res.status).toBe(200);
      return (await res.json()) as {
        action_log: { action_type: string; created_at: string }[];
        action_log_total: number;
        action_log_page: number;
        action_log_page_size: number;
        action_log_first_action_type: string | null;
      };
    };

    const first = await get("");
    expect(first).toMatchObject({
      action_log_total: 26,
      action_log_page: 1,
      action_log_page_size: 25,
      action_log_first_action_type: "attendees_imported",
    });
    expect(first.action_log).toHaveLength(25);
    expect(first.action_log.every((e) => e.action_type === "ticket_link_retrieved")).toBe(true);

    const second = await get("?activity_page=2");
    expect(second.action_log_page).toBe(2);
    expect(second.action_log).toHaveLength(1);
    expect(second.action_log[0]?.action_type).toBe("attendees_imported");
    expect(second.action_log_first_action_type).toBe("attendees_imported");

    const tenPerPage = await get("?activity_page_size=10&activity_page=3");
    expect(tenPerPage.action_log_page_size).toBe(10);
    expect(tenPerPage.action_log).toHaveLength(6);

    // A size outside the allowed list is not trusted; it falls back to the default.
    const unsupported = await get("?activity_page_size=7");
    expect(unsupported.action_log_page_size).toBe(25);
    expect(unsupported.action_log).toHaveLength(25);
  });

  it("keeps activity pages stable against a snapshot when a newer entry is added meanwhile", async () => {
    await prisma.attendeeActionLog.deleteMany({ where: { attendee_id: ATT_NOTE } });
    const base = Date.UTC(2026, 0, 1);
    await prisma.attendeeActionLog.createMany({
      data: Array.from({ length: 26 }, (_, index) => ({
        event_id: EVENT_A,
        attendee_id: ATT_NOTE,
        action_type: index === 0 ? "attendees_imported" : "ticket_link_retrieved",
        created_at: new Date(base + index * 60_000),
      })),
    });
    const get = async (query: string) => {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_NOTE}${query}`, {
        headers: { Cookie: adminCookie },
      });
      expect(res.status).toBe(200);
      return (await res.json()) as {
        action_log: { id: string }[];
        action_log_total: number;
        action_log_snapshot: string | null;
      };
    };

    const firstPage = await get("");
    expect(firstPage.action_log_total).toBe(26);
    const snapshot = firstPage.action_log_snapshot;
    expect(snapshot).toMatch(/^2026-01-01T00:25:00\.000Z\|/);

    // Someone else acts on the attendee after page 1 was loaded.
    await prisma.attendeeActionLog.create({
      data: {
        event_id: EVENT_A,
        attendee_id: ATT_NOTE,
        action_type: "ticket_link_retrieved",
        created_at: new Date(base + 60 * 60_000),
      },
    });

    const query = `?activity_page=2&activity_snapshot=${encodeURIComponent(snapshot!)}`;
    const pinned = await get(query);
    expect(pinned.action_log_total).toBe(26);
    expect(pinned.action_log).toHaveLength(1);
    expect(pinned.action_log_snapshot).toBe(snapshot);

    // Without the snapshot the live log shifted: the extra entry pushes page 2 to two rows.
    const live = await get("?activity_page=2");
    expect(live.action_log_total).toBe(27);
    expect(live.action_log).toHaveLength(2);

    // A malformed cursor is ignored (paged live), never trusted.
    for (const cursor of ["not-a-cursor", "garbage|log-1", "2026-01-01T00:25:00.000Z|"]) {
      const malformed = await get(`?activity_page=2&activity_snapshot=${encodeURIComponent(cursor)}`);
      expect(malformed.action_log_total).toBe(27);
    }
  });

  it("reads the first activity page consistently when an entry lands right after the boundary is fixed", async () => {
    await prisma.attendeeActionLog.deleteMany({ where: { attendee_id: ATT_NOTE } });
    const base = Date.UTC(2026, 0, 1);
    await prisma.attendeeActionLog.createMany({
      data: Array.from({ length: 26 }, (_, index) => ({
        event_id: EVENT_A,
        attendee_id: ATT_NOTE,
        action_type: "ticket_link_retrieved",
        created_at: new Date(base + index * 60_000),
      })),
    });

    // A colleague's entry is committed between the boundary lookup and the page read.
    const original = prisma.attendeeActionLog.findFirst.bind(prisma.attendeeActionLog);
    let injected = false;
    const spy = vi
      .spyOn(prisma.attendeeActionLog, "findFirst")
      .mockImplementation(((args: Parameters<typeof original>[0]) => {
        const result = original(args);
        if (injected) return result;
        injected = true;
        return result.then(async (row: unknown) => {
          await prisma.attendeeActionLog.create({
            data: {
              event_id: EVENT_A,
              attendee_id: ATT_NOTE,
              action_type: "ticket_link_retrieved",
              created_at: new Date(base + 120 * 60_000),
            },
          });
          return row;
        });
      }) as unknown as typeof prisma.attendeeActionLog.findFirst);

    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_NOTE}`, {
        headers: { Cookie: adminCookie },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        action_log: unknown[];
        action_log_total: number;
        action_log_snapshot: string | null;
      };
      // Page, total and cursor all describe the log as it was when the boundary was fixed.
      expect(body.action_log_total).toBe(26);
      expect(body.action_log).toHaveLength(25);
      expect(body.action_log_snapshot).toMatch(/^2026-01-01T00:25:00\.000Z\|/);
    } finally {
      spy.mockRestore();
    }
  });

  it("falls back to the author's email when they no longer have a display name", async () => {
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: adminId },
      select: { display_name: true },
    });
    await prisma.user.update({ where: { id: adminId }, data: { display_name: null } });
    const note = await prisma.attendeeNote.create({
      data: { attendee_id: ATT_NOTE, event_id: EVENT_A, author_user_id: adminId, body: "No display name" },
    });

    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_NOTE}`, {
        headers: { Cookie: adminCookie },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { notes: { id: string; author_display: string }[] };
      expect(body.notes.find((item) => item.id === note.id)?.author_display).toBe(EMAIL_ADMIN);
    } finally {
      await prisma.user.update({ where: { id: adminId }, data: { display_name: user.display_name } });
      await prisma.attendeeNote.delete({ where: { id: note.id } });
    }
  });

  it("resolves each note author's effective role and preserves a named unassigned author", async () => {
    await prisma.attendeeNote.deleteMany({ where: { attendee_id: ATT_NOTE } });
    const unassigned = await prisma.user.create({
      data: { email: "admin-attendees-unassigned@example.com", password_hash: await hashPassword(PASSWORD), display_name: "Unaffiliated staff" },
    });
    const noteIds: string[] = [];
    try {
      const created = await prisma.attendeeNote.createManyAndReturn({
        data: [
          { attendee_id: ATT_NOTE, event_id: EVENT_A, author_user_id: adminId, body: "Admin role" },
          { attendee_id: ATT_NOTE, event_id: EVENT_A, author_user_id: opId, body: "Operator role" },
          { attendee_id: ATT_NOTE, event_id: EVENT_A, author_user_id: unassigned.id, body: "No role" },
        ],
        select: { id: true },
      });
      noteIds.push(...created.map((note) => note.id));

      await withSuperadminCookie(async () => {
        const superUser = await prisma.user.findUniqueOrThrow({
          where: { email: "admin-attendees-notes-super@example.com" },
          select: { id: true },
        });
        const note = await prisma.attendeeNote.create({
          data: { attendee_id: ATT_NOTE, event_id: EVENT_A, author_user_id: superUser.id, body: "Superadmin role" },
        });
        noteIds.push(note.id);

        const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_NOTE}`, {
          headers: { Cookie: adminCookie },
        });
        expect(res.status).toBe(200);
        const body = (await res.json()) as { notes: { body: string; author_display: string; author_role: string | null }[] };
        const byBody = new Map(body.notes.map((note) => [note.body, note]));
        expect(byBody.get("Admin role")?.author_role).toBe("admin");
        expect(byBody.get("Operator role")?.author_role).toBe("operator");
        expect(byBody.get("No role")).toMatchObject({ author_display: "Unaffiliated staff", author_role: null });
        expect(byBody.get("Superadmin role")?.author_role).toBe("superadmin");

        await prisma.attendeeNote.delete({ where: { id: note.id } });
        noteIds.splice(noteIds.indexOf(note.id), 1);
      });
    } finally {
      await prisma.attendeeNote.deleteMany({ where: { id: { in: noteIds } } });
      await prisma.user.delete({ where: { id: unassigned.id } });
    }
  });
});

describe("PATCH & DELETE /api/admin/events/:eventId/attendees/:id/notes/:noteId", () => {
  const ATT_NOTE_RW = "att-admin-note-rw";
  const SECOND_ADMIN_EMAIL = "admin-attendees-notes-admin2@example.com";
  let secondAdminId = "";

  beforeAll(async () => {
    await prisma.attendee.upsert({
      where: { id: ATT_NOTE_RW },
      create: {
        id: ATT_NOTE_RW,
        event_id: EVENT_A,
        email: "note-rw-target@example.com",
        name: "Note RW Target",
        token_hash: hashToken(generateToken()),
      },
      update: {},
    });

    await prisma.user.deleteMany({ where: { email: SECOND_ADMIN_EMAIL } });
    const password_hash = await hashPassword(PASSWORD);
    const secondAdmin = await prisma.user.create({
      data: { email: SECOND_ADMIN_EMAIL, password_hash },
    });
    secondAdminId = secondAdmin.id;
    await prisma.roleAssignment.create({
      data: { user_id: secondAdminId, role: "admin", scope_type: "organization", scope_id: ORG_A },
    });
  });

  // bulk-resend below counts EVENT_A's attendees — don't leak this fixture.
  afterAll(async () => {
    await prisma.attendeeActionLog.deleteMany({ where: { attendee_id: ATT_NOTE_RW } });
    await prisma.attendeeNote.deleteMany({ where: { attendee_id: ATT_NOTE_RW } });
    await prisma.attendee.delete({ where: { id: ATT_NOTE_RW } });
    await prisma.session.deleteMany({ where: { user_id: secondAdminId } });
    await prisma.roleAssignment.deleteMany({ where: { user_id: secondAdminId } });
    await prisma.user.delete({ where: { id: secondAdminId } });
  });

  async function createNote(authorUserId: string, body = "Note body"): Promise<string> {
    const note = await prisma.attendeeNote.create({
      data: { attendee_id: ATT_NOTE_RW, event_id: EVENT_A, author_user_id: authorUserId, body },
    });
    return note.id;
  }

  const noteUrl = (noteId: string) =>
    `/api/admin/events/${EVENT_A}/attendees/${ATT_NOTE_RW}/notes/${noteId}`;

  describe("PATCH", () => {
    it("rejects operator (server enforces admin/superadmin, not just frontend hiding)", async () => {
      const noteId = await createNote(adminId);
      const res = await app.request(noteUrl(noteId), {
        method: "PATCH",
        headers: { Cookie: opCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ body: "Should not be saved" }),
      });
      expect(res.status).toBe(403);
      await prisma.attendeeNote.delete({ where: { id: noteId } });
    });

    it("defensively rejects an operator inside the handler after route authentication", async () => {
      const noteId = await createNote(adminId);
      const res = await buildOperatorNoteHarness().request(noteUrl(noteId), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: "Should not be saved" }),
      });

      expect(res.status).toBe(403);
      await prisma.attendeeNote.delete({ where: { id: noteId } });
    });

    it("updates the author's own note and logs note_updated without leaking the body", async () => {
      const noteId = await createNote(adminId, "Original body");
      const res = await app.request(noteUrl(noteId), {
        method: "PATCH",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ body: "Updated body" }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { notes: { id: string; body: string }[] };
      expect(body.notes.find((n) => n.id === noteId)?.body).toBe("Updated body");

      const row = await prisma.attendeeNote.findUniqueOrThrow({ where: { id: noteId } });
      expect(row.body).toBe("Updated body");

      const log = await prisma.attendeeActionLog.findFirst({
        where: { attendee_id: ATT_NOTE_RW, action_type: "note_updated" },
        orderBy: { created_at: "desc" },
      });
      expect(log?.metadata).toMatchObject({ note_id: noteId });
      expect(log?.metadata).not.toHaveProperty("body");
    });

    it("rejects editing someone else's note (403), row unchanged", async () => {
      const noteId = await createNote(opId, "Operator's own note");
      const res = await app.request(noteUrl(noteId), {
        method: "PATCH",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ body: "Trying to overwrite" }),
      });
      expect(res.status).toBe(403);
      const row = await prisma.attendeeNote.findUniqueOrThrow({ where: { id: noteId } });
      expect(row.body).toBe("Operator's own note");
      await prisma.attendeeNote.delete({ where: { id: noteId } });
    });

    it("rejects a blank body", async () => {
      const noteId = await createNote(adminId);
      const res = await app.request(noteUrl(noteId), {
        method: "PATCH",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ body: "   " }),
      });
      expect(res.status).toBe(400);
      await prisma.attendeeNote.delete({ where: { id: noteId } });
    });

    it("rejects a note body over 2000 characters", async () => {
      const noteId = await createNote(adminId);
      const res = await app.request(noteUrl(noteId), {
        method: "PATCH",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ body: "x".repeat(2001) }),
      });
      expect(res.status).toBe(400);
      await prisma.attendeeNote.delete({ where: { id: noteId } });
    });

    it("returns a generic 500 without leaking an unexpected note-update failure", async () => {
      const noteId = await createNote(adminId);
      const transactionSpy = vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(new Error("db exploded"));
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        const res = await app.request(noteUrl(noteId), {
          method: "PATCH",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ body: "Will not be stored" }),
        });
        expect(res.status).toBe(500);
        expect(await res.json()).toEqual({ error: "server error" });
      } finally {
        transactionSpy.mockRestore();
        consoleSpy.mockRestore();
        await prisma.attendeeNote.delete({ where: { id: noteId } });
      }
    });

    it("returns 404 for an unknown note id", async () => {
      const res = await app.request(noteUrl("does-not-exist"), {
        method: "PATCH",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ body: "hello" }),
      });
      expect(res.status).toBe(404);
    });
  });

  describe("DELETE", () => {
    it("rejects operator (server enforces admin/superadmin, not just frontend hiding)", async () => {
      const noteId = await createNote(adminId);
      const res = await app.request(noteUrl(noteId), {
        method: "DELETE",
        headers: { Cookie: opCookie, ...sameOrigin },
      });
      expect(res.status).toBe(403);
      await prisma.attendeeNote.delete({ where: { id: noteId } });
    });

    it("defensively rejects an operator inside the handler after route authentication", async () => {
      const noteId = await createNote(adminId);
      const res = await buildOperatorNoteHarness().request(noteUrl(noteId), { method: "DELETE" });

      expect(res.status).toBe(403);
      await prisma.attendeeNote.delete({ where: { id: noteId } });
    });

    it("admin deletes their own note and logs note_deleted with author_user_id", async () => {
      const noteId = await createNote(adminId);
      const res = await app.request(noteUrl(noteId), {
        method: "DELETE",
        headers: { Cookie: adminCookie, ...sameOrigin },
      });
      expect(res.status).toBe(200);
      const row = await prisma.attendeeNote.findUnique({ where: { id: noteId } });
      expect(row).toBeNull();

      const log = await prisma.attendeeActionLog.findFirst({
        where: { attendee_id: ATT_NOTE_RW, action_type: "note_deleted" },
        orderBy: { created_at: "desc" },
      });
      expect(log?.metadata).toMatchObject({ note_id: noteId, author_user_id: adminId });
    });

    it("admin deletes an operator-authored note", async () => {
      const noteId = await createNote(opId);
      const res = await app.request(noteUrl(noteId), {
        method: "DELETE",
        headers: { Cookie: adminCookie, ...sameOrigin },
      });
      expect(res.status).toBe(200);
      const row = await prisma.attendeeNote.findUnique({ where: { id: noteId } });
      expect(row).toBeNull();
    });

    it("rejects an admin deleting another admin's note (403), row unchanged", async () => {
      const noteId = await createNote(secondAdminId);
      const res = await app.request(noteUrl(noteId), {
        method: "DELETE",
        headers: { Cookie: adminCookie, ...sameOrigin },
      });
      expect(res.status).toBe(403);
      const row = await prisma.attendeeNote.findUnique({ where: { id: noteId } });
      expect(row).not.toBeNull();
      await prisma.attendeeNote.delete({ where: { id: noteId } });
    });

    it("superadmin deletes any note, including another admin's", async () => {
      const noteId = await createNote(secondAdminId);
      await withSuperadminCookie(async (superCookie) => {
        const res = await app.request(noteUrl(noteId), {
          method: "DELETE",
          headers: { Cookie: superCookie, ...sameOrigin },
        });
        expect(res.status).toBe(200);
      });
      const row = await prisma.attendeeNote.findUnique({ where: { id: noteId } });
      expect(row).toBeNull();
    });

    it("returns a generic 500 without leaking an unexpected note-delete failure", async () => {
      const noteId = await createNote(adminId);
      const transactionSpy = vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(new Error("db exploded"));
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        const res = await app.request(noteUrl(noteId), {
          method: "DELETE",
          headers: { Cookie: adminCookie, ...sameOrigin },
        });
        expect(res.status).toBe(500);
        expect(await res.json()).toEqual({ error: "server error" });
      } finally {
        transactionSpy.mockRestore();
        consoleSpy.mockRestore();
        await prisma.attendeeNote.delete({ where: { id: noteId } });
      }
    });

    it("returns 404 for an unknown note id", async () => {
      const res = await app.request(noteUrl("does-not-exist"), {
        method: "DELETE",
        headers: { Cookie: adminCookie, ...sameOrigin },
      });
      expect(res.status).toBe(404);
    });
  });
});

describe("POST /api/admin/events/:eventId/attendees/bulk-resend", () => {
  const bulkUrl = `/api/admin/events/${EVENT_A}/attendees/bulk-resend`;

  beforeEach(() => {
    rateLimitStore.reset();
  });

  async function postBulkResend(
    target: "unsent" | "all" = "unsent",
    cookie = adminCookie,
  ): Promise<Response> {
    return app.request(bulkUrl, {
      method: "POST",
      headers: { Cookie: cookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ target }),
    });
  }

  it("rejects malformed JSON before selecting or sending attendees", async () => {
    const res = await app.request(bulkUrl, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: "{not json",
    });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid json" });
  });

  it("rejects an unsupported bulk resend target", async () => {
    const res = await app.request(bulkUrl, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ target: "everyone" }),
    });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "validation_failed" });
  });

  it("queues tickets for unsent attendees without prior delivery", async () => {
    await prisma.emailDelivery.deleteMany({ where: { event_id: EVENT_A } });

    const res = await postBulkResend("unsent");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { queued: number; skipped: number; failed: number };
    expect(body.queued).toBeGreaterThan(0);
    expect(body.skipped).toBe(0);
    expect(body.failed).toBe(0);

    const log = await prisma.attendeeActionLog.findFirst({
      where: { event_id: EVENT_A, action_type: "mail_bulk_resend" },
      orderBy: { created_at: "desc" },
    });
    expect(log).not.toBeNull();
    expect(log!.metadata).toEqual({
      target: "unsent",
      queued: body.queued,
      skipped: 0,
      failed: 0,
    });
  });

  it("accepts empty POST body and defaults target to unsent", async () => {
    const res = await app.request(bulkUrl, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { queued: number; skipped: number; failed: number };
    expect(body.queued).toBeGreaterThanOrEqual(0);

    const log = await prisma.attendeeActionLog.findFirst({
      where: { event_id: EVENT_A, action_type: "mail_bulk_resend" },
      orderBy: { created_at: "desc" },
    });
    expect(log!.metadata).toMatchObject({ target: "unsent" });
  });

  it("returns queued 0 when all attendees already have delivered mail", async () => {
    await prisma.emailDelivery.deleteMany({ where: { event_id: EVENT_A } });
    const attendees = await prisma.attendee.findMany({
      where: { event_id: EVENT_A },
      select: { id: true, email: true },
    });
    await prisma.emailDelivery.createMany({
      data: attendees.map((a) => ({
        organization_id: ORG_A,
        event_id: EVENT_A,
        attendee_id: a.id,
        purpose: "initial",
        provider: "export_only",
        status: "delivered",
        recipient_email: a.email,
        rendered_subject: "Ticket",
        rendered_html: "<p>ticket</p>",
        sent_at: new Date(),
      })),
    });

    const res = await postBulkResend("unsent");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { queued: number; skipped: number; failed: number };
    expect(body).toEqual({ batchId: null, queued: 0, skipped: 0, failed: 0 });

    const log = await prisma.attendeeActionLog.findFirst({
      where: { event_id: EVENT_A, action_type: "mail_bulk_resend" },
      orderBy: { created_at: "desc" },
    });
    expect(log).not.toBeNull();
    expect(log!.metadata).toEqual({ target: "unsent", queued: 0, skipped: 0, failed: 0 });
  });

  it("queues tickets for all attendees when target is all", async () => {
    await prisma.emailDelivery.deleteMany({ where: { event_id: EVENT_A } });
    const attendeeCount = await prisma.attendee.count({ where: { event_id: EVENT_A } });

    const res = await postBulkResend("all");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { queued: number; skipped: number; failed: number };
    expect(body.queued).toBe(attendeeCount);
    expect(body.skipped).toBe(0);
    expect(body.failed).toBe(0);
  });

  it("skips attendees with queued initial delivery when target is unsent", async () => {
    await prisma.emailDelivery.deleteMany({ where: { event_id: EVENT_A } });
    await prisma.emailDelivery.create({
      data: {
        organization_id: ORG_A,
        event_id: EVENT_A,
        attendee_id: ATT_A2,
        purpose: "initial",
        provider: "export_only",
        status: "queued",
        recipient_email: "bob@example.com",
        rendered_subject: "Queued",
        rendered_html: "<p>queued</p>",
      },
    });

    const res = await postBulkResend("unsent");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { queued: number; skipped: number; failed: number };
    const attendeeCount = await prisma.attendee.count({ where: { event_id: EVENT_A } });
    expect(body.queued).toBe(attendeeCount - 1);
    expect(body.skipped).toBe(0);
    expect(body.failed).toBe(0);
  });

  it("queues unsent tickets for attendees with resend-only delivery", async () => {
    await prisma.emailDelivery.deleteMany({ where: { event_id: EVENT_A } });
    await prisma.emailDelivery.create({
      data: {
        organization_id: ORG_A,
        event_id: EVENT_A,
        attendee_id: ATT_A2,
        purpose: "resend",
        provider: "export_only",
        status: "sent",
        recipient_email: "bob@example.com",
        rendered_subject: "Reminder",
        rendered_html: "<p>reminder</p>",
        sent_at: new Date(),
      },
    });

    const res = await postBulkResend("unsent");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { queued: number; skipped: number; failed: number };
    const attendeeCount = await prisma.attendee.count({ where: { event_id: EVENT_A } });
    expect(body.queued).toBe(attendeeCount);
    expect(body.skipped).toBe(0);
    expect(body.failed).toBe(0);
  });

  it("returns queued count from enqueue without waiting for the provider", async () => {
    const spy = vi.spyOn(mailDelivery, "sendTicketEmails").mockResolvedValueOnce({
      batchId: "bulk-queue-batch",
      queued: 2,
      sent: 0,
      skipped: [],
      deliveries: [
        { attendeeId: ATT_A1, deliveryId: "del-q-1" },
        { attendeeId: ATT_A2, deliveryId: "del-q-2" },
      ],
      resolvedTemplateId: undefined,
    });
    try {
      const res = await postBulkResend("all");
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        batchId: string | null;
        queued: number;
        skipped: number;
        failed: number;
      };
      expect(body).toEqual({ batchId: "bulk-queue-batch", queued: 2, skipped: 0, failed: 0 });

      const log = await prisma.attendeeActionLog.findFirst({
        where: { event_id: EVENT_A, action_type: "mail_bulk_resend" },
        orderBy: { created_at: "desc" },
      });
      expect(log!.metadata).toEqual({ target: "all", queued: 2, skipped: 0, failed: 0 });
    } finally {
      spy.mockRestore();
    }
  });

  it("returns batchId null when enqueue queues nothing", async () => {
    const spy = vi.spyOn(mailDelivery, "sendTicketEmails").mockResolvedValueOnce({
      batchId: "ignored-batch",
      queued: 0,
      sent: 0,
      skipped: [{ attendeeId: ATT_A1, reason: "already_sent" }],
      deliveries: [],
      resolvedTemplateId: undefined,
    });
    try {
      const res = await postBulkResend("all");
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        batchId: string | null;
        queued: number;
        skipped: number;
        failed: number;
      };
      expect(body).toEqual({ batchId: null, queued: 0, skipped: 1, failed: 0 });
    } finally {
      spy.mockRestore();
    }
  });

  it("returns 422 mail_not_configured instead of a raw 500 when no mail transport is set up", async () => {
    const spy = vi
      .spyOn(mailDelivery, "sendTicketEmails")
      .mockRejectedValueOnce(new Error("Cannot resolve mail provider: not set in env"));
    try {
      const res = await postBulkResend("all");
      expect(res.status).toBe(422);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("mail_not_configured");
    } finally {
      spy.mockRestore();
    }
  });

  it("does not remap an unrelated send failure to mail setup codes (JSON internal_error instead)", async () => {
    const spy = vi
      .spyOn(mailDelivery, "sendTicketEmails")
      .mockRejectedValueOnce(new Error("boom: provider timed out"));
    try {
      const res = await postBulkResend("all");
      // Not caught by mailTransportSetupErrorResponse — falls through to the framework's
      // generic unhandled-error response (JSON { error: "internal_error" }).
      expect(res.status).toBe(500);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("internal_error");
    } finally {
      spy.mockRestore();
    }
  });

  it("returns 403 when event is archived", async () => {
    await prisma.event.update({
      where: { id: EVENT_A },
      data: { archived_at: new Date() },
    });
    try {
      const res = await postBulkResend("unsent");
      expect(res.status).toBe(403);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe("event_archived");
    } finally {
      await prisma.event.update({
        where: { id: EVENT_A },
        data: { archived_at: null },
      });
    }
  });

  it("rejects operator without manage access", async () => {
    const res = await postBulkResend("unsent", opCookie);
    expect(res.status).toBe(403);
  });

  it("returns 400 too_many_attendees when attendee count exceeds limit", async () => {
    const stubIds = Array.from({ length: 501 }, (_, i) => ({ id: `stub-${i}` }));
    const spy = vi.spyOn(prisma.attendee, "findMany").mockResolvedValue(stubIds as never);
    try {
      const res = await postBulkResend("all");
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string; limit: number };
      expect(body.error).toBe("too_many_attendees");
      expect(body.limit).toBe(500);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("Attendees v2 — RSVP and manual create", () => {
  async function currentUpdatedAt(attendeeId: string): Promise<string> {
    const row = await prisma.attendee.findUniqueOrThrow({
      where: { id: attendeeId },
      select: { updated_at: true },
    });
    return row.updated_at.toISOString();
  }

  async function resetEventACustomFields(): Promise<void> {
    await prisma.eventCustomField.deleteMany({ where: { event_id: EVENT_A } });
  }

  async function countActiveEventAAttendees(): Promise<number> {
    return prisma.attendee.count({
      where: { event_id: EVENT_A, status: { notIn: [...CAPACITY_EXCLUDED_STATUSES] } },
    });
  }

  async function withSavedEventCapacity(
    capacity: number | null,
    run: () => Promise<void>,
  ): Promise<void> {
    const prior = await prisma.event.findUnique({
      where: { id: EVENT_A },
      select: { capacity: true },
    });
    await prisma.event.update({ where: { id: EVENT_A }, data: { capacity } });
    try {
      await run();
    } finally {
      await prisma.event.update({
        where: { id: EVENT_A },
        data: { capacity: prior?.capacity ?? null },
      });
    }
  }

  it("list rows include rsvp_status and admitted_at", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
      headers: { Cookie: adminCookie },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: { id: string; rsvp_status: string; admitted_at: string | null }[];
    };
    const anna = body.items.find((i) => i.id === ATT_A1);
    expect(anna?.rsvp_status).toBe("none");
    expect(anna?.admitted_at).not.toBeNull();
    if (body.items[0]) {
      expect(body.items[0]).not.toHaveProperty("token_enc");
      expect(body.items[0]).not.toHaveProperty("ticket_ref");
    }
  });

  it("filters list by rsvp_status", async () => {
    await prisma.attendee.update({
      where: { id: ATT_A2 },
      data: { rsvp_status: "confirmed" },
    });

    const res = await app.request(
      `/api/admin/events/${EVENT_A}/attendees?rsvp_status=confirmed`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { id: string }[] };
    expect(body.items.map((i) => i.id)).toContain(ATT_A2);
    expect(body.items.every((i) => i.id === ATT_A2)).toBe(true);

    await prisma.attendee.update({
      where: { id: ATT_A2 },
      data: { rsvp_status: "none" },
    });
  });

  it("detail response omits ticket_ref, token_enc, and token_hash", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A1}`, {
      headers: { Cookie: adminCookie },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).not.toHaveProperty("ticket_ref");
    expect(body).not.toHaveProperty("token_enc");
    expect(body).not.toHaveProperty("token_hash");
  });

  it("PATCH rsvp_status writes rsvp_status_changed audit log", async () => {
    const expectedUpdatedAt = await currentUpdatedAt(ATT_A2);
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        rsvp_status: "confirmed",
        expected_updated_at: expectedUpdatedAt,
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      rsvp_status: string;
      action_log: { action_type: string; actor_display: string | null }[];
    };
    expect(body.rsvp_status).toBe("confirmed");

    const rsvpEntry = body.action_log.find((e) => e.action_type === "rsvp_status_changed");
    expect(rsvpEntry?.actor_display).toBe(EMAIL_ADMIN);

    const log = await prisma.attendeeActionLog.findFirst({
      where: { attendee_id: ATT_A2, action_type: "rsvp_status_changed" },
      orderBy: { created_at: "desc" },
    });
    expect(log).not.toBeNull();
    const meta = log!.metadata as { from?: string; to?: string };
    expect(meta.to).toBe("confirmed");

    await prisma.attendee.update({
      where: { id: ATT_A2 },
      data: { rsvp_status: "none", rsvp_updated_at: null, rsvp_source: null },
    });
  });

  it("falls back through email to the generic label for a note/action-log actor whose user row is gone (codecov review)", async () => {
    const ghostUser = await prisma.user.create({
      data: { email: "ghost-actor@example.com", password_hash: await hashPassword(PASSWORD) },
    });
    const attendee = await prisma.attendee.create({
      data: {
        id: "att-ghost-actor-fallback",
        event_id: EVENT_A,
        email: "ghost-actor-attendee@example.com",
        name: "Ghost Actor Target",
      },
    });
    await prisma.attendeeActionLog.create({
      data: {
        event_id: EVENT_A,
        attendee_id: attendee.id,
        action_type: "attendee_edited",
        actor_user_id: ghostUser.id,
      },
    });
    await prisma.attendeeNote.create({
      data: { attendee_id: attendee.id, event_id: EVENT_A, author_user_id: ghostUser.id, body: "Ghost note." },
    });
    // Deletable: neither AttendeeActionLog.actor_user_id nor AttendeeNote.author_user_id is a
    // real FK to User (schema.prisma) - this is exactly the "actor row no longer exists"
    // scenario the ?? fallback chain exists for.
    await prisma.user.delete({ where: { id: ghostUser.id } });

    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees/${attendee.id}`, {
        headers: { Cookie: adminCookie },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        action_log: { action_type: string; actor_display: string | null }[];
        notes: { body: string; author_display: string }[];
      };

      const editEntry = body.action_log.find((e) => e.action_type === "attendee_edited");
      expect(editEntry?.actor_display).toBe("Staff member");
      expect(body.notes[0]?.author_display).toBe("Staff member");
    } finally {
      await prisma.attendeeNote.deleteMany({ where: { attendee_id: attendee.id } });
      await prisma.attendeeActionLog.deleteMany({ where: { attendee_id: attendee.id } });
      await prisma.attendee.delete({ where: { id: attendee.id } });
    }
  });

  it("POST create attendee returns 201 with audit log", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "manual@example.com",
        first_name: "Manual",
        last_name: "Guest",
        company: "Manual Co",
      }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { email: string; rsvp_status: string; id: string };
    expect(body.email).toBe("manual@example.com");
    expect(body.rsvp_status).toBe("none");

    const log = await prisma.attendeeActionLog.findFirst({
      where: { attendee_id: body.id, action_type: "attendee_created_manual" },
    });
    expect(log).not.toBeNull();

    const adminAudit = await prisma.adminAuditLog.findFirst({
      where: { organization_id: ORG_A, action_type: "attendee_created_manual" },
      orderBy: { created_at: "desc" },
    });
    expect(adminAudit).not.toBeNull();
    expect(adminAudit?.actor_user_id).toBe(adminId);
    const adminMeta = adminAudit!.metadata as {
      event_id?: string;
      event_title?: string;
      attendee_id?: string;
      attendee_name?: string;
      attendee_email?: string;
    };
    expect(adminMeta.event_id).toBe(EVENT_A);
    expect(adminMeta.event_title).toBe("Event A");
    expect(adminMeta.attendee_id).toBe(body.id);
    expect(adminMeta.attendee_name).toBe("Manual Guest");
    expect(adminMeta.attendee_email).toBe("manual@example.com");

    await prisma.attendee.delete({ where: { id: body.id } });
  });

  it("re-fetches the row when a concurrent request wins the mint (already_issued) so the response isn't a stale concurrency token", async () => {
    // Simulates another admin requesting this same brand-new attendee's ticket link a moment
    // before this handler's own issueTicket call runs (e.g. reacting to the just-published
    // activity update) - that request's issueTicket call mints for real and returns "issued";
    // this one loses the race and gets "already_issued" back, exactly like the real CAS would.
    const spy = vi.spyOn(ticketOperations, "issueTicket").mockImplementationOnce(async (attendeeId: string) => {
      const token = generateToken();
      await prisma.attendee.update({
        where: { id: attendeeId },
        data: { token_hash: hashToken(token), token_enc: encryptToString(token) },
      });
      return { status: "already_issued", mode: "internal", attendeeId };
    });
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ email: "race@example.com", first_name: "Race", last_name: "Winner" }),
      });
      expect(res.status).toBe(201);
      const body = (await res.json()) as { id: string; updated_at: string };
      const row = await prisma.attendee.findUniqueOrThrow({ where: { id: body.id } });
      expect(row.token_hash).not.toBeNull();
      expect(body.updated_at).toBe(row.updated_at.toISOString());
      await prisma.attendee.delete({ where: { id: body.id } });
    } finally {
      spy.mockRestore();
    }
  });

  it("still creates the attendee when ticket issuance fails - the link is just minted later instead", async () => {
    const spy = vi.spyOn(ticketOperations, "issueTicket").mockRejectedValueOnce(new Error("boom"));
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ email: "issuance-fails@example.com", first_name: "Issuance", last_name: "Fails" }),
      });
      expect(res.status).toBe(201);
      const body = (await res.json()) as { id: string; ticket_url?: string };
      const row = await prisma.attendee.findUniqueOrThrow({ where: { id: body.id } });
      expect(row.token_hash).toBeNull();
      await prisma.attendee.delete({ where: { id: body.id } });
    } finally {
      spy.mockRestore();
    }
  });

  it("POST create rejects malformed JSON without writing an attendee", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: "{",
    });

    expect(res.status).toBe(400);
    expect((await res.json()) as { error: string }).toEqual({ error: "invalid json" });
  });

  it("POST create rejects invalid custom_data select option", async () => {
    await prisma.eventCustomField.update({
      where: { event_id_source_field: { event_id: EVENT_A, source_field: "shirt_size" } },
      data: { type: "select", required: true, options: ["S", "M", "L"] },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "bad-select@example.com",
        first_name: "Bad Select",
        last_name: "Test",
        custom_data: { shirt_size: "XL" },
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("validation_failed");

    await prisma.eventCustomField.update({
      where: { event_id_source_field: { event_id: EVENT_A, source_field: "shirt_size" } },
      data: { required: false },
    });
  });

  it("POST create ignores null custom_data values", async () => {
    await prisma.eventCustomField.upsert({
      where: { event_id_source_field: { event_id: EVENT_A, source_field: "lunch" } },
      create: { event_id: EVENT_A, source_field: "lunch", label: "Lunch", type: "boolean" },
      update: {},
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "null-field@example.com",
        first_name: "Null Field",
        last_name: "Test",
        custom_data: { lunch: null },
      }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string };
    const row = await prisma.attendee.findUniqueOrThrow({ where: { id: body.id } });
    expect(row.custom_data).toBeNull();

    await prisma.attendee.delete({ where: { id: body.id } });
  });

  it("POST create rejects when a required custom field is missing", async () => {
    await prisma.eventCustomField.update({
      where: { event_id_source_field: { event_id: EVENT_A, source_field: "shirt_size" } },
      data: { type: "select", required: true, options: ["S", "M", "L"] },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "missing-size@example.com",
        first_name: "Missing Size",
        last_name: "Test",
      }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()) as { error: string; field?: string }).toEqual({
      error: "required_custom_data_field_missing",
      field: "shirt_size",
    });

    await prisma.eventCustomField.update({
      where: { event_id_source_field: { event_id: EVENT_A, source_field: "shirt_size" } },
      data: { required: false, type: "text", options: Prisma.JsonNull },
    });
  });

  it("POST create rejects custom_data values over 100 characters", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "long-field@example.com",
        first_name: "Long Field",
        last_name: "Test",
        custom_data: { shirt_size: "x".repeat(101) },
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("validation_failed");
  });

  it("POST create rejects a ticket_type not in the event's catalog (batch 04 / #351)", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "unknown-type@example.com",
        first_name: "Unknown Type",
        last_name: "Test",
        ticket_type: "bogus-type",
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("unknown_ticket_type");

    const row = await prisma.attendee.findFirst({ where: { email: "unknown-type@example.com" } });
    expect(row).toBeNull();
  });

  it("POST create accepts a ticket_type in the event's catalog", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "known-type@example.com",
        first_name: "Known Type",
        last_name: "Test",
        ticket_type: "vip",
      }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; ticket_type: string | null };
    expect(body.ticket_type).toBe("vip");

    await prisma.attendee.delete({ where: { id: body.id } });
  });

  it("POST create returns a generic 500 without leaking an unexpected transaction error", async () => {
    await resetEventACustomFields();
    const transactionSpy = vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(new Error("db exploded"));
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ email: "transaction-fails@example.com", first_name: "Failure", last_name: "Test" }),
      });
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "server error" });
    } finally {
      transactionSpy.mockRestore();
      consoleSpy.mockRestore();
    }
  });

  it("POST create duplicate email returns 409 email_taken", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "anna@example.com", first_name: "Duplicate", last_name: "Test" }),
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("email_taken");
  });

  it("POST create saves the address in lower case, without the spaces around it", async () => {
    await resetEventACustomFields();
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ email: " New.Guest@Example.COM ", first_name: "New", last_name: "Guest" }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; email: string };
    expect(body.email).toBe("new.guest@example.com");
    const stored = await prisma.attendee.findUniqueOrThrow({ where: { id: body.id } });
    expect(stored.email).toBe("new.guest@example.com");

    await prisma.attendee.delete({ where: { id: body.id } });
  });

  it("POST create returns 409 email_taken for an address that differs only in letter case", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "ANNA@Example.com", first_name: "Duplicate", last_name: "Test" }),
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("email_taken");
  });

  it("POST create does not take an underscore in the address for any other character", async () => {
    await resetEventACustomFields();
    await prisma.attendee.create({
      data: { id: "att-admin-wild-create", event_id: EVENT_A, email: "wildycard@example.com", name: "Wild Card", first_name: "Wild", last_name: "Card" },
    });
    try {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ email: "wild_card@example.com", first_name: "Wild", last_name: "Guest" }),
      });
      expect(res.status).toBe(201);
      const body = (await res.json()) as { id: string };
      await prisma.attendee.delete({ where: { id: body.id } });
    } finally {
      await prisma.attendee.deleteMany({ where: { id: "att-admin-wild-create" } });
    }
  });

  it("POST create rejects operator", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
      method: "POST",
      headers: { Cookie: opCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "op-blocked@example.com", first_name: "Blocked", last_name: "Test" }),
    });
    expect(res.status).toBe(403);
  });

  it("export CSV does not expose token fields in response body", async () => {
    const queued = await app.request(`/api/admin/events/${EVENT_A}/attendees/export?format=csv`, {
      headers: { Cookie: adminCookie },
    });
    expect(queued.status).toBe(202);
    const { jobId } = (await queued.json()) as { jobId: string };
    await drainExportJobs(prisma, getDefaultStorage(), { limit: 5 });
    const res = await app.request(
      `/api/admin/events/${EVENT_A}/export/jobs/${jobId}/download`,
      { headers: { Cookie: adminCookie } },
    );
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("token_enc");
    expect(text).not.toContain("token_hash");
    expect(text).not.toContain("ticket_ref");
  });

  it("POST create returns 409 event_full when at capacity", async () => {
    await resetEventACustomFields();
    const current = await countActiveEventAAttendees();
    await withSavedEventCapacity(current, async () => {
      const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ email: "full@example.com", first_name: "Full Event", last_name: "Test" }),
      });
      expect(res.status).toBe(409);
      const body = (await res.json()) as { code: string; capacity: number; current: number };
      expect(body.code).toBe("event_full");
      expect(body.capacity).toBe(current);
      expect(body.current).toBe(current);
    });
  });

  it("POST create allows superadmin force when at capacity", async () => {
    await resetEventACustomFields();
    const password_hash = await hashPassword(PASSWORD);
    const superEmail = "admin-attendees-super@example.com";
    await prisma.session.deleteMany({ where: { user: { email: superEmail } } });
    await prisma.userMfaMethod.deleteMany({ where: { user: { email: superEmail } } });
    await prisma.roleAssignment.deleteMany({ where: { user: { email: superEmail } } });
    await prisma.user.deleteMany({ where: { email: superEmail } });
    const priorSuper = await prisma.roleAssignment.findFirst({
      where: { role: "superadmin", scope_type: "instance" },
      select: { id: true, user_id: true },
    });
    const superUser = await prisma.user.create({ data: { email: superEmail, password_hash } });
    try {
      if (priorSuper) {
        await prisma.roleAssignment.update({
          where: { id: priorSuper.id },
          data: { user_id: superUser.id },
        });
      } else {
        await prisma.roleAssignment.create({
          data: { user_id: superUser.id, role: "superadmin", scope_type: "instance", scope_id: null },
        });
      }
      await enrollConfirmedTotp(prisma, superUser.id);
      const superSession = await createSession(prisma, {
        userId: superUser.id,
        stage: SESSION_STAGE.FULL,
      });
      const superCookie = `admitto_session=${superSession.rawToken}`;

      const current = await countActiveEventAAttendees();
      await withSavedEventCapacity(current, async () => {
        const res = await app.request(`/api/admin/events/${EVENT_A}/attendees?force=1`, {
          method: "POST",
          headers: { Cookie: superCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ email: "forced@example.com", first_name: "Forced Guest", last_name: "Test" }),
        });
        expect(res.status).toBe(201);
        const created = (await res.json()) as { id: string };
        const log = await prisma.attendeeActionLog.findFirst({
          where: { attendee_id: created.id, action_type: "attendee_created_manual" },
        });
        expect(log?.metadata).toMatchObject({ forced: true, capacity: current, current });
        await prisma.attendee.delete({ where: { id: created.id } });
      });
    } finally {
      if (priorSuper) {
        await prisma.roleAssignment.update({
          where: { id: priorSuper.id },
          data: { user_id: priorSuper.user_id },
        });
      } else {
        await prisma.roleAssignment.deleteMany({
          where: { user_id: superUser.id, role: "superadmin", scope_type: "instance" },
        });
      }
      await prisma.session.deleteMany({ where: { user_id: superUser.id } });
      await prisma.userMfaMethod.deleteMany({ where: { user_id: superUser.id } });
      await prisma.roleAssignment.deleteMany({ where: { user_id: superUser.id } });
      await prisma.user.delete({ where: { id: superUser.id } });
    }
  });

  it("POST create succeeds when cancelled attendee frees a capacity slot", async () => {
    await resetEventACustomFields();
    const priorStatus = (
      await prisma.attendee.findUniqueOrThrow({
        where: { id: ATT_A2 },
        select: { status: true },
      })
    ).status;
    try {
      const activeBefore = await countActiveEventAAttendees();
      await withSavedEventCapacity(activeBefore, async () => {
        await prisma.attendee.update({
          where: { id: ATT_A2 },
          data: { status: "cancelled" },
        });
        const res = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ email: "after-cancel@example.com", first_name: "After Cancel", last_name: "Test" }),
        });
        expect(res.status).toBe(201);
        const created = (await res.json()) as { id: string };
        await prisma.attendee.delete({ where: { id: created.id } });
      });
    } finally {
      await prisma.attendee.update({ where: { id: ATT_A2 }, data: { status: priorStatus } });
    }
  });

  it("PATCH cancelled to registered returns 409 event_full when capacity is full", async () => {
    await resetEventACustomFields();
    const priorStatus = (
      await prisma.attendee.findUniqueOrThrow({
        where: { id: ATT_A2 },
        select: { status: true },
      })
    ).status;
    let fillerId: string | undefined;
    try {
      const activeBefore = await countActiveEventAAttendees();
      await withSavedEventCapacity(activeBefore, async () => {
        await prisma.attendee.update({
          where: { id: ATT_A2 },
          data: { status: "cancelled" },
        });
        const fillRes = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ email: "fills-cancel-slot@example.com", first_name: "Fills Cancel Slot", last_name: "Test" }),
        });
        expect(fillRes.status).toBe(201);
        fillerId = ((await fillRes.json()) as { id: string }).id;

        const cancelledRow = await prisma.attendee.findUniqueOrThrow({
          where: { id: ATT_A2 },
          select: { updated_at: true },
        });
        const restoreRes = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
          method: "PATCH",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({
            status: "registered",
            expected_updated_at: cancelledRow.updated_at.toISOString(),
          }),
        });
        expect(restoreRes.status).toBe(409);
        expect(((await restoreRes.json()) as { code: string }).code).toBe("event_full");
      });
    } finally {
      if (fillerId) await prisma.attendee.delete({ where: { id: fillerId } }).catch(() => undefined);
      await prisma.attendee.update({ where: { id: ATT_A2 }, data: { status: priorStatus } });
    }
  });

  it("PATCH status revoked writes pass_revoked and pass_restored audit logs", async () => {
    const priorStatus = (
      await prisma.attendee.findUniqueOrThrow({
        where: { id: ATT_A2 },
        select: { status: true },
      })
    ).status;
    try {
      const getRes = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
        headers: { Cookie: adminCookie },
      });
      expect(getRes.status).toBe(200);
      const detail = (await getRes.json()) as { updated_at: string };

      const patchRes = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
        method: "PATCH",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ status: "revoked", expected_updated_at: detail.updated_at }),
      });
      expect(patchRes.status).toBe(200);
      const patched = (await patchRes.json()) as { status: string; updated_at: string };
      expect(patched.status).toBe("revoked");

      const revokeLog = await prisma.attendeeActionLog.findFirst({
        where: { attendee_id: ATT_A2, action_type: "pass_revoked" },
        orderBy: { created_at: "desc" },
      });
      expect(revokeLog).not.toBeNull();
      expect(revokeLog?.metadata).toMatchObject({ previous_status: "registered" });

      const restoreRes = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
        method: "PATCH",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "registered",
          expected_updated_at: patched.updated_at,
        }),
      });
      expect(restoreRes.status).toBe(200);

      const restoredLog = await prisma.attendeeActionLog.findFirst({
        where: { attendee_id: ATT_A2, action_type: "pass_restored" },
        orderBy: { created_at: "desc" },
      });
      expect(restoredLog).not.toBeNull();
    } finally {
      await prisma.attendee.update({ where: { id: ATT_A2 }, data: { status: priorStatus } });
    }
  });

  it("PATCH status revoked on an admitted attendee auto-clears the admission (PO review)", async () => {
    const ATT_PASS_REVOKE = "att-admin-pass-revoke-admitted";
    const token = generateToken();
    await prisma.attendee.upsert({
      where: { id: ATT_PASS_REVOKE },
      create: {
        id: ATT_PASS_REVOKE,
        event_id: EVENT_A,
        email: "pass-revoke-admitted@example.com",
        name: "Pass Revoke Admitted",
        token_hash: hashToken(token),
        admitted_at: new Date("2026-10-01T10:00:00Z"),
      },
      update: { status: "registered", admitted_at: new Date("2026-10-01T10:00:00Z"), admitted_by: null },
    });
    try {
      const getRes = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_PASS_REVOKE}`, {
        headers: { Cookie: adminCookie },
      });
      const detail = (await getRes.json()) as { updated_at: string };

      const patchRes = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_PASS_REVOKE}`, {
        method: "PATCH",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ status: "revoked", expected_updated_at: detail.updated_at }),
      });
      expect(patchRes.status).toBe(200);
      const patched = (await patchRes.json()) as {
        status: string;
        check_in_status: string;
        admitted_at: string | null;
        updated_at: string;
      };
      // Response DTO must reflect the clear immediately, not the pre-revoke row.
      expect(patched.check_in_status).toBe("not_admitted");
      expect(patched.admitted_at).toBeNull();

      const row = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_PASS_REVOKE } });
      expect(row.admitted_at).toBeNull();
      // revokeCheckInTx's own write bumps updated_at a second time — the
      // response must reflect the real, final value, not the one captured
      // right after the status-change write (review finding: a stale
      // updated_at here would make the client's very next edit fail with a
      // false 409 stale_write, since expected_updated_at wouldn't match).
      expect(patched.updated_at).toBe(row.updated_at.toISOString());

      const checkInRevokedLog = await prisma.attendeeActionLog.findFirst({
        where: { attendee_id: ATT_PASS_REVOKE, action_type: "check_in_revoked" },
      });
      expect(checkInRevokedLog).not.toBeNull();

      // A follow-up edit using the response's own updated_at must succeed —
      // proves the CAS won't spuriously reject it as a stale write.
      const followUpRes = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_PASS_REVOKE}`, {
        method: "PATCH",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({
          first_name: "Pass Revoke Admitted (edited)",
          last_name: "Smith",
          expected_updated_at: patched.updated_at,
        }),
      });
      expect(followUpRes.status).toBe(200);
    } finally {
      await prisma.attendeeActionLog.deleteMany({ where: { attendee_id: ATT_PASS_REVOKE } });
      await prisma.checkIn.deleteMany({ where: { attendee_id: ATT_PASS_REVOKE } });
      await prisma.attendee.delete({ where: { id: ATT_PASS_REVOKE } });
    }
  });

  it("PATCH status revoked clears the admission but does not reset already handed-out items (bot review, #457)", async () => {
    // revokeCheckInMutation is shared with the explicit "Revoke check-in"
    // action, which DOES blanket-reset items (PO's ask). This path only
    // revokes the *pass* — it must not wipe a hand-out record that's
    // genuinely accurate, or restoring the pass later would make the item
    // card falsely say a gift bag/headset still needs to be given out.
    const ATT_PASS_REVOKE_ITEMS = "att-admin-pass-revoke-keeps-items";
    const token = generateToken();
    await prisma.attendee.upsert({
      where: { id: ATT_PASS_REVOKE_ITEMS },
      create: {
        id: ATT_PASS_REVOKE_ITEMS,
        event_id: EVENT_A,
        email: "pass-revoke-keeps-items@example.com",
        name: "Pass Revoke Keeps Items",
        token_hash: hashToken(token),
        admitted_at: new Date("2026-10-01T10:00:00Z"),
      },
      update: { status: "registered", admitted_at: new Date("2026-10-01T10:00:00Z"), admitted_by: null },
    });
    await getAttendeeCard(EVENT_A, ATT_PASS_REVOKE_ITEMS, prisma);
    const giftbag = await prisma.eventItem.findFirstOrThrow({ where: { event_id: EVENT_A, key: "giftbag" } });
    await prisma.attendeeItemState.update({
      where: { attendee_id_event_item_id: { attendee_id: ATT_PASS_REVOKE_ITEMS, event_item_id: giftbag.id } },
      data: { state: "issued" },
    });
    try {
      const getRes = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_PASS_REVOKE_ITEMS}`, {
        headers: { Cookie: adminCookie },
      });
      const detail = (await getRes.json()) as { updated_at: string };

      const patchRes = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_PASS_REVOKE_ITEMS}`, {
        method: "PATCH",
        headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ status: "revoked", expected_updated_at: detail.updated_at }),
      });
      expect(patchRes.status).toBe(200);

      const row = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_PASS_REVOKE_ITEMS } });
      expect(row.admitted_at).toBeNull();

      const giftbagAfter = await prisma.attendeeItemState.findFirst({
        where: { attendee_id: ATT_PASS_REVOKE_ITEMS, event_item_id: giftbag.id },
      });
      expect(giftbagAfter?.state).toBe("issued");

      const revokedLogs = await prisma.attendeeActionLog.count({
        where: { attendee_id: ATT_PASS_REVOKE_ITEMS, action_type: "item_revoked" },
      });
      expect(revokedLogs).toBe(0);
    } finally {
      await prisma.attendeeActionLog.deleteMany({ where: { attendee_id: ATT_PASS_REVOKE_ITEMS } });
      await prisma.attendeeItemState.deleteMany({ where: { attendee_id: ATT_PASS_REVOKE_ITEMS } });
      await prisma.checkIn.deleteMany({ where: { attendee_id: ATT_PASS_REVOKE_ITEMS } });
      await prisma.attendee.delete({ where: { id: ATT_PASS_REVOKE_ITEMS } });
    }
  });

  it("PATCH restore returns 409 event_full when capacity is full", async () => {
    await resetEventACustomFields();
    const current = await countActiveEventAAttendees();
    let fillerId: string | undefined;
    try {
      await withSavedEventCapacity(current, async () => {
        const getRes = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
          headers: { Cookie: adminCookie },
        });
        const detail = (await getRes.json()) as { updated_at: string };

        const revokeRes = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
          method: "PATCH",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ status: "revoked", expected_updated_at: detail.updated_at }),
        });
        expect(revokeRes.status).toBe(200);

        const fillRes = await app.request(`/api/admin/events/${EVENT_A}/attendees`, {
          method: "POST",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({ email: "fills-slot@example.com", first_name: "Fills Slot", last_name: "Test" }),
        });
        expect(fillRes.status).toBe(201);
        fillerId = ((await fillRes.json()) as { id: string }).id;

        const revokedRow = await prisma.attendee.findUniqueOrThrow({
          where: { id: ATT_A2 },
          select: { updated_at: true },
        });
        const restoreRes = await app.request(`/api/admin/events/${EVENT_A}/attendees/${ATT_A2}`, {
          method: "PATCH",
          headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
          body: JSON.stringify({
            status: "registered",
            expected_updated_at: revokedRow.updated_at.toISOString(),
          }),
        });
        expect(restoreRes.status).toBe(409);
        const body = (await restoreRes.json()) as { code: string };
        expect(body.code).toBe("event_full");
      });
    } finally {
      if (fillerId) await prisma.attendee.delete({ where: { id: fillerId } }).catch(() => undefined);
      await prisma.attendee.update({ where: { id: ATT_A2 }, data: { status: "registered" } });
    }
  });
});

describe("POST /api/admin/events/:eventId/attendees/bulk-ticket-type", () => {
  // admin:attendee-bulk-mutation is scoped per user+event (20/min) - this block's tests all
  // reuse EVENT_A, same convention as the PATCH block's own reset below (bot review's rate-limit
  // fix, PR3).
  beforeEach(() => rateLimitStore.reset());

  // Maps ticket_type -> ticket_type on EVENT_A for the lifetime of this block only (restored in
  // afterAll below) so its many "enqueues a wallet_push job" assertions stay true-positive under
  // isWalletFieldMappingRelevant (a wallet-relevant field only actually pushes once an admin has
  // mapped its placeholder to a PassCreator field) - scoped rather than a permanent fixture change
  // since EVENT_A is shared across this whole file.
  beforeAll(async () => {
    await prisma.event.update({ where: { id: EVENT_A }, data: { wallet_field_mapping: { tt: "ticket_type" } } });
  });

  afterAll(async () => {
    await prisma.event.update({ where: { id: EVENT_A }, data: { wallet_field_mapping: Prisma.JsonNull } });
    await prisma.attendeeActionLog.deleteMany({ where: { attendee_id: { startsWith: "att-bulk-tt-" } } });
    await prisma.attendee.deleteMany({ where: { id: { startsWith: "att-bulk-tt-" } } });
  });

  async function seedTyped(ids: string[], ticket_type: string | null = null) {
    await prisma.attendee.createMany({
      data: ids.map((id) => ({
        id,
        event_id: EVENT_A,
        email: `${id}@example.com`,
        name: `Bulk Type ${id}`,
        ticket_type,
        token_hash: hashToken(generateToken()),
        token_enc: encryptToString(generateToken()),
      })),
    });
  }

  function postBulkType(eventId: string, body: unknown) {
    return app.request(`/api/admin/events/${eventId}/attendees/bulk-ticket-type`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("assigns the type to every selected attendee and writes per-attendee attendee_edited logs with from→to", async () => {
    const ids = ["att-bulk-tt-1", "att-bulk-tt-2"];
    await seedTyped([ids[0]!], "standard");
    await seedTyped([ids[1]!], null);

    const res = await postBulkType(EVENT_A, { attendeeIds: ids, ticket_type: "vip" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      updatedCount: 2,
      alreadySetCount: 0,
      conflictCount: 0,
      walletPushJobId: expect.any(String),
    });

    const after = await prisma.attendee.findMany({
      where: { id: { in: ids } },
      select: { id: true, ticket_type: true },
    });
    expect(after.every((a) => a.ticket_type === "vip")).toBe(true);

    const logs = await prisma.attendeeActionLog.findMany({
      where: { attendee_id: { in: ids }, action_type: "attendee_edited" },
    });
    expect(logs).toHaveLength(2);
    const byId = new Map(logs.map((l) => [l.attendee_id, l.metadata as Record<string, unknown>]));
    expect(byId.get(ids[0]!)).toEqual({
      fields: ["ticket_type"],
      field_changes: { ticket_type: { from: "standard", to: "vip" } },
    });
    expect(byId.get(ids[1]!)).toEqual({
      fields: ["ticket_type"],
      field_changes: { ticket_type: { from: null, to: "vip" } },
    });
  });

  it("returns a null walletPushJobId when ticket_type isn't mapped to any PassCreator field", async () => {
    await prisma.event.update({ where: { id: EVENT_A }, data: { wallet_field_mapping: Prisma.JsonNull } });
    try {
      const id = "att-bulk-tt-unmapped";
      await seedTyped([id], "standard");

      const res = await postBulkType(EVENT_A, { attendeeIds: [id], ticket_type: "vip" });

      expect(res.status).toBe(200);
      const body = (await res.json()) as { updatedCount: number; walletPushJobId: string | null };
      expect(body.updatedCount).toBe(1);
      expect(body.walletPushJobId).toBeNull();
    } finally {
      await prisma.event.update({ where: { id: EVENT_A }, data: { wallet_field_mapping: { tt: "ticket_type" } } });
    }
  });

  it("leaves rows that already have the type untouched — no update, no log, no updated_at bump", async () => {
    const already = "att-bulk-tt-already";
    const fresh = "att-bulk-tt-fresh";
    await seedTyped([already], "vip");
    await seedTyped([fresh], "standard");
    const before = await prisma.attendee.findUniqueOrThrow({
      where: { id: already },
      select: { updated_at: true },
    });

    const res = await postBulkType(EVENT_A, { attendeeIds: [already, fresh], ticket_type: "vip" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      updatedCount: 1,
      alreadySetCount: 1,
      conflictCount: 0,
      walletPushJobId: expect.any(String),
    });

    const after = await prisma.attendee.findUniqueOrThrow({
      where: { id: already },
      select: { updated_at: true },
    });
    expect(after.updated_at.toISOString()).toBe(before.updated_at.toISOString());
    const logs = await prisma.attendeeActionLog.findMany({
      where: { attendee_id: already, action_type: "attendee_edited" },
    });
    expect(logs).toHaveLength(0);
  });

  it("updates nothing and writes no logs when every selected attendee already has the type", async () => {
    const ids = ["att-bulk-tt-all-already-1", "att-bulk-tt-all-already-2"];
    await seedTyped(ids, "vip");

    const res = await postBulkType(EVENT_A, { attendeeIds: ids, ticket_type: "vip" });

    expect(res.status).toBe(200);
    // walletPushJobId: null - nothing changed, enqueueWalletPushJob no-ops rather than creating
    // an empty job.
    expect(await res.json()).toEqual({
      updatedCount: 0,
      alreadySetCount: 2,
      conflictCount: 0,
      walletPushJobId: null,
    });
    const logs = await prisma.attendeeActionLog.findMany({
      where: { attendee_id: { in: ids }, action_type: "attendee_edited" },
    });
    expect(logs).toHaveLength(0);
  });

  it("returns a generic 500 without leaking the underlying error for an unexpected failure", async () => {
    const id = "att-bulk-tt-transaction-fails";
    await seedTyped([id], "standard");
    const spy = vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(new Error("db exploded"));
    try {
      const res = await postBulkType(EVENT_A, { attendeeIds: [id], ticket_type: "vip" });
      expect(res.status).toBe(500);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("server error");
    } finally {
      spy.mockRestore();
    }
  });

  it("still reports the successful ticket-type change when wallet push enqueueing fails (bot review)", async () => {
    const id = "att-bulk-tt-enqueue-fails";
    await seedTyped([id], "standard");
    const spy = vi.spyOn(prisma.adminJob, "create").mockRejectedValueOnce(new Error("db exploded"));
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const res = await postBulkType(EVENT_A, { attendeeIds: [id], ticket_type: "vip" });

      // The ticket_type transaction already committed by the time enqueueWalletPushJob runs - a
      // transient failure there must not turn into a whole-request 500. That would send the
      // operator into a retry that finds every row already at the target type (zero updatedIds),
      // so no replacement wallet push job would ever get queued either.
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        updatedCount: 1,
        alreadySetCount: 0,
        conflictCount: 0,
        walletPushJobId: null,
      });

      const after = await prisma.attendee.findUniqueOrThrow({ where: { id }, select: { ticket_type: true } });
      expect(after.ticket_type).toBe("vip");
    } finally {
      spy.mockRestore();
      consoleSpy.mockRestore();
    }
  });

  it("still reports the successful ticket-type change when the event vanishes between the access check and the wallet-push event lookup", async () => {
    const id = "att-bulk-tt-event-vanishes";
    await seedTyped([id], "standard");
    // First call is assertEventManageAccess's own lookup (must resolve for real, or the request
    // never gets past auth) - only the second, wallet-push-specific lookup returns null, as if
    // the event were deleted in the gap between that check and this one (bot review: 100%).
    const realFindUnique = prisma.event.findUnique.bind(prisma.event);
    let calls = 0;
    const spy = vi.spyOn(prisma.event, "findUnique").mockImplementation(((...args: unknown[]) => {
      calls += 1;
      // Only the very last call is ours (the wallet-push-specific organization_id lookup) -
      // everything before it (guardArchivedEvent's own manage-access + not-archived checks,
      // then the handler's own redundant manage-access check) must resolve for real or the
      // request never gets past auth.
      return calls <= 3
        ? realFindUnique(...(args as Parameters<typeof realFindUnique>))
        : Promise.resolve(null);
    }) as never);
    try {
      const res = await postBulkType(EVENT_A, { attendeeIds: [id], ticket_type: "vip" });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        updatedCount: 1,
        alreadySetCount: 0,
        conflictCount: 0,
        walletPushJobId: null,
      });
      const after = await prisma.attendee.findUniqueOrThrow({ where: { id }, select: { ticket_type: true } });
      expect(after.ticket_type).toBe("vip");
    } finally {
      spy.mockRestore();
    }
  });

  it("does not clobber a row a concurrent single-attendee PATCH changed mid-transaction, and logs no fabricated 'from' for it (code review, PR #569)", async () => {
    const raced = "att-bulk-tt-race-victim";
    const safe = "att-bulk-tt-race-safe";
    await seedTyped([raced, safe], "standard");

    // Simulates a concurrent single-attendee PATCH clearing `raced`'s ticket_type between this
    // request's findMany read and its own per-row CAS UPDATE - the exact TOCTOU window the code
    // review flagged (a blanket `id IN (...)` updateMany can't see this and would silently
    // overwrite it back to the bulk's target). See `onAttendeeFindMany` above: arms the shared
    // hook wired into the extended `prisma` client, which self-clears after firing once.
    let armed = true;
    onAttendeeFindMany = async () => {
      armed = false;
      await prisma.attendee.update({ where: { id: raced }, data: { ticket_type: null } });
    };

    const res = await postBulkType(EVENT_A, { attendeeIds: [raced, safe], ticket_type: "vip" });

    expect(armed).toBe(false); // sanity check: the injected concurrent update actually ran
    expect(res.status).toBe(200);
    // walletPushJobId: `safe`'s ticket_type change enqueues a wallet_push job (its content is
    // covered by drain-wallet-push-jobs.test.ts, not re-asserted here).
    expect(await res.json()).toEqual({
      updatedCount: 1,
      alreadySetCount: 0,
      conflictCount: 1,
      walletPushJobId: expect.any(String),
    });

    const after = await prisma.attendee.findMany({
      where: { id: { in: [raced, safe] } },
      select: { id: true, ticket_type: true },
    });
    const byId = new Map(after.map((a) => [a.id, a.ticket_type]));
    // The concurrent write's outcome must survive untouched - not reverted to "vip" and not left
    // at the stale "standard" this request read.
    expect(byId.get(raced)).toBeNull();
    expect(byId.get(safe)).toBe("vip");

    const logs = await prisma.attendeeActionLog.findMany({
      where: { attendee_id: { in: [raced, safe] }, action_type: "attendee_edited" },
    });
    // Exactly one log entry - for `safe` only. A fabricated `raced` entry claiming
    // `from: "standard"` would misrepresent what the row actually held at write time.
    expect(logs).toHaveLength(1);
    expect(logs[0]!.attendee_id).toBe(safe);
    expect(logs[0]!.metadata).toEqual({
      fields: ["ticket_type"],
      field_changes: { ticket_type: { from: "standard", to: "vip" } },
    });
  });

  it("rejects a type that is not in the event's catalog", async () => {
    const id = "att-bulk-tt-unknown-type";
    await seedTyped([id], "standard");

    const res = await postBulkType(EVENT_A, { attendeeIds: [id], ticket_type: "platinum" });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "unknown_ticket_type" });
    const after = await prisma.attendee.findUniqueOrThrow({ where: { id } });
    expect(after.ticket_type).toBe("standard");
  });

  it("silently ignores an id from a different event instead of failing the whole request", async () => {
    const ownId = "att-bulk-tt-own";
    await seedTyped([ownId]);

    const res = await postBulkType(EVENT_A, { attendeeIds: [ownId, ATT_B1], ticket_type: "vip" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      updatedCount: 1,
      alreadySetCount: 0,
      conflictCount: 0,
      walletPushJobId: expect.any(String),
    });
    const other = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_B1 } });
    expect(other.ticket_type).not.toBe("vip");
  });

  it("returns 403 when the event is archived", async () => {
    const id = "att-bulk-tt-archived";
    await seedTyped([id], "standard");
    await prisma.event.update({ where: { id: EVENT_A }, data: { archived_at: new Date() } });
    try {
      const res = await postBulkType(EVENT_A, { attendeeIds: [id], ticket_type: "vip" });
      expect(res.status).toBe(403);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe("event_archived");
      const after = await prisma.attendee.findUniqueOrThrow({ where: { id } });
      expect(after.ticket_type).toBe("standard");
    } finally {
      await prisma.event.update({ where: { id: EVENT_A }, data: { archived_at: null } });
    }
  });

  it("returns 403 for an admin outside the event's organization", async () => {
    const res = await postBulkType(EVENT_B, { attendeeIds: ["att-does-not-matter"], ticket_type: "vip" });
    expect(res.status).toBe(403);
  });

  it("rejects an empty selection, a missing type, and a malformed body", async () => {
    expect((await postBulkType(EVENT_A, { attendeeIds: [], ticket_type: "vip" })).status).toBe(400);
    expect((await postBulkType(EVENT_A, { attendeeIds: ["x"] })).status).toBe(400);
    expect((await postBulkType(EVENT_A, { attendeeIds: ["x"], ticket_type: "" })).status).toBe(400);

    const malformed = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-ticket-type`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: "{not json",
    });
    expect(malformed.status).toBe(400);
  });
});

describe("GET /api/admin/events/:eventId/wallet-push/jobs/:jobId", () => {
  afterAll(async () => {
    await prisma.adminJob.deleteMany({ where: { event_id: { in: [EVENT_A, EVENT_B] }, type: "wallet_push" } });
  });

  async function seedJob(overrides: Record<string, unknown> = {}) {
    return prisma.adminJob.create({
      data: {
        type: "wallet_push",
        status: "pending",
        organization_id: ORG_A,
        event_id: EVENT_A,
        result_json: { request: { kind: "attendee_ids", eventId: EVENT_A, attendeeIds: ["att-1"] } },
        ...overrides,
      },
    });
  }

  it("returns 400/404 for a blank and an unknown job id", async () => {
    const blank = await app.request(`/api/admin/events/${EVENT_A}/wallet-push/jobs/%20`, {
      headers: { Cookie: adminCookie },
    });
    expect(blank.status).toBe(400);
    expect(await blank.json()).toEqual({ error: "jobId required" });

    const missing = await app.request(`/api/admin/events/${EVENT_A}/wallet-push/jobs/does-not-exist`, {
      headers: { Cookie: adminCookie },
    });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "not_found" });
  });

  it("returns 404, not a leaked 200, for a job that belongs to a different event", async () => {
    const job = await prisma.adminJob.create({
      data: {
        type: "wallet_push",
        status: "pending",
        organization_id: ORG_B,
        event_id: EVENT_B,
        result_json: { request: { kind: "attendee_ids", eventId: EVENT_B, attendeeIds: [] } },
      },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/wallet-push/jobs/${job.id}`, {
      headers: { Cookie: adminCookie },
    });

    expect(res.status).toBe(404);
  });

  it("returns 403 for an operator", async () => {
    const job = await seedJob();

    const res = await app.request(`/api/admin/events/${EVENT_A}/wallet-push/jobs/${job.id}`, {
      headers: { Cookie: opCookie },
    });

    expect(res.status).toBe(403);
  });

  it("surfaces progress and terminal counts, with no-store caching", async () => {
    const job = await seedJob({ progress_total: 5, progress_done: 2, status: "running" });

    const running = await app.request(`/api/admin/events/${EVENT_A}/wallet-push/jobs/${job.id}`, {
      headers: { Cookie: adminCookie },
    });
    expect(running.status).toBe(200);
    expect(running.headers.get("Cache-Control")).toBe("no-store");
    expect(await running.json()).toMatchObject({
      jobId: job.id,
      status: "running",
      error: null,
      progressTotal: 5,
      progressDone: 2,
      reissued: null,
      skipped: null,
      errored: null,
    });

    await prisma.adminJob.update({
      where: { id: job.id },
      data: {
        status: "succeeded",
        finished_at: new Date(),
        result_json: { request: { kind: "attendee_ids", eventId: EVENT_A, attendeeIds: ["att-1"] }, reissued: 3, skipped: 1, errored: 0 },
      },
    });
    const succeeded = await app.request(`/api/admin/events/${EVENT_A}/wallet-push/jobs/${job.id}`, {
      headers: { Cookie: adminCookie },
    });
    expect(await succeeded.json()).toMatchObject({ status: "succeeded", reissued: 3, skipped: 1, errored: 0 });

    await prisma.adminJob.update({
      where: { id: job.id },
      data: { status: "failed", error: "wallet_not_configured", finished_at: new Date() },
    });
    const failed = await app.request(`/api/admin/events/${EVENT_A}/wallet-push/jobs/${job.id}`, {
      headers: { Cookie: adminCookie },
    });
    expect(await failed.json()).toMatchObject({ status: "failed", error: "wallet_not_configured" });
  });

  it("reports null counts (not a crash) for a job whose result_json was never populated, and echoes a real started_at", async () => {
    const startedAt = new Date("2026-06-01T10:00:00Z");
    const job = await prisma.adminJob.create({
      data: {
        type: "wallet_push",
        status: "running",
        organization_id: ORG_A,
        event_id: EVENT_A,
        result_json: Prisma.DbNull,
        started_at: startedAt,
      },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/wallet-push/jobs/${job.id}`, {
      headers: { Cookie: adminCookie },
    });

    expect(await res.json()).toMatchObject({
      status: "running",
      reissued: null,
      skipped: null,
      errored: null,
      started_at: startedAt.toISOString(),
    });
  });
});

describe("GET /api/admin/events/:eventId/wallet-refresh-status/jobs/:jobId", () => {
  // Unlike wallet_push (whose partial unique index only scopes kind=event_wide jobs), every
  // wallet_refresh_status job is event-wide by construction, so its unique index has no `kind` to
  // discriminate on - any two pending/running jobs for the same event collide. Clear after every
  // test, not just afterAll, so each test starts from a clean slate.
  afterEach(async () => {
    await prisma.adminJob.deleteMany({ where: { event_id: { in: [EVENT_A, EVENT_B] }, type: "wallet_refresh_status" } });
  });

  async function seedRefreshStatusJob(overrides: Record<string, unknown> = {}) {
    return prisma.adminJob.create({
      data: {
        type: "wallet_refresh_status",
        status: "pending",
        organization_id: ORG_A,
        event_id: EVENT_A,
        result_json: { request: { eventId: EVENT_A } },
        ...overrides,
      },
    });
  }

  it("returns 400/404 for a blank and an unknown job id", async () => {
    const blank = await app.request(`/api/admin/events/${EVENT_A}/wallet-refresh-status/jobs/%20`, {
      headers: { Cookie: adminCookie },
    });
    expect(blank.status).toBe(400);
    expect(await blank.json()).toEqual({ error: "jobId required" });

    const missing = await app.request(`/api/admin/events/${EVENT_A}/wallet-refresh-status/jobs/does-not-exist`, {
      headers: { Cookie: adminCookie },
    });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "not_found" });
  });

  it("returns 404, not a leaked 200, for a job that belongs to a different event", async () => {
    const job = await prisma.adminJob.create({
      data: {
        type: "wallet_refresh_status",
        status: "pending",
        organization_id: ORG_B,
        event_id: EVENT_B,
        result_json: { request: { eventId: EVENT_B } },
      },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/wallet-refresh-status/jobs/${job.id}`, {
      headers: { Cookie: adminCookie },
    });

    expect(res.status).toBe(404);
  });

  it("returns 403 for an operator", async () => {
    const job = await seedRefreshStatusJob();

    const res = await app.request(`/api/admin/events/${EVENT_A}/wallet-refresh-status/jobs/${job.id}`, {
      headers: { Cookie: opCookie },
    });

    expect(res.status).toBe(403);
  });

  it("surfaces progress and terminal counts, with no-store caching", async () => {
    const job = await seedRefreshStatusJob({ progress_total: 5, progress_done: 2, status: "running" });

    const running = await app.request(`/api/admin/events/${EVENT_A}/wallet-refresh-status/jobs/${job.id}`, {
      headers: { Cookie: adminCookie },
    });
    expect(running.status).toBe(200);
    expect(running.headers.get("Cache-Control")).toBe("no-store");
    expect(await running.json()).toMatchObject({
      jobId: job.id,
      status: "running",
      error: null,
      progressTotal: 5,
      progressDone: 2,
      refreshed: null,
      skipped: null,
      errored: null,
    });

    await prisma.adminJob.update({
      where: { id: job.id },
      data: {
        status: "succeeded",
        finished_at: new Date(),
        result_json: { request: { eventId: EVENT_A }, refreshed: 3, skipped: 1, errored: 0 },
      },
    });
    const succeeded = await app.request(`/api/admin/events/${EVENT_A}/wallet-refresh-status/jobs/${job.id}`, {
      headers: { Cookie: adminCookie },
    });
    expect(await succeeded.json()).toMatchObject({ status: "succeeded", refreshed: 3, skipped: 1, errored: 0 });

    await prisma.adminJob.update({
      where: { id: job.id },
      data: { status: "failed", error: "wallet_not_configured", finished_at: new Date() },
    });
    const failed = await app.request(`/api/admin/events/${EVENT_A}/wallet-refresh-status/jobs/${job.id}`, {
      headers: { Cookie: adminCookie },
    });
    expect(await failed.json()).toMatchObject({ status: "failed", error: "wallet_not_configured" });
  });

  it("reports null counts (not a crash) for a job whose result_json was never populated, and echoes a real started_at", async () => {
    const startedAt = new Date("2026-06-01T10:00:00Z");
    const job = await prisma.adminJob.create({
      data: {
        type: "wallet_refresh_status",
        status: "running",
        organization_id: ORG_A,
        event_id: EVENT_A,
        result_json: Prisma.DbNull,
        started_at: startedAt,
      },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/wallet-refresh-status/jobs/${job.id}`, {
      headers: { Cookie: adminCookie },
    });

    expect(await res.json()).toMatchObject({
      status: "running",
      refreshed: null,
      skipped: null,
      errored: null,
      started_at: startedAt.toISOString(),
    });
  });
});

describe("GET /api/admin/events/:eventId/wallet-push/history", () => {
  afterAll(async () => {
    await prisma.adminJob.deleteMany({ where: { event_id: { in: [EVENT_A, EVENT_B] }, type: "wallet_push" } });
  });

  it("returns only terminal jobs, newest-finished-first, with counts and error mapped", async () => {
    await prisma.adminJob.deleteMany({ where: { event_id: EVENT_A, type: "wallet_push" } });
    await prisma.adminJob.createMany({
      data: [
        {
          type: "wallet_push",
          status: "succeeded",
          organization_id: ORG_A,
          event_id: EVENT_A,
          result_json: { reissued: 4, skipped: 1, errored: 0 },
          client_timezone: "Asia/Kolkata",
          created_at: new Date("2026-06-01T10:00:00Z"),
          finished_at: new Date("2026-06-01T10:01:00Z"),
        },
        {
          type: "wallet_push",
          status: "failed",
          organization_id: ORG_A,
          event_id: EVENT_A,
          error: "wallet_not_configured",
          created_at: new Date("2026-06-02T09:00:00Z"),
          finished_at: new Date("2026-06-02T09:05:00Z"),
        },
        {
          type: "wallet_push",
          status: "running",
          organization_id: ORG_A,
          event_id: EVENT_A,
          created_at: new Date("2026-06-03T09:00:00Z"),
        },
      ],
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/wallet-push/history`, {
      headers: { Cookie: adminCookie },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = (await res.json()) as { items: Array<Record<string, unknown>> };
    // Running is excluded - only the two terminal jobs, newest finished_at first.
    expect(body.items).toHaveLength(2);
    expect(body.items[0]).toMatchObject({ status: "failed", error: "wallet_not_configured", reissued: 0, skipped: 0, errored: 0, client_timezone: null });
    expect(body.items[1]).toMatchObject({ status: "succeeded", error: null, reissued: 4, skipped: 1, errored: 0, client_timezone: "Asia/Kolkata" });
  });

  it("returns 403 for an operator", async () => {
    const res = await app.request(`/api/admin/events/${EVENT_A}/wallet-push/history`, {
      headers: { Cookie: opCookie },
    });
    expect(res.status).toBe(403);
  });

  it("paginates via page/pageSize query params, with total reflecting the full unpaged count", async () => {
    await prisma.adminJob.deleteMany({ where: { event_id: EVENT_A, type: "wallet_push" } });
    await prisma.adminJob.createMany({
      data: [0, 1, 2].map((i) => ({
        type: "wallet_push",
        status: "succeeded" as const,
        organization_id: ORG_A,
        event_id: EVENT_A,
        result_json: { reissued: i, skipped: 0, errored: 0 },
        created_at: new Date(`2026-06-10T0${i}:00:00Z`),
        finished_at: new Date(`2026-06-10T0${i}:01:00Z`),
      })),
    });

    const page1 = await app.request(`/api/admin/events/${EVENT_A}/wallet-push/history?page=1&pageSize=2`, {
      headers: { Cookie: adminCookie },
    });
    const page1Body = (await page1.json()) as { items: Array<{ reissued: number }>; total: number; page: number; pageSize: number };
    expect(page1Body.total).toBe(3);
    expect(page1Body.page).toBe(1);
    expect(page1Body.pageSize).toBe(2);
    // Newest finished_at first: the two jobs finished at 02:01 and 01:01.
    expect(page1Body.items.map((item) => item.reissued)).toEqual([2, 1]);

    const page2 = await app.request(`/api/admin/events/${EVENT_A}/wallet-push/history?page=2&pageSize=2`, {
      headers: { Cookie: adminCookie },
    });
    const page2Body = (await page2.json()) as { items: Array<{ reissued: number }>; total: number };
    expect(page2Body.total).toBe(3);
    expect(page2Body.items.map((item) => item.reissued)).toEqual([0]);
  });

  it("keeps pagination stable across a shared finished_at via an id tiebreaker (CodeRabbit)", async () => {
    // reclaimStaleWalletPushJobs assigns the same `now` to every job it reclaims in one pass, so
    // several rows can genuinely share finished_at - ordering only by that field would let a
    // paginated request repeat or skip rows between pages.
    await prisma.adminJob.deleteMany({ where: { event_id: EVENT_A, type: "wallet_push" } });
    const sharedFinishedAt = new Date("2026-06-11T00:00:00Z");
    const ids = ["job-tie-a", "job-tie-b", "job-tie-c", "job-tie-d"];
    await prisma.adminJob.createMany({
      data: ids.map((id) => ({
        id,
        type: "wallet_push",
        status: "succeeded" as const,
        organization_id: ORG_A,
        event_id: EVENT_A,
        result_json: { reissued: 1, skipped: 0, errored: 0 },
        created_at: sharedFinishedAt,
        finished_at: sharedFinishedAt,
      })),
    });

    const page1 = await app.request(`/api/admin/events/${EVENT_A}/wallet-push/history?page=1&pageSize=2`, {
      headers: { Cookie: adminCookie },
    });
    const page2 = await app.request(`/api/admin/events/${EVENT_A}/wallet-push/history?page=2&pageSize=2`, {
      headers: { Cookie: adminCookie },
    });
    const page1Ids = ((await page1.json()) as { items: Array<{ id: string }> }).items.map((item) => item.id);
    const page2Ids = ((await page2.json()) as { items: Array<{ id: string }> }).items.map((item) => item.id);

    // Every seeded id appears exactly once across both pages, in a fixed (id desc) order.
    expect([...page1Ids, ...page2Ids]).toEqual([...ids].sort().reverse());
  });

  it("falls back to created_at for the displayed timestamp when finished_at is unset", async () => {
    await prisma.adminJob.deleteMany({ where: { event_id: EVENT_A, type: "wallet_push" } });
    const createdAt = new Date("2026-06-04T08:00:00Z");
    // status succeeded/failed with no finished_at shouldn't happen via the real drain, but the
    // handler's `?? created_at` fallback exists for exactly this - lock it in directly (bot review: 100%).
    await prisma.adminJob.create({
      data: {
        type: "wallet_push",
        status: "succeeded",
        organization_id: ORG_A,
        event_id: EVENT_A,
        result_json: { reissued: 1, skipped: 0, errored: 0 },
        created_at: createdAt,
      },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/wallet-push/history`, {
      headers: { Cookie: adminCookie },
    });

    const body = (await res.json()) as { items: Array<{ created_at: string }> };
    expect(body.items[0]!.created_at).toBe(createdAt.toISOString());
  });

  it("derives scope from the stored request - attendee count, or event-wide with its trigger reason", async () => {
    await prisma.adminJob.deleteMany({ where: { event_id: EVENT_A, type: "wallet_push" } });
    await prisma.adminJob.createMany({
      data: [
        {
          type: "wallet_push",
          status: "succeeded",
          organization_id: ORG_A,
          event_id: EVENT_A,
          result_json: {
            request: { kind: "attendee_ids", eventId: EVENT_A, attendeeIds: ["att-1", "att-2", "att-3"] },
            reissued: 3,
            skipped: 0,
            errored: 0,
          },
          created_at: new Date("2026-06-05T08:00:00Z"),
          finished_at: new Date("2026-06-05T08:01:00Z"),
        },
        {
          type: "wallet_push",
          status: "succeeded",
          organization_id: ORG_A,
          event_id: EVENT_A,
          result_json: {
            request: { kind: "event_wide", eventId: EVENT_A, reason: "location" },
            reissued: 5,
            skipped: 0,
            errored: 0,
          },
          created_at: new Date("2026-06-05T09:00:00Z"),
          finished_at: new Date("2026-06-05T09:01:00Z"),
        },
        {
          type: "wallet_push",
          status: "succeeded",
          organization_id: ORG_A,
          event_id: EVENT_A,
          // event_wide with no reason at all - a job queued before enqueueEventWideWalletPushJob
          // gained the reason parameter, or a caller that never passed one.
          result_json: {
            request: { kind: "event_wide", eventId: EVENT_A },
            reissued: 2,
            skipped: 0,
            errored: 0,
          },
          created_at: new Date("2026-06-05T09:30:00Z"),
          finished_at: new Date("2026-06-05T09:31:00Z"),
        },
        {
          type: "wallet_push",
          status: "succeeded",
          organization_id: ORG_A,
          event_id: EVENT_A,
          // No `request` at all - a job predating this field, or an unrecognized shape.
          result_json: { reissued: 1, skipped: 0, errored: 0 },
          created_at: new Date("2026-06-05T10:00:00Z"),
          finished_at: new Date("2026-06-05T10:01:00Z"),
        },
      ],
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/wallet-push/history`, {
      headers: { Cookie: adminCookie },
    });

    const body = (await res.json()) as { items: Array<{ scope: unknown }> };
    // Newest finished_at first: no-request, event_wide/no-reason, event_wide/location, attendee_ids/3.
    expect(body.items.map((item) => item.scope)).toEqual([
      null,
      { kind: "event_wide", reason: null, includeVoided: false },
      { kind: "event_wide", reason: "location", includeVoided: false },
      { kind: "attendee_ids", count: 3 },
    ]);
  });

  it("degrades a malformed stored request to scope: null instead of failing the whole list", async () => {
    await prisma.adminJob.deleteMany({ where: { event_id: EVENT_A, type: "wallet_push" } });
    await prisma.adminJob.create({
      data: {
        type: "wallet_push",
        status: "succeeded",
        organization_id: ORG_A,
        event_id: EVENT_A,
        // attendeeIds is a string, not an array - the shape a naive `request.attendeeIds.length`
        // read would throw on; readWalletPushRequest must reject it and return null instead.
        result_json: {
          request: { kind: "attendee_ids", eventId: EVENT_A, attendeeIds: "not-an-array" },
          reissued: 0,
          skipped: 0,
          errored: 1,
        },
        created_at: new Date("2026-06-05T11:00:00Z"),
        finished_at: new Date("2026-06-05T11:01:00Z"),
      },
    });

    const res = await app.request(`/api/admin/events/${EVENT_A}/wallet-push/history`, {
      headers: { Cookie: adminCookie },
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Array<{ scope: unknown; errored: number }> };
    expect(body.items).toEqual([expect.objectContaining({ scope: null, errored: 1 })]);
  });
});

/** Route-wiring coverage for the four wallet-message endpoints (app.ts) - the handler logic
 * itself is unit-tested in wallet-message-routes.test.ts against a mocked db; this only proves
 * each route is actually reachable through the real app (auth gate, path, middleware order). */
describe("wallet-message routes — POST send, GET jobs/:jobId, GET history, GET attendees", () => {
  const WALLET_MESSAGE_EVENT = "evt-admin-att-wallet-message";
  const WALLET_MESSAGE_ATTENDEE = "att-admin-att-wallet-message";

  beforeAll(async () => {
    await prisma.event.create({
      data: {
        id: WALLET_MESSAGE_EVENT,
        title: "Wallet Message Event",
        slug: "wallet-message-event",
        date: new Date("2026-09-01"),
        organization_id: ORG_A,
      },
    });
    await prisma.attendee.create({
      data: {
        id: WALLET_MESSAGE_ATTENDEE,
        event_id: WALLET_MESSAGE_EVENT,
        email: "wallet-message-attendee@example.com",
        name: "Wallet Message Attendee",
        token_hash: hashToken(generateToken()),
        token_enc: encryptToString(generateToken()),
      },
    });
    await prisma.walletPass.create({
      data: {
        attendee_id: WALLET_MESSAGE_ATTENDEE,
        provider: "passcreator",
        provider_pass_id: `pc-${WALLET_MESSAGE_ATTENDEE}`,
        status: "active",
      },
    });
  });

  afterAll(async () => {
    await prisma.adminJob.deleteMany({ where: { event_id: WALLET_MESSAGE_EVENT, type: "wallet_message" } });
    await prisma.walletPass.deleteMany({ where: { attendee_id: WALLET_MESSAGE_ATTENDEE } });
    await prisma.attendee.deleteMany({ where: { id: WALLET_MESSAGE_ATTENDEE } });
    await prisma.event.deleteMany({ where: { id: WALLET_MESSAGE_EVENT } });
  });

  it("dry-run counts recipients without creating a job, then a real send enqueues one", async () => {
    const dryRun = await app.request(`/api/admin/events/${WALLET_MESSAGE_EVENT}/wallet-message/send`, {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json", ...sameOrigin },
      body: JSON.stringify({ filter: { type: "all" }, dryRun: true }),
    });
    expect(dryRun.status).toBe(200);
    expect(await dryRun.json()).toEqual({ recipientCount: 1 });

    const sent = await app.request(`/api/admin/events/${WALLET_MESSAGE_EVENT}/wallet-message/send`, {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json", ...sameOrigin },
      body: JSON.stringify({ filter: { type: "all" }, text: "Doors open at 6pm." }),
    });
    expect(sent.status).toBe(200);
    const body = (await sent.json()) as { jobId: string | null; recipientCount: number };
    expect(body.recipientCount).toBe(1);
    expect(body.jobId).toBeTruthy();

    const job = await prisma.adminJob.findUnique({ where: { id: body.jobId! } });
    expect(job?.type).toBe("wallet_message");
    expect(job?.status).toBe("pending");
  });

  it("returns 403 for an operator on send", async () => {
    const res = await app.request(`/api/admin/events/${WALLET_MESSAGE_EVENT}/wallet-message/send`, {
      method: "POST",
      headers: { Cookie: opCookie, "Content-Type": "application/json", ...sameOrigin },
      body: JSON.stringify({ filter: { type: "all" }, dryRun: true }),
    });
    expect(res.status).toBe(403);
  });

  it("GET jobs/:jobId surfaces a queued job's status", async () => {
    const job = await prisma.adminJob.create({
      data: {
        type: "wallet_message",
        status: "pending",
        organization_id: ORG_A,
        event_id: WALLET_MESSAGE_EVENT,
        result_json: {
          request: { eventId: WALLET_MESSAGE_EVENT, attendeeIds: [WALLET_MESSAGE_ATTENDEE], text: "Hi" },
        },
      },
    });

    const res = await app.request(`/api/admin/events/${WALLET_MESSAGE_EVENT}/wallet-message/jobs/${job.id}`, {
      headers: { Cookie: adminCookie },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toMatchObject({ jobId: job.id, status: "pending" });
  });

  it("GET history returns only terminal jobs", async () => {
    await prisma.adminJob.deleteMany({ where: { event_id: WALLET_MESSAGE_EVENT, type: "wallet_message" } });
    await prisma.adminJob.create({
      data: {
        type: "wallet_message",
        status: "succeeded",
        organization_id: ORG_A,
        event_id: WALLET_MESSAGE_EVENT,
        result_json: { sent: 1, skipped: 0, errored: 0 },
        finished_at: new Date(),
      },
    });

    const res = await app.request(`/api/admin/events/${WALLET_MESSAGE_EVENT}/wallet-message/history`, {
      headers: { Cookie: adminCookie },
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Array<Record<string, unknown>> };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ status: "succeeded", sent: 1 });
  });

  it("GET history ranks a job that never got a finished_at after a genuinely recent one", async () => {
    // Postgres puts nulls first on a bare `finished_at DESC` - without nulls:"last" this legacy
    // (pre-backfill) null-finished_at job would wrongly rank ahead of the one that actually
    // finished most recently.
    await prisma.adminJob.deleteMany({ where: { event_id: WALLET_MESSAGE_EVENT, type: "wallet_message" } });
    const legacyNullFinished = await prisma.adminJob.create({
      data: {
        type: "wallet_message",
        status: "failed",
        organization_id: ORG_A,
        event_id: WALLET_MESSAGE_EVENT,
        error: "wallet_not_configured",
        created_at: new Date("2026-01-01T00:00:00Z"),
        finished_at: null,
      },
    });
    const recentlyFinished = await prisma.adminJob.create({
      data: {
        type: "wallet_message",
        status: "succeeded",
        organization_id: ORG_A,
        event_id: WALLET_MESSAGE_EVENT,
        result_json: { sent: 1, skipped: 0, errored: 0 },
        created_at: new Date("2026-08-01T00:00:00Z"),
        finished_at: new Date("2026-08-01T00:01:00Z"),
      },
    });

    const res = await app.request(`/api/admin/events/${WALLET_MESSAGE_EVENT}/wallet-message/history`, {
      headers: { Cookie: adminCookie },
    });

    const body = (await res.json()) as { items: Array<{ id: string }> };
    expect(body.items.map((item) => item.id)).toEqual([recentlyFinished.id, legacyNullFinished.id]);
  });

  it("rejects an oversized send body before it ever reaches the handler", async () => {
    const res = await app.request(`/api/admin/events/${WALLET_MESSAGE_EVENT}/wallet-message/send`, {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json", ...sameOrigin },
      body: JSON.stringify({
        filter: { type: "all" },
        text: "x".repeat(WALLET_MESSAGE_SEND_BODY_MAX_BYTES),
      }),
    });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "request too large" });
  });

  it("GET attendees searches only wallet-pass holders by name", async () => {
    const res = await app.request(`/api/admin/events/${WALLET_MESSAGE_EVENT}/wallet-message/attendees?q=Wallet`, {
      headers: { Cookie: adminCookie },
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Array<{ id: string }> };
    expect(body.items.map((i) => i.id)).toEqual([WALLET_MESSAGE_ATTENDEE]);
  });
});

describe("POST /api/admin/events/:eventId/attendees/bulk-rsvp", () => {
  // admin:attendee-bulk-mutation is scoped per user+event (20/min) - this block's tests all
  // reuse EVENT_A, same convention as the PATCH block's own reset below (bot review's rate-limit
  // fix, PR3).
  beforeEach(() => rateLimitStore.reset());

  afterAll(async () => {
    await prisma.attendeeActionLog.deleteMany({ where: { attendee_id: { startsWith: "att-bulk-rsvp-" } } });
    await prisma.attendee.deleteMany({ where: { id: { startsWith: "att-bulk-rsvp-" } } });
  });

  async function seedRsvp(ids: string[], rsvp_status = "none") {
    await prisma.attendee.createMany({
      data: ids.map((id) => ({
        id,
        event_id: EVENT_A,
        email: `${id}@example.com`,
        name: `Bulk Rsvp ${id}`,
        rsvp_status,
        token_hash: hashToken(generateToken()),
        token_enc: encryptToString(generateToken()),
      })),
    });
  }

  function postBulkRsvp(eventId: string, body: unknown) {
    return app.request(`/api/admin/events/${eventId}/attendees/bulk-rsvp`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("sets the status for every selected attendee and writes per-attendee rsvp_status_changed logs with from→to", async () => {
    const ids = ["att-bulk-rsvp-1", "att-bulk-rsvp-2"];
    await seedRsvp([ids[0]!], "none");
    await seedRsvp([ids[1]!], "tentative");

    const res = await postBulkRsvp(EVENT_A, { attendeeIds: ids, rsvp_status: "confirmed" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ updatedCount: 2, alreadySetCount: 0, conflictCount: 0 });

    const after = await prisma.attendee.findMany({
      where: { id: { in: ids } },
      select: { id: true, rsvp_status: true, rsvp_source: true },
    });
    expect(after.every((a) => a.rsvp_status === "confirmed" && a.rsvp_source === "admin")).toBe(true);

    const logs = await prisma.attendeeActionLog.findMany({
      where: { attendee_id: { in: ids }, action_type: "rsvp_status_changed" },
    });
    expect(logs).toHaveLength(2);
    const byId = new Map(logs.map((l) => [l.attendee_id, l.metadata as Record<string, unknown>]));
    expect(byId.get(ids[0]!)).toEqual({ from: "none", to: "confirmed", source: "admin" });
    expect(byId.get(ids[1]!)).toEqual({ from: "tentative", to: "confirmed", source: "admin" });
  });

  it("leaves rows already at the target status untouched — no update, no log, no rsvp_updated_at bump", async () => {
    const already = "att-bulk-rsvp-already";
    const fresh = "att-bulk-rsvp-fresh";
    await seedRsvp([already], "confirmed");
    await seedRsvp([fresh], "none");
    const before = await prisma.attendee.findUniqueOrThrow({
      where: { id: already },
      select: { rsvp_updated_at: true },
    });

    const res = await postBulkRsvp(EVENT_A, { attendeeIds: [already, fresh], rsvp_status: "confirmed" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ updatedCount: 1, alreadySetCount: 1, conflictCount: 0 });

    const after = await prisma.attendee.findUniqueOrThrow({
      where: { id: already },
      select: { rsvp_updated_at: true },
    });
    expect(after.rsvp_updated_at?.toISOString()).toBe(before.rsvp_updated_at?.toISOString());
    const logs = await prisma.attendeeActionLog.findMany({
      where: { attendee_id: already, action_type: "rsvp_status_changed" },
    });
    expect(logs).toHaveLength(0);
  });

  it("updates nothing and writes no logs when every selected attendee already has the status", async () => {
    const ids = ["att-bulk-rsvp-all-already-1", "att-bulk-rsvp-all-already-2"];
    await seedRsvp(ids, "declined");

    const res = await postBulkRsvp(EVENT_A, { attendeeIds: ids, rsvp_status: "declined" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ updatedCount: 0, alreadySetCount: 2, conflictCount: 0 });
    const logs = await prisma.attendeeActionLog.findMany({
      where: { attendee_id: { in: ids }, action_type: "rsvp_status_changed" },
    });
    expect(logs).toHaveLength(0);
  });

  it("returns a generic 500 without leaking the underlying error for an unexpected failure", async () => {
    const id = "att-bulk-rsvp-transaction-fails";
    await seedRsvp([id], "none");
    resetSystemLogBufferForTest();
    const spy = vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(new Error("db exploded"));
    try {
      const res = await postBulkRsvp(EVENT_A, { attendeeIds: [id], rsvp_status: "confirmed" });
      expect(res.status).toBe(500);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("server error");
      const [entry] = querySystemLogs({ source: "admin", search: "bulk_rsvp_failed" });
      expect(entry).toMatchObject({
        level: "error",
        source: "admin",
        message: "bulk_rsvp_failed",
        fields: {
          eventId: EVENT_A,
          attendeeCount: 1,
          action: "rsvp",
          errorKind: "unexpected",
          actorUserId: adminId,
          actorEmail: EMAIL_ADMIN,
        },
      });
      expect(JSON.stringify(entry)).not.toContain("db exploded");
      expect(JSON.stringify(entry)).not.toContain(`${id}@example.com`);
    } finally {
      spy.mockRestore();
    }
  });

  it("does not clobber a row a concurrent single-attendee PATCH changed mid-transaction, and logs no fabricated 'from' for it (code review, PR #569)", async () => {
    const raced = "att-bulk-rsvp-race-victim";
    const safe = "att-bulk-rsvp-race-safe";
    await seedRsvp([raced, safe], "none");

    // Simulates a concurrent single-attendee PATCH committing "declined" for `raced` between
    // this request's findMany read and its own per-row CAS UPDATE - the exact TOCTOU window the
    // code review flagged (a blanket `id IN (...)` updateMany can't see this and would silently
    // overwrite it back to the bulk's target, with the activity log recording a "from" value the
    // row never actually held at write time). See `onAttendeeFindMany` above: arms the shared
    // hook wired into the extended `prisma` client, which self-clears after firing once.
    let armed = true;
    onAttendeeFindMany = async () => {
      armed = false;
      await prisma.attendee.update({ where: { id: raced }, data: { rsvp_status: "declined" } });
    };

    const res = await postBulkRsvp(EVENT_A, { attendeeIds: [raced, safe], rsvp_status: "confirmed" });

    expect(armed).toBe(false); // sanity check: the injected concurrent update actually ran
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ updatedCount: 1, alreadySetCount: 0, conflictCount: 1 });

    const after = await prisma.attendee.findMany({
      where: { id: { in: [raced, safe] } },
      select: { id: true, rsvp_status: true },
    });
    const byId = new Map(after.map((a) => [a.id, a.rsvp_status]));
    // The concurrent write's outcome must survive untouched - not reverted to "confirmed" and
    // not left at the stale "none" this request read.
    expect(byId.get(raced)).toBe("declined");
    expect(byId.get(safe)).toBe("confirmed");

    const logs = await prisma.attendeeActionLog.findMany({
      where: { attendee_id: { in: [raced, safe] }, action_type: "rsvp_status_changed" },
    });
    // Exactly one log entry - for `safe` only. A fabricated `raced` entry claiming
    // `from: "none"` would misrepresent what the row actually held at write time.
    expect(logs).toHaveLength(1);
    expect(logs[0]!.attendee_id).toBe(safe);
    expect(logs[0]!.metadata).toEqual({ from: "none", to: "confirmed", source: "admin" });
  });

  it("rejects a status that isn't one of the fixed RSVP values", async () => {
    const id = "att-bulk-rsvp-unknown-status";
    await seedRsvp([id], "none");

    const res = await postBulkRsvp(EVENT_A, { attendeeIds: [id], rsvp_status: "maybe" });

    expect(res.status).toBe(400);
    const after = await prisma.attendee.findUniqueOrThrow({ where: { id } });
    expect(after.rsvp_status).toBe("none");
  });

  it("silently ignores an id from a different event instead of failing the whole request", async () => {
    const ownId = "att-bulk-rsvp-own";
    await seedRsvp([ownId]);

    const res = await postBulkRsvp(EVENT_A, { attendeeIds: [ownId, ATT_B1], rsvp_status: "confirmed" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ updatedCount: 1, alreadySetCount: 0, conflictCount: 0 });
    const other = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_B1 } });
    expect(other.rsvp_status).not.toBe("confirmed");
  });

  it("returns 403 when the event is archived", async () => {
    const id = "att-bulk-rsvp-archived";
    await seedRsvp([id], "none");
    await prisma.event.update({ where: { id: EVENT_A }, data: { archived_at: new Date() } });
    try {
      const res = await postBulkRsvp(EVENT_A, { attendeeIds: [id], rsvp_status: "confirmed" });
      expect(res.status).toBe(403);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe("event_archived");
      const after = await prisma.attendee.findUniqueOrThrow({ where: { id } });
      expect(after.rsvp_status).toBe("none");
    } finally {
      await prisma.event.update({ where: { id: EVENT_A }, data: { archived_at: null } });
    }
  });

  it("returns 403 for an admin outside the event's organization", async () => {
    const res = await postBulkRsvp(EVENT_B, { attendeeIds: ["att-does-not-matter"], rsvp_status: "confirmed" });
    expect(res.status).toBe(403);
  });

  it("rejects an empty selection, a missing status, an invalid status, and a malformed body", async () => {
    expect((await postBulkRsvp(EVENT_A, { attendeeIds: [], rsvp_status: "confirmed" })).status).toBe(400);
    expect((await postBulkRsvp(EVENT_A, { attendeeIds: ["x"] })).status).toBe(400);
    expect((await postBulkRsvp(EVENT_A, { attendeeIds: ["x"], rsvp_status: "" })).status).toBe(400);

    const malformed = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-rsvp`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: "{not json",
    });
    expect(malformed.status).toBe(400);
  });
});

describe("POST /api/admin/events/:eventId/attendees/bulk-set-field", () => {
  // admin:attendee-bulk-mutation is scoped per user+event (20/min) - same reasoning as the
  // bulk-rsvp block above.
  beforeEach(() => rateLimitStore.reset());

  // Maps company/department -> company/department on EVENT_A for the lifetime of this block only
  // (restored in afterAll below) so its many "enqueues a wallet_push job" assertions stay
  // true-positive under isWalletFieldMappingRelevant - same reasoning as the bulk-ticket-type
  // block above.
  beforeAll(async () => {
    await prisma.event.update({
      where: { id: EVENT_A },
      data: { wallet_field_mapping: { org: "company", dept: "department" } },
    });
  });

  afterAll(async () => {
    await prisma.event.update({ where: { id: EVENT_A }, data: { wallet_field_mapping: Prisma.JsonNull } });
    await prisma.attendeeActionLog.deleteMany({ where: { attendee_id: { startsWith: "att-bulk-setfield-" } } });
    await prisma.attendee.deleteMany({ where: { id: { startsWith: "att-bulk-setfield-" } } });
  });

  async function seedSetField(
    id: string,
    opts: { company?: string | null; department?: string | null; custom_data?: Record<string, unknown> } = {},
  ) {
    await prisma.attendee.create({
      data: {
        id,
        event_id: EVENT_A,
        email: `${id}@example.com`,
        name: `Bulk Set Field ${id}`,
        company: opts.company ?? null,
        department: opts.department ?? null,
        custom_data: (opts.custom_data ?? {}) as Prisma.InputJsonValue,
        token_hash: hashToken(generateToken()),
        token_enc: encryptToString(generateToken()),
      },
    });
  }

  function postBulkSetField(eventId: string, body: unknown) {
    return app.request(`/api/admin/events/${eventId}/attendees/bulk-set-field`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("sets company for every selected attendee and writes per-attendee attendee_edited logs with from→to", async () => {
    const ids = ["att-bulk-setfield-1", "att-bulk-setfield-2"];
    await seedSetField(ids[0]!, { company: null });
    await seedSetField(ids[1]!, { company: "Old Co" });

    const res = await postBulkSetField(EVENT_A, { attendeeIds: ids, field: "company", value: "Acme Inc." });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      updatedCount: 2,
      alreadySetCount: 0,
      conflictCount: 0,
      walletPushJobId: expect.any(String),
    });

    const after = await prisma.attendee.findMany({ where: { id: { in: ids } }, select: { id: true, company: true } });
    expect(after.every((a) => a.company === "Acme Inc.")).toBe(true);

    const logs = await prisma.attendeeActionLog.findMany({
      where: { attendee_id: { in: ids }, action_type: "attendee_edited" },
    });
    expect(logs).toHaveLength(2);
    const byId = new Map(logs.map((l) => [l.attendee_id, l.metadata as Record<string, unknown>]));
    expect(byId.get(ids[0]!)).toEqual({ fields: ["company"], field_changes: { company: { from: null, to: "Acme Inc." } } });
    expect(byId.get(ids[1]!)).toEqual({
      fields: ["company"],
      field_changes: { company: { from: "Old Co", to: "Acme Inc." } },
    });
  });

  it("mirrors the new value into custom_data.company, matching the single-attendee PATCH's own behavior", async () => {
    // This attendee's *effective* company came from a registration-form custom field, not the
    // legacy column (resolveCompanyDepartment prefers custom_data) - the bulk write must update
    // both, or the change would silently not show up anywhere that reads the resolved value.
    const id = "att-bulk-setfield-mirror";
    await seedSetField(id, { company: null, custom_data: { company: "Old Co From Form", dietary: "vegan" } });

    const res = await postBulkSetField(EVENT_A, { attendeeIds: [id], field: "company", value: "New Co" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      updatedCount: 1,
      alreadySetCount: 0,
      conflictCount: 0,
      walletPushJobId: expect.any(String),
    });

    const after = await prisma.attendee.findUniqueOrThrow({ where: { id } });
    expect(after.company).toBe("New Co");
    expect((after.custom_data as Record<string, unknown>).company).toBe("New Co");
    // Untouched, unrelated custom_data keys must survive the partial write.
    expect((after.custom_data as Record<string, unknown>).dietary).toBe("vegan");
  });

  it("leaves rows already at the target value untouched — no update, no log", async () => {
    const already = "att-bulk-setfield-already";
    const fresh = "att-bulk-setfield-fresh";
    await seedSetField(already, { department: "Sales" });
    await seedSetField(fresh, { department: null });
    const before = await prisma.attendee.findUniqueOrThrow({ where: { id: already }, select: { updated_at: true } });

    const res = await postBulkSetField(EVENT_A, {
      attendeeIds: [already, fresh],
      field: "department",
      value: "Sales",
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      updatedCount: 1,
      alreadySetCount: 1,
      conflictCount: 0,
      walletPushJobId: expect.any(String),
    });
    const after = await prisma.attendee.findUniqueOrThrow({ where: { id: already }, select: { updated_at: true } });
    expect(after.updated_at.toISOString()).toBe(before.updated_at.toISOString());
    const logs = await prisma.attendeeActionLog.findMany({
      where: { attendee_id: already, action_type: "attendee_edited" },
    });
    expect(logs).toHaveLength(0);
  });

  it("does not clobber a row a concurrent single-attendee PATCH changed mid-transaction (same TOCTOU guard as bulk-rsvp, PR #569)", async () => {
    const raced = "att-bulk-setfield-race-victim";
    const safe = "att-bulk-setfield-race-safe";
    await seedSetField(raced, { company: null });
    await seedSetField(safe, { company: null });

    let armed = true;
    onAttendeeFindMany = async () => {
      armed = false;
      await prisma.attendee.update({ where: { id: raced }, data: { company: "Raced In First" } });
    };

    const res = await postBulkSetField(EVENT_A, {
      attendeeIds: [raced, safe],
      field: "company",
      value: "Bulk Target",
    });

    expect(armed).toBe(false);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      updatedCount: 1,
      alreadySetCount: 0,
      conflictCount: 1,
      walletPushJobId: expect.any(String),
    });

    const after = await prisma.attendee.findMany({
      where: { id: { in: [raced, safe] } },
      select: { id: true, company: true },
    });
    const byId = new Map(after.map((a) => [a.id, a.company]));
    expect(byId.get(raced)).toBe("Raced In First");
    expect(byId.get(safe)).toBe("Bulk Target");
  });

  it("does not silently revert a concurrent edit to an unrelated custom_data key (bot review)", async () => {
    // The concurrent write below touches shirt_size, not company/department at all - the old
    // per-field CAS (keyed on the legacy company column) would have missed this race entirely,
    // since that column never changed; this write's own custom_data snapshot (taken before the
    // race) would then silently overwrite the concurrent shirt_size change when this bulk write
    // replaces the whole custom_data object. The updated_at-keyed CAS catches it instead, since
    // any write bumps updated_at regardless of which column it touches.
    const raced = "att-bulk-setfield-race-json-victim";
    await seedSetField(raced, { company: null, custom_data: { shirt_size: "M" } });

    let armed = true;
    onAttendeeFindMany = async () => {
      armed = false;
      await prisma.attendee.update({
        where: { id: raced },
        data: { custom_data: { shirt_size: "L" } },
      });
    };

    const res = await postBulkSetField(EVENT_A, { attendeeIds: [raced], field: "company", value: "Bulk Target" });

    expect(armed).toBe(false);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ updatedCount: 0, alreadySetCount: 0, conflictCount: 1, walletPushJobId: null });

    const after = await prisma.attendee.findUniqueOrThrow({ where: { id: raced } });
    expect(after.company).toBeNull();
    expect((after.custom_data as Record<string, unknown>).shirt_size).toBe("L");
    const logs = await prisma.attendeeActionLog.findMany({
      where: { attendee_id: raced, action_type: "attendee_edited" },
    });
    expect(logs).toHaveLength(0);
  });

  it("enqueues a wallet_push job for the rows it actually updated - company/department are wallet-relevant (bot review)", async () => {
    const withPass = "att-bulk-setfield-wallet-push";
    await seedSetField(withPass, { company: null });
    await prisma.walletPass.create({
      data: { attendee_id: withPass, provider: "passcreator", provider_pass_id: `pc-${withPass}`, status: "active" },
    });

    const res = await postBulkSetField(EVENT_A, { attendeeIds: [withPass], field: "company", value: "Acme Inc." });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { updatedCount: number; walletPushJobId: string | null };
    expect(body.updatedCount).toBe(1);
    expect(body.walletPushJobId).toBeTruthy();

    const job = await prisma.adminJob.findUnique({ where: { id: body.walletPushJobId! } });
    expect(job?.type).toBe("wallet_push");
    expect(job?.status).toBe("pending");
    expect(job?.result_json).toMatchObject({
      request: { kind: "attendee_ids", eventId: EVENT_A, attendeeIds: [withPass] },
    });

    await prisma.adminJob.deleteMany({ where: { id: body.walletPushJobId! } });
    await prisma.walletPass.deleteMany({ where: { attendee_id: withPass } });
  });

  it("returns a null walletPushJobId when the bulk-set field isn't mapped to any PassCreator field", async () => {
    await prisma.event.update({ where: { id: EVENT_A }, data: { wallet_field_mapping: { dept: "department" } } });
    try {
      const withPass = "att-bulk-setfield-unmapped";
      await seedSetField(withPass, { company: null });
      await prisma.walletPass.create({
        data: { attendee_id: withPass, provider: "passcreator", provider_pass_id: `pc-${withPass}`, status: "active" },
      });

      const res = await postBulkSetField(EVENT_A, { attendeeIds: [withPass], field: "company", value: "Acme Inc." });

      expect(res.status).toBe(200);
      const body = (await res.json()) as { updatedCount: number; walletPushJobId: string | null };
      expect(body.updatedCount).toBe(1);
      expect(body.walletPushJobId).toBeNull();

      await prisma.walletPass.deleteMany({ where: { attendee_id: withPass } });
    } finally {
      await prisma.event.update({
        where: { id: EVENT_A },
        data: { wallet_field_mapping: { org: "company", dept: "department" } },
      });
    }
  });

  it("returns a null walletPushJobId, without enqueuing, when nothing actually changed", async () => {
    const already = "att-bulk-setfield-wallet-push-noop";
    await seedSetField(already, { company: "Acme Inc." });

    const res = await postBulkSetField(EVENT_A, { attendeeIds: [already], field: "company", value: "Acme Inc." });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { updatedCount: number; alreadySetCount: number; walletPushJobId: string | null };
    expect(body).toEqual({ updatedCount: 0, alreadySetCount: 1, conflictCount: 0, walletPushJobId: null });
  });

  it("returns 403 when the event is archived", async () => {
    const id = "att-bulk-setfield-archived";
    await seedSetField(id, { company: null });
    await prisma.event.update({ where: { id: EVENT_A }, data: { archived_at: new Date() } });
    try {
      const res = await postBulkSetField(EVENT_A, { attendeeIds: [id], field: "company", value: "Acme" });
      expect(res.status).toBe(403);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe("event_archived");
      const after = await prisma.attendee.findUniqueOrThrow({ where: { id } });
      expect(after.company).toBeNull();
    } finally {
      await prisma.event.update({ where: { id: EVENT_A }, data: { archived_at: null } });
    }
  });

  it("returns 403 for an admin outside the event's organization", async () => {
    const res = await postBulkSetField(EVENT_B, { attendeeIds: ["att-does-not-matter"], field: "company", value: "x" });
    expect(res.status).toBe(403);
  });

  it("rejects an empty selection, an unknown field, an empty value, and a malformed body", async () => {
    expect((await postBulkSetField(EVENT_A, { attendeeIds: [], field: "company", value: "x" })).status).toBe(400);
    expect((await postBulkSetField(EVENT_A, { attendeeIds: ["x"], field: "role", value: "x" })).status).toBe(400);
    expect((await postBulkSetField(EVENT_A, { attendeeIds: ["x"], field: "company" })).status).toBe(400);

    const malformed = await app.request(`/api/admin/events/${EVENT_A}/attendees/bulk-set-field`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, "Content-Type": "application/json" },
      body: "{not json",
    });
    expect(malformed.status).toBe(400);
  });

  it("refuses a value over 200 characters for a company or a department, and takes one of exactly 200", async () => {
    const id = "att-bulk-setfield-length";
    await seedSetField(id, { company: null });

    const atTheLimit = SYNTHETIC_COMPANIES.max200;
    const overTheLimit = `${SYNTHETIC_COMPANIES.max200}x`;

    for (const field of ["company", "department"] as const) {
      expect((await postBulkSetField(EVENT_A, { attendeeIds: [id], field, value: overTheLimit })).status).toBe(400);
    }
    const fits = await postBulkSetField(EVENT_A, { attendeeIds: [id], field: "company", value: atTheLimit });

    expect(fits.status).toBe(200);
    expect((await prisma.attendee.findUniqueOrThrow({ where: { id } })).company).toBe(atTheLimit);
  });

  it("silently ignores an id from a different event instead of failing the whole request", async () => {
    const ownId = "att-bulk-setfield-own";
    await seedSetField(ownId, { company: null });

    const res = await postBulkSetField(EVENT_A, { attendeeIds: [ownId, ATT_B1], field: "company", value: "Acme" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      updatedCount: 1,
      alreadySetCount: 0,
      conflictCount: 0,
      walletPushJobId: expect.any(String),
    });
    const other = await prisma.attendee.findUniqueOrThrow({ where: { id: ATT_B1 } });
    expect(other.company).not.toBe("Acme");
  });

  it("returns 400 when the eventId route param is missing", async () => {
    // The real route always has :eventId as a required segment, so this can't happen through
    // the full app - mount the handler on its own optional-param route to exercise
    // requireEventId's guard directly, same pattern as the refresh-status block above.
    const miniApp = new Hono();
    miniApp.post("/bulk-set-field/:eventId?", (c) => handleBulkSetAttendeeField(c, prisma));

    const res = await miniApp.request("/bulk-set-field", { method: "POST" });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "eventId required" });
  });

  it("clears the field when value is an empty string, normalizing it to null", async () => {
    const id = "att-bulk-setfield-clear";
    await seedSetField(id, { company: "Old Co", custom_data: { company: "Old Co", dietary: "vegan" } });

    const res = await postBulkSetField(EVENT_A, { attendeeIds: [id], field: "company", value: "" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      updatedCount: 1,
      alreadySetCount: 0,
      conflictCount: 0,
      walletPushJobId: expect.any(String),
    });
    const after = await prisma.attendee.findUniqueOrThrow({ where: { id } });
    expect(after.company).toBeNull();
    expect((after.custom_data as Record<string, unknown>).company).toBeUndefined();
    expect((after.custom_data as Record<string, unknown>).dietary).toBe("vegan");
  });

  it("still reports the successful field change when the event vanishes between the access check and the wallet-push event lookup", async () => {
    const id = "att-bulk-setfield-event-vanishes";
    await seedSetField(id, { company: null });
    // First calls are guardArchivedEvent's own manage-access + not-archived checks, then the
    // handler's own redundant manage-access check - only the last (the wallet-push-specific
    // lookup) returns null, as if the event were deleted in the gap between that check and this
    // one (same technique as handleBulkTicketTypeEventAttendees's own "event vanishes" test).
    const realFindUnique = prisma.event.findUnique.bind(prisma.event);
    let calls = 0;
    const spy = vi.spyOn(prisma.event, "findUnique").mockImplementation(((...args: unknown[]) => {
      calls += 1;
      return calls <= 3
        ? realFindUnique(...(args as Parameters<typeof realFindUnique>))
        : Promise.resolve(null);
    }) as never);
    try {
      const res = await postBulkSetField(EVENT_A, { attendeeIds: [id], field: "company", value: "Acme Inc." });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        updatedCount: 1,
        alreadySetCount: 0,
        conflictCount: 0,
        walletPushJobId: null,
      });
      const after = await prisma.attendee.findUniqueOrThrow({ where: { id }, select: { company: true } });
      expect(after.company).toBe("Acme Inc.");
    } finally {
      spy.mockRestore();
    }
  });

  it("still reports the successful field change when wallet push enqueueing fails (bot review)", async () => {
    const id = "att-bulk-setfield-enqueue-fails";
    await seedSetField(id, { company: null });
    const spy = vi.spyOn(prisma.adminJob, "create").mockRejectedValueOnce(new Error("db exploded"));
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const res = await postBulkSetField(EVENT_A, { attendeeIds: [id], field: "company", value: "Acme Inc." });

      // The field write already committed by the time enqueueWalletPushJob runs - a transient
      // failure there must not turn into a whole-request 500 (same reasoning as
      // handleBulkTicketTypeEventAttendees's own enqueue-failure test).
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        updatedCount: 1,
        alreadySetCount: 0,
        conflictCount: 0,
        walletPushJobId: null,
      });
      const after = await prisma.attendee.findUniqueOrThrow({ where: { id }, select: { company: true } });
      expect(after.company).toBe("Acme Inc.");
    } finally {
      spy.mockRestore();
      consoleSpy.mockRestore();
    }
  });

  it("returns a generic 500 without leaking the underlying error for an unexpected failure", async () => {
    const id = "att-bulk-setfield-transaction-fails";
    await seedSetField(id, { company: null });
    const spy = vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(new Error("db exploded"));
    try {
      const res = await postBulkSetField(EVENT_A, { attendeeIds: [id], field: "company", value: "Acme Inc." });
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "server error" });
    } finally {
      spy.mockRestore();
    }
  });
});

describe("GET /api/admin/events/:eventId/wallet-cleanup/jobs/:jobId", () => {
  afterEach(async () => {
    await prisma.adminJob.deleteMany({ where: { event_id: { in: [EVENT_A, EVENT_B] }, type: "wallet_void_active" } });
  });

  const seedJob = (overrides: Record<string, unknown> = {}) =>
    prisma.adminJob.create({
      data: {
        type: "wallet_void_active",
        status: "pending",
        organization_id: ORG_A,
        event_id: EVENT_A,
        result_json: { request: { eventId: EVENT_A } },
        ...overrides,
      },
    });

  const getJob = (eventId: string, jobId: string, cookie = adminCookie) =>
    app.request(`/api/admin/events/${eventId}/wallet-cleanup/jobs/${jobId}`, { headers: { Cookie: cookie } });

  it("returns 400 for a blank job id and 404 for an unknown one", async () => {
    const blank = await getJob(EVENT_A, "%20");
    expect(blank.status).toBe(400);
    expect(await blank.json()).toEqual({ error: "jobId required" });

    const missing = await getJob(EVENT_A, "does-not-exist");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "not_found" });
  });

  it("returns 404 for a job of another event, and for a job of another type", async () => {
    const otherEvent = await seedJob({ organization_id: ORG_B, event_id: EVENT_B });
    expect((await getJob(EVENT_A, otherEvent.id)).status).toBe(404);

    const otherType = await seedJob({ type: "wallet_refresh_status" });
    try {
      expect((await getJob(EVENT_A, otherType.id)).status).toBe(404);
    } finally {
      await prisma.adminJob.delete({ where: { id: otherType.id } });
    }
  });

  it("returns 403 for an operator", async () => {
    const job = await seedJob();
    expect((await getJob(EVENT_A, job.id, opCookie)).status).toBe(403);
  });

  it("surfaces progress and the final counts, with no-store caching", async () => {
    const job = await seedJob({ status: "running", progress_total: 8, progress_done: 3 });

    const running = await getJob(EVENT_A, job.id);
    expect(running.status).toBe(200);
    expect(running.headers.get("Cache-Control")).toBe("no-store");
    expect(await running.json()).toMatchObject({
      jobId: job.id,
      type: "wallet_void_active",
      status: "running",
      error: null,
      progressTotal: 8,
      progressDone: 3,
      done: null,
      skipped: null,
      errored: null,
    });

    await prisma.adminJob.update({
      where: { id: job.id },
      data: {
        status: "succeeded",
        finished_at: new Date(),
        result_json: { request: { eventId: EVENT_A }, done: 6, skipped: 1, errored: 1 },
      },
    });
    expect(await (await getJob(EVENT_A, job.id)).json()).toMatchObject({
      status: "succeeded",
      done: 6,
      skipped: 1,
      errored: 1,
    });

    await prisma.adminJob.update({
      where: { id: job.id },
      data: { status: "failed", error: "Wallet is not configured for this event." },
    });
    expect(await (await getJob(EVENT_A, job.id)).json()).toMatchObject({
      status: "failed",
      error: "Wallet is not configured for this event.",
    });
  });

  it("returns 400 when the eventId route param is missing", async () => {
    const miniApp = new Hono();
    miniApp.get("/wallet-cleanup/jobs/:jobId", (c) => handleGetWalletCleanupJob(c, prisma));

    const res = await miniApp.request("/wallet-cleanup/jobs/job-1");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "eventId required" });
  });

  it("reports when the job started", async () => {
    const startedAt = new Date("2026-06-01T10:00:00Z");
    const job = await seedJob({ status: "running", started_at: startedAt });

    expect(await (await getJob(EVENT_A, job.id)).json()).toMatchObject({ started_at: startedAt.toISOString() });
  });

  it("reports null counts, not a crash, for a job whose result_json was never populated", async () => {
    const job = await seedJob({ status: "running", result_json: Prisma.DbNull });

    expect(await (await getJob(EVENT_A, job.id)).json()).toMatchObject({ done: null, skipped: null, errored: null });
  });

  it("surfaces pendingGraceCount (wallet_remove_inactive's own grace-period count) - null for a not-yet-finished job, the real value once finished", async () => {
    const job = await seedJob({ type: "wallet_remove_inactive", status: "running" });

    expect(await (await getJob(EVENT_A, job.id)).json()).toMatchObject({ pendingGraceCount: null });

    await prisma.adminJob.update({
      where: { id: job.id },
      data: {
        status: "succeeded",
        finished_at: new Date(),
        result_json: { request: { eventId: EVENT_A }, done: 2, skipped: 0, errored: 0, pendingGraceCount: 5 },
      },
    });
    expect(await (await getJob(EVENT_A, job.id)).json()).toMatchObject({ pendingGraceCount: 5 });
  });
});
