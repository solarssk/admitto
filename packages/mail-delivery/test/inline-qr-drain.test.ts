import { MockAdapter } from "@admitto/mailer";
import { createTestPrismaClient } from "@admitto/db/testing";
import { generateToken } from "@admitto/tickets";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { drainPendingDeliveries, retryDelivery, sendTicketEmails } from "../src/index.js";
import { resetDb } from "./resetDb.js";
import { seedOrgAndEvent } from "./seedOrgAndEvent.js";

// The drain makes its mailer from the event's mail settings. Here the settings are the ones of a transport that can carry a picture inside a message,
// so the mailer is a recording one with the capabilities of SMTP, and everything else (the queue, the snapshot, the links, the drawing) is real.
const mailer = vi.hoisted(() => ({ current: null as null | InstanceType<typeof import("@admitto/mailer").MockAdapter> }));
vi.mock("@admitto/mailer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@admitto/mailer")>();
  return { ...actual, createMailer: vi.fn(async () => mailer.current) };
});

const prisma = createTestPrismaClient();
const ENV = { NODE_ENV: "test", BASE_URL: "https://tickets.example.com" };
const EVENT_ID = "evt-inline-qr";

beforeAll(async () => {
  await resetDb();
  await seedOrgAndEvent(prisma, { orgId: "org-inline-qr", orgName: "Inline QR Org", orgSlug: "inline-qr-org", eventId: EVENT_ID, eventTitle: "Inline QR", eventSlug: "inline-qr" });
  await prisma.attendee.create({ data: { id: "att-inline-qr", event_id: EVENT_ID, email: "inline@example.com", name: "Inline Guest", public_ref: generateToken() } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("the drain of a ticket mail, through a transport that can carry a picture", () => {
  it("sends the QR code inside the mail, and keeps the stored text with its placeholder", async () => {
    const { MockAdapter } = await import("@admitto/mailer");
    mailer.current = new MockAdapter({ provider: "smtp" });
    const queued = await sendTicketEmails(EVENT_ID, { attendeeIds: ["att-inline-qr"] }, prisma, ENV, { exportSink: () => undefined });
    expect(queued.queued).toBe(1);

    await drainPendingDeliveries(prisma, ENV, {}, { eventId: EVENT_ID, baseUrl: ENV.BASE_URL });

    expect(mailer.current.sent).toHaveLength(1);
    const message = mailer.current.sent[0]!;
    expect(message.html).toContain("cid:ticket-qr");
    expect(message.html).not.toMatch(/\/q\/[^"']+\.png/);
    expect(message.inlineImages).toHaveLength(1);
    expect(message.inlineImages![0]!.contentId).toBe("ticket-qr");
    // What is stored for the delivery log is the text with its placeholder: no token, no content id of a picture that is not in the log.
    const row = await prisma.emailDelivery.findFirstOrThrow({ where: { attendee_id: "att-inline-qr" } });
    expect(row.rendered_html).toContain("{{qr_image_url}}");
    expect(row.rendered_html).not.toContain("cid:ticket-qr");
    expect(row.status).toBe("accepted");
  });

  it("sends the QR code inside the mail of a retried delivery, too", async () => {
    const { MockAdapter } = await import("@admitto/mailer");
    // The mailer is made before anything is queued: the test does not lean on the one a test before it left behind.
    mailer.current = new MockAdapter({ provider: "smtp" });
    await prisma.attendee.create({ data: { id: "att-inline-retry", event_id: EVENT_ID, email: "inline-retry@example.com", name: "Inline Retry", public_ref: generateToken() } });
    await sendTicketEmails(EVENT_ID, { attendeeIds: ["att-inline-retry"] }, prisma, ENV, { exportSink: () => undefined });
    // The first attempt failed in a way that can be tried again.
    await prisma.emailDelivery.updateMany({
      where: { attendee_id: "att-inline-retry" },
      data: { status: "failed", retryable: true, attempts: 1, error_code: "smtp_connect", attempted_at: new Date(0) },
    });
    const failed = await prisma.emailDelivery.findFirstOrThrow({ where: { attendee_id: "att-inline-retry" } });

    const result = await retryDelivery(failed.id, prisma, ENV, { exportSink: () => undefined }, { baseUrl: ENV.BASE_URL });

    expect(result).toEqual({ ok: true });
    const message = mailer.current.sent[0]!;
    expect(message.html).toContain("cid:ticket-qr");
    expect(message.inlineImages).toHaveLength(1);
    expect(message.idempotencyKey).toContain(":retry:");
    const row = await prisma.emailDelivery.findUniqueOrThrow({ where: { id: failed.id } });
    expect(row.status).toBe("accepted");
    expect(row.rendered_html).toContain("{{qr_image_url}}");
  });
});
