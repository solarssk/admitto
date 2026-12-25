import type { PrismaClient } from "@admitto/db";
import {
  MailDestinationError,
  type MailerAdapter,
  type MailMessage,
  type SendResult,
} from "@admitto/mailer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SMTP_CAPABILITIES } from "../../mailer/src/capabilities.js";
import { SNAPSHOT_UNUSABLE_ERROR } from "../src/snapshot-unusable.js";
import { deliverPendingBatch } from "../src/send.js";

afterEach(() => {
  vi.restoreAllMocks();
});

function pendingFixture(deliveryId: string) {
  return {
    deliveryId,
    queuedAt: new Date(0),
    attendeeId: "att-1",
    to: "guest@example.com",
    frozenSubject: "Your ticket",
    frozenHtml: "<p>{{ticket_url}}</p>",
    links: {
      ticket_url: "https://tickets.example.com/t/abc",
      qr_image_url: "https://tickets.example.com/q/abc.png",
      qr_payload: "abc",
      apple_wallet_url: "",
      google_wallet_url: "",
    },
    idempotencyKey: "att-1:initial",
  };
}

type DeliveryRow = { status: string; recipient_email: string | null; queued_at?: Date; rendered_html?: string | null };

const LIVE_ROW: DeliveryRow = { status: "queued", recipient_email: "guest@example.com" };

/**
 * A prisma stand-in. The last check before sending reads the deliveries through a transaction,
 * after locking their attendees: `rows` is what that read finds (a missing key is a live row, an
 * undefined value is a row that no longer exists), `erasedAttendees` the attendees that are erased.
 * No delivery is addressed to anyone but its own attendee, so the read for override addresses
 * (the only raw query that names the deliveries) finds nothing.
 */
function fakePrisma(
  updateMany: ReturnType<typeof vi.fn>,
  rows: Record<string, DeliveryRow | undefined> = {},
  erasedAttendees: string[] = [],
): PrismaClient {
  const tx = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) =>
      strings.join("").includes('"EmailDelivery"')
        ? []
        : [
            { id: "att-1", erased_at: erasedAttendees.includes("att-1") ? new Date() : null },
            { id: "att-2", erased_at: erasedAttendees.includes("att-2") ? new Date() : null },
          ],
    ),
    emailDelivery: {
      findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.flatMap((id) => {
          const row = id in rows ? rows[id] : LIVE_ROW;
          return row ? [{ id, rendered_subject: "Synthetic", rendered_html: "<p>Synthetic</p>", queued_at: new Date(0), attempts: 1, ...row }] : [];
        }),
      ),
    },
  };
  return {
    $transaction: async (callback: (client: typeof tx) => unknown) => callback(tx),
    emailDelivery: { updateMany },
  } as unknown as PrismaClient;
}

