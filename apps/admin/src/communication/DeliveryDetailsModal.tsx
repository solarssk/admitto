import { useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Button, HintLabel, ModalBackdrop, Notice, StatusBadge } from "@admitto/ui";
import { fetchEventDelivery } from "../api/client.js";
import type { DeliveryDetailDto, DeliveryDto } from "../api/types.js";
import { EventTime } from "../components/EventTime.js";
import { useModalFocusTrap } from "../components/useModalFocusTrap.js";
import { useOverscrollBounceGuard } from "../hooks/useOverscrollBounceGuard.js";
import { panelView, usePanelLoad } from "../hooks/usePanelLoad.js";
import { describeSmtpBounceCode } from "../utils/smtpBounceCodes.js";
import { SENDER_CLOCK, deliveryStatusBadgeKey, formatDeliveryTimeText, purposeLabel, rowTimestamp, templateLabel } from "./delivery-format.js";
import { DeliveryDetailsSkeleton } from "./DeliveryModalSkeleton.js";
import "./delivery-modals.css";
import { DialogHeader } from "../components/DialogHeader.js";

const SENT_AT_HINT =
  "Confirmed only when the receiving mail server reports final delivery. Most providers (including SMTP and Microsoft Graph) only confirm that they accepted the message for delivery, so this is usually blank; Accepted at is the reliable timestamp.";
const BATCH_ID_HINT =
  "Groups every recipient of the same send/resend action together. Blank for actions that only ever affect one recipient, like this one.";
const SESSION_ID_HINT = "The admin's login session at the moment this was sent, for support lookups.";
const CLIENT_TIMEZONE_HINT =
  "The sending admin's browser timezone at the moment this was sent. The tooltip of each time below names that clock.";

/** A retried send can leave a prior attempt's `error`/`error_code` sitting on the row even after
 * `status` moves on to "sent"/"accepted" - the mail-delivery drain worker only overwrites those
 * columns when the *new* attempt itself fails (see drain.ts/mapSendResult.ts: a successful retry
 * maps to `error: undefined`, and Prisma treats `undefined` as "leave the column alone", not
 * "clear it"). Gate every place that surfaces `error`/`error_code` on the row's *current* status
 * actually being a failure, so a delivery that succeeded on retry never shows a stale timeout. */
function isFailureStatus(status: string): boolean {
  return status === "failed" || status === "bounced" || status === "rejected";
}

export interface DeliveryDetailsModalProps {
  eventId: string;
  /** The event's zone: the clock every time of the window and of its text file is read on. */
  timezone: string;
  row: DeliveryDto;
  onClose: () => void;
  onViewSentMessage: (row: DeliveryDto) => void;
  /** Hide when the modal is already opened from that attendee's page (default true). */
  showOpenAttendee?: boolean;
}

function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Label a timeline step from its own recorded purpose (not its position) - a named custom
 * template can still be the attendee's first send, and resolveNoDeliveryScopeAndPurpose records
 * that as purpose "resend" (see toDeliveryDto.ts), so the oldest row isn't reliably "initial".
 * Used only by the .txt export; the modal itself no longer shows a timeline (Delivery history
 * on the attendee page already lists every attempt). */
function timelineStepLabel(timeline: DeliveryDto[], index: number): string {
  if (timeline[index]?.purpose !== "resend") return "Initial send";
  const resendNumber = timeline.slice(0, index + 1).filter((d) => d.purpose === "resend").length;
  return `Resend ${resendNumber}`;
}

/** A step of the delivery in the window: on the event's clock, with UTC and the clock of whoever's browser triggered the send in the tooltip; "-" while it has not happened. */
function DeliveryAt({ iso, timezone, senderZone }: Readonly<{ iso: string | null; timezone: string; senderZone: string | null | undefined }>) {
  if (!iso) return <>-</>;
  return <EventTime iso={iso} eventZone={timezone} actor={{ zone: senderZone, label: SENDER_CLOCK }} />;
}

/** "-" when unknown (not yet failed, or a status this app never retries), else Yes/No. */
function retryableLabel(retryable: boolean | null): string {
  if (retryable == null) return "-";
  return retryable ? "Yes" : "No";
}

/**
 * Operator-facing failure summary for the Overview notice.
 * Bounce NDRs often store a long, unreadable dump (HTML entities, confidentiality
 * disclaimers) in `error` - never put that in the UI. Prefer the SMTP code + plain-English
 * glossary; fall back to a short transport error only when it is not a Bounce dump.
 */
function deliveryErrorNoticeContent(detail: DeliveryDetailDto): ReactNode | null {
  const meaning = describeSmtpBounceCode(detail.error_code);
  if (detail.error_code && meaning) {
    return (
      <>
        <span className="mono">{detail.error_code}</span>
        {`. ${meaning}`}
      </>
    );
  }
  const shortError =
    detail.error && !detail.error.startsWith("Bounce ") ? detail.error : null;
  if (detail.error_code && shortError) {
    return (
      <>
        <span className="mono">{detail.error_code}</span>
        {`. ${shortError}`}
      </>
    );
  }
  if (detail.error_code) {
    return <span className="mono">{detail.error_code}</span>;
  }
  if (shortError) return shortError;
  return null;
}

