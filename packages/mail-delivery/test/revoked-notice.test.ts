/**
 * The notice that a pass was revoked: queued as an ordinary delivery for an attendee whose pass is revoked now, never for an erased one
 * or one whose pass is not revoked, with no name and no ticket link in it, and sent by the usual drain even to a guest who was never
 * issued a ticket.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@admitto/db";
import { createTestPrismaClient } from "@admitto/db/testing";
import { setMailTemplate } from "@admitto/mail-templates";
import { eraseAttendees, generateToken } from "@admitto/tickets";
import {
  drainPendingDeliveries,
  queueRevokedPassNotices,
  renderRevokedPassNotice,
  retryDelivery,
} from "../src/index.js";
import { loadEventMailFacts } from "../src/registration-mail-render.js";
import { mjmlBody } from "./mjmlBody.js";
import { resetDb } from "./resetDb.js";
import { seedOrgAndEvent } from "./seedOrgAndEvent.js";

const prisma = createTestPrismaClient();
const ORG_ID = "org-revoked-notice";
const EVENT_ID = "evt-revoked-notice";
const OTHER_EVENT_ID = "evt-revoked-notice-other";
const NO_MAIL_ORG_ID = "org-revoked-notice-nomail";
const NO_MAIL_EVENT_ID = "evt-revoked-notice-nomail";
const ENV = { NODE_ENV: "test", BASE_URL: "https://tickets.example.com" };
let seq = 0;

beforeAll(async () => {
  await resetDb();
  await seedOrgAndEvent(prisma, {
    orgId: ORG_ID,
    orgName: "Revoked Notice Org",
    orgSlug: "revoked-notice-org",
    eventId: EVENT_ID,
    eventTitle: "Notice Event",
    eventSlug: "notice-event",
  });
  await prisma.event.create({
    data: {
      id: OTHER_EVENT_ID,
      organization_id: ORG_ID,
      title: "Other Event",
      slug: "other-event",
      date: new Date("2026-09-02"),
    },
  });
  await prisma.eventContact.create({ data: { event_id: EVENT_ID, name: "Event Office", email: "office@example.com" } });
  // An event whose organization has no mail settings at all: nothing can be queued for it.
  await prisma.organization.create({ data: { id: NO_MAIL_ORG_ID, name: "No Mail Org", slug: "no-mail-org" } });
  await prisma.event.create({
    data: {
      id: NO_MAIL_EVENT_ID,
      organization_id: NO_MAIL_ORG_ID,
      title: "No Mail Event",
      slug: "no-mail-event",
      date: new Date("2026-09-03"),
    },
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

/** An attendee who was never issued a ticket (no token): the pass was revoked before any ticket mail went out. */
async function createAttendee(overrides: { status?: string; email?: string; eventId?: string } = {}) {
  const n = ++seq;
  return prisma.attendee.create({
    data: {
      id: `revoked-notice-att-${n}`,
      event_id: overrides.eventId ?? EVENT_ID,
      email: overrides.email ?? `guest${n}@example.com`,
      name: `Ada${n} Lovelace${n}`,
      first_name: `Ada${n}`,
      last_name: `Lovelace${n}`,
      status: overrides.status ?? "revoked",
      public_ref: generateToken(),
    },
  });
}

/** True when the promise is still unsettled after a short wait. */
async function staysPending(promise: Promise<unknown>, ms = 300): Promise<boolean> {
  let settled = false;
  promise.then(
    () => (settled = true),
    () => (settled = true),
  );
  await new Promise((resolve) => setTimeout(resolve, ms));
  return !settled;
}

const queue = (attendeeIds: string[], eventId = EVENT_ID) =>
  queueRevokedPassNotices(
    eventId,
    { attendeeIds, timezone: "Europe/Warsaw", actorUserId: "user-staff", sessionId: "session-staff" },
    prisma,
    ENV,
  );

