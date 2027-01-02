import type { Prisma, PrismaClient } from "@admitto/db";
import {
  EMAIL_DELIVERY_SUCCESS_STATUSES,
  REGISTRATION_MODE,
  type RegistrationAccessMethod,
  type RegistrationMode,
  type RegistrationStatus,
} from "@admitto/db/status";
import { eventEndsAtUtc } from "@admitto/shared";
import { allowedCompanions, readRegistrationCompanions, type RegistrationCompanion } from "./attendee-companion.js";
import {
  EventLockBusyError,
  runEventCapacityTransaction,
  type EventCapacityTransactionPolicy,
} from "./event-capacity.js";
import { runPublicWrite, type PublicWriteOptions } from "./public-write-gate.js";
import { RegistrantInputError, registrantEmailSchema } from "./registrant-input.js";
import {
  createAttendeeFromRegistration,
  findAttendeeAddresses,
  loadAdmissionFields,
  writeAcceptanceLog,
  type RegistrationAttendeeSource,
} from "./registration-attendee.js";
import { lockRegistrationsForUpdate, tryLockRegistrationQueue } from "./registration-lock.js";
import { enqueueMailsForMoment, requeueMailForMoment, type RegistrationMailMoment } from "./registration-mail-queue.js";
import { countWaitlisted, decidePlacement, readFreeSeats, seatsNeeded, type PlacedStatus } from "./registration-seats.js";

/** How long the link that confirms an address is valid (D-C5): `confirm_expires_at` is `created_at` plus this. */
export const REGISTRATION_CONFIRM_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * The least time between two mails that a form sent again may cause for one registration: a guest who sends the form again for
 * an address that still waits for its link gets the link again, and one whose address is registered gets the notice (D-C5,
 * D-B14), only when the newest mail of the registration was queued longer ago than this. The row of the mail holds the time
 * (`queued_at`), so no column counts the re-sends. How many mails one address may get in a day is the address's budget
 * (`SubmissionMailLimits.addressAllowed`).
 */
export const CONFIRMATION_RESEND_COOLDOWN_MS = 10 * 60 * 1000;

/**
 * A guest's form, after the input boundary (registrant-input.ts): names, company and department as the schemas
 * return them, `custom_data` from buildRegistrantCustomData. The address is normalised again here, because the
 * database refuses any other spelling and an error from it would tell a caller apart from the rest.
 */
export type RegistrantSubmission = {
  email: string;
  first_name: string;
  last_name: string;
  company?: string | null;
  department?: string | null;
  custom_data?: Record<string, string>;
  /** When the guest accepted the event terms (D-F3), for an event that asks for them. */
  accepted_at?: Date | null;
  /** The extra consents given: consent key to the time it was given, as an ISO string (D-F3). */
  consents?: Record<string, string>;
  /**
   * The companions the guest brings (D-E5), after the input boundary: each name by registrantNameSchema and each set of
   * answers by buildRegistrantCustomData for `companion`. They are stored in `Registration.companions`, take their seats
   * with the guest (seatsNeeded) and become the attendee's companions when the guest is accepted. At most
   * `allowedCompanions(max_companions)` of them: the placement refuses more, whatever the caller checked.
   */
  companions?: RegistrationCompanion[];
  locale?: string | null;
  /** Where the request came from, for an event that keeps it (`keep_origin`); absent for one that does not. Personal data: erased with the row. */
  origin?: RegistrationOrigin;
};

/** What a request keeps of where it came from (`Registration.submitted_*`): each part is null when the guest's browser did not say or the data is not there. */
export type RegistrationOrigin = {
  /** The client IP address the rate limits use. */
  ip: string | null;
  /** The IANA time zone of the guest's browser. */
  time_zone: string | null;
  /** The ISO country code of the address, from the GeoIP data. */
  country: string | null;
  /** The first-level region name of the address, when the GeoIP data carries it. Never a city. */
  region: string | null;
};

const NO_ORIGIN: RegistrationOrigin = { ip: null, time_zone: null, country: null, region: null };

/**
 * Who a guest is when they signed in with the company's identity provider (D-C4): the provider and the provider's stable id of
 * the person (`sub`). The address is contact data, so the person is this pair, and a person registers once per event.
 */
export type SsoIdentity = { providerId: string; subject: string };

export type PlaceRegistrationInput = {
  eventId: string;
  /** How the guest got to the form (D-C1). Link and password mail an address a confirmation link first (unless the event switched that off); single sign-on does not: the provider vouches for the address. */
  method: RegistrationAccessMethod;
  registrant: RegistrantSubmission;
  /** The person, for `method: "sso"` and required for it; stored with the registration. Not read for another method. */
  sso?: SsoIdentity;
};

