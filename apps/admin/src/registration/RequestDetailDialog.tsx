import { useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Badge, Button, ModalBackdrop, Notice, StatusBadge } from "@admitto/ui";
import { fetchRegistration } from "../api/client.js";
import type { RegistrationCompanionDto, RegistrationDetailDto, RegistrationListItemDto, RegistrationMailDto } from "../api/types.js";
import { allCustomDataEntries, isLongAnswer } from "../attendees/customData.js";
import { RequestSensitiveAnswers } from "../attendees/SensitiveAnswers.js";
import { companionQuestions, guestQuestions } from "../utils/questionRecipient.js";
import { humanizeFieldKey } from "../attendees/attendeeTimeline.js";
import { ArchivedGuard, type ArchivedGuardEvent } from "../components/ArchivedGuard.js";
import { useModalFocusTrap } from "../components/useModalFocusTrap.js";
import { useOverscrollBounceGuard } from "../hooks/useOverscrollBounceGuard.js";
import { panelView, usePanelLoad } from "../hooks/usePanelLoad.js";
import { canAccept, canReject } from "./registrationDecisions.js";
import { originRows } from "./requestOrigin.js";
import { requestGuestName, requestMailKind, requestMailTone } from "./registrationRequests.js";
import { BreakableAddress } from "./RequestsList.js";
import { RequestTime } from "./RequestTime.js";
import { RequestDetailSkeleton } from "./RequestDetailSkeleton.js";
import type { BusyDecision } from "./useRegistrationDecisions.js";
import type { RequestLookups } from "./useRequestLookups.js";
import "../communication/delivery-modals.css";
import "./request-detail.css";
import { DialogHeader } from "../components/DialogHeader.js";

/** What the window holds once it has read the request: the record, and the names behind its answers. */
interface Loaded {
  detail: RegistrationDetailDto;
  lookups: RequestLookups;
}

export interface RequestDetailDialogProps {
  eventId: string;
  event: ArchivedGuardEvent & { timezone: string };
  /** The request as the list shows it: the header and the decisions are drawn from it at once, while the rest is read. */
  row: RegistrationListItemDto;
  lookups: () => Promise<RequestLookups>;
  /** An administrator of the organization or a superadmin: only they are offered "Show" for the sensitive answers. */
  canReveal?: boolean;
  /** A confirmation is open over this window: its own focus trap and Escape step aside. */
  suspended: boolean;
  busy: BusyDecision;
  onClose: () => void;
  /** `record` is the request as this window knows it (its state and companions as read), which the list's row may no longer be. */
  onAsk: (kind: "accept" | "reject" | "delete", record: RegistrationListItemDto) => void;
  /** `setError` is where a failure is said: in this window, beside the button. */
  onRetryMail: (id: string, setError: (message: string | null) => void) => void;
}

