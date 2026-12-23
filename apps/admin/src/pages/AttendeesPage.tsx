import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { useNavigate, useOutletContext, useParams } from "react-router";
import { Button, Input, ModalBackdrop, Notice, PageHeader, Tooltip, useToast, type ToastVariant } from "@admitto/ui";
import {
  enabledWalletPlatforms,
  isFreeInputCustomFieldType,
  type AttendeeRemovalReason,
  type EnabledWalletPlatforms,
} from "@admitto/shared";
import {
  ApiError,
  bulkChangeRsvpStatus,
  bulkChangeTicketType,
  bulkSetAttendeeField,
  bulkCheckInAttendees,
  bulkRevokeCheckIn,
  bulkRevokePass,
  bulkVoidWalletPass,
  bulkReissueWalletPass,
  bulkRefreshWalletStatus,
  bulkDeleteWalletPass,
  bulkRemoveWalletPass,
  bulkEraseAttendees,
  bulkRemoveAttendees,
  bulkResendTickets,
  bulkRevokeItems,
  exportAttendees,
  exportSelectedAttendees,
  fetchEventAttendees,
  fetchEventCustomFields,
  fetchEventItems,
  fetchTicketTypes,
  sendEventBulk,
  triggerEventWideWalletPush,
  triggerEventWideWalletRefreshStatus,
} from "../api/client.js";
import { hasApiErrorCode, operatorApiErrorMessage } from "../api/operator-api-error.js";
import type {
  AttendeeDetailDto,
  AttendeeRowDto,
  AttendeeSortBy,
  AttendeeSortDir,
  AttendeeMailStatusFilter,
  BulkWalletRemoveResponse,
  EraseAttendeesResponse,
  EventCustomFieldDto,
  EventDto,
  RsvpStatus,
  TicketTypeDto,
} from "../api/types.js";
import { AddAttendeeModal } from "../attendees/AddAttendeeModal.js";
import { GuestNoticeOption } from "../attendees/GuestNoticeOption.js";
import { AttendeesTable } from "../attendees/AttendeesTable.js";
import { BulkEraseDialog, EraseWalletResultDialog } from "../attendees/EraseDialogs.js";
import { erasedToast, placesFreedBy, redactedRowsAfterErasure, rowsWithPassesRemoved } from "../attendees/erasedAttendee.js";
import { checkedInAmong, removedToast } from "../attendees/removeAttendee.js";
import { BulkRemoveDialog } from "../attendees/RemoveDialogs.js";
import { pollBulkSendCompletion } from "../attendees/pollBulkSendCompletion.js";
import { pollWalletPushCompletion } from "../attendees/pollWalletPushCompletion.js";
import { pollWalletRefreshStatusCompletion } from "../attendees/pollWalletRefreshStatusCompletion.js";
import { reportBulkActionError, type BulkActionErrorReporters } from "../attendees/reportBulkActionError.js";
import { MoreActionsMenuItem } from "../components/MoreActionsMenuItem.js";
import { RSVP_LABELS, RsvpStatusBadge } from "../attendees/rsvpStatusBadge.js";
import { TicketTypeBadge } from "../attendees/ticketTypeBadge.js";
import { useEraseWalletResult } from "../attendees/useEraseWalletResult.js";
import { useEventScopedConfirm } from "../attendees/useEventScopedConfirm.js";
import { useMailConfigured } from "../attendees/useMailConfigured.js";
import { useWalletRemoveInactive } from "../attendees/useWalletRemoveInactive.js";
import { useWalletVoidActive } from "../attendees/useWalletVoidActive.js";
import { ARCHIVED_ACTION_TOOLTIP, ArchivedGuard, isEventArchived } from "../components/ArchivedGuard.js";
import { ConfirmDialog } from "../components/ConfirmDialog.js";
import { RetryEmptyState } from "../components/RetryEmptyState.js";
import { useDropdownMenu } from "../components/useDropdownMenu.js";
import { useModalFocusTrap } from "../components/useModalFocusTrap.js";
import { useConnectionState } from "../connection/ConnectionStateProvider.js";
import { useIsDesktop } from "../hooks/useIsDesktop.js";
import { useOverscrollBounceGuard } from "../hooks/useOverscrollBounceGuard.js";
import { useRetry } from "../hooks/useRetry.js";
import { useRetryKeepingError } from "../hooks/useRetryKeepingError.js";
import { handleExportRequestError } from "./handleExportRequestError.js";
import { loadWithTimeout } from "../utils/load-timeout.js";
import { goToLogin } from "../auth/login-navigation.js";
import { LOAD_TIMEOUT_MESSAGE } from "../utils/loading-timing.js";
import { pluralize } from "../utils/pluralize.js";
import { guestQuestions } from "../utils/questionRecipient.js";
import "../attendees/add-attendee-modal.css";
import "../attendees/attendees.css";
import { DialogHeader } from "../components/DialogHeader.js";

const DEBOUNCE_MS = 300;

/** Standard "N queued / M failed / K skipped" toast for a bulk-send queue result — shared by
 * the header "Send tickets" dialog and the bulk-bar's send-to-selection action. */
function notifyBulkSendResult(
  result: { queued: number; skipped: number; failed: number },
  addToast: (message: string, variant?: ToastVariant) => void,
) {
  const { queued, skipped, failed } = result;

  if (failed === 0 && queued === 0) {
    const message = skipped > 0 ? `No tickets were queued (${skipped} skipped).` : "No tickets to send.";
    addToast(message, "info");
    return;
  }

  if (failed === 0) {
    const skippedNote = skipped > 0 ? ` (${skipped} skipped)` : "";
    addToast(`Queued tickets for ${queued} ${pluralize(queued, "attendee")}${skippedNote}.`, "success");
    return;
  }

  if (queued === 0) {
    const skippedNote = skipped > 0 ? ` (${skipped} skipped)` : "";
    addToast(
      `Bulk send failed: ${failed} ${pluralize(failed, "ticket")} could not be sent${skippedNote}.`,
      "error",
    );
    return;
  }

  const skippedNote = skipped > 0 ? `; ${skipped} skipped` : "";
  addToast(`Queued ${queued} ${pluralize(queued, "ticket")}; ${failed} failed${skippedNote}.`, "warning");
}

/** Standard "N checked in (M already admitted)" toast for a bulk manual check-in result —
 * shared shape with notifyBulkSendResult above. */
function notifyBulkCheckInResult(
  result: { checkedIn: number; alreadyCheckedIn: number; revoked: number; invalid: number; errored: number },
  addToast: (message: string, variant?: ToastVariant) => void,
) {
  const { checkedIn, alreadyCheckedIn, revoked, invalid, errored } = result;
  const notes: string[] = [];
  if (alreadyCheckedIn > 0) notes.push(`${alreadyCheckedIn} already admitted`);
  if (revoked > 0) notes.push(`${revoked} pass revoked`);
  if (invalid > 0) notes.push(`${invalid} not found`);
  if (errored > 0) notes.push(`${errored} failed unexpectedly`);
  const noteSuffix = notes.length > 0 ? ` (${notes.join(", ")})` : "";

  if (checkedIn > 0) {
    addToast(`${checkedIn} ${pluralize(checkedIn, "attendee")} checked in${noteSuffix}.`, errored > 0 ? "warning" : "success");
    return;
  }

  if (alreadyCheckedIn > 0) {
    addToast("All selected attendees were already checked in.", "info");
    return;
  }

  addToast(`No attendees checked in${noteSuffix}.`, "error");
}

/** Standard "N check-ins revoked (M weren't checked in)" toast for a bulk revoke-check-in
 * result — shared shape with notifyBulkCheckInResult above. */
function notifyBulkRevokeCheckInResult(
  result: { revoked: number; notAdmitted: number; blocked: number; errored: number },
  addToast: (message: string, variant?: ToastVariant) => void,
) {
  const { revoked, notAdmitted, blocked, errored } = result;
  const notes: string[] = [];
  if (notAdmitted > 0) notes.push(`${notAdmitted} weren't checked in`);
  if (blocked > 0) notes.push(`${blocked} pass no longer active`);
  if (errored > 0) notes.push(`${errored} failed unexpectedly`);
  const noteSuffix = notes.length > 0 ? ` (${notes.join(", ")})` : "";

  if (revoked > 0) {
    addToast(
      `${revoked} ${pluralize(revoked, "check-in")} revoked${noteSuffix}.`,
      errored > 0 ? "warning" : "success",
    );
    return;
  }

  // Only the clean "nobody had anything to revoke" case gets its own reassuring copy - a mix
  // with blocked/errored falls through to the generic message below, whose noteSuffix already
  // spells out every reason (code review: this branch used to fire on notAdmitted alone, so a
  // blocked-pass attendee - who WAS checked in - got misreported as "nobody was checked in").
  if (notAdmitted > 0 && blocked === 0 && errored === 0) {
    addToast("None of the selected attendees were checked in.", "info");
    return;
  }

  addToast(`No check-ins revoked${noteSuffix}.`, "error");
}

/** Standard "N items revoked" / "nothing to revoke" toast for a bulk revoke-items result —
 * extracted (not inlined in the handler) to keep handleBulkRevokeItemsSelected's own cognitive
 * complexity within Sonar's threshold, same reasoning as notifyBulkRevokePassResult above. */
function notifyBulkRevokeItemsResult(
  revokedCount: number,
  addToast: (message: string, variant?: ToastVariant) => void,
) {
  if (revokedCount > 0) {
    addToast(`${revokedCount} item${revokedCount === 1 ? "" : "s"} revoked.`, "success");
  } else {
    addToast("No issued items to revoke for the selected attendees.", "info");
  }
}

/** What a bulk revoke-pass says about the emails to the guests, when the staff member asked for them: the passes are revoked either way, so
 * emails that could not be queued are said next to the ones that were. Empty when they were not asked for. */
function guestNoticeSentence({ notified, notice_failed: failed }: { notified?: number; notice_failed?: number }): string {
  // The server sends both counts or neither.
  if (notified === undefined || failed === undefined) return "";
  const told = notified > 0 ? ` ${notified} ${notified === 1 ? "guest" : "guests"} will get an email.` : "";
  const missed = failed > 0 ? ` ${failed} ${failed === 1 ? "email" : "emails"} could not be queued.` : "";
  return told + missed;
}

/** Standard "N passes revoked (M already revoked or cancelled)" toast for a bulk revoke-pass
 * result — shared shape with notifyBulkRevokeCheckInResult above (extracted, not inlined in the
 * handler, to keep handleBulkRevokePassSelected's own cognitive complexity within Sonar's
 * threshold). */
function notifyBulkRevokePassResult(
  result: { revoked: number; skipped: number; errored: number; notified?: number; notice_failed?: number },
  addToast: (message: string, variant?: ToastVariant) => void,
) {
  const { revoked, skipped, errored } = result;
  const notes: string[] = [];
  if (skipped > 0) notes.push(`${skipped} already revoked or cancelled`);
  if (errored > 0) notes.push(`${errored} failed unexpectedly`);
  const noteSuffix = notes.length > 0 ? ` (${notes.join(", ")})` : "";

  if (revoked > 0) {
    // Not pluralize() - "pass" needs "passes", not the naive "passs" a bare +s would give.
    const toastVariant = errored > 0 || (result.notice_failed ?? 0) > 0 ? "warning" : "success";
    addToast(`${revoked} ${revoked === 1 ? "pass" : "passes"} revoked${noteSuffix}.${guestNoticeSentence(result)}`, toastVariant);
    return;
  }

  if (skipped > 0 && errored === 0) {
    addToast("All selected attendees were already revoked or cancelled.", "info");
    return;
  }

  addToast(`No passes revoked${noteSuffix}.`, "error");
}

/** Shared "N wallet passes {verb} / none had a pass" toast for a bulk wallet-lifecycle action
 * result (void / push updates / delete) - the three call sites differ only in the past-tense verb,
 * the skip reason, and the all-skipped info copy; the count/skipped/errored branching itself is
 * identical (bot review). */
function notifyBulkWalletActionResult(
  result: { count: number; skipped: number; errored: number },
  copy: { verb: string; skipReason: string; noneMessage: string },
  addToast: (message: string, variant?: ToastVariant) => void,
) {
  const { count, skipped, errored } = result;
  const { verb, skipReason, noneMessage } = copy;
  const notes: string[] = [];
  if (skipped > 0) notes.push(`${skipped} ${skipReason}`);
  if (errored > 0) notes.push(`${errored} failed unexpectedly`);
  const noteSuffix = notes.length > 0 ? ` (${notes.join(", ")})` : "";

  if (count > 0) {
    addToast(
      `${count} wallet ${count === 1 ? "pass" : "passes"} ${verb}${noteSuffix}.`,
      errored > 0 ? "warning" : "success",
    );
    return;
  }

  if (skipped > 0 && errored === 0) {
    addToast(noneMessage, "info");
    return;
  }

  addToast(`No wallet passes ${verb}${noteSuffix}.`, "error");
}

/** Body of the bulk Remove confirm dialog. The count is the selection, not the number of passes
 * that will be removed: only the voided or expired ones among them are. */
function bulkRemoveDialogMessage(selected: number): string {
  const attendees = selected === 1 ? "attendee" : "attendees";
  return `Deletes the voided or expired passes among the ${selected} selected ${attendees} from the wallet service - the pass record and history in Reports stay. This can't be undone there.`;
}

/** Inline hint of the bulk Remove dialog after some removals failed - a repeat only retries what is
 * left, since passes that were already removed are skipped. */
function bulkRemoveRetryMessage(errored: number): string {
  const passes = errored === 1 ? "pass" : "passes";
  return `${errored} ${passes} could not be removed. Try again. Passes that were already removed are not tried again.`;
}

/** Outcome of a bulk Remove: always the summary toast, then either the retry hint (some removals
 * failed - failures are safe to retry, so the selection and the dialog stay, and the list is not
 * reloaded because reloading clears the selection; the dialog's Cancel reloads instead) or the
 * normal finish. Lives outside the page component to keep its cognitive complexity in check. */
function applyBulkRemoveResult(
  result: BulkWalletRemoveResponse,
  addToast: (message: string, variant?: ToastVariant) => void,
  ui: { showRetryHint: (message: string) => void; finish: () => void },
) {
  notifyBulkWalletActionResult(
    { count: result.removed, skipped: result.skipped, errored: result.errored },
    {
      verb: "removed",
      skipReason: "had no pass, wasn't voided or expired, or was already removed",
      noneMessage: "None of the selected attendees had a voided or expired pass to remove from the provider.",
    },
    addToast,
  );
  if (result.errored > 0) {
    ui.showRetryHint(bulkRemoveRetryMessage(result.errored));
    return;
  }
  ui.finish();
}