/**
 * What a submission came to, as far as the guest may be told, and the same whatever the address is (D-B14): a new
 * registration, an address that has a registration already (whatever its state, a rejected one included), and an
 * address that is an attendee already (whatever their status) all answer `received`, and the last two write nothing.
 * The one exception is single sign-on, where the provider vouches for the address and the guest is told what is
 * true: `already_registered` for an address that has a place already.
 * What does not depend on the address may differ:
 * - `closed`: registration is off for the event, or the event is archived or over (D-B10);
 * - `full`: no seat for the guest and the companions they bring, and no waiting list (D-B6): nothing is stored;
 * - `too_many_companions`: the submission brings more companions than the event takes now (none, or one): nothing is stored.
 *   The caller judged the body by the settings it read before the locks; this is the same judgement under them;
 * - `access_changed`: the way in is no longer the one the request was let in by (PlacementOptions.stillAdmitted): nothing is stored;
 * - `busy`: a lock was held for as long as a guest's request may wait: nothing is stored, answer `503 try_again`.
 */
export type PlaceRegistrationResult =
  | { outcome: "received" }
  | { outcome: "already_registered" }
  | { outcome: "closed" }
  | { outcome: "full" }
  | { outcome: "too_many_companions" }
  | { outcome: "access_changed" }
  | { outcome: "busy" };

/** Which of an address's budgets a mail is asked of: the `first` mail of a new registration, or a `repeat` to a known address
 * (the link again, or the notice). Apart, so that mail a stranger causes again cannot hold back a first link elsewhere. */
export type AddressMailKind = "first" | "repeat";

/** Mail rows an event may queue within the window, whatever its size: the base of {@link eventMailCap}. */
export const EVENT_MAIL_CAP_PER_SEAT = 3;

/**
 * The most registration mail rows (every template) an event may queue within a window: the larger of the configured
 * base and three per seat of the event, so a big event is not cut short by a base meant for a small one. An event
 * without a limit has the base.
 */
export function eventMailCap(base: number, capacity: number | null): number {
  return Math.max(base, EVENT_MAIL_CAP_PER_SEAT * (capacity ?? 0));
}

/**
 * What the caller decided about the mail a submission would queue (MN-05). Neither limit stops the registration:
 * it is stored all the same, and the answer to the guest does not change. Only the mail is withheld.
 */
export type SubmissionMailLimits = {
  /**
   * The check of the address's mail budget, a limiter that lives outside the database. It is asked inside the
   * transaction, once, and only for a mail that is about to be queued and that the event's budget allows: for a new
   * registration, or for a known address whose confirmation link or notice is due (after the cooldown), never for a
   * full event, for a request that finds a lock held, or for one whose registration is not stored in the end. So a guest
   * who is told to try again, or sends the same form twice in a row, does not use up the budget of their own address.
   * False withholds the mail. It holds the locks of the event while it runs: it must be quick, and it must not throw.
   * Default: always true.
   */
  addressAllowed?: (kind: AddressMailKind) => Promise<boolean>;
  /**
   * The event's budget of queued mail: no more rows than `eventMailCap(base, capacity)` in the last `windowMs`, for the
   * registrations created in the last `windowMs`, counted in the database under the registration queue, so that guests
   * submitting at once cannot get past it and a restart does not reset it. The mail that staff queue by deciding on an
   * older registration is not the guests' and does not use it up.
   */
  event?: { base: number; windowMs: number };
  /**
   * The event's budget of confirmation links sent again. A resend puts the row of the mail back in the queue and adds no
   * row, so the count above does not see it, and without a budget of its own an event could send each of its confirmations
   * as often as the cooldown and the address's budget allow. Asked inside the transaction, once, for a resend that is about
   * to be queued (after the cooldown and the event's budget above, and before the address's), with the cap of the event
   * (`eventMailCap`). False withholds the mail and counts as the event's budget spent. Like `addressAllowed` it holds the
   * locks while it runs: it must be quick, and it must not throw. Default: always true.
   */
  resendAllowed?: (cap: number) => Promise<boolean>;
  /**
   * Told when the mail of a registration that is stored is withheld, and by which budget. For an operator's signal and
   * nothing else: it runs inside the transaction, so it must not wait for anything, and it must not throw.
   */
  onWithheld?: (reason: "address" | "event") => void;
};

export type PlacementOptions = PublicWriteOptions & {
  /** The moment of the request; tests set it. `placeRegistration` reads the clock itself once it holds the locks. */
  now?: Date;
  /** Limits on the mail this submission queues. Default: none. */
  mail?: SubmissionMailLimits;
  /**
   * For a submission: whether what the caller checked to let the request in (the way in, its password or sign-in) still
   * holds. Asked under the locks before anything is read or written, so a change that was saved before the write counts.
   * It locks the rows it reads (the settings are saved without the placement locks). Default: always true.
   */
  stillAdmitted?: (tx: Prisma.TransactionClient) => Promise<boolean>;
};