function Pair({ label, wide = false, children }: Readonly<{ label: string; wide?: boolean; children: ReactNode }>) {
  return (
    <div className={wide ? "request-detail__wide" : undefined}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** What the address check came to: when the guest confirmed it, that it is still waited for, or that nothing asked for it (single sign-on, or an event that does not check). */
function AddressCheck({ detail, timezone }: Readonly<{ detail: RegistrationDetailDto; timezone: string }>) {
  if (detail.email_verified_at) return <RequestTime iso={detail.email_verified_at} eventZone={timezone} guestZone={detail.origin.time_zone} />;
  if (detail.confirm_expires_at) {
    return (
      <>
        Not confirmed yet. The link works until <RequestTime iso={detail.confirm_expires_at} eventZone={timezone} guestZone={detail.origin.time_zone} />.
      </>
    );
  }
  return <>Not checked</>;
}

function Decision({ detail, timezone }: Readonly<{ detail: RegistrationDetailDto; timezone: string }>) {
  if (!detail.decided_at) return <>-</>;
  return (
    <>
      <RequestTime iso={detail.decided_at} eventZone={timezone} guestZone={detail.origin.time_zone} />
      {detail.decided_by ? ` by ${detail.decided_by.name}` : ""}
    </>
  );
}

/** The answers as rows of the same grid: a long one under its question, over the full width. */
function Answers({ entries }: Readonly<{ entries: readonly (readonly [string, string, string])[] }>) {
  return (
    <dl className="delivery-modal-kv request-detail__grid">
      {entries.map(([key, label, value]) => (
        <Pair key={key} label={label} wide={isLongAnswer(value)}>
          {value}
        </Pair>
      ))}
    </dl>
  );
}

/** The person a guest brings: their name, then the answers about them, as the guest's own. */
function CompanionSection({
  companion,
  title,
  lookups,
  timezone,
  sensitive,
}: Readonly<{ companion: RegistrationCompanionDto; title: string; lookups: RequestLookups; timezone: string; sensitive: ReactNode }>) {
  const answers = allCustomDataEntries(companion.custom_data, lookups.fields, humanizeFieldKey, timezone);
  return (
    <div>
      <h3 className="delivery-modal__section-title">{title}</h3>
      <dl className="delivery-modal-kv request-detail__grid">
        <Pair label="Name">{companion.name}</Pair>
      </dl>
      {answers.length > 0 ? <Answers entries={answers} /> : null}
      {sensitive}
    </div>
  );
}

/** The Show of one person of the request: their sensitive questions, masked, and the button for those who may use it. */
function PersonSensitive({
  eventId,
  detail,
  lookups,
  timezone,
  canReveal,
  slot,
}: Readonly<{ eventId: string; detail: RegistrationDetailDto; lookups: RequestLookups; timezone: string; canReveal: boolean; slot: number | null }>) {
  return (
    <RequestSensitiveAnswers
      key={slot ?? 0}
      eventId={eventId}
      requestId={detail.id}
      questions={slot === null ? guestQuestions(lookups.fields) : companionQuestions(lookups.fields)}
      slot={slot}
      who={slot === null ? "guest" : `companion ${slot}`}
      canReveal={canReveal}
      timezone={timezone}
    />
  );
}

/** Whether the event has a sensitive question about the people `of` picks out. */
function hasSensitive(fields: RequestLookups["fields"], of: (fields: RequestLookups["fields"]) => RequestLookups["fields"]): boolean {
  return of(fields).some((field) => field.sensitive === true);
}

/** Where the request came from, as far as the event kept it: the guest's time zone, the approximate place and the address, and the language of the browser. Nothing when none was kept. */
function OriginSection({ detail }: Readonly<{ detail: RegistrationDetailDto }>) {
  const rows = originRows(detail);
  if (rows.length === 0) return null;
  return (
    <div>
      <h3 className="delivery-modal__section-title">Where it came from</h3>
      <dl className="delivery-modal-kv request-detail__grid">
        {rows.map(({ label, text, mono }) => (
          <Pair key={label} label={label}>
            {mono ? <span className="mono">{text}</span> : text}
          </Pair>
        ))}
      </dl>
    </div>
  );
}

function RequestSection({
  eventId,
  detail,
  lookups,
  timezone,
  canReveal,
}: Readonly<{ eventId: string; detail: RegistrationDetailDto; lookups: RequestLookups; timezone: string; canReveal: boolean }>) {
  // What the guest wrote comes first, since it is what staff open a request to read: the company and the department they typed, then the answers to
  // the event's questions (`allCustomDataEntries` leaves out the copies of the company and the department that the server keeps in the answers).
  const written: (readonly [string, string, string])[] = [
    ...(detail.company ? [["company", "Company", detail.company] as const] : []),
    ...(detail.department ? [["department", "Department", detail.department] as const] : []),
    ...allCustomDataEntries(detail.custom_data, lookups.fields, humanizeFieldKey, timezone),
  ];
  const consents = Object.entries(detail.consents);
  return (
    <>
      {written.length > 0 || hasSensitive(lookups.fields, guestQuestions) ? (
        <div>
          <h3 className="delivery-modal__section-title">What the guest wrote</h3>
          {written.length > 0 ? <Answers entries={written} /> : null}
          <PersonSensitive eventId={eventId} detail={detail} lookups={lookups} timezone={timezone} canReveal={canReveal} slot={null} />
        </div>
      ) : null}
      {detail.companions.map((companion, index) => (
        <CompanionSection
          key={`${companion.name}-${index}`}
          companion={companion}
          title={detail.companions.length === 1 ? "Companion" : `Companion ${index + 1}`}
          lookups={lookups}
          timezone={timezone}
          sensitive={<PersonSensitive eventId={eventId} detail={detail} lookups={lookups} timezone={timezone} canReveal={canReveal} slot={index + 1} />}
        />
      ))}
      <div>
        <h3 className="delivery-modal__section-title">Request</h3>
        <dl className="delivery-modal-kv request-detail__grid">
          <Pair label="Status">
            <StatusBadge status={`registration_${detail.status}`} />
          </Pair>
          <Pair label="Sent">
            <RequestTime iso={detail.created_at} eventZone={timezone} guestZone={detail.origin.time_zone} />
          </Pair>
          <Pair label="Address confirmed">
            <AddressCheck detail={detail} timezone={timezone} />
          </Pair>
          <Pair label="Terms accepted">{detail.accepted_at ? <RequestTime iso={detail.accepted_at} eventZone={timezone} guestZone={detail.origin.time_zone} /> : "-"}</Pair>
          <Pair label="Decision">
            <Decision detail={detail} timezone={timezone} />
          </Pair>
        </dl>
      </div>
      <OriginSection detail={detail} />
      {consents.length > 0 ? (
        <div>
          <h3 className="delivery-modal__section-title">Consents</h3>
          <dl className="delivery-modal-kv request-detail__grid">
            {consents.map(([key, given]) => (
              <Pair key={key} label={lookups.consentTitles.get(key) ?? humanizeFieldKey(key)}>
                Given <RequestTime iso={given} eventZone={timezone} guestZone={detail.origin.time_zone} />
              </Pair>
            ))}
          </dl>
        </div>
      ) : null}
    </>
  );
}

/** When an email went out, or was last tried, or is waiting: the one time that says most about it. */
function MailTime({ mail, eventZone, guestZone }: Readonly<{ mail: RegistrationMailDto; eventZone: string; guestZone: string | null }>) {
  if (mail.sent_at) return <>Sent <RequestTime iso={mail.sent_at} eventZone={eventZone} guestZone={guestZone} /></>;
  if (mail.attempted_at) return <>Last tried <RequestTime iso={mail.attempted_at} eventZone={eventZone} guestZone={guestZone} /></>;
  return <>Queued <RequestTime iso={mail.queued_at} eventZone={eventZone} guestZone={guestZone} /></>;
}

function isFailed(mail: Pick<RegistrationMailDto, "status">): boolean {
  return mail.status === "failed" || mail.status === "bounced" || mail.status === "rejected";
}

function MailRow({
  mail,
  eventZone,
  guestZone,
  last,
  attendeeId,
  eventId,
  event,
  busy,
  onRetry,
}: Readonly<{
  mail: RegistrationMailDto;
  /** The event's clock, which every time of the window reads on. */
  eventZone: string;
  /** The guest's zone, when the event kept it: the tooltip of a time names the clock of the person the email went to. */
  guestZone: string | null;
  last: boolean;
  attendeeId: string | null;
  eventId: string;
  event: ArchivedGuardEvent;
  busy: boolean;
  onRetry: () => void;
}>) {
  const tone = requestMailTone(mail);
  const ticketFailed = mail.template_name === "ticket" && isFailed(mail) && attendeeId !== null;
  return (
    <li className="request-detail__mail">
      <div className="request-detail__mail-head">
        <span className="request-detail__mail-kind">{requestMailKind(mail.template_name)}</span>
        <Badge variant={tone.variant}>{tone.label}</Badge>
      </div>
      <p className="request-detail__mail-meta">
        <MailTime mail={mail} eventZone={eventZone} guestZone={guestZone} />
        {mail.attempts > 1 ? `. ${mail.attempts} attempts` : ""}
      </p>
      {isFailed(mail) && mail.error ? <p className="request-detail__mail-error">{mail.error}</p> : null}
      {last && mail.can_retry ? (
        <ArchivedGuard event={event} reasonId={`request-mail-retry-${mail.id}`}>
          {(guard) => (
            <Button type="button" variant="secondary" size="sm" icon={<i className="ti ti-mail-forward" aria-hidden="true" />} {...guard} loading={busy} onClick={onRetry}>
              Send again
            </Button>
          )}
        </ArchivedGuard>
      ) : null}
      {ticketFailed ? (
        <p className="request-detail__mail-meta">
          The ticket is sent again from the attendee&apos;s page.{" "}
          <Link className="request-detail__link" to={`/admin/events/${eventId}/attendees/${attendeeId}`}>
            Open attendee
          </Link>
        </p>
      ) : null}
    </li>
  );
}

function MailsSection({
  detail,
  eventId,
  event,
  timezone,
  busy,
  retryError,
  onRetry,
}: Readonly<{
  detail: RegistrationDetailDto;
  eventId: string;
  event: ArchivedGuardEvent;
  /** The event's zone: the clock the times of the emails are read on. */
  timezone: string;
  busy: boolean;
  /** Why the email could not be sent again, when it could not. */
  retryError: string | null;
  onRetry: () => void;
}>) {
  return (
    <div>
      <h3 className="delivery-modal__section-title">Emails</h3>
      {detail.mails.length === 0 ? (
        <p className="request-detail__none">No email was queued for this guest.</p>
      ) : (
        <ol className="request-detail__mails">
          {detail.mails.map((mail, index) => (
            <MailRow
              key={mail.id}
              mail={mail}
              eventZone={timezone}
              guestZone={detail.origin.time_zone}
              last={index === detail.mails.length - 1}
              attendeeId={detail.attendee_id}
              eventId={eventId}
              event={event}
              busy={busy}
              onRetry={onRetry}
            />
          ))}
        </ol>
      )}
      {retryError ? (
        <Notice variant="error" role="alert">
          {retryError}
        </Notice>
      ) : null}
    </div>
  );
}

/**
 * One request in full, in a window over the list: what the guest wrote (the company, the department and the answers), the people the guest brings, the request itself, where it came from, the consents, the emails the guest was sent
 * (and the one that can be sent again), and the decisions. It follows the record-modal recipe: the header and the decisions that need
 * nothing from the record are there from the first frame, and the record is read once (`usePanelLoad`: nothing drawn for 200ms, then
 * the placeholder, a note after 8 seconds, an error with a busy Retry after 30). A decision opens its confirmation over this window (the
 * tab owns it); this window's focus trap and Escape step aside meanwhile.
 *
 * It is for one request: the tab mounts it when a request is opened and drops it when it closes, so its read never follows a changing `row`.
 * A link to the attendee needs no close of its own: the page it leads to takes the tab, and this window, away.
 */
export function RequestDetailDialog({ eventId, event, row, lookups, canReveal = false, suspended, busy, onClose, onAsk, onRetryMail }: Readonly<RequestDetailDialogProps>) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const panel = usePanelLoad({
    fetch: async (signal) => {
      const [detail, names] = await Promise.all([fetchRegistration(eventId, row.id, signal), lookups()]);
      return { detail, lookups: names };
    },
    apply: setLoaded,
    fallback: "Could not load the request.",
  });
  const view = panelView(panel);
  useModalFocusTrap(panelRef, !suspended, onClose);
  useOverscrollBounceGuard(scrollRef);

  const detail = loaded?.detail ?? null;
  // The row is as old as the list: the guest may have confirmed the address, or somebody may have decided, since it was read.
  const current: RegistrationListItemDto = detail ? { ...row, status: detail.status, companions_count: detail.companions.length } : row;
  const { status } = current;
  const name = requestGuestName(row);
  const attendeeId = detail?.attendee_id ?? null;

  return (
    <dialog open className="delivery-modal" aria-modal="true" aria-labelledby="request-detail-title">
      <ModalBackdrop onClose={onClose} />
      <div ref={panelRef} className="delivery-modal__panel delivery-modal__panel--wide">
        <div ref={scrollRef} className="delivery-modal__scroll">
          <DialogHeader
            titleId="request-detail-title"
            title={name}
            icon={<i className="ti ti-user" />}
            description={<BreakableAddress address={row.email} />}
            onClose={onClose}
          />
          <div className="delivery-modal__body">
            {view === "loading" && <RequestDetailSkeleton held={!panel.gate.showIndicator} slow={panel.slow} />}
            {view === "error" && (
              <Notice
                variant="error"
                role="alert"
                actionBusy={panel.retrying}
                action={
                  <Button type="button" variant="secondary" size="sm" loading={panel.retrying} onClick={() => void panel.retry()}>
                    Retry
                  </Button>
                }
              >
                {panel.error}
              </Notice>
            )}
            {view === "ready" && loaded && (
              <>
                <RequestSection eventId={eventId} detail={loaded.detail} lookups={loaded.lookups} timezone={event.timezone} canReveal={canReveal} />
                <MailsSection
                  detail={loaded.detail}
                  eventId={eventId}
                  event={event}
                  timezone={event.timezone}
                  busy={busy === "retry"}
                  retryError={retryError}
                  onRetry={() => {
                    setRetryError(null);
                    onRetryMail(row.id, setRetryError);
                  }}
                />
              </>
            )}
          </div>
          <div className="delivery-modal__footer request-detail__footer">
            <Button type="button" variant="ghost" className="request-detail__delete" icon={<i className="ti ti-trash" aria-hidden="true" />} onClick={() => onAsk("delete", current)}>
              Delete
            </Button>
            {canReject({ status }) ? (
              <ArchivedGuard event={event} reasonId="request-detail-reject-reason">
                {(guard) => (
                  <Button type="button" variant="secondary" icon={<i className="ti ti-x" aria-hidden="true" />} {...guard} onClick={() => onAsk("reject", current)}>
                    Reject
                  </Button>
                )}
              </ArchivedGuard>
            ) : null}
            {canAccept({ status }) ? (
              <ArchivedGuard event={event} reasonId="request-detail-accept-reason">
                {(guard) => (
                  <Button type="button" icon={<i className="ti ti-check" aria-hidden="true" />} {...guard} onClick={() => onAsk("accept", current)}>
                    Accept
                  </Button>
                )}
              </ArchivedGuard>
            ) : null}
            {attendeeId ? (
              <Link className="at-btn at-btn--secondary" to={`/admin/events/${eventId}/attendees/${attendeeId}`}>
                <span className="at-btn__icon" aria-hidden="true">
                  <i className="ti ti-user" aria-hidden="true" />
                </span>
                <span>Open attendee</span>
              </Link>
            ) : null}
          </div>
        </div>
      </div>
    </dialog>
  );
}

