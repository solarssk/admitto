import type { PrismaClient } from "@admitto/db";
import { createMailer, sendBatch } from "@admitto/mailer";
import { MailConfigError, resolveMailConfig } from "@admitto/mailer-config";
import { resolveBaseUrl } from "./baseUrl.js";
import { resolveAttendeeMailLinks } from "./links.js";
import { mapSendResultToDelivery } from "./mapSendResult.js";
import { readDeliveriesBeforeSend } from "./sendable.js";
import { materializeForTransport, type TransportMessage } from "./inline-qr.js";
import { snapshotUnusableUpdate, tryMaterializeStoredMessage } from "./snapshot-unusable.js";
import { sanitizeDeliveryError } from "./sanitizeError.js";
import { withDeliveryOwnership } from "./ownership.js";
import type { MailDeliveryDeps } from "./send.js";

export interface RetryDeliveryOptions {
  /** Resolved public instance URL (env BASE_URL or DB instance_url). */
  baseUrl?: string;
}

/**
 * Retry a failed transient delivery — re-sends the frozen snapshot with fresh ticket links.
 *
 * Callers must pass `baseUrl` from `resolveInstanceBaseUrl(db, env)` in `@admitto/auth` when
 * only DB `instance_url` is configured (see `admitto mail retry-failed` in apps/cli).
 */
export async function retryDelivery(
  deliveryId: string,
  prisma: PrismaClient,
  env: NodeJS.ProcessEnv = process.env,
  deps: MailDeliveryDeps = {},
  options: RetryDeliveryOptions = {},
): Promise<{ ok: boolean; reason?: string }> {
  return await withDeliveryOwnership(deliveryId, (owned) => retryOwnedDelivery(deliveryId, prisma, env, deps, options, owned))
    ?? { ok: false, reason: "in_flight" };
}

async function retryOwnedDelivery(
  deliveryId: string, prisma: PrismaClient, env: NodeJS.ProcessEnv,
  deps: MailDeliveryDeps, options: RetryDeliveryOptions, assertOwned: () => Promise<void>,
): Promise<{ ok: boolean; reason?: string }> {
  const delivery = await prisma.emailDelivery.findUniqueOrThrow({ where: { id: deliveryId } });

  if (delivery.status !== "failed" || !delivery.retryable) {
    return { ok: false, reason: "not_retryable" };
  }
  if (!delivery.recipient_email || !delivery.rendered_subject || !delivery.rendered_html) {
    return { ok: false, reason: "missing_snapshot" };
  }

  const baseUrl = options.baseUrl ?? resolveBaseUrl(env);
  let links;
  try {
    links = await resolveAttendeeMailLinks(delivery.attendee_id, prisma, baseUrl);
  } catch {
    return { ok: false, reason: "links_unavailable" };
  }

  const materialized = tryMaterializeStoredMessage(
    { subject: delivery.rendered_subject, html: delivery.rendered_html },
    links,
  );
  if (!materialized) {
    await assertOwned();
    await prisma.emailDelivery.updateMany({
      where: { id: deliveryId, queued_at: delivery.queued_at, attempts: delivery.attempts, recipient_email: { not: null }, rendered_subject: { not: null }, rendered_html: { not: null } },
      data: { ...snapshotUnusableUpdate(), attempts: { increment: 1 } },
    });
    return { ok: false, reason: "snapshot_unusable" };
  }

  let mailer;
  try {
    const mailConfig = await resolveMailConfig(delivery.event_id, prisma, env);
    mailer = await createMailer(mailConfig, { exportSink: deps.exportSink });
  } catch (err) {
    if (err instanceof MailConfigError) {
      // Stored secret still can't be decrypted — same failure for every attempt until an
      // admin re-enters it in Mail settings. Record it so the delivery detail view reflects
      // why this retry did nothing, instead of leaving the prior attempt's stale error.
      await assertOwned();
      await prisma.emailDelivery.updateMany({
        where: { id: deliveryId, queued_at: delivery.queued_at, attempts: delivery.attempts, recipient_email: { not: null }, rendered_subject: { not: null }, rendered_html: { not: null } },
        data: {
          error: sanitizeDeliveryError(err.message),
          attempted_at: new Date(),
          attempts: { increment: 1 },
        },
      });
      return { ok: false, reason: err.code };
    }
    throw err;
  }

  // The transport is known now: the QR code goes inside the message where the transport can carry it.
  const forTransport: TransportMessage =
    (await materializeForTransport({ subject: delivery.rendered_subject, html: delivery.rendered_html }, links, mailer.capabilities)) ?? materialized;
  const message = {
    to: delivery.recipient_email,
    subject: forTransport.subject,
    html: forTransport.html,
    ...(forTransport.inlineImages ? { inlineImages: forTransport.inlineImages } : {}),
    idempotencyKey: `${delivery.attendee_id}:${delivery.purpose}:retry:${delivery.id}`,
  };

  let result;
  try {
    // Re-read right before sending: links, config and the mailer took time, and an erasure (which
    // cancels and empties the row) or a cancelled batch since the first read must stop the send.
    // Read under the attendee's row lock, so an erasure that is still open is waited for.
    const fresh = (
      await readDeliveriesBeforeSend(prisma, [{ deliveryId, attendeeId: delivery.attendee_id }])
    ).get(deliveryId);
    if (fresh?.status !== "failed" || !fresh.recipient_email || !fresh.snapshotReady || fresh.queued_at.getTime() !== delivery.queued_at.getTime() || fresh.attempts !== delivery.attempts) {
      return { ok: false, reason: "not_retryable" };
    }

    await assertOwned();
    const summary = await sendBatch(mailer, [message]);
    await assertOwned();
    result = summary.results[0];
    if (!result) {
      await prisma.emailDelivery.updateMany({
        where: { id: deliveryId, queued_at: delivery.queued_at, attempts: delivery.attempts, recipient_email: { not: null }, rendered_subject: { not: null }, rendered_html: { not: null } },
        data: { attempts: { increment: 1 } },
      });
      return { ok: false, reason: "no_result" };
    }

    const update = mapSendResultToDelivery(result);
    // Written only while the row still has its recipient: an erasure that landed while the mail
    // was in flight keeps the row emptied and cancelled.
    await prisma.emailDelivery.updateMany({
      where: { id: deliveryId, queued_at: delivery.queued_at, attempts: delivery.attempts, recipient_email: { not: null }, rendered_subject: { not: null }, rendered_html: { not: null } },
      data: {
        ...update,
        provider: result.provider,
        attempts: { increment: 1 },
      },
    });

    return { ok: result.status === "accepted" || result.status === "sent" };
  } finally {
    await mailer.close();
  }
}