/** A guest's request does not wait long for a transaction: the work of one is a few queries. */
const PUBLIC_TRANSACTION_POLICY: EventCapacityTransactionPolicy = {
  workTimeout: 10_000,
  lockAllowance: 1_000,
  grace: 1_000,
  waitTimeout: 2_000,
  maxWait: 2_000,
};

const noPrepare = (): Promise<void> => Promise.resolve();

const EVENT_SELECT = {
  archived_at: true,
  capacity: true,
  date: true,
  event_hours_start: true,
  event_hours_end: true,
  timezone: true,
  registration_settings: {
    select: { mode: true, waitlist_enabled: true, verify_email: true, max_companions: true, ticket_with_acceptance: true },
  },
} satisfies Prisma.EventSelect;

type OpenSettings = {
  mode: RegistrationMode;
  waitlist_enabled: boolean;
  verify_email: boolean;
  max_companions: number;
  /** Whether a guest who is accepted gets the ticket with the acceptance (the event's switch), or an acceptance mail and the ticket later. */
  ticket_with_acceptance: boolean;
};
type OpenEvent = { capacity: number | null; settings: OpenSettings };

function asMode(value: string | null | undefined): RegistrationMode | null {
  return REGISTRATION_MODE.find((mode) => mode === value) ?? null;
}

/**
 * The event and its settings when the form is open (D-B1, D-B10): registration is on, the event is not archived,
 * and it is not over. Null otherwise, whatever the reason, because a guest is told only that it is closed.
 */
async function readOpenEvent(tx: Prisma.TransactionClient, eventId: string, now: Date): Promise<OpenEvent | null> {
  const event = await tx.event.findUnique({ where: { id: eventId }, select: EVENT_SELECT });
  const mode = asMode(event?.registration_settings?.mode);
  if (!event?.registration_settings || mode === null || event.archived_at !== null) return null;
  const end = eventEndsAtUtc({
    date: event.date,
    eventHoursStart: event.event_hours_start,
    eventHoursEnd: event.event_hours_end,
    timezone: event.timezone,
  });
  if (now.getTime() >= end.getTime()) return null;
  const { waitlist_enabled, verify_email, max_companions, ticket_with_acceptance } = event.registration_settings;
  return { capacity: event.capacity, settings: { mode, waitlist_enabled, verify_email, max_companions, ticket_with_acceptance } };
}

/**
 * The event's switch `keep_origin`, read with a share lock on its settings row. The settings are saved without the placement locks, so
 * the lock is what keeps the switch from changing between this read and the insert: a save that comes meanwhile waits until this
 * transaction ends (the registration then counts as made while the switch was on), and one that came first has already committed and
 * is what is read here. The origin is stored only if the switch is on when the row is written. A row that is not there (the placement
 * has just read it, so this does not happen) counts as off: `some` says that without a branch of its own that no test can reach.
 */
async function lockKeepOrigin(tx: Prisma.TransactionClient, eventId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ keep_origin: boolean }[]>`
    SELECT "keep_origin" FROM "EventRegistrationSettings" WHERE "event_id" = ${eventId} FOR SHARE`;
  return rows.some((row) => row.keep_origin);
}

/** The registration queue of the event, without waiting for it (the place of step 5 in the order of locks). */
async function lockQueueWithoutWaiting(tx: Prisma.TransactionClient, eventId: string): Promise<void> {
  if (!(await tryLockRegistrationQueue(tx, eventId))) throw new EventLockBusyError();
}

/** The moment of a registration that lands on `pending` or on the waiting list, for the mail it gets (D-D2). */
const momentOf = (status: "pending" | "waitlist", afterConfirmation: boolean): RegistrationMailMoment =>
  status === "pending" ? { to: "pending", afterConfirmation } : { to: "waitlist" };

/** The seats and the waiting list as they are now, under the capacity lock and the registration queue. */
async function readSeatState(tx: Prisma.TransactionClient, eventId: string, capacity: number | null) {
  return { free: await readFreeSeats(tx, eventId, capacity), waitlisted: await countWaitlisted(tx, eventId) };
}

type SubmissionContext = {
  tx: Prisma.TransactionClient;
  eventId: string;
  now: Date;
  registrant: RegistrantSubmission;
  /** The companions that are stored and whose seats were counted: the registrant's, as readRegistrationCompanions reads them. */
  companions: readonly RegistrationCompanion[];
  verifiedByProvider: boolean;
  /** The event's switch "Send the ticket with the acceptance", read under the locks: what a guest who is accepted now is mailed. */
  ticketNow: boolean;
  /** Who signed in, for the company sign-in; null for the other ways in. */
  sso: SsoIdentity | null;
  /** Whether the event has budget left for one more mail (see SubmissionMailLimits). */
  eventBudgetLeft: boolean;
  /** The most mail the event may queue in the window (eventMailCap), or null when the caller set no budget for it. */
  mailCap: number | null;
  mail: SubmissionMailLimits | undefined;
};