describe("deliverPendingBatch", () => {
  it("hands the QR code to a transport that can carry it as a picture inside the message, and the link to one that cannot", async () => {
    const update = vi.fn(async () => ({}));
    const prisma = fakePrisma(update);
    const seen: MailMessage[] = [];
    const adapterWith = (capabilities: MailerAdapter["capabilities"]): MailerAdapter => ({
      provider: "smtp",
      capabilities,
      send: vi.fn(async (message: MailMessage): Promise<SendResult> => {
        seen.push(message);
        return { status: "accepted", provider: "smtp" };
      }),
      close: vi.fn(async () => undefined),
    });
    const pending = { ...pendingFixture("del-qr"), frozenHtml: '<img src="{{qr_image_url}}" alt="QR">' };

    await deliverPendingBatch(adapterWith(SMTP_CAPABILITIES), [pending], prisma);
    expect(seen[0]!.html).toBe('<img src="cid:ticket-qr" alt="QR">');
    expect(seen[0]!.inlineImages).toHaveLength(1);
    expect(seen[0]!.inlineImages![0]).toMatchObject({ contentId: "ticket-qr", contentType: "image/png" });

    await deliverPendingBatch(adapterWith({ ...SMTP_CAPABILITIES, supportsInlineImages: false }), [pending], prisma);
    expect(seen[1]!.html).toBe('<img src="https://tickets.example.com/q/abc.png" alt="QR">');
    expect(seen[1]!.inlineImages).toBeUndefined();
  });

  it("returns 0 after marking rows failed when the adapter send throws a soft error", async () => {
    const update = vi.fn(async () => ({}));
    const prisma = fakePrisma(update);
    const adapter: MailerAdapter = {
      provider: "smtp",
      capabilities: SMTP_CAPABILITIES,
      send: vi.fn(async (_message: MailMessage): Promise<SendResult> => {
        throw new Error("transport down");
      }),
      close: vi.fn(async () => undefined),
    };

    const sent = await deliverPendingBatch(adapter, [{ ...pendingFixture("del-soft"), incrementAttempts: true }], prisma);

    expect(sent).toBe(0);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "del-soft", queued_at: new Date(0), attempts: 1, recipient_email: { not: null }, rendered_subject: { not: null }, rendered_html: { not: null }, status: { not: "cancelled" } },
        data: expect.objectContaining({ status: "failed", attempts: { increment: 1 } }),
      }),
    );
  });

  it("rethrows MailDestinationError after marking rows failed so API mappers can return 422", async () => {
    const update = vi.fn(async () => ({}));
    const prisma = fakePrisma(update);
    const destErr = new MailDestinationError(
      "mail_destination_blocked",
      "hostname must not resolve to a private or link-local address",
    );
    const adapter: MailerAdapter = {
      provider: "smtp",
      capabilities: SMTP_CAPABILITIES,
      send: vi.fn(async () => {
        throw destErr;
      }),
      close: vi.fn(async () => undefined),
    };

    await expect(
      deliverPendingBatch(adapter, [{ ...pendingFixture("del-dest"), incrementAttempts: true }], prisma),
    ).rejects.toBe(destErr);

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "del-dest", queued_at: new Date(0), attempts: 1, recipient_email: { not: null }, rendered_subject: { not: null }, rendered_html: { not: null }, status: { not: "cancelled" } },
        data: expect.objectContaining({ status: "failed" }),
      }),
    );
  });

  it("rethrows duck-typed destination failures when class identity does not match", async () => {
    const update = vi.fn(async () => ({}));
    const prisma = fakePrisma(update);
    const destErr = Object.assign(new Error("hostname could not be resolved"), {
      name: "MailDestinationError",
      code: "mail_destination_unresolved",
    });
    const adapter: MailerAdapter = {
      provider: "smtp",
      capabilities: SMTP_CAPABILITIES,
      send: vi.fn(async () => {
        throw destErr;
      }),
      close: vi.fn(async () => undefined),
    };

    await expect(
      deliverPendingBatch(adapter, [pendingFixture("del-dest-duck")], prisma),
    ).rejects.toBe(destErr);

    expect(update).toHaveBeenCalled();
  });

  it("does not rethrow when name matches but code is not a mail_destination_* string", async () => {
    const update = vi.fn(async () => ({}));
    const prisma = fakePrisma(update);
    const weird = Object.assign(new Error("nope"), {
      name: "MailDestinationError",
      code: 535,
    });
    const adapter: MailerAdapter = {
      provider: "smtp",
      capabilities: SMTP_CAPABILITIES,
      send: vi.fn(async () => {
        throw weird;
      }),
      close: vi.fn(async () => undefined),
    };

    await expect(
      deliverPendingBatch(adapter, [pendingFixture("del-weird")], prisma),
    ).resolves.toBe(0);
    expect(update).toHaveBeenCalled();
  });

  describe("the last check before sending", () => {
    const acceptingAdapter = () => {
      const send = vi.fn(async (message: MailMessage): Promise<SendResult> => ({
        status: "accepted",
        provider: "smtp",
        providerMessageId: `msg-${message.idempotencyKey}`,
        idempotencyKey: message.idempotencyKey,
      }));
      const adapter: MailerAdapter = { provider: "smtp", capabilities: SMTP_CAPABILITIES, send, close: vi.fn(async () => undefined) };
      return { adapter, send };
    };

    it("hands the mailer only the deliveries that are still sendable", async () => {
      const update = vi.fn(async () => ({}));
      const prisma = fakePrisma(update, {
        "del-cancelled": { status: "cancelled", recipient_email: "guest@example.com" },
        "del-emptied": { status: "queued", recipient_email: null },
        "del-gone": undefined,
        "del-new-revision": { ...LIVE_ROW, queued_at: new Date(1) },
        "del-no-snapshot": { ...LIVE_ROW, rendered_html: null },
      });
      const { adapter, send } = acceptingAdapter();
      const pending = [
        pendingFixture("del-cancelled"),
        pendingFixture("del-emptied"),
        pendingFixture("del-gone"),
        pendingFixture("del-new-revision"),
        pendingFixture("del-no-snapshot"),
        { ...pendingFixture("del-live"), idempotencyKey: "att-1:live", incrementAttempts: true },
      ];

      const sent = await deliverPendingBatch(adapter, pending, prisma);

      expect(sent).toBe(1);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: "att-1:live" }));
      expect(update).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "del-live", queued_at: new Date(0), attempts: 1, recipient_email: { not: null }, rendered_subject: { not: null }, rendered_html: { not: null } } }));
      expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ attempts: { increment: 1 } }) }));
    });

    it("sends nothing, and writes nothing, when none of them is", async () => {
      const update = vi.fn(async () => ({}));
      const prisma = fakePrisma(update, { "del-a": { status: "cancelled", recipient_email: null } });
      const { adapter, send } = acceptingAdapter();

      expect(await deliverPendingBatch(adapter, [pendingFixture("del-a")], prisma)).toBe(0);

      expect(send).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    });

    it("leaves out the deliveries of an erased attendee even when the row still looks sendable", async () => {
      const update = vi.fn(async () => ({}));
      const prisma = fakePrisma(update, {}, ["att-1"]);
      const { adapter, send } = acceptingAdapter();
      const live = { ...pendingFixture("del-b"), attendeeId: "att-2", idempotencyKey: "att-2:initial" };

      expect(await deliverPendingBatch(adapter, [pendingFixture("del-a"), live], prisma)).toBe(1);

      expect(send).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: "att-2:initial" }));
    });
  });

  it("fails a snapshot the renderer refuses on its own, for good, and still sends the rest", async () => {
    const update = vi.fn(async () => ({}));
    const prisma = fakePrisma(update);
    const send = vi.fn(async (message: MailMessage): Promise<SendResult> => ({
      status: "accepted",
      provider: "smtp",
      providerMessageId: message.idempotencyKey,
    }));
    const adapter: MailerAdapter = {
      provider: "smtp",
      capabilities: SMTP_CAPABILITIES,
      send,
      close: vi.fn(async () => undefined),
    };
    const poisoned = { ...pendingFixture("del-poison"), frozenHtml: "<a href={{ticket_url}}>Open</a>" };

    const sent = await deliverPendingBatch(adapter, [poisoned, pendingFixture("del-ok")], prisma);

    expect(sent).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: "del-poison" }),
        data: expect.objectContaining({ status: "failed", retryable: false, error: SNAPSHOT_UNUSABLE_ERROR }),
      }),
    );
  });

  it("sends nothing when every snapshot is refused", async () => {
    const update = vi.fn(async () => ({}));
    const adapter: MailerAdapter = {
      provider: "smtp",
      capabilities: SMTP_CAPABILITIES,
      send: vi.fn(),
      close: vi.fn(async () => undefined),
    };
    const poisoned = { ...pendingFixture("del-poison-only"), frozenHtml: "<a href={{ticket_url}}>Open</a>" };

    await expect(deliverPendingBatch(adapter, [poisoned], fakePrisma(update))).resolves.toBe(0);
    expect(adapter.send).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledTimes(1);
  });
});