/** Green Overview notice for a successful handoff (accepted / sent / delivered). Mirrors the
 * red failure notice so the modal always has a clear outcome line under the Overview grid. */
function deliverySuccessNoticeContent(detail: DeliveryDetailDto): string | null {
  if (detail.status === "accepted" || detail.status === "sent" || detail.status === "delivered") {
    return "The mail provider accepted this message for delivery.";
  }
  return null;
}

/** Plain-text dump for the "Export as .txt" footer action - real captured fields only, no
 * fabricated provider transcript (plan.md's load-bearing constraint: no Postmark integration
 * exists, so nothing like a fake SMTP transcript is invented here). */
function buildExportText(detail: DeliveryDetailDto, timezone: string): string {
  const lines = [
    "Admitto delivery details",
    "========================",
    `Delivery ID: ${detail.id}`,
    `Recipient: ${detail.attendee_name} <${detail.recipient_email ?? "no email on file"}>`,
    `Attendee ID: ${detail.attendee_id}`,
    `Template: ${templateLabel(detail)}`,
    `Purpose: ${purposeLabel(detail.purpose)}`,
    `Status: ${detail.status}`,
    `Provider: ${detail.provider}`,
    `Provider message ID: ${detail.provider_message_id ?? "-"}`,
    `Attempts: ${detail.attempts}`,
    `Retryable: ${retryableLabel(detail.retryable)}`,
    `Queued at: ${formatDeliveryTimeText(detail.queued_at, timezone)}`,
    `Accepted at: ${formatDeliveryTimeText(detail.accepted_at, timezone)}`,
    `Sent at: ${formatDeliveryTimeText(detail.sent_at, timezone)}`,
    `Failed at: ${formatDeliveryTimeText(detail.failed_at, timezone)}`,
    `Error code: ${detail.error_code ?? "-"}`,
    `Error: ${detail.error ?? "-"}`,
    `Sent by: ${detail.actor_display ?? "System"}`,
    `Batch ID: ${detail.batch_id ?? "-"}`,
    `Session ID: ${detail.session_id ?? "-"}`,
    `Client timezone: ${detail.client_timezone ?? "-"}`,
    "",
    "Delivery timeline",
    "------------------",
    ...detail.timeline.map((item, index) => {
      const errorSuffix = item.error && isFailureStatus(item.status) ? ` - ${item.error}` : "";
      return `${timelineStepLabel(detail.timeline, index)}: ${item.status} (${formatDeliveryTimeText(rowTimestamp(item), timezone)})${errorSuffix}`;
    }),
  ];
  return lines.join("\n");
}

/** Full delivery diagnostics: recipient/template/provider/attempts and the row's raw fields.
 * Sibling resends stay on Delivery history (attendee page / Communication log), not here -
 * listing every attempt in this modal made the popup grow without bound.
 *
 * It reads the delivery it was opened for once: another delivery is a fresh modal (`key`), so its load never has to
 * follow a changing prop. */
export function DeliveryDetailsModal(props: Readonly<DeliveryDetailsModalProps>) {
  return <DeliveryDetailsModalBody key={`${props.eventId}/${props.row.id}`} {...props} />;
}