/** Whether the budgets let one more mail be queued, for a new registration or (`resend`) for the link of one that exists,
 * which has the event's budget of resends as well. The address's budget is asked last, so that it is spent only by a mail
 * that is queued (a resend that the address's budget then withholds has used a share of the event's resends: the
 * conservative way round). */
async function mailBudgetAllows({ eventBudgetLeft, mailCap, mail }: SubmissionContext, resend = false): Promise<boolean> {
  if (!eventBudgetLeft || (resend && mailCap !== null && mail?.resendAllowed && !(await mail.resendAllowed(mailCap)))) {
    mail?.onWithheld?.("event");
    return false;
  }
  if (mail?.addressAllowed && !(await mail.addressAllowed(resend ? "repeat" : "first"))) {
    mail.onWithheld?.("address");
    return false;
  }
  return true;
}

/** Queues the mail of a moment for a new registration, unless a limit withholds it. */
async function queueMailFor(context: SubmissionContext, registrationId: string, moment: RegistrationMailMoment): Promise<void> {
  if (await mailBudgetAllows(context)) await enqueueMailsForMoment(context.tx, context.eventId, [registrationId], moment);
}

function registrationColumns({ eventId, now, registrant, companions, sso }: SubmissionContext) {
  const origin = registrant.origin ?? NO_ORIGIN;
  return {
    sso_provider_id: sso?.providerId ?? null,
    sso_subject: sso?.subject ?? null,
    event_id: eventId,
    email: registrant.email,
    first_name: registrant.first_name,
    last_name: registrant.last_name,
    name: [registrant.first_name, registrant.last_name].filter(Boolean).join(" "),
    company: registrant.company ?? null,
    department: registrant.department ?? null,
    ...(registrant.custom_data ? { custom_data: registrant.custom_data } : {}),
    companions: [...companions],
    accepted_at: registrant.accepted_at ?? null,
    consents: registrant.consents ?? {},
    locale: registrant.locale ?? null,
    submitted_ip: origin.ip,
    submitted_timezone: origin.time_zone,
    submitted_country: origin.country,
    submitted_region: origin.region,
    created_at: now,
  };
}

/** A new registration that goes to its final state at once (its address needs no confirmation). */
async function insertPlaced(context: SubmissionContext, status: PlacedStatus): Promise<void> {
  const { tx, eventId, now } = context;
  const columns = {
    ...registrationColumns(context),
    status,
    email_verified_at: context.verifiedByProvider ? now : null,
  };
  if (status !== "accepted") {
    const row = await tx.registration.create({ data: columns, select: { id: true } });
    await queueMailFor(context, row.id, momentOf(status, false));
    return;
  }
  const attendeeId = await createAttendeeFromRegistration(
    tx,
    eventId,
    { ...columns, custom_data: columns.custom_data ?? null },
    await loadAdmissionFields(tx, eventId),
  );
  // An attendee with this exact address appeared since the check: the address is taken, and nothing has been written.
  if (attendeeId === null) return;
  const row = await tx.registration.create({
    data: { ...columns, attendee_id: attendeeId, decided_at: now },
    select: { id: true },
  });
  await queueMailFor(context, row.id, { to: "accepted", ticketNow: context.ticketNow });
  await writeAcceptanceLog(tx, eventId, [{ registrationId: row.id, attendeeId }], {}, true);
}

/** A new registration that waits for its address to be confirmed: no seat, no ticket, a link valid for 24 hours. */
async function insertAwaitingEmail(context: SubmissionContext): Promise<void> {
  const { tx, now } = context;
  const row = await tx.registration.create({
    data: {
      ...registrationColumns(context),
      status: "awaiting_email",
      confirm_expires_at: new Date(now.getTime() + REGISTRATION_CONFIRM_WINDOW_MS),
    },
    select: { id: true },
  });
  await queueMailFor(context, row.id, { to: "awaiting_email" });
}

/** The columns of a registration that a submission for its address reads, and the status of the attendee it was accepted into. */
type KnownRegistration = {
  id: string;
  status: string;
  confirm_expires_at: Date | null;
  attendee: { status: string } | null;
};

const KNOWN_REGISTRATION_SELECT = {
  id: true,
  status: true,
  confirm_expires_at: true,
  attendee: { select: { status: true } },
} satisfies Prisma.RegistrationSelect;

type AddressState = { taken: false } | { taken: true; registration: KnownRegistration | null; heldByAttendee: boolean };

