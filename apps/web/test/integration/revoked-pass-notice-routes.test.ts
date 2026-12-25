/**
 * "Tell the guest by email" of the Revoke pass dialogs: the single route (PATCH with `notify_guest`) and the bulk route (`notify`) queue
 * the notice for the passes they have just revoked, and only for those. Off when left out (D-B8). The pass is revoked whatever comes of
 * the mail, and the answer says whether it was queued.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@admitto/db";
import { createTestPrismaClient } from "@admitto/db/testing";
import { hashPassword } from "@admitto/auth";
import { setMailSettings } from "@admitto/mailer-config";
import { setMailTemplate } from "@admitto/mail-templates";
import { eraseAttendees, generateToken } from "@admitto/tickets";
import { querySystemLogs, resetSystemLogBufferForTest } from "@admitto/shared/system-log";
import * as mailDelivery from "@admitto/mail-delivery";
import { createApp } from "../../src/app.js";
import { createRateLimitStore } from "../../src/rate-limit/index.js";
import { sessionCookieFor } from "../helpers/session-cookie.js";
import { seedOrgAndEvent, createAdminAndOp } from "../helpers/seed-org-and-event.js";
import { enrollConfirmedTotp } from "../helpers/enroll-confirmed-totp.js";

// The real queue, unless a test says what it answers: one test needs a delivery that failed for one attendee.
vi.mock("@admitto/mail-delivery", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@admitto/mail-delivery")>();
  return { ...actual, queueRevokedPassNotices: vi.fn(actual.queueRevokedPassNotices) };
});

const adminDistRoot = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/admin-dist");
const sameOrigin = { Origin: "http://localhost" };
const JSON_HEADERS = { "Content-Type": "application/json" };

const ORG = "org-revoke-notice";
const EVENT = "evt-revoke-notice";
// An event whose organization has no mail settings: a notice cannot be queued for it.
const ORG_NO_MAIL = "org-revoke-notice-nomail";
const EVENT_NO_MAIL = "evt-revoke-notice-nomail";
const EMAIL_ADMIN = "revoke-notice-admin@example.com";
const EMAIL_OP = "revoke-notice-op@example.com";
const PASSWORD = "revoke-notice-pass-123";

let prisma: PrismaClient;
let app: ReturnType<typeof createApp>;
let adminCookie = "";
let seq = 0;

beforeAll(async () => {
  prisma = createTestPrismaClient();
  await prisma.emailDelivery.deleteMany({ where: { event_id: { in: [EVENT, EVENT_NO_MAIL] } } });
  await prisma.attendeeActionLog.deleteMany({ where: { event_id: { in: [EVENT, EVENT_NO_MAIL] } } });
  await prisma.attendee.deleteMany({ where: { event_id: { in: [EVENT, EVENT_NO_MAIL] } } });
  await prisma.roleAssignment.deleteMany({ where: { scope_id: { in: [ORG, ORG_NO_MAIL, EVENT, EVENT_NO_MAIL] } } });
  await prisma.session.deleteMany({ where: { user: { email: { in: [EMAIL_ADMIN, EMAIL_OP] } } } });
  await prisma.userMfaMethod.deleteMany({ where: { user: { email: EMAIL_ADMIN } } });
  await prisma.user.deleteMany({ where: { email: { in: [EMAIL_ADMIN, EMAIL_OP] } } });
  await prisma.event.deleteMany({ where: { id: { in: [EVENT, EVENT_NO_MAIL] } } });
  await prisma.organization.deleteMany({ where: { id: { in: [ORG, ORG_NO_MAIL] } } });
  await seedOrgAndEvent(prisma, { id: ORG, name: "Notice Org", slug: "revoke-notice-org" }, { id: EVENT, title: "Notice Event", slug: "revoke-notice-event", date: "2026-10-01", organizationId: ORG });
  await seedOrgAndEvent(prisma, { id: ORG_NO_MAIL, name: "No Mail Org", slug: "revoke-notice-nomail-org" }, { id: EVENT_NO_MAIL, title: "No Mail Event", slug: "revoke-notice-nomail-event", date: "2026-10-02", organizationId: ORG_NO_MAIL });
  const { adminId } = await createAdminAndOp(prisma, {
    adminEmail: EMAIL_ADMIN,
    opEmail: EMAIL_OP,
    passwordHash: await hashPassword(PASSWORD),
    orgId: ORG,
    eventId: EVENT,
  });
  await prisma.roleAssignment.create({ data: { user_id: adminId, role: "admin", scope_type: "organization", scope_id: ORG_NO_MAIL } });
  await enrollConfirmedTotp(prisma, adminId);
  await setMailSettings({ scopeType: "organization", scopeId: ORG }, { provider: "export_only", fromAddress: "events@example.com" }, prisma);
  await prisma.eventContact.create({ data: { event_id: EVENT, name: "Event Office", email: "office@example.com" } });
  app = createApp({
    prisma,
    checkinToken: "revoke-notice-checkin-token-32chars!!",
    allowCheckinBearer: true,
    baseUrl: "https://tickets.example.com",
    rateLimitStore: createRateLimitStore(),
    skipCheckinBootValidation: true,
    adminDistRoot,
  });
  adminCookie = await sessionCookieFor(prisma, adminId);
});

beforeEach(() => {
  resetSystemLogBufferForTest();
});

afterAll(async () => {
  await prisma?.$disconnect();
});

async function createAttendee(eventId: string, status = "registered") {
  const n = ++seq;
  return prisma.attendee.create({
    data: {
      id: `revoke-notice-att-${n}`,
      event_id: eventId,
      email: `guest.${n}@example.com`,
      name: `Grace${n} Hopper${n}`,
      first_name: `Grace${n}`,
      last_name: `Hopper${n}`,
      status,
      public_ref: generateToken(),
    },
  });
}

async function patch(eventId: string, attendeeId: string, body: Record<string, unknown>) {
  const before = await prisma.attendee.findUniqueOrThrow({ where: { id: attendeeId } });
  return app.request(`/api/admin/events/${eventId}/attendees/${attendeeId}`, {
    method: "PATCH",
    headers: { Cookie: adminCookie, ...sameOrigin, ...JSON_HEADERS },
    body: JSON.stringify({ expected_updated_at: before.updated_at.toISOString(), ...body }),
  });
}

function bulkRevoke(eventId: string, body: Record<string, unknown>) {
  return app.request(`/api/admin/events/${eventId}/attendees/bulk-revoke-pass`, {
    method: "POST",
    headers: { Cookie: adminCookie, ...sameOrigin, ...JSON_HEADERS },
    body: JSON.stringify(body),
  });
}

const deliveriesOf = (attendeeIds: string[]) =>
  prisma.emailDelivery.findMany({ where: { attendee_id: { in: attendeeIds } }, orderBy: { created_at: "asc" } });

describe("PATCH /attendees/:id with notify_guest", () => {
  it("revokes the pass and queues the notice, and the answer shows both", async () => {
    const attendee = await createAttendee(EVENT);

    const res = await patch(EVENT, attendee.id, { status: "revoked", notify_guest: true });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; guest_notice?: string; deliveries: Array<{ template_name: string | null; status: string }> };
    expect(body.status).toBe("revoked");
    expect(body.guest_notice).toBe("queued");
    // Queued before the answer was built, so the page shows the mail in the history at once.
    expect(body.deliveries).toHaveLength(1);
    expect(body.deliveries[0]).toMatchObject({ template_name: "Ticket: revoked", status: "queued" });
    const [delivery] = await deliveriesOf([attendee.id]);
    expect(delivery).toMatchObject({
      purpose: "resend",
      recipient_email: attendee.email,
      rendered_subject: "Your ticket for Notice Event was cancelled",
      template_label_snapshot: "Ticket: revoked",
    });
    expect(delivery!.rendered_html).not.toContain(attendee.first_name!);
  });

  it("queues nothing when the box is not ticked: the answer has no guest_notice and the guest is not mailed", async () => {
    const attendee = await createAttendee(EVENT);
    const other = await createAttendee(EVENT);

    const res = await patch(EVENT, attendee.id, { status: "revoked" });
    const explicitOff = await patch(EVENT, other.id, { status: "revoked", notify_guest: false });

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe("revoked");
    expect("guest_notice" in body).toBe(false);
    expect("guest_notice" in ((await explicitOff.json()) as Record<string, unknown>)).toBe(false);
    expect(await deliveriesOf([attendee.id, other.id])).toEqual([]);
  });

  it("tells nobody when the pass is restored, or when it was revoked already, even with the box ticked", async () => {
    const revoked = await createAttendee(EVENT, "revoked");

    const restore = await patch(EVENT, revoked.id, { status: "registered", notify_guest: true });
    expect(restore.status).toBe(200);
    expect("guest_notice" in ((await restore.json()) as Record<string, unknown>)).toBe(false);

    const again = await createAttendee(EVENT, "revoked");
    const noChange = await patch(EVENT, again.id, { status: "revoked", notify_guest: true });
    expect(noChange.status).toBe(200);
    expect("guest_notice" in ((await noChange.json()) as Record<string, unknown>)).toBe(false);

    expect(await deliveriesOf([revoked.id, again.id])).toEqual([]);
  });

  it("revokes the pass and says the email was not queued when the event's mail is not set up, without logging an address or a name", async () => {
    const attendee = await createAttendee(EVENT_NO_MAIL);

    const res = await patch(EVENT_NO_MAIL, attendee.id, { status: "revoked", notify_guest: true });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; guest_notice?: string };
    expect(body).toMatchObject({ status: "revoked", guest_notice: "not_queued" });
    expect(await deliveriesOf([attendee.id])).toEqual([]);
    const entries = querySystemLogs({ source: "admin", search: "revoked_pass_notice_failed" });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ fields: { eventId: EVENT_NO_MAIL, attendeeCount: 1, errorKind: "unexpected" } });
    const everything = JSON.stringify(querySystemLogs({ source: "admin" }));
    expect(everything).not.toContain(attendee.email);
    expect(everything).not.toContain(attendee.first_name!);
  });

  it("revokes the pass and queues the notice even when the lookup of the wallet pass fails after the status is saved", async () => {
    const attendee = await createAttendee(EVENT);
    const lookup = vi.spyOn(prisma.walletPass, "findUnique").mockRejectedValueOnce(new Error("the database said no"));
    try {
      const res = await patch(EVENT, attendee.id, { status: "revoked", notify_guest: true });

      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ status: "revoked", guest_notice: "queued" });
    } finally {
      lookup.mockRestore();
    }
    expect(await deliveriesOf([attendee.id])).toHaveLength(1);
    // The failed lookup is the one that was logged, and the log names ids only.
    const entries = querySystemLogs({ source: "admin", search: "wallet_pass_status_cascade_failed" });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ fields: { eventId: EVENT, attendeeId: attendee.id, statusChange: "revoked" } });
  });

  it("queues the notice before the wallet pass is read for the answer, so an answer that fails after the save does not lose it", async () => {
    const attendee = await createAttendee(EVENT);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    // The lookup of the wallet sync (logged and ignored) and the read of the pass for the answer (which fails the answer).
    const lookup = vi.spyOn(prisma.walletPass, "findUnique").mockRejectedValue(new Error("the database said no"));
    try {
      const res = await patch(EVENT, attendee.id, { status: "revoked", notify_guest: true });

      expect(res.status).toBe(500);
    } finally {
      lookup.mockRestore();
      consoleError.mockRestore();
    }
    expect((await prisma.attendee.findUniqueOrThrow({ where: { id: attendee.id } })).status).toBe("revoked");
    expect(await deliveriesOf([attendee.id])).toHaveLength(1);
  });

  it("refuses a notify_guest that is not a boolean", async () => {
    const attendee = await createAttendee(EVENT);
    const res = await patch(EVENT, attendee.id, { status: "revoked", notify_guest: "yes" });
    expect(res.status).toBe(400);
    expect((await prisma.attendee.findUniqueOrThrow({ where: { id: attendee.id } })).status).toBe("registered");
  });
});

describe("POST /attendees/bulk-revoke-pass with notify", () => {
  it("counts the pass as revoked and queues the notice even when the lookup of the wallet pass fails after the status is saved", async () => {
    const attendee = await createAttendee(EVENT);
    const lookup = vi.spyOn(prisma.walletPass, "findUnique").mockRejectedValueOnce(new Error("the database said no"));
    try {
      const res = await bulkRevoke(EVENT, { attendeeIds: [attendee.id], notify: true });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ revoked: 1, skipped: 0, errored: 0, notified: 1, notice_failed: 0 });
    } finally {
      lookup.mockRestore();
    }
    expect((await prisma.attendee.findUniqueOrThrow({ where: { id: attendee.id } })).status).toBe("revoked");
    expect(await deliveriesOf([attendee.id])).toHaveLength(1);
  });

  it("queues the notice for each pass it revokes, and for no other", async () => {
    const first = await createAttendee(EVENT);
    const second = await createAttendee(EVENT);
    const alreadyRevoked = await createAttendee(EVENT, "revoked");
    const cancelled = await createAttendee(EVENT, "cancelled");

    const res = await bulkRevoke(EVENT, { attendeeIds: [first.id, second.id, alreadyRevoked.id, cancelled.id], notify: true });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revoked: 2, skipped: 2, errored: 0, notified: 2, notice_failed: 0 });
    const rows = await deliveriesOf([first.id, second.id, alreadyRevoked.id, cancelled.id]);
    expect(rows.map((row) => row.attendee_id).sort()).toEqual([first.id, second.id].sort());
    for (const row of rows) expect(row).toMatchObject({ template_label_snapshot: "Ticket: revoked", status: "queued" });
  });

  it("leaves the answer as it was, and mails nobody, when the box is not ticked", async () => {
    const attendee = await createAttendee(EVENT);

    const res = await bulkRevoke(EVENT, { attendeeIds: [attendee.id] });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revoked: 1, skipped: 0, errored: 0 });
    expect(await deliveriesOf([attendee.id])).toEqual([]);
  });

  it("does not mail an erased attendee, who stays as they were", async () => {
    const erased = await createAttendee(EVENT);
    const live = await createAttendee(EVENT);
    await prisma.$transaction((tx) => eraseAttendees(tx, { eventId: EVENT, attendeeIds: [erased.id] }));

    const res = await bulkRevoke(EVENT, { attendeeIds: [erased.id, live.id], notify: true });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ revoked: 1, notified: 1, notice_failed: 0 });
    expect(await deliveriesOf([erased.id])).toEqual([]);
    expect(await deliveriesOf([live.id])).toHaveLength(1);
  });

  it("revokes the passes and counts the emails that could not be queued when the event's mail is not set up", async () => {
    const first = await createAttendee(EVENT_NO_MAIL);
    const second = await createAttendee(EVENT_NO_MAIL);

    const res = await bulkRevoke(EVENT_NO_MAIL, { attendeeIds: [first.id, second.id], notify: true });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revoked: 2, skipped: 0, errored: 0, notified: 0, notice_failed: 2 });
    expect(await deliveriesOf([first.id, second.id])).toEqual([]);
    for (const id of [first.id, second.id]) {
      expect((await prisma.attendee.findUniqueOrThrow({ where: { id } })).status).toBe("revoked");
    }
  });

  it("counts the notices that were queued and records the one that failed, when one attendee's delivery fails", async () => {
    const first = await createAttendee(EVENT);
    const second = await createAttendee(EVENT);
    vi.mocked(mailDelivery.queueRevokedPassNotices).mockResolvedValueOnce({
      queued: [first.id],
      skipped: [{ attendeeId: second.id, reason: "failed" }],
    });

    const res = await bulkRevoke(EVENT, { attendeeIds: [first.id, second.id], notify: true });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revoked: 2, skipped: 0, errored: 0, notified: 1, notice_failed: 1 });
    const entries = querySystemLogs({ source: "admin", search: "revoked_pass_notice_failed" });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ fields: { eventId: EVENT, attendeeCount: 1, errorKind: "unexpected" } });
    expect(JSON.stringify(querySystemLogs({ source: "admin" }))).not.toContain(second.email);
  });

  it("asks for no mail, and fails nothing, when no pass was revoked", async () => {
    const already = await createAttendee(EVENT_NO_MAIL, "revoked");

    const res = await bulkRevoke(EVENT_NO_MAIL, { attendeeIds: [already.id], notify: true });

    // Nothing was revoked, so there is nothing to tell and nothing that could fail.
    expect(await res.json()).toEqual({ revoked: 0, skipped: 1, errored: 0, notified: 0, notice_failed: 0 });
    expect(querySystemLogs({ source: "admin", search: "revoked_pass_notice_failed" })).toEqual([]);
  });

  it("refuses a notify that is not a boolean", async () => {
    const attendee = await createAttendee(EVENT);
    const res = await bulkRevoke(EVENT, { attendeeIds: [attendee.id], notify: "yes" });
    expect(res.status).toBe(400);
    expect((await prisma.attendee.findUniqueOrThrow({ where: { id: attendee.id } })).status).toBe("registered");
  });
});

describe("a row of the notice in the delivery log", () => {
  it("cannot be sent again once the organizer has their own text for it: a system mail is never sent by hand", async () => {
    const attendee = await createAttendee(EVENT, "revoked");
    await setMailTemplate(
      { scopeType: "event", scopeId: EVENT, name: "ticket-revoked" },
      { subject: "Gone: {{event_name}}", body: "<mjml><mj-body><mj-section><mj-column><mj-text>Gone {{event_name}}</mj-text></mj-column></mj-section></mj-body></mjml>" },
      prisma,
    );
    try {
      const row = await prisma.mailTemplate.findFirstOrThrow({ where: { scope_type: "event", scope_id: EVENT, name: "ticket-revoked" } });

      const res = await app.request(`/api/admin/events/${EVENT}/attendees/${attendee.id}/resend`, {
        method: "POST",
        headers: { Cookie: adminCookie, ...sameOrigin, ...JSON_HEADERS },
        body: JSON.stringify({ templateId: row.id }),
      });

      expect(res.status).toBe(422);
      expect(await res.json()).toEqual({ error: "system_template_not_sendable" });
      expect(await deliveriesOf([attendee.id])).toEqual([]);
    } finally {
      await prisma.mailTemplate.deleteMany({ where: { scope_type: "event", scope_id: EVENT, name: "ticket-revoked" } });
    }
  });

  it("still answers 404 for a template that is not this event's", async () => {
    const attendee = await createAttendee(EVENT);
    const res = await app.request(`/api/admin/events/${EVENT}/attendees/${attendee.id}/resend`, {
      method: "POST",
      headers: { Cookie: adminCookie, ...sameOrigin, ...JSON_HEADERS },
      body: JSON.stringify({ templateId: "no-such-template" }),
    });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "template_not_found" });
  });
});