/** Shared three-way "none found / already set / N changed" toast for a bulk field-assignment
 * result — change ticket type and change attendance status independently duplicated this exact
 * branching (bot review). `labels` lets each caller keep its own copy (e.g. quoted vs unquoted,
 * with or without a leading phrase like "attendance status") while sharing the decision logic.
 * `conflictCount` (rows a concurrent edit raced between the server's read and its per-row CAS
 * write, added alongside that fix) is surfaced as a trailing note rather than silently dropped —
 * it was passed through here unused until this pass, which also fixed the "none found" guard to
 * require conflictCount === 0 too: a fully-conflicted selection was genuinely found, just raced,
 * so it shouldn't read as "may have been removed". */
function notifyBulkAssignResult(
  result: { updatedCount: number; alreadySetCount: number; conflictCount: number },
  labels: { alreadyHave: string; setTo: string },
  addToast: (message: string, variant?: ToastVariant) => void,
) {
  const { updatedCount, alreadySetCount, conflictCount = 0 } = result;
  const conflictNote = conflictCount > 0 ? ` (${conflictCount} skipped, changed by someone else just now)` : "";

  if (updatedCount === 0 && alreadySetCount === 0 && conflictCount === 0) {
    // None of the selected ids resolved to an attendee in this event — most likely they were
    // deleted by someone else between opening the picker and clicking Apply (code review: this
    // used to fall into the "already had it" branch below, which is wrong — nothing was found
    // at all, let alone already set to the type).
    addToast("None of the selected attendees could be found. They may have been removed.", "error");
    return;
  }

  if (updatedCount === 0 && alreadySetCount === 0) {
    addToast(`No attendees were updated${conflictNote}.`, "warning");
    return;
  }

  if (updatedCount === 0) {
    addToast(`All selected attendees already have ${labels.alreadyHave}${conflictNote}.`, "info");
    return;
  }

  const alreadyNote = alreadySetCount > 0 ? ` (${alreadySetCount} already had it)` : "";
  addToast(
    `${updatedCount} attendee${updatedCount === 1 ? "" : "s"} set to ${labels.setTo}${alreadyNote}${conflictNote}`,
    "success",
  );
}

interface RunBulkActionParams<T> extends BulkActionErrorReporters {
  eventId: string | undefined;
  /** Detects the operator navigating to a different event's Attendees list before the request
   * resolves — every bulk action below skips its success/error side effects once this fires,
   * matching the guard handleBulkRemoveSelected established first (CodeRabbit review). */
  eventIdRef: RefObject<string | undefined>;
  selectedCount: number;
  setBusy: (busy: boolean) => void;
  action: (eventId: string) => Promise<T>;
  onSuccess: (result: T) => void;
}

/** Shared skeleton for the Attendees list's bulk actions (send tickets/check in/revoke check-in/
 * change ticket type/delete/revoke items/revoke pass) — SonarCloud flagged the duplication
 * between the first two of these when check-in bulk actions shipped; this extends the same
 * dedup to the rest (PO request). Bulk export deliberately stays its own function — its
 * AbortController-based cancel-in-flight lifecycle doesn't share this shape, and forcing it in
 * would need its own special-cased branch rather than reusing this one cleanly. */
async function runBulkAction<T>({
  eventId,
  eventIdRef,
  selectedCount,
  setBusy,
  action,
  onSuccess,
  ...errorReporters
}: RunBulkActionParams<T>): Promise<void> {
  if (!eventId || selectedCount === 0) return;
  const initiatingEventId = eventId;
  const isStillOnEvent = () => eventIdRef.current === initiatingEventId;
  setBusy(true);
  errorReporters.setError?.(null);
  try {
    const result = await action(initiatingEventId);
    if (!isStillOnEvent()) return;
    onSuccess(result);
  } catch (err) {
    // Busy cleanup below is unconditional regardless of isStillOnEvent() — it's this
    // component's own busy-flag state, not tied to which event initiated the request, and stays
    // stuck true forever otherwise once the operator has navigated away (CodeRabbit review).
    if (isStillOnEvent()) reportBulkActionError(err, errorReporters);
  } finally {
    setBusy(false);
  }
}

/** Starts (or restarts) polling a wallet_push job for completion, sharing one poll slot via
 * walletPushPollRef - aborts any previous poll before starting a new one. No-op when jobId is
 * null (the write didn't actually enqueue anything, e.g. every row was already at the target
 * value). Shared by every bulk action whose field is wallet-content-relevant (ticket_type,
 * company, department) - each caller's own poll/toast wiring was otherwise identical enough to
 * trip SonarCloud's new-code duplication gate (bot review). */
function startWalletPushPoll(
  eventId: string,
  jobId: string | null,
  walletPushPollRef: RefObject<AbortController | null>,
  addToast: (message: string, variant?: ToastVariant) => void,
): void {
  if (!jobId) return;
  walletPushPollRef.current?.abort();
  const ac = new AbortController();
  walletPushPollRef.current = ac;
  void pollWalletPushCompletion(eventId, jobId, addToast, { signal: ac.signal }).catch(() => {
    if (ac.signal.aborted) return;
    addToast("Could not refresh wallet push status.", "info");
  });
}

interface SendTicketsDialogProps {
  open: boolean;
  busy: boolean;
  target: "unsent" | "all";
  error: string | null;
  onTargetChange: (t: "unsent" | "all") => void;
  onConfirm: () => void;
  onClose: () => void;
}

/** Confirm bulk ticket email send with undelivered vs all attendees target. */
function SendTicketsDialog({
  open,
  busy,
  target,
  error,
  onTargetChange,
  onConfirm,
  onClose,
}: Readonly<SendTicketsDialogProps>) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap(panelRef, open, onClose);
  useOverscrollBounceGuard(scrollRef, open);

  if (!open) return null;

  return (
    <dialog open className="add-attendee-modal" aria-modal="true" aria-labelledby={titleId}>
      <ModalBackdrop onClose={busy ? undefined : onClose} />
      <div className="add-attendee-modal__panel" ref={panelRef}>
      <div className="add-attendee-modal__scroll at-flow at-scroll" ref={scrollRef}>
        <DialogHeader
          titleId={titleId}
          title="Send tickets"
          icon={<i className="ti ti-send" />}
          description="Choose who should receive a ticket email in this batch."
        />
        {error && (
          <Notice variant="error" role="alert">
            {error}
          </Notice>
        )}
        <div className="mail-field-row">
          <label className="send-tickets-radio"> {/* NOSONAR — has real accessible text via the nested strong+hint spans below */}
            <input
              type="radio"
              name="send-target"
              value="unsent"
              checked={target === "unsent"}
              disabled={busy}
              onChange={() => onTargetChange("unsent")}
            />
            <span>
              <strong>Undelivered only</strong>
              <span className="mail-field-hint">
                Skip attendees who already have a ticket email accepted, sent, delivered, or queued.
              </span>
            </span>
          </label>
          <label className="send-tickets-radio"> {/* NOSONAR — has real accessible text via the nested strong+hint spans below */}
            <input
              type="radio"
              name="send-target"
              value="all"
              checked={target === "all"}
              disabled={busy}
              onChange={() => onTargetChange("all")}
            />
            <span>
              <strong>All attendees</strong>
              <span className="mail-field-hint">
                Resend to everyone, including those who already received a ticket.
              </span>
            </span>
          </label>
        </div>
        <div className="add-attendee-modal__actions">
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant="primary" disabled={busy} loading={busy} loadingLabel="Sending…" onClick={onConfirm}>
            Send tickets
          </Button>
        </div>
      </div>
      </div>
    </dialog>
  );
}

/** Derived from RSVP_LABELS' own keys (a Record<RsvpStatus, string>) instead of a hand-typed
 * literal, so a future change to the RsvpStatus union can't silently drift out of sync here -
 * RSVP_LABELS itself fails to compile until every union member is accounted for. */
const RSVP_STATUS_OPTIONS = Object.keys(RSVP_LABELS) as RsvpStatus[];

interface CardPickerDialogProps<T> {
  open: boolean;
  busy: boolean;
  selectedCount: number;
  title: string;
  /** Used in the "Set the {fieldLabel} for N selected attendees." hint line. */
  fieldLabel: string;
  error: string | null;
  options: T[];
  getKey: (option: T) => string;
  getAriaLabel: (option: T) => string;
  renderBadge: (option: T) => ReactNode;
  value: string;
  onValueChange: (key: string) => void;
  radioGroupName: string;
  /** Apply also stays disabled with no value picked — only relevant for a dynamic, possibly-
   * empty catalog (ticket types); a fixed enum (RSVP status) always has one. */
  requireValue?: boolean;
  /** Same "don't act on reflex" pause as ConfirmDialog's own confirmDelaySeconds (identical
   * armed/countdown-bar mechanics, ported here since this dialog shape predates it) — ties the
   * Apply button, not picking a card, to the cooldown, matching every other bulk action in this
   * file (code review on #569). */
  confirmDelaySeconds?: number;
  onConfirm: () => void;
  onClose: () => void;
}

/** Pick one card from a badge-styled list for every selected attendee (real radios underneath
 * for keyboard/AT semantics) — shared by bulk Change ticket type (#521) and Change attendance
 * status, which independently duplicated this exact dialog (bot review). Errors render inline —
 * the dialog has focus, so a toast behind it would go unseen (AGENTS.md toast-vs-inline table). */
function CardPickerDialog<T>({
  open,
  busy,
  selectedCount,
  title,
  fieldLabel,
  error,
  options,
  getKey,
  getAriaLabel,
  renderBadge,
  value,
  onValueChange,
  radioGroupName,
  requireValue,
  confirmDelaySeconds,
  onConfirm,
  onClose,
}: Readonly<CardPickerDialogProps<T>>) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [armed, setArmed] = useState(confirmDelaySeconds === undefined);
  useModalFocusTrap(panelRef, open, onClose);
  useOverscrollBounceGuard(scrollRef, open);

  // Layout effect, not a plain effect — matches ConfirmDialog's own reasoning: the dialog stays
  // mounted while closed, so `armed` could still read true from the previous open, and resetting
  // before paint means a reopen never shows an enabled Apply button for a frame.
  useLayoutEffect(() => {
    if (!open || confirmDelaySeconds === undefined) return;
    setArmed(false);
    const timer = window.setTimeout(() => setArmed(true), confirmDelaySeconds * 1000);
    return () => window.clearTimeout(timer);
  }, [open, confirmDelaySeconds]);

  if (!open) return null;

  return (
    <dialog open className="add-attendee-modal" aria-modal="true" aria-labelledby={titleId}>
      <ModalBackdrop onClose={busy ? undefined : onClose} />
      <div className="add-attendee-modal__panel" ref={panelRef}>
      <div className="add-attendee-modal__scroll at-flow at-scroll" ref={scrollRef}>
        <DialogHeader
          titleId={titleId}
          title={title}
          icon={<i className="ti ti-replace" />}
          description={`Set the ${fieldLabel} for ${selectedCount} selected attendee${selectedCount === 1 ? "" : "s"}.`}
        />
        {error && (
          <Notice variant="error" role="alert">
            {error}
          </Notice>
        )}
        <div className="change-type-options">
          {options.map((option) => {
            const key = getKey(option);
            return (
              <label
                key={key}
                className={`change-type-option${value === key ? " change-type-option--selected" : ""}`}
              >
                {/* Real radio for keyboard/AT semantics — visually the card is the control. */}
                <input
                  type="radio"
                  name={radioGroupName}
                  className="sr-only"
                  value={key}
                  checked={value === key}
                  disabled={busy}
                  onChange={() => onValueChange(key)}
                  aria-label={getAriaLabel(option)}
                />
                {renderBadge(option)}
                {value === key && (
                  <i className="ti ti-check change-type-option__check" aria-hidden="true" />
                )}
              </label>
            );
          })}
        </div>
        <div className="change-type-actions">
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <span className="confirm-dialog__confirm-wrap">
            <Tooltip
              content={
                !armed && confirmDelaySeconds !== undefined
                  ? `Please wait ${confirmDelaySeconds}s before confirming`
                  : undefined
              }
            >
              <Button
                type="button"
                variant="primary"
                disabled={busy || !armed || (requireValue ? !value : false)}
                loading={busy}
                onClick={onConfirm}
              >
                Apply
              </Button>
            </Tooltip>
            {!armed && confirmDelaySeconds !== undefined && (
              <span className="confirm-dialog__arm-track" aria-hidden="true">
                <span
                  className="confirm-dialog__arm-bar"
                  style={{ animationDuration: `${confirmDelaySeconds}s` }}
                />
              </span>
            )}
          </span>
        </div>
      </div>
      </div>
    </dialog>
  );
}

interface BulkTextFieldDialogProps {
  open: boolean;
  busy: boolean;
  selectedCount: number;
  title: string;
  /** Used in the "Set the {fieldLabel} for N selected attendees." hint line - lowercase,
   * mid-sentence, same convention as CardPickerDialog's own fieldLabel above. */
  fieldLabel: string;
  /** The text input's own label, e.g. "Company" - capitalized, standalone, unlike fieldLabel. */
  inputLabel: string;
  placeholder?: string;
  error: string | null;
  value: string;
  onValueChange: (value: string) => void;
  onConfirm: () => void;
  onClose: () => void;
}

/** Type one value and apply it to every selected attendee at once - shared by bulk "Set company"
 * and "Set department", which would otherwise be two near-identical dialogs. A plain, reversible
 * profile edit (unlike Delete or Revoke), so this gets its own small modal instead of ConfirmDialog
 * - same reasoning as DeviceLabelEditModal/UserEditModal (AGENTS.md toast-vs-inline table reserves
 * ConfirmDialog for destructive/irreversible confirmations). Apply stays disabled until the typed
 * value is non-empty - the frontend only offers *setting* a value in bulk, not clearing one. */
function BulkTextFieldDialog({
  open,
  busy,
  selectedCount,
  title,
  fieldLabel,
  inputLabel,
  placeholder,
  error,
  value,
  onValueChange,
  onConfirm,
  onClose,
}: Readonly<BulkTextFieldDialogProps>) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap(panelRef, open, onClose);
  useOverscrollBounceGuard(scrollRef, open);

  if (!open) return null;

  const trimmed = value.trim();

  return (
    <dialog open className="add-attendee-modal" aria-modal="true" aria-labelledby={titleId}>
      <ModalBackdrop />
      <div className="add-attendee-modal__panel add-attendee-modal__panel--w420" ref={panelRef}>
      <div className="add-attendee-modal__scroll at-flow at-scroll" ref={scrollRef}>
        <DialogHeader
          titleId={titleId}
          title={title}
          icon={<i className="ti ti-pencil" />}
          description={`Set the ${fieldLabel} for ${selectedCount} selected attendee${selectedCount === 1 ? "" : "s"}.`}
        />
        {error && (
          <Notice variant="error" role="alert">
            {error}
          </Notice>
        )}
        <Input
          label={inputLabel}
          value={value}
          disabled={busy}
          onChange={(e) => onValueChange(e.target.value)}
          maxLength={200}
          placeholder={placeholder}
          autoComplete="off"
        />
        <div className="change-type-actions">
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant="primary" disabled={busy || !trimmed} loading={busy} onClick={onConfirm}>
            Apply
          </Button>
        </div>
      </div>
      </div>
    </dialog>
  );
}