/**
 * What a submission finds for its address: nothing (a new registration is stored), or a place already. A place is held by
 * an attendee of the event (any status) or by a registration, and `registration` is the registration of the address, if it
 * has one, whether or not an attendee holds the address too (an accepted guest has both): it is what the owner of the
 * address may be mailed about (see mailKnownAddress).
 * A registration that waits for its address and has expired is deleted on the way (with its queued mail), so that
 * the guest starts again with a new link instead of being turned away by a row that is about to be cleaned up.
 * Both are read for every address, so the work does not tell a known address from a new one.
 * An existing registration is never changed by a new submission: what the guest typed would otherwise replace
 * answers that someone else gave, and the owner of the address would then confirm them.
 *
 * The attendee read is a snapshot, not a guard: staff adding or importing an attendee, or editing an attendee's
 * address, in a transaction that commits after this read can leave an attendee and a registration with the same
 * address side by side (the two tables share no key, and a guest's submission must not wait for staff, so it does
 * not take the attendee rows). That is allowed. Admission settles it: `admitRegistrations` answers
 * `already_attendee` and deletes the registration (D-B13), and a mail that is still queued for it is cancelled.
 * The same holds for the confirmation, which `confirmRegistrationAddress` answers `already_registered`.
 */
async function lookUpAddress(context: SubmissionContext): Promise<AddressState> {
  const { tx, eventId, now, registrant } = context;
  const heldByAttendee = (await findAttendeeAddresses(tx, eventId, [registrant.email])).size > 0;
  const existing = await tx.registration.findUnique({
    where: { event_id_email: { event_id: eventId, email: registrant.email } },
    select: KNOWN_REGISTRATION_SELECT,
  });
  const expired =
    existing?.status === "awaiting_email" && existing.confirm_expires_at !== null && existing.confirm_expires_at <= now;
  if (existing && expired && !heldByAttendee) await tx.registration.delete({ where: { id: existing.id } });
  if (heldByAttendee) return { taken: true, registration: existing, heldByAttendee };
  if (existing === null || expired) {
    // The same person under another address (the provider now holds a new one): the place they have is theirs, and a
    // second one is not made. Only the company sign-in has a person to look for.
    const sameSubject = await findRegistrationOfSubject(context);
    return sameSubject ? { taken: true, registration: sameSubject, heldByAttendee } : { taken: false };
  }
  return { taken: true, registration: existing, heldByAttendee };
}

/** The registration the signed-in person already has in the event, whatever its state and address. */
function findRegistrationOfSubject({ tx, eventId, sso }: SubmissionContext): Promise<KnownRegistration | null> {
  if (sso === null) return Promise.resolve(null);
  return tx.registration.findFirst({
    where: { event_id: eventId, sso_provider_id: sso.providerId, sso_subject: sso.subject },
    select: KNOWN_REGISTRATION_SELECT,
  });
}

/** A mail that needs nothing more from anyone: it went out, or it was cancelled because its registration changed. */
const SETTLED_MAIL_STATUSES: readonly string[] = [...EMAIL_DELIVERY_SUCCESS_STATUSES, "cancelled"];

/**
 * Whether a mail of the registration other than the notice still waits to go out, or went wrong (failed, bounced, refused). The
 * list of requests shows, and the staff's retry sends again, the newest mail of a registration, so a notice that a stranger
 * caused must not go on top of such a mail: it would hide a failure that staff can still put right.
 */
async function hasUnsettledMail(tx: Prisma.TransactionClient, registrationId: string): Promise<boolean> {
  const open = await tx.registrationMail.findFirst({
    where: { registration_id: registrationId, template_name: { not: "registration-known" }, status: { notIn: [...SETTLED_MAIL_STATUSES] } },
    select: { id: true },
  });
  return open !== null;
}

/**
 * Someone sent the form again for an address that has a registration (D-C5, D-B14). The answer is the same for every address; the
 * owner of the address may be mailed, and only the owner, because the mail goes to the address on the registration and carries
 * nothing that this submission typed:
 * - the registration still waits for its address: the mail with the link is queued once more, and the link is the same one,
 *   because it is made of the registration's id. The link expires when it did: a re-send does not make it last longer. An
 *   address that an attendee holds needs no link, and is mailed none;
 * - the registration waits for a decision, is on the waiting list, or is accepted and its place is held: the short notice that
 *   the address is registered already (`registration-known`). It names no state and holds no ticket, no link and no name.
 * - any other registration (rejected, or an accepted one whose place is taken back) is mailed nothing, as D-B8 says of a refusal.
 * The row of the mail is put back in the queue, not added (`requeueMailForMoment`, which asks `registrationMailMisfit` whether
 * the mail still fits). Nothing of the registration changes, and nothing of the submission is stored. The mail is withheld, and
 * the guest is told the same either way, when any mail of the registration was queued less than `CONFIRMATION_RESEND_COOLDOWN_MS`
 * ago (a guest who sends twice in a row, or someone who sends again and again, mails no one twice at once, and a guest who has just
 * been mailed the ticket is not mailed a notice a second later), or when another mail of the registration has not settled (the
 * notice never goes on top of a failure that staff can still send again), or when the event's or the address's budget is spent
 * (the same budgets as a new registration's mail: the address's for repeats, across the instance, is asked last and spent
 * only by a mail that is queued).
 */