describe("queueRevokedPassNotices", () => {
  it("queues one delivery for a revoked pass: a resend of the system template, the built-in default, labelled, with the actor", async () => {
    const attendee = await createAttendee({ email: "Revoked.One@Example.com" });

    const result = await queue([attendee.id]);

    expect(result).toEqual({ queued: [attendee.id], skipped: [] });
    const [delivery, ...rest] = await prisma.emailDelivery.findMany({ where: { attendee_id: attendee.id } });
    expect(rest).toEqual([]);
    expect(delivery).toMatchObject({
      organization_id: ORG_ID,
      event_id: EVENT_ID,
      purpose: "resend",
      status: "queued",
      provider: "export_only",
      recipient_email: "revoked.one@example.com",
      template_id: null,
      template_id_snapshot: null,
      // The built-in default has no row to take a label from, and a delivery with a label and no row is not offered a "Resend".
      template_label_snapshot: "Ticket: revoked",
      had_wallet_cta: false,
      client_timezone: "Europe/Warsaw",
      actor_user_id: "user-staff",
      session_id: "session-staff",
      rendered_subject: "Your ticket for Notice Event was cancelled",
    });
    expect(delivery!.rendered_html).toContain("The organizers cancelled your ticket for Notice Event.");
    expect(delivery!.rendered_html).toContain("office@example.com");
  });

  it("names no one and links nothing: the stored message holds no name, no placeholder and no ticket link", async () => {
    const attendee = await createAttendee();
    await queue([attendee.id]);

    const delivery = await prisma.emailDelivery.findFirstOrThrow({ where: { attendee_id: attendee.id } });
    const text = `${delivery.rendered_subject}\n${delivery.rendered_html}`;
    expect(text).not.toContain(attendee.first_name!);
    expect(text).not.toContain(attendee.last_name!);
    expect(text).not.toContain(attendee.email);
    expect(text).not.toMatch(/\{\{|\/t\/|\/q\/|ticket_url|qr_image_url|wallet/i);
  });

  it("queues nothing for a pass that is not revoked, and nothing for an erased attendee, and says why", async () => {
    const active = await createAttendee({ status: "registered" });
    const cancelled = await createAttendee({ status: "cancelled" });
    const erased = await createAttendee();
    await prisma.$transaction((tx) => eraseAttendees(tx, { eventId: EVENT_ID, attendeeIds: [erased.id] }));
    const revoked = await createAttendee();

    const result = await queue([active.id, cancelled.id, erased.id, revoked.id]);

    expect(result.queued).toEqual([revoked.id]);
    expect([...result.skipped].sort((a, b) => a.attendeeId.localeCompare(b.attendeeId))).toEqual(
      [
        { attendeeId: active.id, reason: "not_revoked" },
        { attendeeId: cancelled.id, reason: "not_revoked" },
        { attendeeId: erased.id, reason: "erased" },
      ].sort((a, b) => a.attendeeId.localeCompare(b.attendeeId)),
    );
    const rows = await prisma.emailDelivery.findMany({
      where: { attendee_id: { in: [active.id, cancelled.id, erased.id] } },
    });
    expect(rows).toEqual([]);
  });

  it("queues nothing for an attendee who is erased after their pass was read, and says so", async () => {
    const attendee = await createAttendee();
    let erase: (() => Promise<void>) | null = async () => {
      await prisma.$transaction((tx) => eraseAttendees(tx, { eventId: EVENT_ID, attendeeIds: [attendee.id] }));
    };
    // The erasure commits right after the notice has read the attendee, as a request that raced it would.
    const racing = prisma.$extends({
      query: {
        attendee: {
          async findMany({ args, query }) {
            const rows = await query(args);
            const run = erase;
            erase = null;
            if (run) await run();
            return rows;
          },
        },
      },
    }) as PrismaClient;

    const result = await queueRevokedPassNotices(EVENT_ID, { attendeeIds: [attendee.id] }, racing, ENV);

    expect(result).toEqual({ queued: [], skipped: [{ attendeeId: attendee.id, reason: "erased" }] });
    expect(await prisma.emailDelivery.count({ where: { attendee_id: attendee.id } })).toBe(0);
  });

  it("queues nothing for a pass that is restored after it was read: the status is read again under the attendee's lock", async () => {
    const attendee = await createAttendee();
    let restore: (() => Promise<unknown>) | null = () =>
      prisma.attendee.update({ where: { id: attendee.id }, data: { status: "registered" } });
    const racing = prisma.$extends({
      query: {
        attendee: {
          async findMany({ args, query }) {
            const rows = await query(args);
            const run = restore;
            restore = null;
            if (run) await run();
            return rows;
          },
        },
      },
    }) as PrismaClient;

    const result = await queueRevokedPassNotices(EVENT_ID, { attendeeIds: [attendee.id] }, racing, ENV);

    expect(result).toEqual({ queued: [], skipped: [{ attendeeId: attendee.id, reason: "not_revoked" }] });
    expect(await prisma.emailDelivery.count({ where: { attendee_id: attendee.id } })).toBe(0);
  });

  it("holds back a restore that comes in while the notice is being created: the notice is queued first, the restore after", async () => {
    const attendee = await createAttendee();
    let restore: Promise<unknown> | undefined;
    let restoreWaited: boolean | undefined;
    const racing = prisma.$extends({
      query: {
        emailDelivery: {
          async create({ args, query }) {
            // Inside the transaction, after the status was read under the attendee's lock: a restore has to wait for it.
            restore = Promise.resolve(prisma.attendee.update({ where: { id: attendee.id }, data: { status: "registered" } }));
            restoreWaited = await staysPending(restore);
            return query(args);
          },
        },
      },
    }) as PrismaClient;

    const result = await queueRevokedPassNotices(EVENT_ID, { attendeeIds: [attendee.id] }, racing, ENV);
    await restore;

    expect(restoreWaited).toBe(true);
    expect(result).toEqual({ queued: [attendee.id], skipped: [] });
    expect(await prisma.emailDelivery.count({ where: { attendee_id: attendee.id } })).toBe(1);
    expect((await prisma.attendee.findUniqueOrThrow({ where: { id: attendee.id } })).status).toBe("registered");
  });

  it("treats an attendee who is removed after their pass was read as gone, as an erased one", async () => {
    const attendee = await createAttendee();
    let remove: (() => Promise<unknown>) | null = () => prisma.attendee.delete({ where: { id: attendee.id } });
    const racing = prisma.$extends({
      query: {
        attendee: {
          async findMany({ args, query }) {
            const rows = await query(args);
            const run = remove;
            remove = null;
            if (run) await run();
            return rows;
          },
        },
      },
    }) as PrismaClient;

    const result = await queueRevokedPassNotices(EVENT_ID, { attendeeIds: [attendee.id] }, racing, ENV);

    expect(result).toEqual({ queued: [], skipped: [{ attendeeId: attendee.id, reason: "erased" }] });
  });

  it("keeps the notices it queued when the delivery of one attendee fails, and names the one that failed", async () => {
    const first = await createAttendee();
    const failing = await createAttendee();
    const last = await createAttendee();
    const flaky = prisma.$extends({
      query: {
        emailDelivery: {
          async create({ args, query }) {
            if ((args.data as { attendee_id?: string }).attendee_id === failing.id) throw new Error("the database said no");
            return query(args);
          },
        },
      },
    }) as PrismaClient;

    const result = await queueRevokedPassNotices(EVENT_ID, { attendeeIds: [first.id, failing.id, last.id] }, flaky, ENV);

    expect([...result.queued].sort()).toEqual([first.id, last.id].sort());
    expect(result.skipped).toEqual([{ attendeeId: failing.id, reason: "failed" }]);
    expect(await prisma.emailDelivery.count({ where: { attendee_id: { in: [first.id, last.id] } } })).toBe(2);
    expect(await prisma.emailDelivery.count({ where: { attendee_id: failing.id } })).toBe(0);
  });

  it("fails before it queues anything when the template cannot be rendered, instead of once for each attendee", async () => {
    // Saved straight into the table: the editor and setMailTemplate would have refused the placeholder.
    await prisma.mailTemplate.create({
      data: {
        scope_type: "event",
        scope_id: EVENT_ID,
        name: "ticket-revoked",
        label: "Broken",
        subject_template: "Gone: {{event_name}}",
        body_template: "x",
        compiled_html_template: "<p>{{no_such_placeholder}}</p>",
      },
    });
    try {
      const attendee = await createAttendee();

      await expect(queue([attendee.id])).rejects.toThrow();

      expect(await prisma.emailDelivery.count({ where: { attendee_id: attendee.id } })).toBe(0);
    } finally {
      await prisma.mailTemplate.deleteMany({ where: { scope_type: "event", scope_id: EVENT_ID, name: "ticket-revoked" } });
    }
  });

  it("leaves out an id that is not of this event, without reporting it", async () => {
    const elsewhere = await createAttendee({ eventId: OTHER_EVENT_ID });

    const result = await queue([elsewhere.id, "no-such-attendee"]);

    expect(result).toEqual({ queued: [], skipped: [] });
    expect(await prisma.emailDelivery.count({ where: { attendee_id: elsewhere.id } })).toBe(0);
  });

  it("asks for nothing and queues nothing for an empty selection", async () => {
    expect(await queue([])).toEqual({ queued: [], skipped: [] });
  });

  it("queues each attendee of a selection once, in one batch", async () => {
    const first = await createAttendee();
    const second = await createAttendee();

    const result = await queue([first.id, second.id]);

    expect([...result.queued].sort()).toEqual([first.id, second.id].sort());
    const rows = await prisma.emailDelivery.findMany({ where: { attendee_id: { in: [first.id, second.id] } } });
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.batch_id)).size).toBe(1);
    expect(rows[0]!.batch_id).not.toBeNull();
  });

  it("uses the organizer's own template when the event has one, with its row, id and label", async () => {
    await setMailTemplate(
      { scopeType: "event", scopeId: EVENT_ID, name: "ticket-revoked" },
      {
        subject: "Gone: {{event_name}}",
        body: mjmlBody("Custom text for {{event_name}} {{contact_line}}"),
        label: "Our cancelled notice",
      },
      prisma,
    );
    try {
      const attendee = await createAttendee();
      await queue([attendee.id]);

      const delivery = await prisma.emailDelivery.findFirstOrThrow({ where: { attendee_id: attendee.id } });
      expect(delivery.rendered_subject).toBe("Gone: Notice Event");
      expect(delivery.rendered_html).toContain("Custom text for Notice Event");
      expect(delivery.template_label_snapshot).toBe("Our cancelled notice");
      expect(delivery.template_id).not.toBeNull();
      expect(delivery.template_id_snapshot).toBe(delivery.template_id);
    } finally {
      await prisma.mailTemplate.deleteMany({ where: { scope_type: "event", scope_id: EVENT_ID, name: "ticket-revoked" } });
    }
  });

  it("fails before it queues anything when the event's mail is not set up", async () => {
    const attendee = await createAttendee({ eventId: NO_MAIL_EVENT_ID });

    await expect(queue([attendee.id], NO_MAIL_EVENT_ID)).rejects.toThrow();

    expect(await prisma.emailDelivery.count({ where: { attendee_id: attendee.id } })).toBe(0);
  });
});