function DeliveryDetailsModalBody({
  eventId,
  timezone,
  row,
  onClose,
  onViewSentMessage,
  showOpenAttendee = true,
}: Readonly<DeliveryDetailsModalProps>) {
  const [detail, setDetail] = useState<DeliveryDetailDto | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // The first load: nothing is drawn for 200ms, then the sections' own shapes, an error with a busy Retry after a
  // failure (or 30 seconds without an answer).
  const panel = usePanelLoad({
    fetch: (signal) => fetchEventDelivery(eventId, row.id, signal),
    apply: setDetail,
    fallback: "Could not load delivery details.",
  });
  const view = panelView(panel);
  useModalFocusTrap(panelRef, true, onClose);
  useOverscrollBounceGuard(scrollRef);

  const errorNotice =
    detail && isFailureStatus(detail.status) ? deliveryErrorNoticeContent(detail) : null;
  const successNotice =
    detail && !errorNotice ? deliverySuccessNoticeContent(detail) : null;

  return (
    <dialog open className="delivery-modal" aria-modal="true" aria-labelledby="delivery-details-modal-title">
      <ModalBackdrop onClose={onClose} />
      <div ref={panelRef} className="delivery-modal__panel delivery-modal__panel--wide">
        <div ref={scrollRef} className="delivery-modal__scroll">
          <DialogHeader
            titleId="delivery-details-modal-title"
            title="Delivery details"
            icon={<i className="ti ti-mail-check" />}
            description={`${row.attendee_name} · ${row.recipient_email ?? "no email on file"}`}
            onClose={onClose}
          />
          <div className="delivery-modal__body">
            {view === "loading" && <DeliveryDetailsSkeleton held={!panel.gate.showIndicator} slow={panel.slow} />}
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
            {view === "ready" && detail && (
              <>
                <div className="at-flow at-flow--top">
                  <h3 className="delivery-modal__section-title">Overview</h3>
                  <dl className="delivery-modal-kv">
                    <div>
                      <dt>Template</dt>
                      <dd>{templateLabel(detail)}</dd>
                    </div>
                    <div>
                      <dt>Purpose</dt>
                      <dd>{purposeLabel(detail.purpose)}</dd>
                    </div>
                    <div>
                      <dt>Status</dt>
                      <dd>
                        <StatusBadge status={deliveryStatusBadgeKey(detail.status)} />
                      </dd>
                    </div>
                    <div>
                      <dt>Attempts</dt>
                      <dd>{detail.attempts}</dd>
                    </div>
                    <div>
                      <dt>Provider</dt>
                      <dd>{detail.provider}</dd>
                    </div>
                    <div>
                      <dt>Provider message ID</dt>
                      <dd className="mono">{detail.provider_message_id ?? "-"}</dd>
                    </div>
                    <div>
                      <dt>Queued at</dt>
                      <dd>
                        <DeliveryAt iso={detail.queued_at} timezone={timezone} senderZone={detail.client_timezone} />
                      </dd>
                    </div>
                    <div>
                      <dt>Accepted at</dt>
                      <dd>
                        <DeliveryAt iso={detail.accepted_at} timezone={timezone} senderZone={detail.client_timezone} />
                      </dd>
                    </div>
                    <div>
                      <dt>
                        <HintLabel hint={SENT_AT_HINT}>Sent at</HintLabel>
                      </dt>
                      <dd>
                        <DeliveryAt iso={detail.sent_at} timezone={timezone} senderZone={detail.client_timezone} />
                      </dd>
                    </div>
                    <div>
                      <dt>Failed at</dt>
                      <dd>
                        <DeliveryAt iso={detail.failed_at} timezone={timezone} senderZone={detail.client_timezone} />
                      </dd>
                    </div>
                    <div>
                      <dt>Sent by</dt>
                      <dd>{detail.actor_display ?? "System"}</dd>
                    </div>
                    <div>
                      <dt>Retryable</dt>
                      <dd>{retryableLabel(detail.retryable)}</dd>
                    </div>
                  </dl>
                  {errorNotice && (
                    <Notice variant="error" role="alert">
                      {errorNotice}
                    </Notice>
                  )}
                  {successNotice && (
                    <Notice variant="success" role="status">
                      {successNotice}
                    </Notice>
                  )}
                </div>

                <div>
                  <h3 className="delivery-modal__section-title">Raw fields</h3>
                  <dl className="delivery-modal-kv">
                    <div>
                      <dt>Delivery ID</dt>
                      <dd className="mono">{detail.id}</dd>
                    </div>
                    <div>
                      <dt>Attendee ID</dt>
                      <dd className="mono">{detail.attendee_id}</dd>
                    </div>
                    <div>
                      <dt>Error code</dt>
                      <dd className="mono">{detail.error_code ?? "-"}</dd>
                    </div>
                    <div>
                      <dt>
                        <HintLabel hint={BATCH_ID_HINT}>Batch ID</HintLabel>
                      </dt>
                      <dd className="mono">{detail.batch_id ?? "-"}</dd>
                    </div>
                    <div>
                      <dt>
                        <HintLabel hint={SESSION_ID_HINT}>Session ID</HintLabel>
                      </dt>
                      <dd className="mono">{detail.session_id ?? "-"}</dd>
                    </div>
                    <div>
                      <dt>
                        <HintLabel hint={CLIENT_TIMEZONE_HINT}>Client timezone</HintLabel>
                      </dt>
                      <dd>{detail.client_timezone ?? "-"}</dd>
                    </div>
                  </dl>
                </div>
              </>
            )}
          </div>
          <div className="delivery-modal__footer">
            {view === "ready" && detail && (
              <Button
                type="button"
                variant="secondary"
                icon={<i className="ti ti-download" aria-hidden="true" />}
                aria-label="Export as .txt"
                onClick={() =>
                  downloadTextFile(`delivery-${detail.id}.txt`, buildExportText(detail, timezone))
                }
              >
                Export<span className="phone-hide"> as .txt</span>
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              icon={<i className="ti ti-mail" aria-hidden="true" />}
              aria-label="View sent message"
              onClick={() => onViewSentMessage(row)}
            >
              <span className="phone-hide">View sent </span>Message
            </Button>
            {showOpenAttendee && (
              <Link
                className="at-btn at-btn--secondary"
                to={`/admin/events/${eventId}/attendees/${row.attendee_id}`}
                aria-label="Open attendee"
                onClick={onClose}
              >
                <span className="at-btn__icon" aria-hidden="true">
                  <i className="ti ti-user" aria-hidden="true" />
                </span>
                <span>
                  <span className="phone-hide">Open </span>Attendee
                </span>
              </Link>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
}