async function mailKnownAddress(
  context: SubmissionContext,
  registration: KnownRegistration,
  heldByAttendee: boolean,
): Promise<void> {
  const { tx, eventId, now } = context;
  const waitsForAddress = registration.status === "awaiting_email";
  if (waitsForAddress && heldByAttendee) return;
  const moment: RegistrationMailMoment = waitsForAddress ? { to: "awaiting_email" } : { to: "known" };
  await requeueMailForMoment(tx, { eventId, registration, moment }, now, async () => {
    const newest = await tx.registrationMail.findFirst({
      where: { registration_id: registration.id },
      orderBy: { queued_at: "desc" },
      select: { queued_at: true },
    });
    if (newest && now.getTime() - newest.queued_at.getTime() < CONFIRMATION_RESEND_COOLDOWN_MS) return false;
    if (moment.to === "known" && (await hasUnsettledMail(tx, registration.id))) return false;
    return mailBudgetAllows(context, true);
  });
}

const needsAddressConfirmation = (settings: OpenSettings, method: RegistrationAccessMethod): boolean =>
  method !== "sso" && settings.verify_email;

/**
 * Whether the event has not yet queued its share of mail within the window (SubmissionMailLimits). Only the rows queued
 * for registrations created within the window are counted: it is a brake on strangers who submit the form, and the mail
 * that a decision of staff on an older registration queues (a ticket, a rejection) would otherwise use up the budget of
 * the guests who come after. The rows are counted for every submission, a known address included, so that the reads do
 * not tell one address from another. Read under the registration queue, which every writer of these rows holds, so the
 * count is not out of date when the row is added.
 */
async function eventBudgetLeft(
  tx: Prisma.TransactionClient,
  eventId: string,
  capacity: number | null,
  now: Date,
  limit: SubmissionMailLimits["event"],
): Promise<boolean> {
  if (!limit) return true;
  const since = new Date(now.getTime() - limit.windowMs);
  const queued = await tx.registrationMail.count({
    where: { event_id: eventId, queued_at: { gt: since }, registration: { created_at: { gt: since } } },
  });
  return queued < eventMailCap(limit.base, capacity);
}

/** One submission, in the transaction that holds the capacity lock and the registration queue. */
async function submitInTransaction(
  tx: Prisma.TransactionClient,
  input: PlaceRegistrationInput,
  registrant: RegistrantSubmission,
  sso: SsoIdentity | null,
  now: Date,
  { mail, stillAdmitted }: PlacementOptions,
): Promise<Exclude<PlaceRegistrationResult, { outcome: "busy" }>> {
  const { eventId } = input;
  await lockQueueWithoutWaiting(tx, eventId);
  if (stillAdmitted && !(await stillAdmitted(tx))) return { outcome: "access_changed" };
  const event = await readOpenEvent(tx, eventId, now);
  if (!event) return { outcome: "closed" };
  // The setting is judged here, under the locks, whatever the caller read before them: a guest is never given a companion
  // the event does not take, and a seat is never counted for one that is not stored. What is stored is what the seats are
  // counted for (readRegistrationCompanions, the one reading of the column).
  if ((registrant.companions?.length ?? 0) > allowedCompanions(event.settings.max_companions)) {
    return { outcome: "too_many_companions" };
  }
  const companions = readRegistrationCompanions(registrant.companions);
  // Before the address is looked at, so that a full event answers every address alike.
  const placement = decidePlacement(
    event.settings,
    await readSeatState(tx, eventId, event.capacity),
    seatsNeeded(companions),
  );
  if (placement === "full") return { outcome: "full" };
  // The switch is judged here, under the locks and under a share lock on its row, as the companion limit is: a submission that
  // waited for its turn, while an administrator turned the switch off, stores no origin.
  const stored = (await lockKeepOrigin(tx, eventId)) ? registrant : { ...registrant, origin: undefined };
  const context: SubmissionContext = {
    tx,
    eventId,
    now,
    registrant: stored,
    companions,
    verifiedByProvider: input.method === "sso",
    ticketNow: event.settings.ticket_with_acceptance,
    sso,
    eventBudgetLeft: await eventBudgetLeft(tx, eventId, event.capacity, now, mail?.event),
    mailCap: mail?.event ? eventMailCap(mail.event.base, event.capacity) : null,
    mail,
  };
  const address = await lookUpAddress(context);
  if (address.taken) {
    // Single sign-on has no link to send and nobody to warn: the provider vouches for the address, and the person who is signed in is
    // the one who sent the form.
    if (address.registration && input.method !== "sso") await mailKnownAddress(context, address.registration, address.heldByAttendee);
    return input.method === "sso" ? { outcome: "already_registered" } : { outcome: "received" };
  }
  if (needsAddressConfirmation(event.settings, input.method)) await insertAwaitingEmail(context);
  else await insertPlaced(context, placement);
  return { outcome: "received" };
}