describe("renderRevokedPassNotice", () => {
  it("renders the three names empty, whatever a stored template holds, and keeps the address", async () => {
    const facts = await loadEventMailFacts(prisma, EVENT_ID, "https://tickets.example.com", ENV);
    const rendered = renderRevokedPassNotice(
      facts,
      {
        subjectTemplate: "Hi {{first_name}} {{last_name}}, {{event_name}}",
        compiledHtmlTemplate: "<p>[{{first_name}}][{{last_name}}][{{full_name}}] {{email}} {{event_name}}</p>",
        source: "event",
      },
      "someone@example.com",
    );
    expect(rendered.subject).toBe("Hi  , Notice Event");
    expect(rendered.html).toContain("[][][] someone@example.com Notice Event");
  });
});

describe("the ticket drain", () => {
  it("sends the notice to a guest who was never issued a ticket, with no link and no picture", async () => {
    const attendee = await createAttendee({ email: "Never.Ticketed@Example.com" });
    expect(attendee.token_enc).toBeNull();
    await queue([attendee.id]);
    const exported: Array<{ message: { to: string; subject: string; html: string; inlineImages?: unknown[] } }> = [];

    const drain = await drainPendingDeliveries(
      prisma,
      ENV,
      { exportSink: (payload) => exported.push(payload as (typeof exported)[number]) },
      { eventId: EVENT_ID, baseUrl: "https://tickets.example.com" },
    );

    expect(drain.failed).toBe(0);
    const mine = exported.filter((entry) => entry.message.to === "never.ticketed@example.com");
    expect(mine).toHaveLength(1);
    expect(mine[0]!.message.subject).toBe("Your ticket for Notice Event was cancelled");
    expect(mine[0]!.message.inlineImages ?? []).toEqual([]);
    const delivery = await prisma.emailDelivery.findFirstOrThrow({ where: { attendee_id: attendee.id } });
    expect(["sent", "accepted"]).toContain(delivery.status);
  });

  it("still fails a stored ticket mail for a guest who has no ticket, as before: only a message with no link goes without one", async () => {
    const attendee = await createAttendee({ status: "registered" });
    const delivery = await prisma.emailDelivery.create({
      data: {
        organization_id: ORG_ID,
        event_id: EVENT_ID,
        attendee_id: attendee.id,
        purpose: "resend",
        provider: "export_only",
        status: "queued",
        attempts: 1,
        recipient_email: attendee.email,
        rendered_subject: "Your ticket",
        rendered_html: '<p><a href="{{ticket_url}}">Open</a></p>',
      },
    });
    const exported: unknown[] = [];

    const drain = await drainPendingDeliveries(
      prisma,
      ENV,
      { exportSink: (payload) => exported.push(payload) },
      { eventId: EVENT_ID, baseUrl: "https://tickets.example.com" },
    );

    expect(drain.failed).toBeGreaterThanOrEqual(1);
    expect(exported).toEqual([]);
    const row = await prisma.emailDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
    expect(row.status).toBe("failed");
  });

  it("does not send a notice whose attendee was erased after it was queued", async () => {
    const attendee = await createAttendee({ email: "erased.later@example.com" });
    await queue([attendee.id]);
    await prisma.$transaction((tx) => eraseAttendees(tx, { eventId: EVENT_ID, attendeeIds: [attendee.id] }));
    const exported: Array<{ message: { to: string } }> = [];

    await drainPendingDeliveries(
      prisma,
      ENV,
      { exportSink: (payload) => exported.push(payload as (typeof exported)[number]) },
      { eventId: EVENT_ID, baseUrl: "https://tickets.example.com" },
    );

    expect(exported.filter((entry) => entry.message.to === "erased.later@example.com")).toEqual([]);
    const delivery = await prisma.emailDelivery.findFirstOrThrow({ where: { attendee_id: attendee.id } });
    expect(delivery.status).toBe("cancelled");
    expect(delivery.recipient_email).toBeNull();
  });
});

