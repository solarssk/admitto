import type { Prisma } from "@admitto/db";
import { CAPACITY_EXCLUDED_STATUSES, type RegistrationMailTemplateName, type RegistrationStatus } from "@admitto/db/status";

/**
 * A moment at which the registration system mails the guest, in the terms of the decision that causes it (D-D1,
 * D-D2). The table of which template each one queues is `registrationMailFor`, the only place that says so.
 */
export type RegistrationMailMoment =
  /** A new registration whose address has to be confirmed through a link first (link and password methods). */
  | { to: "awaiting_email" }
  /** `afterConfirmation`: the guest confirmed the address through our mail, which already took the place of "received". */
  | { to: "pending"; afterConfirmation: boolean }
  | { to: "waitlist" }
  /**
   * An attendee was created: automatically, or by an organiser. With the event's switch "Send the ticket with the acceptance" on
   * (`ticketNow`) the ticket is also the confirmation of the sign-up; with it off, a mail that says so goes now and the ticket
   * later, when staff send it.
   */
  | { to: "accepted"; ticketNow: boolean }
  /** An organiser turned the guest down; the mail goes only when they asked to inform the guest (D-B8). */
  | { to: "rejected"; notify: boolean }
  /**
   * Someone sent the form again for an address that has a request waiting, or a place already (D-B14): the owner of the address
   * is told so. It is no step of a registration, so only `requeueMailForMoment` ever queues it, and never for a new one.
   */
  | { to: "known" };

/**
 * Which mail a registration gets when it reaches a state (D-D2). Exactly one row per moment, or none:
 * - link or password with confirmation: the confirmation first, then, after the click, the ticket, the waiting
 *   list mail or nothing at all for an event with approval ("received" is replaced by the confirmation);
 * - single sign-on, or confirmation switched off: "received" for approval, the waiting list mail, the ticket;
 * - an organiser's decision: the ticket (or, when the event sends it later, the acceptance mail), or the rejection when they asked
 *   to inform the guest;
 * - the form sent again for an address that is registered already: the notice, once per registration, put back in the
 *   queue by each later send of the form (`requeueMailForMoment`).
 * The `ticket` row is no mail of its own: the worker turns it into the usual ticket send (an EmailDelivery).
 */
export function registrationMailFor(moment: RegistrationMailMoment): RegistrationMailTemplateName | null {
  switch (moment.to) {
    case "awaiting_email":
      return "registration-confirm";
    case "pending":
      return moment.afterConfirmation ? null : "registration-received";
    case "waitlist":
      return "registration-waitlist";
    case "accepted":
      return moment.ticketNow ? "ticket" : "registration-accepted";
    case "rejected":
      return moment.notify ? "registration-rejected" : null;
    case "known":
      return "registration-known";
  }
}

/** The status each mail is for (D-D2): the ones its registration may have when the mail goes out. The notice to a known address
 * fits a request that waits, a place on the waiting list, and an accepted guest whose place is still held (`registrationMailMisfit`). */
const STATUSES_FOR_MAIL: Record<RegistrationMailTemplateName, readonly RegistrationStatus[]> = {
  "registration-confirm": ["awaiting_email"],
  "registration-received": ["pending"],
  "registration-waitlist": ["waitlist"],
  "registration-rejected": ["rejected"],
  "registration-known": ["pending", "waitlist", "accepted"],
  "registration-accepted": ["accepted"],
  ticket: ["accepted"],
};
const STATUSES_BY_TEMPLATE: ReadonlyMap<string, readonly string[]> = new Map(Object.entries(STATUSES_FOR_MAIL));

/** Why a queued mail no longer fits its registration. */
export type RegistrationMailMisfit = "registration_changed" | "confirmation_expired";

/**
 * Whether a queued mail still fits its registration, or why not: a mail goes out only while the registration has the
 * status the mail is for, and a confirmation link only until it expires. The notice to a known address and the acceptance mail
 * also need the guest's place to be held: the attendee is there and is not revoked or cancelled, so a guest whose ticket was
 * taken back is told nothing about a place they no longer have. A change of state that queues no newer mail
 * (a rejection with no notice) leaves the old mail behind, and the worker cancels it at its last check
 * (`@admitto/mail-delivery`, registration-mail-check.ts). That check and the staff's retry (canRetryRegistrationMail)
 * both ask this, so a retry is never offered, or recorded, for a mail the worker would cancel.
 */
export function registrationMailMisfit(
  template: string,
  registration: { status: string; confirm_expires_at: Date | null; attendee?: { status: string } | null },
  nowMs: number,
): RegistrationMailMisfit | null {
  if (!STATUSES_BY_TEMPLATE.get(template)?.includes(registration.status)) return "registration_changed";
  const tellsOfAPlace = template === "registration-known" || template === "registration-accepted";
  if (tellsOfAPlace && registration.status === "accepted" && !holdsItsPlace(registration.attendee)) return "registration_changed";
  const expiry = registration.confirm_expires_at;
  if (template === "registration-confirm" && expiry !== null && expiry.getTime() <= nowMs) return "confirmation_expired";
  return null;
}