/** The person of a company sign-in, and none for another way in. A sign-in without a person is a bug of the caller: the
 * registration would have no identity, and the person could register again. */
function ssoOf({ method, sso }: Pick<PlaceRegistrationInput, "method" | "sso">): SsoIdentity | null {
  if (method !== "sso") return null;
  if (!sso?.providerId || !sso.subject) throw new Error("placeRegistration: method sso needs the provider and the subject");
  return sso;
}

/**
 * Normalises the address once more: the database refuses any other spelling, and an address in the namespace of
 * erased attendees (or one that is not an address) is refused here, as the boundary would, instead of as an error of
 * the database that tells a caller apart from the rest. Everything else is taken as the boundary left it.
 */
function checkedRegistrant(registrant: RegistrantSubmission): RegistrantSubmission {
  const email = registrantEmailSchema.safeParse(registrant.email);
  if (!email.success) throw new RegistrantInputError();
  return { ...registrant, email: email.data };
}

/**
 * A guest's submission becomes a registration in the state that fits the event (D-B2): `awaiting_email` while the
 * address has to be confirmed (link and password, D-C5), otherwise `accepted` with an attendee (an automatic event
 * with a seat), `pending` (an event with approval, with a seat), or `waitlist` (no seat), together with the one
 * queued mail D-D2 names for it (registrationMailFor), in the same transaction: both or neither.
 *
 * Locks (docs/dev/attendee-erasure.md): the capacity lock, then the registration queue, both without waiting
 * (runPublicWrite): a long import holds the first for as long as it runs, and a request that waited for it would
 * hold one of the few pooled connections the panel, the ticket page and check-in share. A held lock ends the
 * transaction with nothing written, a short pause with no connection, a new try; after about two seconds the answer
 * is `busy`, which the caller turns into `503 try_again`.
 *
 * The answer does not tell a new address from a known one (PlaceRegistrationResult). The mail of a new registration can
 * be withheld by limits the caller passes (`options.mail`, SubmissionMailLimits): the registration is stored all the
 * same. An address whose registration still waits for it gets the same confirmation link again, and one that is registered
 * gets a short notice (mailKnownAddress), under the same limits and a cooldown, and the answer is the same. Not done here, for the callers: the checks of the
 * terms and the consents, the request limits, and the challenge.
 *
 * @throws RegistrantInputError when the address is refused by the input boundary.
 */
export async function placeRegistration(
  db: PrismaClient,
  input: PlaceRegistrationInput,
  options: PlacementOptions = {},
): Promise<PlaceRegistrationResult> {
  const registrant = checkedRegistrant(input.registrant);
  const sso = ssoOf(input);
  const written = await runPublicWrite(
    () =>
      runEventCapacityTransaction(
        db,
        input.eventId,
        noPrepare,
        // The clock is read here, inside the transaction and under the locks, on every try: the call may have waited for
        // a permit and for a lock, and an event that ended meanwhile is closed.
        (tx) => submitInTransaction(tx, input, registrant, sso, options.now ?? new Date(), options),
        PUBLIC_TRANSACTION_POLICY,
        { tryLock: true },
      ),
    options,
  );
  return written.busy ? { outcome: "busy" } : written.value;
}

export type ConfirmRegistrationInput = { eventId: string; registrationId: string };

/**
 * What the confirmation of an address came to. The link is the credential of the address, so unlike a submission
 * this may say where the guest stands.
 * - `placed`: the registration left `awaiting_email` now, for `status` (`ticketLater` when it was accepted and the event sends the ticket later);
 * - `already_placed`: it had left it before (a second click, or a decision of the organiser since), now in `status`;
 * - `expired`: the link is older than 24 hours; the row waits for the clean-up;
 * - `gone`: no such registration (cleaned up, deleted or erased);
 * - `already_registered`: the address became an attendee meanwhile (an import); the registration was deleted;
 * - `full`: no seat and no waiting list; the registration stays as it was and the link stays valid;
 * - `closed`: registration is off, or the event is archived or over;
 * - `busy`: as for a submission; nothing changed, the link stays valid.
 */