describe("the manual retry", () => {
  const OPTIONS = { baseUrl: "https://tickets.example.com" };

  it("sends a failed notice to a guest who was never issued a ticket, as the worker does", async () => {
    const attendee = await createAttendee({ email: "Retry.Never.Ticketed@Example.com" });
    await queue([attendee.id]);
    const queued = await prisma.emailDelivery.findFirstOrThrow({ where: { attendee_id: attendee.id } });
    // As after a transient failure of the transport.
    await prisma.emailDelivery.update({
      where: { id: queued.id },
      data: { status: "failed", retryable: true, attempts: 1, error: "timeout", failed_at: new Date() },
    });
    const exported: Array<{ message: { to: string; subject: string } }> = [];

    const result = await retryDelivery(
      queued.id,
      prisma,
      ENV,
      { exportSink: (payload) => exported.push(payload as (typeof exported)[number]) },
      OPTIONS,
    );

    expect(result).toEqual({ ok: true });
    expect(exported).toHaveLength(1);
    expect(exported[0]!.message.to).toBe("retry.never.ticketed@example.com");
    expect(exported[0]!.message.subject).toBe("Your ticket for Notice Event was cancelled");
  });

  it("still refuses a stored ticket mail for a guest who has no ticket: only a message with no link goes without one", async () => {
    const attendee = await createAttendee({ status: "registered" });
    const delivery = await prisma.emailDelivery.create({
      data: {
        organization_id: ORG_ID,
        event_id: EVENT_ID,
        attendee_id: attendee.id,
        purpose: "resend",
        provider: "export_only",
        status: "failed",
        retryable: true,
        attempts: 1,
        recipient_email: attendee.email,
        rendered_subject: "Your ticket",
        rendered_html: '<p><a href="{{ticket_url}}">Open</a></p>',
      },
    });
    const exported: unknown[] = [];

    const result = await retryDelivery(delivery.id, prisma, ENV, { exportSink: (payload) => exported.push(payload) }, OPTIONS);

    expect(result).toEqual({ ok: false, reason: "links_unavailable" });
    expect(exported).toEqual([]);
  });
});