/** Header "Send tickets" menu item's disabled-reason tooltip — mirrors AttendeesTable's own
 * bulkSendTicketsTooltip (Sonar S3358: was a nested ternary). */
function headerSendTicketsTooltip(archived: boolean, mailConfigured: boolean | undefined): string | undefined {
  if (archived) return ARCHIVED_ACTION_TOOLTIP;
  if (mailConfigured === false) {
    return "No mail transport configured for this event. Set one up in Event Settings → Mailing.";
  }
  return undefined;
}

interface HeaderMoreMenuProps {
  archived: boolean;
  onImport: () => void;
  sendBusy: boolean;
  mailConfigured: boolean | undefined;
  onSendTickets: () => void;
  isDesktop: boolean;
  exportingFormat: ExportFormat | null;
  /** True while the list the export would cover is empty (no attendees, or none match the filters). */
  nothingToExport: boolean;
  onExport: (format: ExportFormat) => void;
  walletPlatforms: EnabledWalletPlatforms;
  /** Whether the event actually has a wallet template + decryptable API key - distinct from
   * walletPlatforms.any (the platform toggles), which can be true with nothing configured yet.
   * Gates "Push updates" alongside walletPlatforms.any so the item isn't offered when every click
   * would deterministically 409 wallet_not_configured (bot review), and "Refresh status" on its
   * own, since that only reads from the provider and works with the Wallet switch off. */
  walletConfigured: boolean;
  onTriggerEventWidePush: () => void;
  eventWidePushBusy: boolean;
  onTriggerEventWideRefreshStatus: () => void;
  eventWideRefreshStatusBusy: boolean;
  onTriggerEventWideVoidActive: () => void;
  eventWideVoidActiveBusy: boolean;
  onTriggerEventWideRemoveInactive: () => void;
  eventWideRemoveInactiveBusy: boolean;
}

/** Header "More" menu — bundles Import and Send tickets behind one compact button, keeping
 * "+ Add attendee" and Export as their own standalone buttons on desktop (4 separate buttons
 * crowded the header there and didn't fit at all on mobile). Below 768px, Export's 3 formats
 * fold into this same menu too (its own standalone button is hidden there, AttendeesPage.tsx) —
 * that leaves only "+ Add"/"More" as standalone buttons, few enough to sit beside the
 * "Attendees" title instead of wrapping onto their own row underneath it (PO review, matching
 * Reports'/Check-in's single-action-button-beside-the-title pattern). Reuses the same
 * .more-actions-menu / MoreActionsMenuItem visual pattern already established for the
 * selection bulk bar's own "More actions" menu below, instead of inventing a second style for
 * the same idea. */
function HeaderMoreMenu({
  archived,
  onImport,
  sendBusy,
  mailConfigured,
  onSendTickets,
  isDesktop,
  exportingFormat,
  nothingToExport,
  onExport,
  walletPlatforms,
  walletConfigured,
  onTriggerEventWidePush,
  eventWidePushBusy,
  onTriggerEventWideRefreshStatus,
  eventWideRefreshStatusBusy,
  onTriggerEventWideVoidActive,
  eventWideVoidActiveBusy,
  onTriggerEventWideRemoveInactive,
  eventWideRemoveInactiveBusy,
}: Readonly<HeaderMoreMenuProps>) {
  const { open, setOpen, panelStyle, rootRef, triggerRef, panelRef } = useDropdownMenu<HTMLButtonElement>({
    align: "end",
  });

  return (
    <div className="more-actions-menu" ref={rootRef}>
      <Button
        ref={triggerRef}
        type="button"
        variant="secondary"
        hasMenu
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {/* Shortened below 768px, same convention as the selection bulk bar's own "More
         * actions" button (BulkMoreActionsMenu, attendees.css). */}
        {isDesktop ? "More actions" : "More"}
      </Button>
      {open && (
        <div className="more-actions-menu__panel at-scroll" role="menu" ref={panelRef} style={panelStyle}>
          <MoreActionsMenuItem
            icon="upload"
            label="Import"
            hint="Upload a CSV or XLSX file"
            disabled={archived}
            tooltip={archived ? ARCHIVED_ACTION_TOOLTIP : undefined}
            onClick={() => {
              setOpen(false);
              onImport();
            }}
          />
          <MoreActionsMenuItem
            icon="send"
            label="Send tickets"
            hint="Email tickets to unsent attendees"
            disabled={archived || sendBusy || mailConfigured === false}
            tooltip={headerSendTicketsTooltip(archived, mailConfigured)}
            onClick={() => {
              setOpen(false);
              onSendTickets();
            }}
          />
          {/* One divider for both wallet actions, not one each - they're a single group
           * (same convention as BulkMoreActionsMenu's wallet section, AttendeesTable.tsx). Push
           * updates needs a wallet platform to still be on AND the event configured; Refresh status
           * only reads from the provider, so it needs only the event's credentials - it stays
           * available with the Wallet switch off (bot review). Every item needs the event configured, so the
           * group, and its divider, is shown only then (a platform on alone would leave a divider with nothing under it). */}
          {walletConfigured && (
            <>
              <hr className="more-actions-menu__divider" />
              {walletPlatforms.any && walletConfigured && (
                <MoreActionsMenuItem
                  icon="refresh-dot"
                  label="Push updates"
                  loading={eventWidePushBusy}
                  hint="Send the latest details to every installed pass"
                  disabled={archived || eventWidePushBusy}
                  tooltip={archived ? ARCHIVED_ACTION_TOOLTIP : undefined}
                  onClick={() => {
                    setOpen(false);
                    onTriggerEventWidePush();
                  }}
                />
              )}
              {walletConfigured && (
                <>
                  <MoreActionsMenuItem
                    icon="cloud-download"
                    label="Refresh status"
                    loading={eventWideRefreshStatusBusy}
                    hint="Get the latest status of every active pass"
                    disabled={eventWideRefreshStatusBusy}
                    onClick={() => {
                      setOpen(false);
                      onTriggerEventWideRefreshStatus();
                    }}
                  />
                  <MoreActionsMenuItem
                    icon="wallet-off"
                    variant="warning"
                    label="Void active passes"
                    loading={eventWideVoidActiveBusy}
                    loadingLabel="Voiding passes…"
                    hint="Make every active wallet pass invalid"
                    disabled={eventWideVoidActiveBusy}
                    onClick={() => {
                      setOpen(false);
                      onTriggerEventWideVoidActive();
                    }}
                  />
                  <MoreActionsMenuItem
                    icon="cloud-off"
                    variant="danger"
                    label="Remove inactive passes"
                    loading={eventWideRemoveInactiveBusy}
                    loadingLabel="Removing passes…"
                    hint="Delete voided or expired passes from the wallet service"
                    disabled={eventWideRemoveInactiveBusy}
                    onClick={() => {
                      setOpen(false);
                      onTriggerEventWideRemoveInactive();
                    }}
                  />
                </>
              )}
            </>
          )}
          {!isDesktop && (
            <>
              <p className="more-actions-menu__group" id="attendees-export-group">Export</p>
              <fieldset className="more-actions-menu__fieldset" aria-labelledby="attendees-export-group">
              {EXPORT_FORMATS.map((format) => (
                <MoreActionsMenuItem
                  key={format.key}
                  icon={format.icon}
                  label={format.label}
                  hint={format.hint}
                  disabled={exportingFormat !== null || nothingToExport}
                  tooltip={nothingToExport ? NOTHING_TO_EXPORT_TOOLTIP : undefined}
                  onClick={() => {
                    setOpen(false);
                    onExport(format.key);
                  }}
                />
              ))}
              </fieldset>
            </>
          )}
        </div>
      )}
    </div>
  );
}

type ExportFormat = "xlsx" | "csv" | "pdf";

interface ExportMenuProps {
  exportingFormat: ExportFormat | null;
  nothingToExport: boolean;
  onExport: (format: ExportFormat) => void;
}

const NOTHING_TO_EXPORT_TOOLTIP = "No attendees to export.";

const EXPORT_FORMATS: { key: ExportFormat; label: string; icon: string; hint: string }[] = [
  { key: "xlsx", label: "Excel", icon: "table", hint: ".xlsx workbook" },
  { key: "csv", label: "Spreadsheet", icon: "file-text", hint: ".csv, opens in any app" },
  { key: "pdf", label: "PDF document", icon: "file-type-pdf", hint: ".pdf, ready to print" },
];