/** An attendee who is there and whose place is not taken back (the statuses that hold no seat are the capacity's). */
function holdsItsPlace(attendee: { status: string } | null | undefined): boolean {
  return attendee !== undefined && attendee !== null && !(CAPACITY_EXCLUDED_STATUSES as readonly string[]).includes(attendee.status);
}

export type RegistrationMailEntry = {
  registrationId: string;
  eventId: string;
  template: RegistrationMailTemplateName;
};

/**
 * Queues mail rows in the transaction that changes the registration, so that the state and its mail commit
 * together or not at all. `INSERT ... ON CONFLICT DO NOTHING` on (registration, template): a registration is mailed
 * a template at most once, and a row that exists already (queued, sent or failed) is left as it is. The caller
 * holds the registration queue (lockRegistrationQueue); nothing is sent from here.
 */
export async function enqueueRegistrationMails(
  tx: Prisma.TransactionClient,
  entries: readonly RegistrationMailEntry[],
): Promise<void> {
  if (entries.length === 0) return;
  await tx.registrationMail.createMany({
    data: entries.map((entry) => ({
      registration_id: entry.registrationId,
      event_id: entry.eventId,
      template_name: entry.template,
    })),
    skipDuplicates: true,
  });
}

export function enqueueRegistrationMail(tx: Prisma.TransactionClient, entry: RegistrationMailEntry): Promise<void> {
  return enqueueRegistrationMails(tx, [entry]);
}

/** Queues the mail that a moment has (registrationMailFor), if it has one, for each of these registrations of the event. */
export async function enqueueMailsForMoment(
  tx: Prisma.TransactionClient,
  eventId: string,
  registrationIds: readonly string[],
  moment: RegistrationMailMoment,
): Promise<void> {
  const template = registrationMailFor(moment);
  if (template === null) return;
  await enqueueRegistrationMails(
    tx,
    registrationIds.map((registrationId) => ({ registrationId, eventId, template })),
  );
}

/**
 * The columns that put a mail row back in the queue as a new revision: `queued_at` is the revision that a send in
 * progress checks before it writes its result (`writeMailResult` in `@admitto/mail-delivery`), so the result of an
 * earlier send cannot overwrite this, and the attempts count from zero. A member of staff sending a failed mail again
 * (`retryRegistrationMails`) and a guest sending the form again (`requeueMailForMoment`) reset a row this way, and only
 * this way. `provider_message_id` stays, as it names the earlier send.
 */
export function queuedAgain(now: Date): Prisma.RegistrationMailUpdateManyMutationInput {
  return {
    status: "queued",
    attempts: 0,
    retryable: null,
    queued_at: now,
    attempted_at: null,
    sent_at: null,
    error_code: null,
    error: null,
  };
}

/**
 * Mails a registration the mail of a moment once more (a guest sends the form again, D-C5), but only a mail that still
 * fits the registration as it is now (`registrationMailMisfit`, the rule the worker's last check and the staff's retry
 * ask too): a confirmation for a registration that waits for its address and whose link has not run out. A mail that
 * the worker would cancel is not queued. The row that exists is put back in the queue (`queuedAgain`) instead of a
 * second one being added, which the unique key forbids, so the mail is the same one and a link in it is the same link.
 * When there is no row yet (the first mail was withheld by a budget), one is queued. `allow` decides, with the row as
 * it is now (null when there is none), whether to mail at all: the caller's cooldown and budgets. The caller holds the
 * registration queue, so nothing changes the row between the decision and the write. Says whether the mail was queued.
 */
export async function requeueMailForMoment(
  tx: Prisma.TransactionClient,
  entry: {
    eventId: string;
    registration: { id: string; status: string; confirm_expires_at: Date | null; attendee?: { status: string } | null };
    moment: RegistrationMailMoment;
  },
  now: Date,
  allow: (last: { queued_at: Date } | null) => boolean | Promise<boolean>,
): Promise<boolean> {
  const template = registrationMailFor(entry.moment);
  if (template === null || registrationMailMisfit(template, entry.registration, now.getTime()) !== null) return false;
  const last = await tx.registrationMail.findUnique({
    where: { registration_id_template_name: { registration_id: entry.registration.id, template_name: template } },
    select: { id: true, queued_at: true },
  });
  if (!(await allow(last))) return false;
  if (last) {
    await tx.registrationMail.update({ where: { id: last.id }, data: queuedAgain(now) });
  } else {
    await enqueueRegistrationMail(tx, { registrationId: entry.registration.id, eventId: entry.eventId, template });
  }
  return true;
}