export type ConfirmRegistrationResult =
  | { outcome: "placed"; status: PlacedStatus; ticketLater?: true }
  | { outcome: "already_placed"; status: Exclude<RegistrationStatus, "awaiting_email"> }
  | { outcome: "expired" }
  | { outcome: "gone" }
  | { outcome: "already_registered" }
  | { outcome: "full" }
  | { outcome: "closed" }
  | { outcome: "busy" };

/** The registration of a confirmed address leaves `awaiting_email` for the state `placement` says. */
async function placeConfirmed(
  tx: Prisma.TransactionClient,
  eventId: string,
  row: { id: string } & RegistrationAttendeeSource,
  placement: PlacedStatus,
  now: Date,
  ticketNow: boolean,
): Promise<Exclude<ConfirmRegistrationResult, { outcome: "busy" }>> {
  const confirmed = { confirm_expires_at: null, email_verified_at: now };
  if (placement !== "accepted") {
    await tx.registration.update({ where: { id: row.id }, data: { ...confirmed, status: placement } });
    await enqueueMailsForMoment(tx, eventId, [row.id], momentOf(placement, true));
    return { outcome: "placed", status: placement };
  }
  const attendeeId = await createAttendeeFromRegistration(tx, eventId, row, await loadAdmissionFields(tx, eventId));
  if (attendeeId === null) {
    await tx.registration.delete({ where: { id: row.id } });
    return { outcome: "already_registered" };
  }
  await tx.registration.update({
    where: { id: row.id },
    data: { ...confirmed, status: "accepted", attendee_id: attendeeId, decided_at: now },
  });
  await enqueueMailsForMoment(tx, eventId, [row.id], { to: "accepted", ticketNow });
  await writeAcceptanceLog(tx, eventId, [{ registrationId: row.id, attendeeId }], {}, true);
  return ticketNow ? { outcome: "placed", status: "accepted" } : { outcome: "placed", status: "accepted", ticketLater: true };
}

async function confirmInTransaction(
  tx: Prisma.TransactionClient,
  { eventId, registrationId }: ConfirmRegistrationInput,
  fixedNow: Date | undefined,
): Promise<Exclude<ConfirmRegistrationResult, { outcome: "busy" }>> {
  await lockQueueWithoutWaiting(tx, eventId);
  // The clock is read here, with both locks held, and on every try: the call may have waited for a permit and, between
  // tries, for a lock, and a link that ran out meanwhile, or an event that ended, must not be judged by the moment the
  // request came in (`fixedNow` is for tests).
  const now = fixedNow ?? new Date();
  const event = await readOpenEvent(tx, eventId, now);
  if (!event) return { outcome: "closed" };
  const [row] = await lockRegistrationsForUpdate(tx, eventId, [registrationId]);
  if (!row) return { outcome: "gone" };
  if (row.status !== "awaiting_email") {
    // The status column is closed by Registration_status_check.
    return { outcome: "already_placed", status: row.status as Exclude<RegistrationStatus, "awaiting_email"> };
  }
  if (row.confirm_expires_at === null || row.confirm_expires_at <= now) return { outcome: "expired" };
  if ((await findAttendeeAddresses(tx, eventId, [row.email])).size > 0) {
    await tx.registration.delete({ where: { id: row.id } });
    return { outcome: "already_registered" };
  }
  const seats = await readSeatState(tx, eventId, event.capacity);
  const placement = decidePlacement(event.settings, seats, seatsNeeded(row.companions));
  if (placement === "full") return { outcome: "full" };
  return placeConfirmed(tx, eventId, row, placement, now, event.settings.ticket_with_acceptance);
}

/**
 * The guest followed the link that confirms their address (the caller has checked the signature of the link):
 * the registration leaves `awaiting_email`, gets `email_verified_at`, and goes where the event sends a guest who
 * is not held back any longer (decidePlacement, the rule a submission follows too), with the mail of D-D2: the
 * ticket, the waiting list mail, or none for an event with approval, whose confirmation mail already took the place
 * of "received". Same locks, same busy answer and same transaction as a submission (see placeRegistration).
 * A second click finds the registration placed (`already_placed`) and changes nothing.
 */
export async function confirmRegistrationAddress(
  db: PrismaClient,
  input: ConfirmRegistrationInput,
  options: PlacementOptions = {},
): Promise<ConfirmRegistrationResult> {
  const written = await runPublicWrite(
    () =>
      runEventCapacityTransaction(
        db,
        input.eventId,
        noPrepare,
        (tx) => confirmInTransaction(tx, input, options.now),
        PUBLIC_TRANSACTION_POLICY,
        { tryLock: true },
      ),
    options,
  );
  return written.busy ? { outcome: "busy" } : written.value;
}