/** Single "Export" entry point — opens a small menu for XLSX/CSV/PDF, replacing three separate buttons. */
function ExportMenu({ exportingFormat, nothingToExport, onExport }: Readonly<ExportMenuProps>) {
  const { open, setOpen, close, panelStyle, rootRef, triggerRef, panelRef } = useDropdownMenu<HTMLButtonElement>({
    align: "end",
  });
  // The menu can be open before the first answer: when that answer is an empty list, it closes.
  useEffect(() => {
    if (nothingToExport) setOpen(false);
  }, [nothingToExport, setOpen]);

  return (
    <div className="attendees-export-menu" ref={rootRef}>
      {/* Export is not an edit, so an archived event still exports: no event is passed, only the reason. */}
      <ArchivedGuard
        event={null}
        reasonId="export-attendees-reason"
        disabled={nothingToExport}
        tooltip={NOTHING_TO_EXPORT_TOOLTIP}
      >
        {(guard) => (
          <Button
            ref={triggerRef}
            type="button"
            variant="secondary"
            icon={<i className="ti ti-download" aria-hidden="true" />}
            hasMenu
            aria-haspopup="menu"
            aria-expanded={open}
            {...guard}
            disabled={guard.disabled || exportingFormat !== null}
            loading={exportingFormat !== null}
            onClick={() => setOpen((o) => !o)}
          >
            Export
          </Button>
        )}
      </ArchivedGuard>
      {open && (
        <div className="attendees-export-menu__panel" role="menu" ref={panelRef} style={panelStyle}>
          {EXPORT_FORMATS.map((format) => (
            <button
              key={format.key}
              type="button"
              role="menuitem"
              className="attendees-export-menu__item"
              onClick={() => {
                close();
                onExport(format.key);
              }}
            >
              <span className="attendees-export-menu__item-icon">
                <i className={`ti ti-${format.icon}`} aria-hidden="true" />
              </span>
              <span className="attendees-export-menu__item-text">
                <strong>{format.label}</strong>
                <span>{format.hint}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface LoadListErrorContext {
  setItems: (items: AttendeeRowDto[]) => void;
  setTotal: (total: number) => void;
  setLoadError: (message: string | null) => void;
  reportApiError: (status: number) => void;
  /** The 30 second limit ran out: the request was abandoned, which is a failure to retry, not a page that left. */
  timedOut: boolean;
}

/** The catch-block error handling for loadList's fetch — split out to keep that function's
 * cognitive complexity under SonarCloud's threshold (bot review), matching the same extraction
 * pattern as reportBulkActionError/runBulkAction above. */
function reportLoadListError(err: unknown, ctx: LoadListErrorContext): void {
  const { setItems, setTotal, setLoadError, reportApiError, timedOut } = ctx;
  if (!timedOut && err instanceof DOMException && err.name === "AbortError") return;
  setItems([]);
  setTotal(0);
  if (timedOut) {
    setLoadError(`Could not load attendees. ${LOAD_TIMEOUT_MESSAGE}`);
    return;
  }
  if (!(err instanceof ApiError)) {
    setLoadError("Could not load attendees.");
    return;
  }
  reportApiError(err.status);
  if (err.status === 401) {
    const next = encodeURIComponent(window.location.pathname);
    goToLogin(`/login?next=${next}`);
    return;
  }
  setLoadError(err.status === 403 ? "You do not have access to this event." : "Could not load attendees.");
}

export function AttendeesPage() {
  const { eventId } = useParams();
  const { event, refreshEvent } = useOutletContext<{
    event: EventDto;
    refreshEvent?: () => Promise<void>;
  }>();
  const walletPlatforms = enabledWalletPlatforms(event);
  const navigate = useNavigate();
  const { addToast } = useToast();
  const { reportApiError } = useConnectionState();
  const isDesktop = useIsDesktop();
  const listAbortRef = useRef<AbortController | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const bulkExportAbortRef = useRef<AbortController | null>(null);
  /** Guards handleBulkRemoveSelected against completing after the operator has navigated to a
   * different event's Attendees list while the request was still in flight (CodeRabbit review). */
  const eventIdRef = useRef(eventId);
  eventIdRef.current = eventId;

  /** Detached bulk-send status polls; abort on event change / unmount so toasts stay on-context. */
  const headerSendPollRef = useRef<AbortController | null>(null);
  const selectedSendPollRef = useRef<AbortController | null>(null);
  /** Detached wallet_push job poll (bulk ticket-type change), same reasoning. */
  const walletPushPollRef = useRef<AbortController | null>(null);
  /** Detached wallet_refresh_status job poll (header "Refresh status"), same reasoning. */
  const walletRefreshStatusPollRef = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => {
      headerSendPollRef.current?.abort();
      headerSendPollRef.current = null;
      selectedSendPollRef.current?.abort();
      selectedSendPollRef.current = null;
      walletPushPollRef.current?.abort();
      walletPushPollRef.current = null;
      walletRefreshStatusPollRef.current?.abort();
      walletRefreshStatusPollRef.current = null;
    };
  }, [eventId]);

  const [items, setItems] = useState<AttendeeRowDto[]>([]);
  const [total, setTotal] = useState(0);
  // Erased entries are left out of the list unless asked for; the count is event-wide.
  const [showErased, setShowErased] = useState(false);
  const [erasedCount, setErasedCount] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "admitted" | "not_admitted">("all");
  const [rsvpStatusFilter, setRsvpStatusFilter] = useState<RsvpStatus[]>([]);
  const [mailStatusFilter, setMailStatusFilter] = useState<AttendeeMailStatusFilter[]>([]);
  const [ticketTypeFilter, setTicketTypeFilter] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<AttendeeSortBy>("name");
  const [sortDir, setSortDir] = useState<AttendeeSortDir>("asc");
  const [ticketTypes, setTicketTypes] = useState<TicketTypeDto[]>([]);
  const [ticketTypesError, setTicketTypesError] = useState<string | null>(null);
  const ticketTypesRetry = useRetry();
  const { token: ticketTypesToken, begin: beginTicketTypes, end: endTicketTypes } = ticketTypesRetry;
  const [customFields, setCustomFields] = useState<EventCustomFieldDto[]>([]);
  const [customFieldsError, setCustomFieldsError] = useState<string | null>(null);
  const customFieldsRetry = useRetry();
  const { token: customFieldsToken, begin: beginCustomFields, end: endCustomFields } = customFieldsRetry;
  // select/boolean fields: source_field -> selected option values (empty/absent = no filter).
  const [customFieldSelectValues, setCustomFieldSelectValues] = useState<Record<string, string[]>>({});
  // text fields: source_field -> contains-text query, committed after the same debounce as the
  // main search box (below), not on every keystroke.
  const [customFieldTextInputs, setCustomFieldTextInputs] = useState<Record<string, string>>({});
  const [customFieldTextQueries, setCustomFieldTextQueries] = useState<Record<string, string>>({});
  // Per-field debounce timers for customFieldTextInputs (declared here so both the eventId reset
  // effect and the debounce-commit effect below can reach them) - see the debounce effect's own
  // comment for why this can't just be `useEffect(..., [customFieldTextInputs])` alone.
  const customFieldDebounceTimersRef = useRef<Record<string, number>>({});
  const prevCustomFieldTextInputsRef = useRef<Record<string, string>>({});
  // Only the count is ever used (gates the bulk "Revoke items" action) — no need to hold onto
  // the full item catalog here, unlike ticketTypes above (whose labels/colors ARE rendered).
  const [eventItemCount, setEventItemCount] = useState(0);
  const [eventItemsError, setEventItemsError] = useState<string | null>(null);
  const eventItemsRetry = useRetry();
  const { token: eventItemsToken, begin: beginEventItems, end: endEventItems } = eventItemsRetry;
  const [exportingFormat, setExportingFormat] = useState<ExportFormat | null>(null);
  const [loading, setLoading] = useState(true);
  // True once the very first fetch (success or failure) has settled - distinguishes the
  // real first-load skeleton from a later filter/search landing on zero matches, which
  // should dim in place like any other refetch instead of flashing the skeleton again.
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [sendTicketsOpen, setSendTicketsOpen] = useState(false);
  const [sendTarget, setSendTarget] = useState<"unsent" | "all">("unsent");
  const [sendBusy, setSendBusy] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [bulkSendBusy, setBulkSendBusy] = useState(false);
  const [bulkSendConfirmOpen, setBulkSendConfirmOpen] = useState(false);
  const [bulkCheckInBusy, setBulkCheckInBusy] = useState(false);
  const [bulkCheckInConfirmOpen, setBulkCheckInConfirmOpen] = useState(false);
  const [bulkRevokeCheckInBusy, setBulkRevokeCheckInBusy] = useState(false);
  const [bulkRevokeCheckInConfirmOpen, setBulkRevokeCheckInConfirmOpen] = useState(false);
  const [bulkRevokeCheckInError, setBulkRevokeCheckInError] = useState<string | null>(null);
  const [bulkExportBusy, setBulkExportBusy] = useState(false);
  const [changeTypeOpen, setChangeTypeOpen] = useState(false);
  const [changeTypeBusy, setChangeTypeBusy] = useState(false);
  const [changeTypeError, setChangeTypeError] = useState<string | null>(null);
  const [changeTypeValue, setChangeTypeValue] = useState("");
  const [changeRsvpOpen, setChangeRsvpOpen] = useState(false);
  const [changeRsvpBusy, setChangeRsvpBusy] = useState(false);
  const [changeRsvpError, setChangeRsvpError] = useState<string | null>(null);
  const [changeRsvpValue, setChangeRsvpValue] = useState<RsvpStatus>("confirmed");
  const [setCompanyOpen, setSetCompanyOpen] = useState(false);
  const [setCompanyBusy, setSetCompanyBusy] = useState(false);
  const [setCompanyError, setSetCompanyError] = useState<string | null>(null);
  const [setCompanyValue, setSetCompanyValue] = useState("");
  const [setDepartmentOpen, setSetDepartmentOpen] = useState(false);
  const [setDepartmentBusy, setSetDepartmentBusy] = useState(false);
  const [setDepartmentError, setSetDepartmentError] = useState<string | null>(null);
  const [setDepartmentValue, setSetDepartmentValue] = useState("");
  const [bulkRemoveBusy, setBulkRemoveBusy] = useState(false);
  const [bulkRemoveConfirmOpen, setBulkRemoveConfirmOpen] = useState(false);
  const [bulkRemoveError, setBulkRemoveError] = useState<string | null>(null);
  const [bulkEraseBusy, setBulkEraseBusy] = useState(false);
  const [bulkEraseConfirmOpen, setBulkEraseConfirmOpen] = useState(false);
  const [bulkEraseError, setBulkEraseError] = useState<string | null>(null);
  const [bulkRevokeItemsBusy, setBulkRevokeItemsBusy] = useState(false);
  const [bulkRevokeItemsConfirmOpen, setBulkRevokeItemsConfirmOpen] = useState(false);
  const [bulkRevokeItemsError, setBulkRevokeItemsError] = useState<string | null>(null);
  const [bulkRevokePassBusy, setBulkRevokePassBusy] = useState(false);
  const [bulkRevokePassConfirmOpen, setBulkRevokePassConfirmOpen] = useState(false);
  const [bulkRevokePassError, setBulkRevokePassError] = useState<string | null>(null);
  // "Tell the guests by email" of the dialog: off every time it opens (D-B8).
  const [bulkRevokePassNotify, setBulkRevokePassNotify] = useState(false);
  const [bulkVoidWalletBusy, setBulkVoidWalletBusy] = useState(false);
  const [bulkVoidWalletConfirmOpen, setBulkVoidWalletConfirmOpen] = useState(false);
  const [bulkVoidWalletError, setBulkVoidWalletError] = useState<string | null>(null);
  const [bulkReissueWalletBusy, setBulkReissueWalletBusy] = useState(false);
  const [bulkReissueWalletConfirmOpen, setBulkReissueWalletConfirmOpen] = useState(false);
  const [bulkReissueWalletError, setBulkReissueWalletError] = useState<string | null>(null);
  const [bulkRefreshWalletStatusBusy, setBulkRefreshWalletStatusBusy] = useState(false);
  const [bulkDeleteWalletBusy, setBulkDeleteWalletBusy] = useState(false);
  const [bulkDeleteWalletConfirmOpen, setBulkDeleteWalletConfirmOpen] = useState(false);
  const [bulkDeleteWalletError, setBulkDeleteWalletError] = useState<string | null>(null);
  const [bulkRemoveWalletBusy, setBulkRemoveWalletBusy] = useState(false);
  const [bulkRemoveWalletConfirmOpen, setBulkRemoveWalletConfirmOpen] = useState(false);
  const [bulkRemoveWalletError, setBulkRemoveWalletError] = useState<string | null>(null);
  const [eventWidePushBusy, setEventWidePushBusy] = useState(false);
  const eventWidePushConfirm = useEventScopedConfirm(eventId);
  const [eventWideRefreshStatusBusy, setEventWideRefreshStatusBusy] = useState(false);
  const eventWideRefreshStatusConfirm = useEventScopedConfirm(eventId);
  const [reloadToken, setReloadToken] = useState(0);
  const reloadList = useCallback(() => setReloadToken((n) => n + 1), []);
  // What a Try again deleted at the provider is shown in the rows at once, so a read that fails afterwards cannot make
  // it look lost.
  const afterWalletRetry = useCallback(
    (result: EraseAttendeesResponse) => {
      setItems((current) => rowsWithPassesRemoved(current, new Set(result.wallet_removed_ids), new Date().toISOString()));
      reloadList();
    },
    [reloadList],
  );
  const eraseWalletResult = useEraseWalletResult({ scopeKey: eventId, onSettled: afterWalletRetry });
  const eventWideVoidActive = useWalletVoidActive({
    eventId,
    addToast,
    reportApiError,
    onFinished: () => setReloadToken((n) => n + 1),
  });
  const eventWideRemoveInactive = useWalletRemoveInactive({
    eventId,
    addToast,
    reportApiError,
    onFinished: () => setReloadToken((n) => n + 1),
  });

  // Another event starts with its erased entries hidden.
  useEffect(() => {
    setShowErased(false);
    setErasedCount(0);
  }, [eventId]);

  // Lets the debounce timer below compare against the *currently committed* search value
  // without adding `searchQuery` itself as a dependency (which would reschedule this effect
  // on every unrelated re-render that changes it, e.g. a status/type/RSVP filter reload).
  const committedSearchRef = useRef(searchQuery);
  useEffect(() => {
    committedSearchRef.current = searchQuery;
  });

  useEffect(() => {
    const t = window.setTimeout(() => {
      const trimmed = searchInput.trim();
      // A no-op tick - mount with an empty search box, or typing back to the already-committed
      // value inside the debounce window - must not touch page/query: unconditionally calling
      // setPage(1) here fires once on every mount (nothing to debounce yet) and can reset the
      // page out from under an operator who paginates within DEBOUNCE_MS of opening the list.
      if (trimmed === committedSearchRef.current) return;
      setSearchQuery(trimmed);
      setPage(1);
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    if (!eventId) return;
    // Functional form so an already-empty filter bails out to the same array reference instead
    // of a fresh `[]` - a new reference here would change `loadList`'s own identity and re-fire
    // it, doubling the initial fetch (a plain `useState("")` reset couldn't do this: primitives
    // compare by value, so setting the same "" was already a no-op).
    setTicketTypeFilter((current) => (current.length === 0 ? current : []));
    setTicketTypes([]);
    // A retry keeps its error, and the busy Retry next to it, on screen until the answer is in.
    if (!beginTicketTypes()) setTicketTypesError(null);
    const ac = new AbortController();
    fetchTicketTypes(eventId, ac.signal)
      .then((types) => {
        if (ac.signal.aborted) return;
        setTicketTypes(types);
        setTicketTypesError(null);
      })
      .catch((err: unknown) => {
        if (ac.signal.aborted) return;
        setTicketTypes([]);
        setTicketTypesError(operatorApiErrorMessage(err, "Could not load types."));
      })
      .finally(() => {
        if (!ac.signal.aborted) endTicketTypes();
      });
    return () => ac.abort();
  }, [eventId, ticketTypesToken, beginTicketTypes, endTicketTypes]);

  useEffect(() => {
    if (!eventId) return;
    // Same functional-bailout reasoning as ticketTypeFilter above - a fresh `{}` reference on an
    // eventId change would otherwise re-fire loadList a second time for nothing.
    setCustomFieldSelectValues((current) => (Object.keys(current).length === 0 ? current : {}));
    setCustomFieldTextInputs((current) => (Object.keys(current).length === 0 ? current : {}));
    setCustomFieldTextQueries((current) => (Object.keys(current).length === 0 ? current : {}));
    // A pending debounce timer from the previous event's text field(s) would otherwise fire after
    // this reset and write a stale cf_<source_field> query the new event's fields don't expect.
    Object.values(customFieldDebounceTimersRef.current).forEach((t) => window.clearTimeout(t));
    customFieldDebounceTimersRef.current = {};
    prevCustomFieldTextInputsRef.current = {};
    // Same reference-churn concern as ticketTypeFilter above, but for `customFields` itself, not
    // just the selected filter values - it feeds customFieldParams below, which is itself a
    // loadList dependency, so a fresh `[]` here (or from the resolved fetch, when it happens to
    // also come back empty) would double-fire loadList the same way an unguarded array reset did.
    setCustomFields((current) => (current.length === 0 ? current : []));
    if (!beginCustomFields()) setCustomFieldsError(null);
    const ac = new AbortController();
    fetchEventCustomFields(eventId, ac.signal)
      // The list holds the guests' own answers: a question about a companion is answered into another row. A sensitive
      // question has no filter: the server ignores it, and a box that does nothing would only mislead (D-E6).
      .then((all) => guestQuestions(all).filter((field) => field.sensitive !== true))
      .then((fields) => {
        if (ac.signal.aborted) return;
        setCustomFields((current) => (current.length === 0 && fields.length === 0 ? current : fields));
        setCustomFieldsError(null);
      })
      .catch((err: unknown) => {
        if (ac.signal.aborted) return;
        setCustomFields((current) => (current.length === 0 ? current : []));
        setCustomFieldsError(operatorApiErrorMessage(err, "Could not load custom fields."));
      })
      .finally(() => {
        if (!ac.signal.aborted) endCustomFields();
      });
    return () => ac.abort();
  }, [eventId, customFieldsToken, beginCustomFields, endCustomFields]);

  // Commits each custom text field's typed value to its own query after the same pause the main
  // search box uses, one independent timer per field so typing in one doesn't reset another's -
  // re-arming every field's timer on every keystroke (they all live in one `customFieldTextInputs`
  // object, so any field's change gives the whole object a new reference) would have kept
  // resetting field B's countdown for as long as the user kept typing into field A. Only the
  // field whose own value actually changed since the last render gets a fresh timer; every other
  // field's already-scheduled one is left running.
  useEffect(() => {
    const previous = prevCustomFieldTextInputsRef.current;
    for (const [sourceField, value] of Object.entries(customFieldTextInputs)) {
      if (previous[sourceField] === value) continue;
      window.clearTimeout(customFieldDebounceTimersRef.current[sourceField]);
      customFieldDebounceTimersRef.current[sourceField] = window.setTimeout(() => {
        const trimmed = value.trim();
        setCustomFieldTextQueries((current) =>
          current[sourceField] === trimmed ? current : { ...current, [sourceField]: trimmed },
        );
        setPage(1);
      }, DEBOUNCE_MS);
    }
    prevCustomFieldTextInputsRef.current = customFieldTextInputs;
  }, [customFieldTextInputs]);
  // Unmount only - each keystroke's effect above already clears the one timer it replaces.
  useEffect(
    () => () => {
      Object.values(customFieldDebounceTimersRef.current).forEach((t) => window.clearTimeout(t));
    },
    [],
  );

  useEffect(() => {
    if (!eventId) return;
    setEventItemCount(0);
    if (!beginEventItems()) setEventItemsError(null);
    const ac = new AbortController();
    fetchEventItems(eventId, ac.signal)
      .then((fetchedItems) => {
        if (ac.signal.aborted) return;
        setEventItemCount(fetchedItems.length);
        setEventItemsError(null);
      })
      .catch((err: unknown) => {
        if (ac.signal.aborted) return;
        setEventItemCount(0);
        setEventItemsError(operatorApiErrorMessage(err, "Could not load items."));
      })
      .finally(() => {
        if (!ac.signal.aborted) endEventItems();
      });
    return () => ac.abort();
  }, [eventId, eventItemsToken, beginEventItems, endEventItems]);

  // Whether the header "Send tickets" button should work at all — shared with the Attendee
  // Detail page's "Resend ticket" gate via useMailConfigured.
  const mailConfigured = useMailConfigured(eventId);

  // One `cf_<source_field>` query param key per custom field with an active filter, its value(s)
  // sent as repeated occurrences of that key (one per selected option) rather than comma-joined
  // like ticket_type/rsvp_status/mail_status - those are fixed enum/slug values that can never
  // contain a comma by construction, but a select option is free admin-typed text and can, which
  // a joined value would then need an escape scheme to split back apart (see attendeesListQuery's
  // own `.append()`, one call per value). A text field's contains-query is a single-element array.
  const customFieldParams = useMemo(() => {
    const params: Record<string, string[]> = {};
    for (const field of customFields) {
      if (isFreeInputCustomFieldType(field.type)) {
        const text = customFieldTextQueries[field.source_field];
        if (text) params[`cf_${field.source_field}`] = [text];
      } else {
        const values = customFieldSelectValues[field.source_field];
        if (values && values.length > 0) params[`cf_${field.source_field}`] = values;
      }
    }
    return params;
  }, [customFields, customFieldSelectValues, customFieldTextQueries]);

  // Which filters a list answer is for, so a zero total is only trusted for the filters it was read with.
  const listFilterKey = useMemo(
    () =>
      JSON.stringify([searchQuery, statusFilter, ticketTypeFilter, rsvpStatusFilter, mailStatusFilter, customFieldParams, showErased]),
    [searchQuery, statusFilter, ticketTypeFilter, rsvpStatusFilter, mailStatusFilter, customFieldParams, showErased],
  );
  const [totalFilterKey, setTotalFilterKey] = useState("");

  const loadList = useCallback(async () => {
    if (!eventId) return;

    listAbortRef.current?.abort();
    const ac = new AbortController();
    listAbortRef.current = ac;
    // The 30 second limit of AGENTS.md "Admin SPA loading and busy states": a request that never answers ends in an error
    // with a Retry, not in a skeleton (or a dimmed list) for ever. `ac` stays the page's own signal (a newer request, or
    // leaving the page, aborts it and stays silent).
    const limit = loadWithTimeout(ac.signal);

    setLoading(true);
    setSelectedIds(new Set());
    try {
      const data = await fetchEventAttendees(
        eventId,
        {
          page,
          pageSize,
          q: searchQuery || undefined,
          status: statusFilter,
          ticket_type: ticketTypeFilter,
          rsvp_status: rsvpStatusFilter,
          mail_status: mailStatusFilter,
          customFieldParams,
          includeErased: showErased,
          sortBy,
          sortDir,
        },
        limit.signal,
      );
      if (ac.signal.aborted) return;
      const lastPage = Math.max(1, Math.ceil(data.total / pageSize));
      if (data.items.length === 0 && page > lastPage) {
        // The page was emptied from under us (an erasure, a delete): step back to the last one that exists
        // instead of saying "No matches" for a list that has rows.
        setPage(lastPage);
        return;
      }
      setItems(data.items);
      setTotal(data.total);
      setTotalFilterKey(listFilterKey);
      setErasedCount(data.erased_count ?? 0);
      setLoadError(null);
    } catch (err) {
      reportLoadListError(err, { setItems, setTotal, setLoadError, reportApiError, timedOut: limit.timedOut() && !ac.signal.aborted });
    } finally {
      limit.done();
      if (!ac.signal.aborted) {
        setLoading(false);
        setHasLoadedOnce(true);
      }
    }
  }, [
    eventId,
    page,
    pageSize,
    searchQuery,
    statusFilter,
    ticketTypeFilter,
    rsvpStatusFilter,
    mailStatusFilter,
    customFieldParams,
    showErased,
    listFilterKey,
    sortBy,
    sortDir,
    reportApiError,
  ]);

  useEffect(() => {
    void loadList();
    return () => listAbortRef.current?.abort();
  }, [loadList, reloadToken]);

  // The Retry of a failed list keeps the error and its busy button on screen until the answer is in. Without it the table
  // takes their place at the click, in "refresh" mode with no rows, and says "No attendees yet" for a list that has not
  // answered (and the Retry that held the keyboard focus is gone).
  const listFailure = useRetryKeepingError(loadError, loadList);

  // EventLayout stays mounted across in-event navigation and only re-fetches its own event on an
  // eventId change, so its cached seats_in_use can be wrong by the time this page (re-)
  // mounts, in two different ways: (1) reached via the events picker, whose EventCard snapshot
  // never computes seats_in_use at all (only the single-event fetch does); (2) reached
  // by navigating back from a sibling route (e.g. AttendeeDetailPage deleting or restoring an
  // attendee) that changed the capacity-consuming population without refreshing the layout's
  // event. Unconditionally refreshing once per mount covers both, rather than trying to track
  // "is this specific count stale" or teach every capacity-changing sibling mutation to refresh
  // the layout itself. Skipped for an unlimited event (capacity null), where the count is moot.
  // Keyed on event.id, not on capacity/seats_in_use themselves, so this runs once per
  // event entry, not again after refreshEvent's own update changes those same fields.
  useEffect(() => {
    if (event.capacity != null) {
      void refreshEvent?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally keyed on event identity, not on capacity/seats_in_use (see comment above)
  }, [event.id, refreshEvent]);

  // reloadToken bumps after every attendee mutation on this page (create, delete, bulk actions,
  // restore, …) - re-fetching the event alongside keeps seats_in_use in sync with
  // capacity so the Add attendee button's disabled state below reflects reality without an
  // extra round-trip per handler. Skips the initial mount: the effect above (or EventLayout's own
  // fallback fetch) already covers getting a fresh count once, before any mutation has happened.
  const isFirstReloadRef = useRef(true);
  useEffect(() => {
    if (isFirstReloadRef.current) {
      isFirstReloadRef.current = false;
      return;
    }
    void refreshEvent?.();
  }, [reloadToken, refreshEvent]);

  useEffect(() => {
    return () => {
      exportAbortRef.current?.abort();
      bulkExportAbortRef.current?.abort();
    };
  }, []);

  const handleExport = useCallback(
    async (format: ExportFormat) => {
      if (!eventId) return;

      exportAbortRef.current?.abort();
      const ac = new AbortController();
      exportAbortRef.current = ac;

      setExportingFormat(format);
      try {
        await exportAttendees(
          eventId,
          {
            q: searchQuery || undefined,
            status: statusFilter,
            ticket_type: ticketTypeFilter,
            rsvp_status: rsvpStatusFilter,
            mail_status: mailStatusFilter,
            customFieldParams,
          },
          format,
          ac.signal,
        );
      } catch (err) {
        handleExportRequestError(err, "Export failed.", addToast, reportApiError);
      } finally {
        if (!ac.signal.aborted) setExportingFormat(null);
      }
    },
    [
      eventId,
      searchQuery,
      statusFilter,
      ticketTypeFilter,
      rsvpStatusFilter,
      mailStatusFilter,
      customFieldParams,
      reportApiError,
      addToast,
    ],
  );

  const handleCreated = (attendee: AttendeeDetailDto) => {
    addToast(`${attendee.name} added`, "success");
    setPage(1);
    setReloadToken((n) => n + 1);
  };

  const handleSendTicketsConfirm = async () => {
    if (!eventId) return;
    setSendBusy(true);
    setSendError(null);
    try {
      const result = await bulkResendTickets(eventId, sendTarget);
      setSendTicketsOpen(false);
      notifyBulkSendResult(result, addToast);
      setReloadToken((n) => n + 1);
      if (result.batchId && result.queued > 0) {
        headerSendPollRef.current?.abort();
        const ac = new AbortController();
        headerSendPollRef.current = ac;
        void pollBulkSendCompletion(eventId, result.batchId, addToast, { signal: ac.signal }).catch(
          () => {
            if (ac.signal.aborted) return;
            addToast("Could not refresh send status. Check Communication.", "info");
          },
        );
      }
    } catch (err) {
      if (err instanceof ApiError) {
        reportApiError(err.status);
        if (err.status === 401) {
          const next = encodeURIComponent(window.location.pathname);
          goToLogin(`/login?next=${next}`);
          return;
        }
        setSendError(operatorApiErrorMessage(err, "Send failed."));
      } else {
        setSendError("Failed to queue tickets.");
      }
    } finally {
      setSendBusy(false);
    }
  };

  /** Header "Push updates" (More actions) - enqueues the same async wallet_push job the
   * automatic settings/location-save triggers use, but for an explicit operator click
   * (reason: "manual"). Not selection-scoped, unlike the bulk bar's own "Push updates" - every
   * already-issued active pass under the event is a target, resolved by the job itself. Guards
   * its success/error side effects against the operator navigating to a different event before
   * the request resolves, same isStillOnEvent pattern as handleTriggerEventWideRefreshStatus
   * (CodeRabbit review) - busy cleanup stays unconditional. It acts on the event its confirmation
   * was opened on (useEventScopedConfirm), never on whichever event the route shows by then. */
  const handleTriggerEventWidePush = async () => {
    const initiatingEventId = eventWidePushConfirm.target();
    if (!initiatingEventId) return;
    const isStillOnEvent = () => eventIdRef.current === initiatingEventId;
    setEventWidePushBusy(true);
    eventWidePushConfirm.setError(null);
    try {
      const result = await triggerEventWideWalletPush(initiatingEventId);
      if (!isStillOnEvent()) return;
      eventWidePushConfirm.close();
      addToast("Push queued - you'll see a summary once it finishes.", "info");
      walletPushPollRef.current?.abort();
      const ac = new AbortController();
      walletPushPollRef.current = ac;
      void pollWalletPushCompletion(initiatingEventId, result.jobId, addToast, { signal: ac.signal }).catch(() => {
        if (ac.signal.aborted) return;
        addToast("Could not refresh wallet push status.", "info");
      });
    } catch (err) {
      if (isStillOnEvent()) {
        reportBulkActionError(err, {
          reportApiError,
          setError: eventWidePushConfirm.setError,
          addToast,
          apiErrorFallback: "Push failed.",
          genericFallback: "Failed to push updates.",
        });
      }
    } finally {
      setEventWidePushBusy(false);
    }
  };

  /** Header "Refresh status" (More actions) - enqueues an async wallet_refresh_status job for
   * every wallet pass under the event at once (an explicit operator click, unlike anything
   * automatic). Not selection-scoped, unlike the bulk bar's own "Refresh status" - every wallet
   * pass with a known device-registration id is a target, resolved by the job itself. Guards its
   * success/error side effects against the operator navigating to a different event before the
   * request resolves, same isStillOnEvent pattern as runBulkAction (CodeRabbit review) - busy
   * cleanup stays unconditional. It acts on the event its confirmation was opened on
   * (useEventScopedConfirm), never on whichever event the route shows by then. */
  const handleTriggerEventWideRefreshStatus = async () => {
    const initiatingEventId = eventWideRefreshStatusConfirm.target();
    if (!initiatingEventId) return;
    const isStillOnEvent = () => eventIdRef.current === initiatingEventId;
    setEventWideRefreshStatusBusy(true);
    eventWideRefreshStatusConfirm.setError(null);
    try {
      const result = await triggerEventWideWalletRefreshStatus(initiatingEventId);
      if (!isStillOnEvent()) return;
      eventWideRefreshStatusConfirm.close();
      addToast("Refresh queued - you'll see a summary once it finishes.", "info");
      walletRefreshStatusPollRef.current?.abort();
      const ac = new AbortController();
      walletRefreshStatusPollRef.current = ac;
      void pollWalletRefreshStatusCompletion(initiatingEventId, result.jobId, addToast, {
        signal: ac.signal,
        onSuccess: () => setReloadToken((n) => n + 1),
      }).catch(() => {
        if (ac.signal.aborted) return;
        addToast("Could not refresh wallet status.", "info");
      });
    } catch (err) {
      if (isStillOnEvent()) {
        reportBulkActionError(err, {
          reportApiError,
          setError: eventWideRefreshStatusConfirm.setError,
          addToast,
          apiErrorFallback: "Refresh failed.",
          genericFallback: "Failed to refresh wallet status.",
        });
      }
    } finally {
      setEventWideRefreshStatusBusy(false);
    }
  };

  const toggleRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  /** Selects/deselects every currently-loaded row — scoped to this page only, never across pages.
   * An erased entry cannot be selected: no bulk action works on one. */
  const toggleSelectAllOnPage = () => {
    const selectable = items.filter((item) => !item.erased_at);
    setSelectedIds((prev) => {
      const allSelected = selectable.length > 0 && selectable.every((item) => prev.has(item.id));
      return allSelected ? new Set() : new Set(selectable.map((item) => item.id));
    });
  };

  const clearSelection = () => setSelectedIds(new Set());

  /** Separate, additive bulk-send path for an explicit subset of selected attendees — the
   * existing header "Send tickets" dialog (all / undelivered-only) is untouched. No
   * templateId here on purpose: the server falls back to the built-in default ("ticket")
   * template when it's omitted, the same as the plain bulk-resend endpoint already does -
   * so this works even for an event with no persisted ticket template row. */
  const handleBulkSendSelected = () =>
    runBulkAction({
      eventId,
      eventIdRef,
      selectedCount: selectedIds.size,
      reportApiError,
      setBusy: setBulkSendBusy,
      addToast,
      apiErrorFallback: "Send failed.",
      genericFallback: "Failed to queue tickets.",
      action: (id) =>
        sendEventBulk(id, { filter: { type: "attendee_ids", ids: [...selectedIds] } }),
      onSuccess: (result) => {
        notifyBulkSendResult(result, addToast);
        setReloadToken((n) => n + 1);
        if (eventId && result.batchId && result.queued > 0) {
          selectedSendPollRef.current?.abort();
          const ac = new AbortController();
          selectedSendPollRef.current = ac;
          void pollBulkSendCompletion(eventId, result.batchId, addToast, { signal: ac.signal }).catch(
            () => {
              if (ac.signal.aborted) return;
              addToast("Could not refresh send status. Check Communication.", "info");
            },
          );
        }
      },
    });

  /** Manual bulk check-in for an explicit subset of selected attendees — behind a lightweight
   * confirm dialog (PO review, superseding the earlier "no confirmation, ADR-0010" call: unlike
   * the single-attendee scan/tap flow that ADR covers, a bulk selection here can affect many
   * attendees from one click, and every sibling bulk action in this same toolbar already
   * confirms). Fires immediately on confirm and relies on the toast for the outcome, same as
   * handleBulkSendSelected, rather than keeping the dialog open for a result like
   * handleBulkRevokeCheckInSelected does — check-in is fast/reversible, not destructive. Guards
   * the completion effect against the operator navigating to a different event's Attendees list
   * before the request resolves, same pattern as handleBulkRemoveSelected below. */
  const handleBulkCheckInSelected = () =>
    runBulkAction({
      eventId,
      eventIdRef,
      selectedCount: selectedIds.size,
      reportApiError,
      setBusy: setBulkCheckInBusy,
      addToast,
      apiErrorFallback: "Check-in failed.",
      genericFallback: "Failed to check in attendees.",
      action: (id) => bulkCheckInAttendees(id, [...selectedIds]),
      onSuccess: (result) => {
        notifyBulkCheckInResult(result, addToast);
        clearSelection();
        setReloadToken((n) => n + 1);
      },
    });

  /** Bulk "Revoke check-in" for an explicit subset of selected attendees — behind a confirm
   * dialog with the same dialog-stays-open-with-inline-error convention and confirm-delay
   * cooldown as handleBulkRevokeItemsSelected/handleBulkRevokePassSelected below (PO review:
   * this used to fire immediately from the menu with no confirmation at all). */
  const handleBulkRevokeCheckInSelected = () =>
    runBulkAction({
      eventId,
      eventIdRef,
      selectedCount: selectedIds.size,
      reportApiError,
      setBusy: setBulkRevokeCheckInBusy,
      setError: setBulkRevokeCheckInError,
      addToast,
      apiErrorFallback: "Revoke check-in failed.",
      genericFallback: "Failed to revoke check-in.",
      action: (id) => bulkRevokeCheckIn(id, [...selectedIds]),
      onSuccess: (result) => {
        notifyBulkRevokeCheckInResult(result, addToast);
        setBulkRevokeCheckInConfirmOpen(false);
        clearSelection();
        setReloadToken((n) => n + 1);
      },
    });

  /** CSV export of an explicit subset of selected attendees — separate from the header
   * "Export" dropdown (which exports the whole filtered view): the server bypasses list
   * filters when attendee_ids is present. CSV only, per the design mockup. No success toast
   * and selection stays put, matching the header export's behavior (the download starting is
   * the feedback). */
  const handleBulkExportSelected = async () => {
    if (!eventId || selectedIds.size === 0) return;
    const initiatingEventId = eventId;
    const isStillOnEvent = () => eventIdRef.current === initiatingEventId;
    bulkExportAbortRef.current?.abort();
    const ac = new AbortController();
    bulkExportAbortRef.current = ac;
    setBulkExportBusy(true);
    try {
      await exportSelectedAttendees(initiatingEventId, [...selectedIds], "csv", ac.signal);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (!isStillOnEvent()) return;
      if (err instanceof ApiError) {
        reportApiError(err.status);
        if (err.status === 401) {
          const next = encodeURIComponent(window.location.pathname);
          goToLogin(`/login?next=${next}`);
          return;
        }
        addToast(operatorApiErrorMessage(err, "Export failed."), "error");
      } else {
        addToast("Export failed.", "error");
      }
    } finally {
      if (!ac.signal.aborted) setBulkExportBusy(false);
    }
  };

  /** Bulk ticket-type assignment for an explicit subset of selected attendees (#521). Success
   * toasts with an updated/already-had-it breakdown, clears the selection, and reloads the
   * list; failure renders inline in the dialog (which stays open), matching the project's
   * dialog convention. The unknown_ticket_type branch covers the type being deleted between
   * the picker opening and submit — the server re-validates under the catalog lock. */
  const handleBulkChangeTicketTypeConfirm = () => {
    if (!changeTypeValue) return;
    const typeLabel =
      ticketTypes.find((t) => t.key === changeTypeValue)?.label ?? changeTypeValue;
    return runBulkAction({
      eventId,
      eventIdRef,
      selectedCount: selectedIds.size,
      reportApiError,
      setBusy: setChangeTypeBusy,
      setError: setChangeTypeError,
      addToast,
      apiErrorFallback: "Change failed.",
      genericFallback: "Failed to change ticket type.",
      mapErrorMessage: (err) =>
        hasApiErrorCode(err, "unknown_ticket_type")
          ? "That ticket type no longer exists. It may have just been deleted. Close and try again."
          : operatorApiErrorMessage(err, "Change failed."),
      action: (id) => bulkChangeTicketType(id, [...selectedIds], changeTypeValue),
      onSuccess: (result) => {
        notifyBulkAssignResult(result, { alreadyHave: typeLabel, setTo: typeLabel }, addToast);
        setChangeTypeOpen(false);
        clearSelection();
        setReloadToken((n) => n + 1);
        // ticket_type is always wallet-content-relevant - a second, later toast reports the
        // wallet-side effect once the background job finishes (never blocks this action; the
        // job can genuinely take minutes for a large selection, rate-limited by PassCreator
        // itself, not by anything Admitto controls).
        if (eventId) startWalletPushPoll(eventId, result.walletPushJobId, walletPushPollRef, addToast);
      },
    });
  };

  /** Bulk attendance (RSVP) status change for an explicit subset of selected attendees — same
   * shape (and same three-way success split, same code-review reasoning) as
   * handleBulkChangeTicketTypeConfirm above: updatedCount and alreadySetCount both zero means
   * none of the selected ids resolved to an attendee in this event anymore (removed by someone
   * else between opening the picker and clicking Apply), distinct from "found but already set". */
  const handleBulkChangeRsvpConfirm = () =>
    runBulkAction({
      eventId,
      eventIdRef,
      selectedCount: selectedIds.size,
      reportApiError,
      setBusy: setChangeRsvpBusy,
      setError: setChangeRsvpError,
      addToast,
      apiErrorFallback: "Change failed.",
      genericFallback: "Failed to change attendance status.",
      action: (id) => bulkChangeRsvpStatus(id, [...selectedIds], changeRsvpValue),
      onSuccess: (result) => {
        const label = RSVP_LABELS[changeRsvpValue];
        notifyBulkAssignResult(
          result,
          { alreadyHave: `attendance status "${label}"`, setTo: `"${label}"` },
          addToast,
        );
        setChangeRsvpOpen(false);
        clearSelection();
        setReloadToken((n) => n + 1);
      },
    });

  /** Bulk "Set company" for an explicit subset of selected attendees - same effect as editing an
   * attendee's Company field from their detail page, applied to every selection member at once.
   * Mirrors company/department into custom_data server-side too (bulk-set-field), so an attendee
   * whose company came from a custom field picks up the new value the same way a single edit
   * would. */
  const handleBulkSetCompanyConfirm = () => {
    // No `!value` guard here: the Apply button that invokes this is disabled whenever the
    // trimmed value is empty (BulkTextFieldDialog), so this can never run with an empty value.
    const value = setCompanyValue.trim();
    return runBulkAction({
      eventId,
      eventIdRef,
      selectedCount: selectedIds.size,
      reportApiError,
      setBusy: setSetCompanyBusy,
      setError: setSetCompanyError,
      addToast,
      apiErrorFallback: "Change failed.",
      genericFallback: "Failed to set company.",
      action: (id) => bulkSetAttendeeField(id, [...selectedIds], "company", value),
      onSuccess: (result) => {
        notifyBulkAssignResult(
          result,
          { alreadyHave: `company "${value}"`, setTo: `company "${value}"` },
          addToast,
        );
        setSetCompanyOpen(false);
        clearSelection();
        setReloadToken((n) => n + 1);
        // company is always wallet-content-relevant - a second, later toast reports the
        // wallet-side effect once the background job finishes, same as
        // handleBulkChangeTicketTypeConfirm's own wallet push poll.
        if (eventId) startWalletPushPoll(eventId, result.walletPushJobId, walletPushPollRef, addToast);
      },
    });
  };

  /** Bulk "Set department" for an explicit subset of selected attendees - same shape as
   * handleBulkSetCompanyConfirm above, for the Department field. */
  const handleBulkSetDepartmentConfirm = () => {
    // No `!value` guard here: the Apply button that invokes this is disabled whenever the
    // trimmed value is empty (BulkTextFieldDialog), so this can never run with an empty value.
    const value = setDepartmentValue.trim();
    return runBulkAction({
      eventId,
      eventIdRef,
      selectedCount: selectedIds.size,
      reportApiError,
      setBusy: setSetDepartmentBusy,
      setError: setSetDepartmentError,
      addToast,
      apiErrorFallback: "Change failed.",
      genericFallback: "Failed to set department.",
      action: (id) => bulkSetAttendeeField(id, [...selectedIds], "department", value),
      onSuccess: (result) => {
        notifyBulkAssignResult(
          result,
          { alreadyHave: `department "${value}"`, setTo: `department "${value}"` },
          addToast,
        );
        setSetDepartmentOpen(false);
        clearSelection();
        setReloadToken((n) => n + 1);
        // department is always wallet-content-relevant - same wallet push poll as
        // handleBulkSetCompanyConfirm above.
        if (eventId) startWalletPushPoll(eventId, result.walletPushJobId, walletPushPollRef, addToast);
      },
    });
  };

  /** Removes the selected attendees from the event for good (mistakes, duplicates, test people), with the reason
   * chosen in the dialog: the same effect as "Remove from event" on the attendee page once per selected row. Guards
   * every completion effect against the operator navigating to a different event's Attendees list before the
   * request resolves (CodeRabbit review); the dialog stays open on failure with an inline error, matching the
   * project's own ConfirmDialog convention (destructive actions don't also toast the same message) and the
   * attendee detail page's single remove flow. */
  const handleBulkRemoveSelected = (reason: AttendeeRemovalReason) => {
    const ids = [...selectedIds];
    return runBulkAction({
      eventId,
      eventIdRef,
      selectedCount: ids.length,
      reportApiError,
      setBusy: setBulkRemoveBusy,
      setError: setBulkRemoveError,
      addToast,
      apiErrorFallback: "Could not remove attendees. Try again.",
      genericFallback: "Could not remove attendees. Try again.",
      action: (id) => bulkRemoveAttendees(id, ids, reason),
      onSuccess: (result) => {
        addToast(removedToast(result), "success");
        setBulkRemoveConfirmOpen(false);
        clearSelection();
        setReloadToken((n) => n + 1);
      },
    });
  };

  /** Erases the personal data of the selected people (a privacy request). The dialog stays open
   * with an inline error on failure, like the bulk delete. If a wallet pass could not be deleted at
   * the provider the people are erased all the same, and a second dialog offers Try again, which
   * repeats this request for the same ids. */
  const handleBulkEraseSelected = () => {
    const ids = [...selectedIds];
    return runBulkAction({
      eventId,
      eventIdRef,
      selectedCount: ids.length,
      reportApiError,
      setBusy: setBulkEraseBusy,
      setError: setBulkEraseError,
      addToast,
      apiErrorFallback: "Could not erase personal data. Try again.",
      genericFallback: "Could not erase personal data. Try again.",
      action: (id) => bulkEraseAttendees(id, ids),
      onSuccess: (result) => {
        setBulkEraseConfirmOpen(false);
        clearSelection();
        // Nothing of the erased people stays on screen while the list reads the server's version.
        setItems((current) =>
          redactedRowsAfterErasure(
            current,
            new Set(ids),
            { at: new Date().toISOString(), timezone: event.timezone, eventArchived: isEventArchived(event) },
            new Set(result.wallet_removed_ids),
          ),
        );
        setReloadToken((n) => n + 1);
        if (result.wallet_pending > 0) {
          eraseWalletResult.open(result.wallet_pending, () => bulkEraseAttendees(eventId!, ids));
        } else {
          addToast(erasedToast(result), "success");
        }
      },
    });
  };

  /** Bulk "Revoke items" for an explicit subset of selected attendees — resets every issued
   * item hand-out (badge, wristband, giftbag, …) back to pending for each selected attendee at
   * once, independent of check-in status. Same dialog-stays-open-with-inline-error-on-failure
   * convention as handleBulkRemoveSelected above; an attendee with a revoked/cancelled pass is
   * skipped server-side rather than treated as a failure, so a partial revokedCount below the
   * selection size is still a plain success toast, not an error. */
  const handleBulkRevokeItemsSelected = () =>
    runBulkAction({
      eventId,
      eventIdRef,
      selectedCount: selectedIds.size,
      reportApiError,
      setBusy: setBulkRevokeItemsBusy,
      setError: setBulkRevokeItemsError,
      addToast,
      apiErrorFallback: "Revoke items failed.",
      genericFallback: "Failed to revoke items.",
      action: (id) => bulkRevokeItems(id, [...selectedIds]),
      onSuccess: ({ revokedCount }) => {
        notifyBulkRevokeItemsResult(revokedCount, addToast);
        setBulkRevokeItemsConfirmOpen(false);
        clearSelection();
        setReloadToken((n) => n + 1);
      },
    });

  /** Bulk "Revoke pass" for an explicit subset of selected attendees — same effect as the
   * attendee detail page's single "Revoke pass" action, run once per selected attendee. Same
   * dialog-stays-open-with-inline-error-on-failure convention as handleBulkRemoveSelected above
   * (destructive-ish action, doesn't also toast the same message). An attendee already revoked
   * or cancelled is left untouched server-side and counted separately, not treated as a
   * failure - reported in the success toast rather than surfaced as an error. */
  const handleBulkRevokePassSelected = () =>
    runBulkAction({
      eventId,
      eventIdRef,
      selectedCount: selectedIds.size,
      reportApiError,
      setBusy: setBulkRevokePassBusy,
      setError: setBulkRevokePassError,
      addToast,
      apiErrorFallback: "Revoke pass failed.",
      genericFallback: "Failed to revoke pass.",
      action: (id) => bulkRevokePass(id, [...selectedIds], { notify: bulkRevokePassNotify }),
      onSuccess: (result) => {
        notifyBulkRevokePassResult(result, addToast);
        setBulkRevokePassConfirmOpen(false);
        clearSelection();
        setReloadToken((n) => n + 1);
      },
    });

  /** Bulk "Void wallet pass" for an explicit subset of selected attendees - same effect as the
   * attendee detail page's single "Void wallet pass" action, run once per selected attendee.
   * An attendee with no wallet pass, or one already voided, is left untouched server-side and
   * counted separately, not treated as a failure. */
  const handleBulkVoidWalletSelected = () =>
    runBulkAction({
      eventId,
      eventIdRef,
      selectedCount: selectedIds.size,
      reportApiError,
      setBusy: setBulkVoidWalletBusy,
      setError: setBulkVoidWalletError,
      addToast,
      apiErrorFallback: "Void wallet pass failed.",
      genericFallback: "Failed to void wallet passes.",
      action: (id) => bulkVoidWalletPass(id, [...selectedIds]),
      onSuccess: (result) => {
        notifyBulkWalletActionResult(
          { count: result.voided, skipped: result.skipped, errored: result.errored },
          {
            verb: "voided",
            skipReason: "had no pass, or it was already voided",
            noneMessage: "None of the selected attendees had a pass to void - no pass, or already voided.",
          },
          addToast,
        );
        setBulkVoidWalletConfirmOpen(false);
        clearSelection();
        setReloadToken((n) => n + 1);
      },
    });

  /** Bulk "Reissue wallet pass" for an explicit subset of selected attendees - pushes each
   * selected attendee's current name/ticket type/event details to their already-issued wallet
   * pass at once, e.g. after an Event Settings change. An attendee with no wallet pass, or no
   * resolvable ticket to rebuild from, is left untouched server-side and counted separately. */
  const handleBulkReissueWalletSelected = () =>
    runBulkAction({
      eventId,
      eventIdRef,
      selectedCount: selectedIds.size,
      reportApiError,
      setBusy: setBulkReissueWalletBusy,
      setError: setBulkReissueWalletError,
      addToast,
      apiErrorFallback: "Push updates failed.",
      genericFallback: "Failed to push updates to wallet passes.",
      action: (id) => bulkReissueWalletPass(id, [...selectedIds]),
      onSuccess: (result) => {
        notifyBulkWalletActionResult(
          { count: result.reissued, skipped: result.skipped, errored: result.errored },
          {
            verb: "updated",
            skipReason: "had no pass to update",
            noneMessage: "None of the selected attendees had a wallet pass to update.",
          },
          addToast,
        );
        setBulkReissueWalletConfirmOpen(false);
        clearSelection();
        setReloadToken((n) => n + 1);
      },
    });

  /** Bulk "Refresh status" for an explicit subset of selected attendees - pulls each selected
   * attendee's current device-registration status from the provider at once, same effect as the
   * attendee detail page's single "Refresh status" action. Runs immediately on click, no confirm
   * dialog - it's read-only at the provider (just refreshes cached registration fields), matching
   * the single-attendee action's own no-confirmation precedent (AGENTS.md reserves ConfirmDialog
   * for destructive/irreversible actions; errors toast instead of an inline dialog error, same
   * convention). An attendee with no wallet pass, or no known device-registration id, is left
   * untouched server-side and counted separately. */
  const handleBulkRefreshWalletStatusSelected = () =>
    runBulkAction({
      eventId,
      eventIdRef,
      selectedCount: selectedIds.size,
      reportApiError,
      setBusy: setBulkRefreshWalletStatusBusy,
      addToast,
      apiErrorFallback: "Refresh status failed.",
      genericFallback: "Failed to refresh wallet status.",
      action: (id) => bulkRefreshWalletStatus(id, [...selectedIds]),
      onSuccess: (result) => {
        notifyBulkWalletActionResult(
          { count: result.refreshed, skipped: result.skipped, errored: result.errored },
          {
            verb: "refreshed",
            skipReason: "had no pass or no known device-registration ID to check",
            noneMessage: "None of the selected attendees had a wallet pass with a known device-registration ID to check.",
          },
          addToast,
        );
        clearSelection();
        setReloadToken((n) => n + 1);
      },
    });

  /** Bulk "Delete wallet pass" for an explicit subset of selected attendees - same effect as the
   * attendee detail page's single "Delete wallet pass" action, run once per selected attendee.
   * Irreversible; an attendee with no wallet pass is left untouched server-side and counted
   * separately, not treated as a failure. */
  const handleBulkDeleteWalletSelected = () =>
    runBulkAction({
      eventId,
      eventIdRef,
      selectedCount: selectedIds.size,
      reportApiError,
      setBusy: setBulkDeleteWalletBusy,
      setError: setBulkDeleteWalletError,
      addToast,
      apiErrorFallback: "Delete wallet pass failed.",
      genericFallback: "Failed to delete wallet passes.",
      action: (id) => bulkDeleteWalletPass(id, [...selectedIds]),
      onSuccess: (result) => {
        notifyBulkWalletActionResult(
          { count: result.deleted, skipped: result.skipped, errored: result.errored },
          {
            verb: "deleted",
            skipReason: "had no pass to delete",
            noneMessage: "None of the selected attendees had a wallet pass to delete.",
          },
          addToast,
        );
        setBulkDeleteWalletConfirmOpen(false);
        clearSelection();
        setReloadToken((n) => n + 1);
      },
    });

  /** Bulk "Remove from provider" for an explicit subset of selected attendees - same effect as
   * the attendee detail page's single "Remove from provider" action, run once per selected
   * attendee. Unlike Delete above, keeps the local WalletPass row and its Reports history;
   * irreversible at the provider. An attendee with no pass, an active pass, or an already-removed
   * pass is left untouched server-side and counted separately, not treated as a failure. */
  const handleBulkRemoveWalletSelected = () =>
    runBulkAction({
      eventId,
      eventIdRef,
      selectedCount: selectedIds.size,
      reportApiError,
      setBusy: setBulkRemoveWalletBusy,
      setError: setBulkRemoveWalletError,
      addToast,
      apiErrorFallback: "Remove from provider failed.",
      genericFallback: "Failed to remove wallet passes from the provider.",
      action: (id) => bulkRemoveWalletPass(id, [...selectedIds]),
      onSuccess: (result) =>
        applyBulkRemoveResult(result, addToast, {
          showRetryHint: setBulkRemoveWalletError,
          finish: () => {
            setBulkRemoveWalletConfirmOpen(false);
            clearSelection();
            setReloadToken((n) => n + 1);
          },
        }),
    });

  const isUnfilteredEmpty =
    total === 0 &&
    !searchQuery &&
    statusFilter === "all" &&
    ticketTypeFilter.length === 0 &&
    rsvpStatusFilter.length === 0 &&
    mailStatusFilter.length === 0 &&
    Object.keys(customFieldParams).length === 0;

  // The export covers the filtered list, so a filter that matches nobody leaves nothing to export too. Not before the
  // first answer (the total is still 0) and not after a failed load (the list is not known to be empty).
  // `total` belongs to the filters that were loaded with it: while a changed set is awaiting its answer, the old zero says nothing.
  const nothingToExport = hasLoadedOnce && !listFailure.error && total === 0 && totalFilterKey === listFilterKey;

  // How many of the selection the bulk "Revoke check-in" confirm dialog would actually affect,
  // not the raw selection size — matches the bulk bar's own menu-item hint (PO review).
  const revokableCheckInCount = items.filter(
    (row) => selectedIds.has(row.id) && row.check_in_status === "admitted",
  ).length;

  // How many of the selection the bulk "Revoke items" confirm dialog would actually affect, not
  // the raw selection size (PO review) — matches the bulk bar's own menu-item hint. A
  // blocked-pass attendee is excluded even if has_issued_items is true: the server's own
  // isAdmittable guard refuses to reset their items, so counting them here would overstate the
  // impact and could report a real revoke as "no issued items to revoke" (CodeRabbit review).
  const revokableItemsCount = items.filter(
    (row) =>
      selectedIds.has(row.id) &&
      row.has_issued_items &&
      row.status !== "cancelled" &&
      row.status !== "revoked",
  ).length;

  // How many of the selection actually have an active pass to revoke - shown in the confirm
  // dialog's title instead of the raw selection size, so a mixed selection doesn't overstate
  // the impact (PO review follow-up, #549).
  const revokablePassCount = items.filter(
    (row) => selectedIds.has(row.id) && row.status !== "cancelled" && row.status !== "revoked",
  ).length;

  // How many of the selection have added a wallet pass at all - shown in the Void/Reissue
  // confirm dialog titles instead of the raw selection size, same reasoning as
  // revokablePassCount above. May still include an already-voided pass for Void (skipped
  // server-side and reported in the result toast) - the row list doesn't carry that finer status.
  const walletPassCount = items.filter(
    (row) => selectedIds.has(row.id) && row.wallet_status !== null,
  ).length;

  // Undefined seats_in_use reads as "not full" rather than blocking the button on a
  // guess - the effect above fetches it as soon as it's missing, so this only stays undefined
  // for the brief window before that fetch resolves. The server remains the source of truth
  // either way and still rejects over capacity with the same event_full error AddAttendeeModal
  // now shows correctly.
  const atCapacity =
    event.capacity != null && (event.seats_in_use ?? 0) >= event.capacity;
  const capacityTooltip = atCapacity
    ? `Event is at capacity (${event.seats_in_use}/${event.capacity}). Free a slot or increase capacity to add more attendees.`
    : undefined;

  if (!eventId) return <p>Missing event.</p>;

  return (
    <>
      <PageHeader
        title="Attendees"
        subtitle="Manage attendee records and resend tickets."
        className="attendees-pageheader"
        actions={
          <>
            <ArchivedGuard
              event={event}
              reasonId="add-attendee-reason"
              disabled={atCapacity}
              tooltip={capacityTooltip}
            >
              {(guard) => (
                <Button variant="primary" {...guard} onClick={() => setAddOpen(true)}>
                  {/* Shortened below 768px (attendees.css compacts these buttons to fit one
                   * line, matching the bulk bar's own "never changes height" fix) — "+ Add
                   * attendee" is the one label still too long to fit even fully compacted. */}
                  {isDesktop ? "+ Add attendee" : "+ Add"}
                </Button>
              )}
            </ArchivedGuard>
            <HeaderMoreMenu
              archived={isEventArchived(event)}
              onImport={() => void navigate(`/admin/events/${eventId}/attendees/import`)}
              sendBusy={sendBusy}
              mailConfigured={mailConfigured}
              onSendTickets={() => {
                setSendTarget("unsent");
                setSendError(null);
                setSendTicketsOpen(true);
              }}
              isDesktop={isDesktop}
              exportingFormat={exportingFormat}
              nothingToExport={nothingToExport}
              onExport={(format) => void handleExport(format)}
              walletPlatforms={walletPlatforms}
              walletConfigured={event.wallet_configured}
              onTriggerEventWidePush={eventWidePushConfirm.request}
              eventWidePushBusy={eventWidePushBusy}
              onTriggerEventWideRefreshStatus={eventWideRefreshStatusConfirm.request}
              eventWideRefreshStatusBusy={eventWideRefreshStatusBusy}
              onTriggerEventWideVoidActive={eventWideVoidActive.requestConfirm}
              eventWideVoidActiveBusy={eventWideVoidActive.busy}
              onTriggerEventWideRemoveInactive={eventWideRemoveInactive.requestConfirm}
              eventWideRemoveInactiveBusy={eventWideRemoveInactive.busy}
            />
            {/* Hidden below 768px — its 3 formats fold into HeaderMoreMenu's own panel there
             * instead (above), so only "+ Add"/"More" remain as standalone buttons, which is
             * few enough to sit beside the "Attendees" title (attendees.css). */}
            {isDesktop && <ExportMenu exportingFormat={exportingFormat} nothingToExport={nothingToExport} onExport={(format) => void handleExport(format)} />}
          </>
        }
      />

      {/* One element for the error and the list, so that it stays when a Retry works and can take the keyboard focus. */}
      <section className="attendees-list-section" aria-label="Attendee list">
      {listFailure.error ? (
        <RetryEmptyState
          title="Could not load attendees"
          message={listFailure.error}
          retrying={listFailure.retrying}
          onRetry={listFailure.retry}
          landmark=".attendees-list-section"
        />
      ) : (
        <AttendeesTable
        items={items}
        total={total}
        page={page}
        pageSize={pageSize}
        loading={loading}
        hasLoadedOnce={hasLoadedOnce}
        isUnfilteredEmpty={isUnfilteredEmpty}
        searchInput={searchInput}
        statusFilter={statusFilter}
        ticketTypeFilter={ticketTypeFilter}
        rsvpStatusFilter={rsvpStatusFilter}
        mailStatusFilter={mailStatusFilter}
        ticketTypes={ticketTypes}
        ticketTypesError={ticketTypesError}
        onRetryTicketTypes={ticketTypesRetry.retry}
        ticketTypesRetrying={ticketTypesRetry.busy}
        customFields={customFields}
        customFieldsError={customFieldsError}
        onRetryCustomFields={customFieldsRetry.retry}
        customFieldsRetrying={customFieldsRetry.busy}
        customFieldSelectValues={customFieldSelectValues}
        onCustomFieldSelectChange={(sourceField, values) => {
          setCustomFieldSelectValues((current) => ({ ...current, [sourceField]: values }));
          setPage(1);
        }}
        customFieldTextInputs={customFieldTextInputs}
        onCustomFieldTextInputChange={(sourceField, value) => {
          setCustomFieldTextInputs((current) => ({ ...current, [sourceField]: value }));
        }}
        onSearchChange={setSearchInput}
        onStatusFilterChange={(v) => {
          setStatusFilter(v);
          setPage(1);
        }}
        onTicketTypeFilterChange={(v) => {
          setTicketTypeFilter(v);
          setPage(1);
        }}
        onRsvpStatusFilterChange={(v) => {
          setRsvpStatusFilter(v);
          setPage(1);
        }}
        onMailStatusFilterChange={(v) => {
          setMailStatusFilter(v);
          setPage(1);
        }}
        sortBy={sortBy}
        sortDir={sortDir}
        onSortChange={(column) => {
          if (column === sortBy) {
            setSortDir(sortDir === "asc" ? "desc" : "asc");
          } else {
            setSortBy(column);
            setSortDir("asc");
          }
          setPage(1);
        }}
        onViewAttendee={(id) => void navigate(`/admin/events/${eventId}/attendees/${id}`)}
        onPageChange={setPage}
        onPageSizeChange={(v) => {
          setPageSize(v);
          setPage(1);
        }}
        selectedIds={selectedIds}
        onToggleRow={toggleRow}
        onToggleSelectAll={toggleSelectAllOnPage}
        onClearSelection={clearSelection}
        onBulkSendTickets={() => setBulkSendConfirmOpen(true)}
        bulkSendBusy={bulkSendBusy}
        canBulkSend={mailConfigured !== false}
        onBulkCheckIn={() => setBulkCheckInConfirmOpen(true)}
        bulkCheckInBusy={bulkCheckInBusy}
        onBulkRevokeCheckIn={() => {
          setBulkRevokeCheckInError(null);
          setBulkRevokeCheckInConfirmOpen(true);
        }}
        bulkRevokeCheckInBusy={bulkRevokeCheckInBusy}
        onBulkExportSelected={() => void handleBulkExportSelected()}
        bulkExportBusy={bulkExportBusy}
        onBulkChangeTicketType={() => {
          setChangeTypeError(null);
          setChangeTypeValue(ticketTypes[0]?.key ?? "");
          setChangeTypeOpen(true);
        }}
        onBulkChangeRsvpStatus={() => {
          setChangeRsvpError(null);
          setChangeRsvpValue("confirmed");
          setChangeRsvpOpen(true);
        }}
        onBulkSetCompany={() => {
          setSetCompanyError(null);
          setSetCompanyValue("");
          setSetCompanyOpen(true);
        }}
        onBulkSetDepartment={() => {
          setSetDepartmentError(null);
          setSetDepartmentValue("");
          setSetDepartmentOpen(true);
        }}
        itemCount={eventItemCount}
        itemsError={eventItemsError}
        onRetryItems={eventItemsRetry.retry}
        itemsRetrying={eventItemsRetry.busy}
        onBulkRevokeItems={() => {
          setBulkRevokeItemsError(null);
          setBulkRevokeItemsConfirmOpen(true);
        }}
        bulkRevokeItemsBusy={bulkRevokeItemsBusy}
        onBulkRevokePass={() => {
          setBulkRevokePassError(null);
          setBulkRevokePassNotify(false);
          setBulkRevokePassConfirmOpen(true);
        }}
        bulkRevokePassBusy={bulkRevokePassBusy}
        onBulkVoidWallet={() => {
          setBulkVoidWalletError(null);
          setBulkVoidWalletConfirmOpen(true);
        }}
        bulkVoidWalletBusy={bulkVoidWalletBusy}
        onBulkReissueWallet={() => {
          setBulkReissueWalletError(null);
          setBulkReissueWalletConfirmOpen(true);
        }}
        bulkReissueWalletBusy={bulkReissueWalletBusy}
        onBulkRefreshWalletStatus={() => void handleBulkRefreshWalletStatusSelected()}
        bulkRefreshWalletStatusBusy={bulkRefreshWalletStatusBusy}
        onBulkDeleteWallet={() => {
          setBulkDeleteWalletError(null);
          setBulkDeleteWalletConfirmOpen(true);
        }}
        bulkDeleteWalletBusy={bulkDeleteWalletBusy}
        onBulkRemoveWallet={() => {
          setBulkRemoveWalletError(null);
          setBulkRemoveWalletConfirmOpen(true);
        }}
        bulkRemoveWalletBusy={bulkRemoveWalletBusy}
        onBulkRemove={() => {
          setBulkRemoveError(null);
          setBulkRemoveConfirmOpen(true);
        }}
        onBulkErase={() => {
          setBulkEraseError(null);
          setBulkEraseConfirmOpen(true);
        }}
        erasedCount={erasedCount}
        showErased={showErased}
        onShowErasedChange={(show) => {
          setShowErased(show);
          setPage(1);
        }}
        eventTimezone={event.timezone}
        eventId={event.id}
        event={event}
        walletPlatforms={walletPlatforms}
        walletConfigured={event.wallet_configured}
      />
      )}
      </section>

      <AddAttendeeModal
        eventId={eventId}
        eventTimeZone={event.timezone}
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onCreated={handleCreated}
      />

      <CardPickerDialog
        open={changeTypeOpen}
        busy={changeTypeBusy}
        selectedCount={selectedIds.size}
        title="Change ticket type"
        fieldLabel="ticket type"
        error={changeTypeError}
        options={ticketTypes}
        getKey={(t) => t.key}
        getAriaLabel={(t) => t.label}
        renderBadge={(t) => <TicketTypeBadge ticketType={t.key} catalog={ticketTypes} />}
        value={changeTypeValue}
        onValueChange={setChangeTypeValue}
        radioGroupName="bulk-ticket-type"
        requireValue
        onConfirm={() => void handleBulkChangeTicketTypeConfirm()}
        onClose={() => {
          if (!changeTypeBusy) setChangeTypeOpen(false);
        }}
      />

      <CardPickerDialog
        open={changeRsvpOpen}
        busy={changeRsvpBusy}
        selectedCount={selectedIds.size}
        title="Change attendance status"
        fieldLabel="attendance status"
        error={changeRsvpError}
        options={RSVP_STATUS_OPTIONS}
        getKey={(s) => s}
        getAriaLabel={(s) => RSVP_LABELS[s]}
        renderBadge={(s) => <RsvpStatusBadge status={s} />}
        value={changeRsvpValue}
        onValueChange={(key) => setChangeRsvpValue(key as RsvpStatus)}
        radioGroupName="bulk-rsvp-status"
        onConfirm={() => void handleBulkChangeRsvpConfirm()}
        onClose={() => {
          if (!changeRsvpBusy) setChangeRsvpOpen(false);
        }}
      />

      <BulkTextFieldDialog
        open={setCompanyOpen}
        busy={setCompanyBusy}
        selectedCount={selectedIds.size}
        title="Set company"
        fieldLabel="company"
        inputLabel="Company"
        placeholder="Acme Inc."
        error={setCompanyError}
        value={setCompanyValue}
        onValueChange={setSetCompanyValue}
        onConfirm={() => void handleBulkSetCompanyConfirm()}
        onClose={() => {
          if (!setCompanyBusy) setSetCompanyOpen(false);
        }}
      />

      <BulkTextFieldDialog
        open={setDepartmentOpen}
        busy={setDepartmentBusy}
        selectedCount={selectedIds.size}
        title="Set department"
        fieldLabel="department"
        inputLabel="Department"
        placeholder="Marketing"
        error={setDepartmentError}
        value={setDepartmentValue}
        onValueChange={setSetDepartmentValue}
        onConfirm={() => void handleBulkSetDepartmentConfirm()}
        onClose={() => {
          if (!setDepartmentBusy) setSetDepartmentOpen(false);
        }}
      />

      <SendTicketsDialog
        open={sendTicketsOpen}
        busy={sendBusy}
        target={sendTarget}
        error={sendError}
        onTargetChange={setSendTarget}
        onConfirm={() => void handleSendTicketsConfirm()}
        onClose={() => {
          if (!sendBusy) setSendTicketsOpen(false);
        }}
      />

      <ConfirmDialog
        open={eventWidePushConfirm.open}
        title="Push updates to every installed wallet pass?"
        message="Sends each attendee's current name, ticket type, and event details to their installed pass."
        errorMessage={eventWidePushConfirm.error}
        confirmLabel="Push updates"
        confirmVariant="primary"
        loading={eventWidePushBusy}
        onConfirm={() => void handleTriggerEventWidePush()}
        onCancel={() => {
          if (!eventWidePushBusy) eventWidePushConfirm.close();
        }}
      />

      <ConfirmDialog
        open={eventWideRefreshStatusConfirm.open}
        title="Refresh the wallet status for every active wallet pass?"
        message="Checks each active pass's current status with the wallet service."
        errorMessage={eventWideRefreshStatusConfirm.error}
        confirmLabel="Refresh status"
        confirmVariant="primary"
        loading={eventWideRefreshStatusBusy}
        onConfirm={() => void handleTriggerEventWideRefreshStatus()}
        onCancel={() => {
          if (!eventWideRefreshStatusBusy) eventWideRefreshStatusConfirm.close();
        }}
      />

      <ConfirmDialog
        open={eventWideVoidActive.confirmOpen}
        title="Void every active wallet pass for this event?"
        message="Marks every active pass as invalid on the attendee's phone. You can restore them individually afterward, unlike Remove from provider or Delete wallet pass."
        errorMessage={eventWideVoidActive.error}
        confirmLabel="Void all"
        confirmVariant="danger"
        loading={eventWideVoidActive.busy}
        onConfirm={() => void eventWideVoidActive.confirm()}
        onCancel={eventWideVoidActive.cancel}
      />

      <ConfirmDialog
        open={eventWideRemoveInactive.confirmOpen}
        title="Remove inactive wallet passes for this event?"
        message="Deletes voided or expired passes from the wallet service - the pass record and its history in Reports stay. This can't be undone there."
        errorMessage={eventWideRemoveInactive.error}
        confirmLabel="Remove all"
        confirmVariant="danger"
        loading={eventWideRemoveInactive.busy}
        onConfirm={() => void eventWideRemoveInactive.confirm()}
        onCancel={eventWideRemoveInactive.cancel}
      />

      <ConfirmDialog
        open={bulkSendConfirmOpen}
        title="Send tickets?"
        message={`Send tickets to ${selectedIds.size} selected attendee${selectedIds.size === 1 ? "" : "s"}?`}
        confirmLabel="Send"
        loading={bulkSendBusy}
        onConfirm={() => {
          setBulkSendConfirmOpen(false);
          void handleBulkSendSelected();
        }}
        onCancel={() => {
          if (!bulkSendBusy) setBulkSendConfirmOpen(false);
        }}
      />

      <ConfirmDialog
        open={bulkCheckInConfirmOpen}
        title="Check in?"
        message={`Check in ${selectedIds.size} selected attendee${selectedIds.size === 1 ? "" : "s"}? You can normally revoke a check-in again afterward from the bulk actions menu.`}
        confirmLabel="Check in"
        loading={bulkCheckInBusy}
        onConfirm={() => {
          setBulkCheckInConfirmOpen(false);
          void handleBulkCheckInSelected();
        }}
        onCancel={() => {
          // Type-narrowing guard only - onConfirm sets bulkCheckInConfirmOpen(false) as its own
          // first synchronous statement, before runBulkAction's setBusy(true) (also synchronous,
          // pre-await) can ever run - both updates land in the same React commit, so the dialog
          // (ConfirmDialog returns null while !open) has already unmounted by the time
          // bulkCheckInBusy could become true. Cancel can never be clicked while busy.
          /* v8 ignore if */
          if (!bulkCheckInBusy) setBulkCheckInConfirmOpen(false);
        }}
      />

      <BulkRemoveDialog
        open={bulkRemoveConfirmOpen}
        count={selectedIds.size}
        checkedInCount={checkedInAmong(items, selectedIds)}
        busy={bulkRemoveBusy}
        error={bulkRemoveError}
        onConfirm={(reason) => void handleBulkRemoveSelected(reason)}
        onCancel={() => {
          if (!bulkRemoveBusy) {
            setBulkRemoveConfirmOpen(false);
            setBulkRemoveError(null);
          }
        }}
        onUseErase={() => {
          setBulkRemoveConfirmOpen(false);
          setBulkRemoveError(null);
          setBulkEraseError(null);
          setBulkEraseConfirmOpen(true);
        }}
      />

      <BulkEraseDialog
        open={bulkEraseConfirmOpen}
        count={selectedIds.size}
        freesPlaceCount={placesFreedBy(items, selectedIds, isEventArchived(event))}
        busy={bulkEraseBusy}
        error={bulkEraseError}
        onConfirm={() => void handleBulkEraseSelected()}
        onCancel={() => {
          if (!bulkEraseBusy) {
            setBulkEraseConfirmOpen(false);
            setBulkEraseError(null);
          }
        }}
        eventArchived={isEventArchived(event)}
        onUseRemove={() => {
          setBulkEraseConfirmOpen(false);
          setBulkEraseError(null);
          setBulkRemoveError(null);
          setBulkRemoveConfirmOpen(true);
        }}
      />

      <EraseWalletResultDialog {...eraseWalletResult.dialogProps} />

      <ConfirmDialog
        open={bulkRevokeCheckInConfirmOpen}
        title={`Revoke check-in for ${revokableCheckInCount} attendee${revokableCheckInCount === 1 ? "" : "s"}?`}
        message="They will be marked as not checked in. They can check in again at any time."
        errorMessage={bulkRevokeCheckInError}
        confirmLabel="Revoke"
        confirmVariant="warning"
        loading={bulkRevokeCheckInBusy}
        onConfirm={() => void handleBulkRevokeCheckInSelected()}
        onCancel={() => {
          if (!bulkRevokeCheckInBusy) {
            setBulkRevokeCheckInConfirmOpen(false);
            setBulkRevokeCheckInError(null);
          }
        }}
      />

      <ConfirmDialog
        open={bulkRevokeItemsConfirmOpen}
        title={`Revoke items for ${revokableItemsCount} attendee${revokableItemsCount === 1 ? "" : "s"}?`}
        message="Every issued item (badge, wristband, giftbag, …) for the selected attendees is reset to pending. Items can be re-issued from the check-in screen at any time."
        errorMessage={bulkRevokeItemsError}
        confirmLabel="Revoke"
        confirmVariant="warning"
        loading={bulkRevokeItemsBusy}
        onConfirm={() => void handleBulkRevokeItemsSelected()}
        onCancel={() => {
          if (!bulkRevokeItemsBusy) {
            setBulkRevokeItemsConfirmOpen(false);
            setBulkRevokeItemsError(null);
          }
        }}
      />

      <ConfirmDialog
        open={bulkRevokePassConfirmOpen}
        title={`Revoke the pass for ${revokablePassCount} attendee${revokablePassCount === 1 ? "" : "s"}?`}
        message="They will no longer be able to check in until the pass is restored. Already revoked or cancelled attendees are left untouched."
        errorMessage={bulkRevokePassError}
        confirmLabel="Revoke"
        confirmVariant="danger"
        loading={bulkRevokePassBusy}
        onConfirm={() => void handleBulkRevokePassSelected()}
        onCancel={() => {
          if (!bulkRevokePassBusy) {
            setBulkRevokePassConfirmOpen(false);
            setBulkRevokePassError(null);
          }
        }}
      >
        <GuestNoticeOption
          many={revokablePassCount !== 1}
          checked={bulkRevokePassNotify}
          disabled={bulkRevokePassBusy}
          onChange={setBulkRevokePassNotify}
        />
      </ConfirmDialog>

      <ConfirmDialog
        open={bulkVoidWalletConfirmOpen}
        title={`Void the wallet pass for ${walletPassCount} attendee${walletPassCount === 1 ? "" : "s"}?`}
        message="Marks the selected attendees' passes as invalid on their phone. You can restore them individually afterward."
        errorMessage={bulkVoidWalletError}
        confirmLabel="Void"
        confirmVariant="danger"
        loading={bulkVoidWalletBusy}
        onConfirm={() => void handleBulkVoidWalletSelected()}
        onCancel={() => {
          if (!bulkVoidWalletBusy) {
            setBulkVoidWalletConfirmOpen(false);
            setBulkVoidWalletError(null);
          }
        }}
      />

      <ConfirmDialog
        open={bulkReissueWalletConfirmOpen}
        title={`Push updates to the wallet pass for ${walletPassCount} attendee${walletPassCount === 1 ? "" : "s"}?`}
        message="Sends each selected attendee's current name, ticket type, and event details to their installed pass."
        errorMessage={bulkReissueWalletError}
        confirmLabel="Push updates"
        confirmVariant="primary"
        loading={bulkReissueWalletBusy}
        onConfirm={() => void handleBulkReissueWalletSelected()}
        onCancel={() => {
          if (!bulkReissueWalletBusy) {
            setBulkReissueWalletConfirmOpen(false);
            setBulkReissueWalletError(null);
          }
        }}
      />

      <ConfirmDialog
        open={bulkDeleteWalletConfirmOpen}
        title={`Delete the wallet pass for ${walletPassCount} attendee${walletPassCount === 1 ? "" : "s"}?`}
        message="Deletes the selected passes and their history from Reports. Use Remove from provider instead to keep that history."
        errorMessage={bulkDeleteWalletError}
        confirmLabel="Delete"
        confirmVariant="danger"
        loading={bulkDeleteWalletBusy}
        onConfirm={() => void handleBulkDeleteWalletSelected()}
        onCancel={() => {
          if (!bulkDeleteWalletBusy) {
            setBulkDeleteWalletConfirmOpen(false);
            setBulkDeleteWalletError(null);
          }
        }}
      />

      <ConfirmDialog
        open={bulkRemoveWalletConfirmOpen}
        title="Remove wallet passes from the provider?"
        message={bulkRemoveDialogMessage(selectedIds.size)}
        errorMessage={bulkRemoveWalletError}
        confirmLabel="Remove"
        confirmVariant="danger"
        loading={bulkRemoveWalletBusy}
        onConfirm={() => void handleBulkRemoveWalletSelected()}
        onCancel={() => {
          if (!bulkRemoveWalletBusy) {
            setBulkRemoveWalletConfirmOpen(false);
            // A partial failure left the list as it was before the removals, so refresh it now
            // (branch-free: the token only moves when there was an error to leave behind).
            setReloadToken((n) => n + Number(bulkRemoveWalletError !== null));
            setBulkRemoveWalletError(null);
          }
        }}
      />
    </>
  );
}
