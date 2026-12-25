import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useOutletContext, useParams, useSearchParams } from "react-router";
import {
  WALLET_RELEVANT_ATTENDEE_FIELDS,
  enabledWalletPlatforms,
  isWalletAddClosed,
  type AttendeeRemovalReason,
  type EnabledWalletPlatforms,
} from "@admitto/shared";
import { ATTENDEE_FIELD_PLACEHOLDERS, isWalletFieldMappingRelevant } from "@admitto/wallet/passcreator-mapper";
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  ModalBackdrop,
  Notice,
  PageHeader,
  resolveStatusMeta,
  Tabs,
  Tooltip,
  useToast,
  type BadgeProps,
} from "@admitto/ui";
import {
  addAttendeeNote,
  ApiError,
  bulkRevokeItems,
  deleteAttendeeNote,
  eraseAttendee,
  fetchAttendeeDetail,
  fetchTicketTypes,
  reissueWalletPass,
  refreshWalletPassStatus,
  deleteWalletPass,
  removeAttendee,
  removeWalletPassFromProvider,
  resendTicket,
  fetchTicketLink,
  restoreWalletPass,
  revokeAttendeeCheckIn,
  updateAttendee,
  updateAttendeeNote,
  voidWalletPass,
  type EventFullMeta,
  revealAttendeeSensitive,
} from "../api/client.js";
import { hasApiErrorCode, operatorApiErrorMessage } from "../api/operator-api-error.js";
import type { AttendeeDetailDto, DeliveryDto, EraseAttendeesResponse, EventDto, NoteAuthorRole, RsvpStatus, TicketTypeDto, UpdateAttendeePatch, UpdateAttendeeResponse, WalletPassActionDto } from "../api/types.js";
import {
  loadAttendeeDetailData,
  mergeFormAfterReload,
  toAttendeeForm,
  type AttendeeFormState,
} from "../attendees/attendeeDetailForm.js";
import { AttendeeDetailSkeleton } from "../attendees/AttendeeDetailSkeleton.js";
import { useDelayedLoading, useLoadingGate } from "../hooks/useDelayedLoading.js";
import { useIsDesktop } from "../hooks/useIsDesktop.js";
import { useRetry } from "../hooks/useRetry.js";
import { useRetryKeepingError } from "../hooks/useRetryKeepingError.js";
import { loadWithTimeout, rejectOnAbort } from "../utils/load-timeout.js";
import { LOAD_TIMEOUT_MESSAGE, SLOW_NOTICE_MS } from "../utils/loading-timing.js";
import {
  formatAdmissionDisplayParts,
  type AdmissionDisplayParts,
} from "../utils/event-dates.js";
import {
  deriveAttendeeSource,
  getTimelineActor,
  getTimelineDetail,
  getTimelineIcon,
  getTimelineLabel,
  getTimelineTone,
  humanizeFieldKey,
} from "../attendees/attendeeTimeline.js";
import { CompanionCard } from "../attendees/CompanionCard.js";
import { GuestNoticeOption } from "../attendees/GuestNoticeOption.js";
import { AttendeeSensitiveAnswers, sensitiveQuestions } from "../attendees/SensitiveAnswers.js";
import { guestAnswers } from "../attendees/useSensitiveReveal.js";
import { EraseAttendeeDialog, EraseWalletResultDialog } from "../attendees/EraseDialogs.js";
import { ErasedAttendeeView } from "../attendees/ErasedAttendeeView.js";
import {
  ERASED_ATTENDEE_LABEL,
  erasedCheckInParts,
  erasedToast,
  erasedWalletChipLabel,
  erasureFreesPlace,
  isOlderThanErasure,
  redactedAfterErasure,
  withWalletOutcome,
} from "../attendees/erasedAttendee.js";
import { MailStatusBadge } from "../attendees/mailStatusBadge.js";
import { REMOVE_ARCHIVED_TOOLTIP, removedToast } from "../attendees/removeAttendee.js";
import { RemoveAttendeeDialog } from "../attendees/RemoveDialogs.js";
import { PassStatusBadge } from "../attendees/passStatusBadge.js";
import { RSVP_STATUS_OPTIONS, RsvpStatusBadge } from "../attendees/rsvpStatusBadge.js";
import { WalletStatusBadge, isWalletPassInstalled } from "../attendees/walletStatusBadge.js";
import { hasWalletStatusChip } from "../attendees/walletStatusChip.js";
import { walletRegistrationLabel } from "../attendees/walletRegistrationLabel.js";
import { TicketTypeBadge } from "../attendees/ticketTypeBadge.js";
import { CustomDataFieldInput } from "../attendees/CustomDataFieldInput.js";
import { SectionLabel } from "../attendees/SectionLabel.js";
import {
  allCustomDataEntries,
  customDataApiErrorMessage,
  fetchAttendeeCustomFields,
  isLongAnswer,
  readCustomDataField,
  shownCustomFields,
  validateCustomFieldsForm,
} from "../attendees/customData.js";
import type { CustomDataFieldDef } from "../attendees/customData.js";
import { useEraseWalletResult } from "../attendees/useEraseWalletResult.js";
import { useMailConfigured } from "../attendees/useMailConfigured.js";
import { parseUserAgentWithVersion } from "../utils/parseUserAgent.js";
import { ConfirmDialog } from "../components/ConfirmDialog.js";
import { RetryEmptyState } from "../components/RetryEmptyState.js";
import {
  ArchivedGuard,
  ARCHIVED_ACTION_TOOLTIP,
  isEventArchived,
  type ArchivedGuardEvent,
} from "../components/ArchivedGuard.js";
import { useModalFocusTrap } from "../components/useModalFocusTrap.js";
import { useDropdownMenu } from "../components/useDropdownMenu.js";
import { SamsungGlyphIcon } from "../components/SamsungWalletIcon.js";
import { MoreActionsMenuItem } from "../components/MoreActionsMenuItem.js";
import { PaginationFooter } from "../components/PaginationFooter.js";
import { SearchableSelect } from "../components/SearchableSelect.js";
import { canRevokeCheckIn } from "../checkin/revokeEligibility.js";
import { ROLE_BADGE_VARIANT, ROLE_LABELS } from "../auth/role-labels.js";
import { SENDER_CLOCK, deliveryHistoryTimeParts, deliveryHistoryIcon, deliveryStatusBadgeKey, rowTimestamp, countDeliveryOutcomes } from "../communication/delivery-format.js";
import { DeliveryRowMenu } from "../communication/DeliveryRowMenu.js";
import { SentMessagePreviewModal } from "../communication/SentMessagePreviewModal.js";
import { DeliveryDetailsModal } from "../communication/DeliveryDetailsModal.js";
import { attendeeFieldAttrs } from "../utils/no-autofill.js";
import { useAuth } from "../auth/AuthProvider.js";
import { isOrgAdmin, isSuperadmin } from "../auth/capabilities.js";
import { ACTIVITY_PAGE_SIZE_OPTIONS, useActivityLog } from "../attendees/useActivityLog.js";
import "../attendees/attendees.css";
import "../attendees/attendee-fields-grid.css";
import { EventTime, otherClocks } from "../components/EventTime.js";
import { DialogHeader } from "../components/DialogHeader.js";

/** Names the clock of the person who acted in the tooltip of a time (components/EventTime.tsx). */
const ACTOR_CLOCK = "Actor's zone";

const TAB_IDS = ["overview", "activity", "notes"] as const;
type TabId = (typeof TAB_IDS)[number];

/** Active tab from `?tab=` (the URL is the source of truth, so a link can open a specific tab);
 * anything missing or unrecognised falls back to Overview. */
function attendeeTabFromSearch(searchParams: URLSearchParams): TabId {
  const raw = searchParams.get("tab");
  return TAB_IDS.find((id) => id === raw) ?? "overview";
}
type ActiveRevokeAction = "pass" | "checkin" | "items" | "restore" | null;
type ActiveWalletAction = "void" | "restore" | "reissue" | "delete" | "remove" | null;

/** True once the event is over. The server refuses Restore then (409 wallet_restore_closed) and
 * decides; this only stops the menu offering an action that cannot succeed. Archived events are
 * left out on purpose: Restore is already shown disabled there with its own tooltip. */
function hasEventEnded(event: Pick<EventDto, "date" | "timezone" | "event_hours_start" | "event_hours_end">): boolean {
  return isWalletAddClosed({
    date: new Date(event.date),
    eventHoursStart: event.event_hours_start,
    eventHoursEnd: event.event_hours_end,
    timezone: event.timezone,
    archivedAt: null,
  });
}

/** Secondary actions that don't need their own header button - Resend ticket always, plus Edit
 * once folded in here below the mobile breakpoint (see `showEdit`) and Revoke check-in/items/pass
 * once grouped here on every viewport (see `RevokeActionMenuItems`) - matching the design mockup's
 * "More actions" menu (which also groups actions this page doesn't have yet, e.g. attendee
 * removal, tracked separately by #356). The trigger's own `disabled` is the archived lock
 * (blocks the whole menu); "Resend ticket" additionally gets its own disabled+tooltip when the
 * event has no working mail transport - same check and copy as the Attendees list's "Send
 * tickets" button, but scoped to just this one item since future menu entries (e.g. #356) may
 * have nothing to do with mail. Every item also carries a short hint line, same
 * `.more-actions-menu__item-text`/`.more-actions-menu__item-hint` pattern as the Attendees
 * list's bulk menu (PO report: this menu's items had no descriptions). */
function MoreActionsMenu({
  event,
  onResend,
  onCopyTicketLink,
  onRemove,
  onErase,
  mailConfigured,
  showEdit,
  onEdit,
  canRevokeCheckIn,
  revokeCheckInTooltip,
  canRevokeItems,
  revokeItemsTooltip,
  isRevoked,
  revokeBusy,
  onRevokeCheckIn,
  onRevokeItems,
  onRestorePass,
  onRevokePass,
  walletPlatforms,
  walletConfigured,
  eventEnded,
  walletPass,
  walletBusy,
  onVoidWallet,
  onRestoreWallet,
  onReissueWallet,
  onRefreshStatusWallet,
  onDeleteWallet,
  onRemoveWallet,
}: Readonly<{
  event: ArchivedGuardEvent;
  onResend: () => void;
  onCopyTicketLink: () => void;
  onRemove: () => void;
  onErase: () => void;
  mailConfigured: boolean | undefined;
  /** Mobile only (useIsDesktop() in the caller) - narrow viewports fold the standalone Edit
   * button in here instead, the same "own button on desktop, menu item on mobile" move already
   * used for the Attendees list's Import/Send tickets (PO report: not enough header width for
   * every button at once, on this page specifically Edit + Revoke/Restore + More + Back). */
  showEdit: boolean;
  onEdit: () => void;
  canRevokeCheckIn: boolean;
  revokeCheckInTooltip?: string;
  canRevokeItems: boolean;
  revokeItemsTooltip?: string;
  isRevoked: boolean;
  revokeBusy: boolean;
  onRevokeCheckIn: () => void;
  onRevokeItems: () => void;
  onRestorePass: () => void;
  onRevokePass: () => void;
  walletPlatforms: EnabledWalletPlatforms;
  /** The event has a template and a working API key (EventDto.wallet_configured), whatever the
   * Wallet master switch says - all the read-only Refresh status action needs. */
  walletConfigured: boolean;
  /** The event is over: Restore is not offered (the server refuses it). */
  eventEnded: boolean;
  walletPass: WalletPassActionDto | null;
  walletBusy: boolean;
  onVoidWallet: () => void;
  onRestoreWallet: () => void;
  onReissueWallet: () => void;
  onRefreshStatusWallet: () => void;
  onDeleteWallet: () => void;
  onRemoveWallet: () => void;
}>) {
  const moreIsDesktop = useIsDesktop();
  const { open, setOpen, panelStyle, rootRef, triggerRef, panelRef } = useDropdownMenu<HTMLButtonElement>({
    align: "end",
  });
  // Refresh status reads from the provider, so it needs the event's credentials and a pass that is
  // still active - and nothing else (not the Wallet switch). Without credentials every click would
  // 409 wallet_not_configured (bot review).
  const refreshAvailable = walletConfigured && walletPass?.status === "active";
  // Same posture as refreshAvailable above for the three actions that wind a pass down - Void,
  // Remove and Delete are archive/switched-off-exempt at the API, so they need the event's
  // credentials and a pass in the right state, not the Wallet switch (walletPlatforms.any) and not
  // an unarchived event.
  const voidAvailable = walletConfigured && walletPass?.status === "active";
  const removeState = removeMenuState(walletConfigured, walletPass);
  const deleteAvailable = walletConfigured && hasAnyWalletMenuAction(walletPass);

  return (
    <div className="more-actions-menu" ref={rootRef}>
      <Button
        ref={triggerRef}
        type="button"
        variant="secondary"
        icon={<i className="ti ti-dots-vertical" aria-hidden="true" />}
        hasMenu
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="More actions"
        onClick={() => setOpen((o) => !o)}
      >
        {moreIsDesktop ? "More actions" : "More"}
      </Button>
      {open && (
        <div className="more-actions-menu__panel at-scroll" role="menu" ref={panelRef} style={panelStyle}>
          {showEdit && (
            <>
              <ArchivedGuard event={event} reasonId="edit-profile-reason-menu">
                {(guard) => (
                  <button
                    type="button"
                    role="menuitem"
                    className="more-actions-menu__item"
                    {...guard}
                    onClick={() => {
                      setOpen(false);
                      onEdit();
                    }}
                  >
                    <i className="ti ti-pencil" aria-hidden="true" />
                    <span className="more-actions-menu__item-text">
                      <span>Edit</span>
                      <span className="more-actions-menu__item-hint">Update this attendee&rsquo;s profile</span>
                    </span>
                  </button>
                )}
              </ArchivedGuard>
              <hr className="more-actions-menu__divider" />
            </>
          )}
          <ArchivedGuard
            event={event}
            reasonId="resend-ticket-mail-reason"
            disabled={mailConfigured === false}
            tooltip={
              mailConfigured === false
                ? "No mail transport configured for this event. Set one up in Event Settings → Mailing."
                : undefined
            }
          >
            {(guard) => (
              <button
                type="button"
                role="menuitem"
                className="more-actions-menu__item"
                {...guard}
                onClick={() => {
                  setOpen(false);
                  onResend();
                }}
              >
                <i className="ti ti-send" aria-hidden="true" />
                <span className="more-actions-menu__item-text">
                  <span>Resend ticket</span>
                  <span className="more-actions-menu__item-hint">Send the ticket email again</span>
                </span>
              </button>
            )}
          </ArchivedGuard>
          <button
            type="button"
            role="menuitem"
            className="more-actions-menu__item"
            onClick={() => {
              setOpen(false);
              onCopyTicketLink();
            }}
          >
            <i className="ti ti-link" aria-hidden="true" />
            <span className="more-actions-menu__item-text">
              <span>Copy ticket link</span>
              <span className="more-actions-menu__item-hint">Copy this attendee&rsquo;s ticket URL</span>
            </span>
          </button>
          <hr className="more-actions-menu__divider" />
          <RevokeActionMenuItems
            event={event}
            canRevokeCheckIn={canRevokeCheckIn}
            revokeCheckInTooltip={revokeCheckInTooltip}
            canRevokeItems={canRevokeItems}
            revokeItemsTooltip={revokeItemsTooltip}
            isRevoked={isRevoked}
            revokeBusy={revokeBusy}
            onRevokeCheckIn={() => {
              setOpen(false);
              onRevokeCheckIn();
            }}
            onRevokeItems={() => {
              setOpen(false);
              onRevokeItems();
            }}
            onRestorePass={() => {
              setOpen(false);
              onRestorePass();
            }}
            onRevokePass={() => {
              setOpen(false);
              onRevokePass();
            }}
          />
          {/* Own divider only when the group itself renders something - an unconditional one here
              would leave an empty gap between two adjacent dividers whenever the attendee has no
              wallet pass yet (bot review). Restore and push updates change what the attendee's
              wallet shows, so they need the event to still offer a wallet platform: an admin who
              turns Wallet off shouldn't still change a pass through this menu even though the Wallet
              card itself is now hidden (bot review). Void, Refresh status, Remove and Delete only
              need the event's credentials configured, switch or archive state aside - they wind a
              pass down (plan v4.2 business rules). */}
          {((walletPlatforms.any && hasAnyWalletMenuAction(walletPass)) ||
            voidAvailable ||
            refreshAvailable ||
            removeState !== "hidden" ||
            deleteAvailable) && (
            <>
              <hr className="more-actions-menu__divider" />
              <WalletActionMenuItems
                event={event}
                platformActions={walletPlatforms.any}
                eventEnded={eventEnded}
                voidAvailable={voidAvailable}
                refreshAvailable={refreshAvailable}
                removeState={removeState}
                deleteAvailable={deleteAvailable}
                walletPass={walletPass}
                walletBusy={walletBusy}
                onVoid={() => {
                  setOpen(false);
                  onVoidWallet();
                }}
                onRestore={() => {
                  setOpen(false);
                  onRestoreWallet();
                }}
                onReissue={() => {
                  setOpen(false);
                  onReissueWallet();
                }}
                onRefreshStatus={() => {
                  setOpen(false);
                  onRefreshStatusWallet();
                }}
                onDelete={() => {
                  setOpen(false);
                  onDeleteWallet();
                }}
                onRemove={() => {
                  setOpen(false);
                  onRemoveWallet();
                }}
              />
            </>
          )}
          <hr className="more-actions-menu__divider" />
          {/* Erase is not ArchivedGuard'd, unlike Resend ticket above: privacy requests can legally arrive
           * after an event ends, and the endpoint does not block on archived_at (see
           * docs/security/DSAR-PROCEDURE.md). Remove changes Reports, which are final once the event is
           * archived, so it is off there with its own tooltip, which names the way to answer a privacy request. */}
          <MoreActionsMenuItem
            icon="eraser"
            variant="danger"
            label="Erase personal data"
            hint="For a privacy request. Reports keep their numbers."
            onClick={() => {
              setOpen(false);
              onErase();
            }}
          />
          <MoreActionsMenuItem
            icon="trash"
            variant="danger"
            label="Remove from event"
            hint="For a mistake, duplicate or test person. Changes Reports."
            disabled={isEventArchived(event)}
            tooltip={isEventArchived(event) ? REMOVE_ARCHIVED_TOOLTIP : undefined}
            onClick={() => {
              setOpen(false);
              onRemove();
            }}
          />
        </div>
      )}
    </div>
  );
}

/** The reversible attendee actions share one contiguous menu group directly above deletion.
 * Extracted from AttendeeDetailPage so the menu stays a stable component instead of being
 * recreated by an inline render callback on every page render. */
function RevokeActionMenuItems({
  event,
  canRevokeCheckIn,
  revokeCheckInTooltip,
  canRevokeItems,
  revokeItemsTooltip,
  isRevoked,
  revokeBusy,
  onRevokeCheckIn,
  onRevokeItems,
  onRestorePass,
  onRevokePass,
}: Readonly<{
  event: ArchivedGuardEvent;
  canRevokeCheckIn: boolean;
  revokeCheckInTooltip?: string;
  canRevokeItems: boolean;
  revokeItemsTooltip?: string;
  isRevoked: boolean;
  revokeBusy: boolean;
  onRevokeCheckIn: () => void;
  onRevokeItems: () => void;
  onRestorePass: () => void;
  onRevokePass: () => void;
}>) {
  return (
    <>
      <ArchivedGuard
        event={event}
        reasonId="revoke-checkin-reason-menu"
        disabled={!canRevokeCheckIn || revokeBusy}
        tooltip={revokeCheckInTooltip}
      >
        {(guard) => (
          <button
            type="button"
            role="menuitem"
            className="more-actions-menu__item more-actions-menu__item--warning"
            {...guard}
            onClick={onRevokeCheckIn}
          >
            <i className="ti ti-qrcode-off" aria-hidden="true" />
            <span className="more-actions-menu__item-text">
              <span>Revoke check-in</span>
              <span className="more-actions-menu__item-hint">Undo this attendee&rsquo;s check-in</span>
            </span>
          </button>
        )}
      </ArchivedGuard>
      <ArchivedGuard
        event={event}
        reasonId="revoke-items-reason-menu"
        disabled={!canRevokeItems || revokeBusy}
        tooltip={revokeItemsTooltip}
      >
        {(guard) => (
          <button
            type="button"
            role="menuitem"
            className="more-actions-menu__item more-actions-menu__item--warning"
            {...guard}
            onClick={onRevokeItems}
          >
            <i className="ti ti-package" aria-hidden="true" />
            <span className="more-actions-menu__item-text">
              <span>Revoke items</span>
              <span className="more-actions-menu__item-hint">Reset issued items to pending</span>
            </span>
          </button>
        )}
      </ArchivedGuard>
      {isRevoked ? (
        <ArchivedGuard event={event} reasonId="restore-pass-reason-menu" disabled={revokeBusy}>
          {(guard) => (
            <button type="button" role="menuitem" className="more-actions-menu__item" {...guard} onClick={onRestorePass}>
              <i className="ti ti-refresh" aria-hidden="true" />
              <span className="more-actions-menu__item-text">
                <span>Restore pass</span>
                <span className="more-actions-menu__item-hint">Re-enable check-in for this attendee</span>
              </span>
            </button>
          )}
        </ArchivedGuard>
      ) : (
        <ArchivedGuard event={event} reasonId="revoke-pass-reason-menu">
          {(guard) => (
            <button
              type="button"
              role="menuitem"
              className="more-actions-menu__item more-actions-menu__item--danger"
              {...guard}
              onClick={onRevokePass}
            >
              <i className="ti ti-ban" aria-hidden="true" />
              <span className="more-actions-menu__item-text">
                <span>Revoke pass</span>
                <span className="more-actions-menu__item-hint">Block check-in for this attendee</span>
              </span>
            </button>
          )}
        </ArchivedGuard>
      )}
    </>
  );
}

/** Wallet actions only make sense once the attendee has actually added a pass (walletPass null
 * until their first "Add to Wallet" click succeeds or fails) - nothing renders before then. Void,
 * Refresh status, Remove and Delete wind a pass down and stay available on an archived event and
 * with the Wallet switch off (only the event's credentials matter), so they are not wrapped in
 * ArchivedGuard and do not depend on `platformActions`. Restore and Push updates change what the
 * attendee's wallet shows and keep both gates. Delete is offered for `expired` too - unlike voided,
 * expired is irreversible (there is no Restore for it). Each section gates itself rather than one
 * early return, so an expired pass still gets Remove and Delete. */
function WalletActionMenuItems({
  event,
  platformActions,
  eventEnded,
  voidAvailable,
  refreshAvailable,
  removeState,
  deleteAvailable,
  walletPass,
  walletBusy,
  onVoid,
  onRestore,
  onReissue,
  onRefreshStatus,
  onDelete,
  onRemove,
}: Readonly<{
  event: ArchivedGuardEvent;
  /** False when the event no longer offers any wallet platform: Restore and Push updates are
   * hidden (the wind-down actions below stay, see their own flags). */
  platformActions: boolean;
  /** The event is over: Restore is not offered. */
  eventEnded: boolean;
  /** Void is offered: the event has credentials configured and the pass is active. */
  voidAvailable: boolean;
  /** Refresh status is offered: the event has credentials configured and the pass is active. */
  refreshAvailable: boolean;
  /** Remove from provider: hidden without credentials or once removed, disabled (with the reason
   * as a tooltip) while the pass is still active, enabled for a voided or expired pass. */
  removeState: RemoveMenuState;
  /** Delete is offered: the event has credentials configured and a pass exists in any of the
   * active, voided or expired states. */
  deleteAvailable: boolean;
  walletPass: WalletPassActionDto | null;
  walletBusy: boolean;
  onVoid: () => void;
  onRestore: () => void;
  onReissue: () => void;
  onRefreshStatus: () => void;
  onDelete: () => void;
  onRemove: () => void;
}>) {
  if (!walletPass) return null;

  return (
    <>
      {voidAvailable && (
        <button
          type="button"
          role="menuitem"
          className="more-actions-menu__item more-actions-menu__item--warning"
          disabled={walletBusy}
          onClick={onVoid}
        >
          <i className="ti ti-wallet-off" aria-hidden="true" />
          <span className="more-actions-menu__item-text">
            <span>Void wallet pass</span>
            <span className="more-actions-menu__item-hint">Make the pass invalid on their phone</span>
          </span>
        </button>
      )}
      {/* A removed pass is voided but can never be restored or updated again (409 wallet_pass_removed),
        * so neither is offered. */}
      {platformActions && !eventEnded && !walletPass.provider_removed_at && walletPass.status === "voided" && (
        <ArchivedGuard event={event} reasonId="restore-wallet-pass-reason-menu" disabled={walletBusy}>
          {(guard) => (
            <button type="button" role="menuitem" className="more-actions-menu__item" {...guard} onClick={onRestore}>
              <i className="ti ti-refresh" aria-hidden="true" />
              <span className="more-actions-menu__item-text">
                <span>Restore wallet pass</span>
                <span className="more-actions-menu__item-hint">Make the pass valid again on their phone</span>
              </span>
            </button>
          )}
        </ArchivedGuard>
      )}
      {platformActions && !walletPass.provider_removed_at && hasWalletLifecycleActions(walletPass) && (
        <ArchivedGuard event={event} reasonId="reissue-wallet-pass-reason-menu" disabled={walletBusy}>
          {(guard) => (
            <button type="button" role="menuitem" className="more-actions-menu__item" {...guard} onClick={onReissue}>
              <i className="ti ti-refresh-dot" aria-hidden="true" />
              <span className="more-actions-menu__item-text">
                <span>Push updates</span>
                <span className="more-actions-menu__item-hint">Send the latest details to their pass</span>
              </span>
            </button>
          )}
        </ArchivedGuard>
      )}
      {/* Only for an active pass of an event with credentials configured: a voided or expired one
        * is Admitto's own recorded state and is never read again. Deliberately not ArchivedGuard'd -
        * it changes nothing at the provider, and checking what the provider says is what an
        * operator does after an event has ended. */}
      {refreshAvailable && (
        <button
          type="button"
          role="menuitem"
          className="more-actions-menu__item"
          disabled={walletBusy}
          onClick={onRefreshStatus}
        >
          <i className="ti ti-cloud-download" aria-hidden="true" />
          <span className="more-actions-menu__item-text">
            <span>Refresh status</span>
            <span className="more-actions-menu__item-hint">Get the latest status of the pass</span>
          </span>
        </button>
      )}
      {/* This is what actually stops the provider counting a voided/expired pass towards its own
        * plan; Delete below only wipes the local row and Reports history along with it. */}
      {removeState !== "hidden" && (
        <MoreActionsMenuItem
          icon="cloud-off"
          variant="danger"
          label="Remove from provider"
          hint="Delete the pass from the wallet service, keep the history"
          disabled={walletBusy || removeState === "disabled"}
          tooltip={removeState === "disabled" ? REMOVE_DISABLED_TOOLTIP : undefined}
          onClick={onRemove}
        />
      )}
      {deleteAvailable && (
        <button
          type="button"
          role="menuitem"
          className="more-actions-menu__item more-actions-menu__item--danger"
          disabled={walletBusy}
          onClick={onDelete}
        >
          <i className="ti ti-trash" aria-hidden="true" />
          <span className="more-actions-menu__item-text">
            <span>Delete wallet pass</span>
            <span className="more-actions-menu__item-hint">Delete the pass and its history for good</span>
          </span>
        </button>
      )}
    </>
  );
}

/** Small "..." menu in the Wallet card's header - copies the pass's Apple/Google install link to
 * the clipboard rather than opening it (PO review: an admin has no reason to open the install
 * page themselves, only to hand the link to someone else). Renders nothing once neither link
 * exists yet (no wallet pass, or a provider that never returned one of the two). */
function WalletLinksMenu({
  appleUrl,
  androidUrl,
  samsungEnabled,
}: Readonly<{ appleUrl: string | null; androidUrl: string | null; samsungEnabled: boolean }>) {
  const { addToast } = useToast();
  const { open, setOpen, panelStyle, rootRef, triggerRef, panelRef } = useDropdownMenu<HTMLButtonElement>({
    align: "end",
  });

  if (!appleUrl && !androidUrl && !samsungEnabled) return null;

  async function copyLink(url: string, label: string) {
    setOpen(false);
    try {
      await navigator.clipboard.writeText(url);
      addToast(`${label} link copied to clipboard`, "success");
    } catch {
      addToast("Could not copy. Clipboard access was blocked.", "error");
    }
  }

  return (
    <div className="more-actions-menu" ref={rootRef}>
      <button
        type="button"
        ref={triggerRef}
        className="at-iconbtn at-iconbtn--sm"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Wallet pass links"
        onClick={() => setOpen((o) => !o)}
      >
        <i className="ti ti-dots-vertical" aria-hidden="true" />
      </button>
      {open && (
        <div className="more-actions-menu__panel at-scroll" role="menu" ref={panelRef} style={panelStyle}>
          {appleUrl && (
            <button
              type="button"
              role="menuitem"
              className="more-actions-menu__item"
              onClick={() => void copyLink(appleUrl, "Apple Wallet")}
            >
              <i className="ti ti-brand-apple" aria-hidden="true" />
              <span className="more-actions-menu__item-text">
                <span>Copy Apple Wallet link</span>
                <span className="more-actions-menu__item-hint">Install link for this attendee's pass</span>
              </span>
            </button>
          )}
          {androidUrl && (
            <button
              type="button"
              role="menuitem"
              className="more-actions-menu__item"
              onClick={() => void copyLink(androidUrl, "Google Wallet")}
            >
              <i className="ti ti-brand-google" aria-hidden="true" />
              <span className="more-actions-menu__item-text">
                <span>Copy Google Wallet link</span>
                <span className="more-actions-menu__item-hint">Install link for this attendee's pass</span>
              </span>
            </button>
          )}
          {samsungEnabled && (
            <Tooltip content="Unavailable" className="more-actions-menu__item-wrapper" axis="horizontal">
              <button type="button" role="menuitem" className="more-actions-menu__item" disabled>
                <SamsungGlyphIcon aria-label="Samsung Wallet" />
                <span className="more-actions-menu__item-text">
                  <span>Copy Samsung Wallet link</span>
                  <span className="more-actions-menu__item-hint">Install link for this attendee's pass</span>
                </span>
              </button>
            </Tooltip>
          )}
        </div>
      )}
    </div>
  );
}

type ChipTone = "ok" | "warn" | "error" | "neutral";

function passStatusTone(status: string): ChipTone {
  if (status === "registered" || status === "confirmed") return "ok";
  if (status === "revoked") return "error";
  return "neutral";
}

function rsvpTone(status: RsvpStatus): ChipTone {
  if (status === "confirmed") return "ok";
  if (status === "declined" || status === "cancelled") return "error";
  if (status === "tentative") return "warn";
  return "neutral";
}

/** Clamped to this page's four chip tones - resolveStatusMeta's other badge variants
 * (info/confirmed/vip/primary) don't apply to any mail delivery status. */
function mailTone(status: string | null): ChipTone {
  if (!status) return "neutral";
  const variant = resolveStatusMeta(deliveryStatusBadgeKey(status)).variant;
  return variant === "ok" || variant === "warn" || variant === "error" ? variant : "neutral";
}

/** Gates Void/Restore/Push updates: only makes sense once the attendee has actually added a pass
 * to a wallet (walletPass null until their first "Add to Wallet" click succeeds or fails) and it's
 * still in an active or voided state. */
function hasWalletLifecycleActions(pass: WalletPassActionDto | null): pass is WalletPassActionDto {
  return !!pass && (pass.status === "active" || pass.status === "voided");
}

/** Gates Delete, and the divider that shows the wallet action section at all: one state wider than
 * hasWalletLifecycleActions above - expired is irreversible, so Void/Restore/Push don't apply to
 * it, but Delete (removing the local row) is still the one way to get unstuck from an expired pass
 * today (Codex review, 2026-09-27). */
function hasAnyWalletMenuAction(pass: WalletPassActionDto | null): pass is WalletPassActionDto {
  return !!pass && (pass.status === "active" || pass.status === "voided" || pass.status === "expired");
}

type RemoveMenuState = "hidden" | "disabled" | "enabled";

const REMOVE_DISABLED_TOOLTIP = "Void this wallet pass first. Only a voided or expired pass can be removed.";

/** How the "Remove from provider" item shows: not at all without the event's provider credentials
 * or once the pass is removed, disabled with its reason while the pass is still active (so an
 * admin can see the action exists, as in the bulk menu), enabled for a voided or expired pass. */
function removeMenuState(walletConfigured: boolean, pass: WalletPassActionDto | null): RemoveMenuState {
  if (!walletConfigured || !hasAnyWalletMenuAction(pass) || pass.provider_removed_at) return "hidden";
  return canRemoveWalletPass(pass) ? "enabled" : "disabled";
}

/** Gates "Remove from provider": voided or expired, and not already removed at the provider.
 * Deliberately not combined with platformActions (walletPlatforms.any) the way Void/Reissue/Delete
 * above are - Remove is archive/switched-off-exempt per the plan's business rules table, same as
 * the API route itself (ignoreWalletEnabled), so the caller only ANDs this with walletConfigured,
 * the same posture as Refresh status. */
function canRemoveWalletPass(pass: WalletPassActionDto | null): pass is WalletPassActionDto {
  return !!pass && (pass.status === "voided" || pass.status === "expired") && !pass.provider_removed_at;
}

function walletTone(pass: WalletPassActionDto | null): ChipTone {
  if (!pass) return "neutral";
  if (pass.status === "active") return "ok";
  if (pass.status === "voided" || pass.status === "failed") return "error";
  if (pass.status === "expired") return "warn";
  return "neutral";
}

/** PassCreator's firstDownloadedAt comes back as "YYYY-MM-DD HH:MM:SS" with no offset - confirmed
 * UTC by cross-checking a live pass's raw value against PassCreator's own dashboard, which shows
 * the same moment already converted to the viewer's local time (PO review, 2026-08-13). It is the
 * ATTENDEE's own action on their own device, in a timezone PassCreator's API does not expose, so it
 * is read on the event's clock like every other time on the page, with UTC in the tooltip.
 * Appending "Z" makes it a real ISO instant, so it goes through the same EventTime as the other
 * rows instead of being shown as an unparsed raw string. */
function FirstDownloaded({ raw, eventZone }: Readonly<{ raw: string; eventZone: string }>) {
  const iso = `${raw.replace(" ", "T")}Z`;
  // A value that doesn't match the expected "YYYY-MM-DD HH:MM:SS" shape (already has an offset,
  // uses a different separator, ...) would otherwise silently become an Invalid Date with no
  // fallback - show the raw provider string instead of that.
  if (Number.isNaN(new Date(iso).getTime())) return <span>{raw}</span>;
  return <EventTime iso={iso} eventZone={eventZone} />;
}

function itemStateLabel(state: string): string {
  if (state === "issued") return "Issued";
  if (state === "returned") return "Returned";
  return "Not yet";
}

/** "Revoke items" menu item's disabled-title on the detail page — same event-catalog and
 * per-attendee "nothing to do" gates as the Attendees list's bulk version
 * (bulkRevokeItemsTooltip), just singular. */
function revokeItemsMenuTooltip(itemCount: number, canRevokeItems: boolean): string | undefined {
  if (itemCount === 0) return "No items configured for this event. Add some in Event items.";
  if (!canRevokeItems) return "Nothing issued to revoke for this attendee.";
  return undefined;
}

function revokeItemsToast(revokedCount: number): { message: string; variant: "success" | "info" } {
  if (revokedCount === 0) return { message: "No issued items to revoke.", variant: "info" };
  const pluralSuffix = revokedCount === 1 ? "" : "s";
  return { message: `${revokedCount} item${pluralSuffix} revoked.`, variant: "success" };
}

/** "Revoke check-in" menu item's disabled-title on the detail page - same always-visible,
 * disabled + tooltip convention as revokeItemsMenuTooltip above, instead of hiding the item
 * entirely (PO report: "bardziej preferowałbym wyszarzoną opcję z tooltipem jak jest ładnie
 * zrobione wobec revoke items"). Covers both "never checked in"/"already undone" and "pass
 * revoked" - canRevokeCheckIn's own `blocked` param folds the latter in. */
function revokeCheckInMenuTooltip(
  checkInStatus: "admitted" | "not_admitted",
  isRevoked: boolean,
): string | undefined {
  if (isRevoked) return "This attendee's pass is revoked.";
  if (checkInStatus !== "admitted") return "This attendee isn't checked in.";
  return undefined;
}

/** Icon background/color has three looks (pending/issued/returned); the status text
 * only distinguishes "done" (issued) from everything else - matches the design mockup's
 * .att-item-row__icon vs .att-item-row__status rules exactly, not a simplification. */
function itemIconModifier(state: string): "issued" | "returned" | "" {
  if (state === "issued") return "issued";
  if (state === "returned") return "returned";
  return "";
}

function itemStateTone(state: string): "ok" | "muted" {
  return state === "issued" ? "ok" : "muted";
}

/** Whether the edit form differs from the last-loaded/saved attendee (field-by-field, including
 * custom data) — extracted out of the component (SonarCloud S3776: keeps the comparison chain out
 * of the component's own cognitive-complexity count, the same way EventOverviewPage.tsx extracts
 * buildReadinessItems). */
function isAttendeeFormDirty(
  form: AttendeeFormState | null,
  baseline: AttendeeFormState | null,
  attributeFields: CustomDataFieldDef[],
): boolean {
  if (form === null || baseline === null) return false;
  return (
    form.first_name !== baseline.first_name ||
    form.last_name !== baseline.last_name ||
    form.email !== baseline.email ||
    form.company !== baseline.company ||
    form.department !== baseline.department ||
    form.ticket_type !== baseline.ticket_type ||
    form.rsvp_status !== baseline.rsvp_status ||
    // An answer typed for a question that a condition now hides is not an edit: it is not saved.
    shownCustomFields(attributeFields, form.customFields).some(
      // A custom field is always in the form and in the baseline with an answer; the fallbacks are for the type only.
      /* v8 ignore next */
      (field) => (form.customFields[field.source_field] ?? "") !== (baseline.customFields[field.source_field] ?? ""),
    )
  );
}

/** A stored ticket_type with no matching catalog entry (type deleted after assignment, or legacy
 * pre-catalog data) has no <option> to bind to — surfaced as its own option instead of silently
 * falling back to the blank "—" option (fail-open, same philosophy as ticketTypeBadge.tsx's
 * catalog resolver). Extracted out of the component (SonarCloud S3776). */
function resolveOrphanedTicketType(ticketType: string, ticketTypes: TicketTypeDto[]): string | null {
  if (!ticketType) return null;
  return ticketTypes.some((type) => type.key === ticketType) ? null : ticketType;
}

/** Ticket type picker options: the "-" (none) sentinel, the orphaned type surfaced by
 * `resolveOrphanedTicketType` if there is one, then the event's own catalog. Extracted out of
 * the component (SonarCloud S3776). */
function buildTicketTypeOptions(
  orphanedTicketType: string | null,
  ticketTypes: TicketTypeDto[],
): { id: string; label: string }[] {
  const options = [{ id: "", label: "No ticket type" }];
  if (orphanedTicketType) {
    options.push({ id: orphanedTicketType, label: `${orphanedTicketType} (not in catalog)` });
  }
  options.push(...ticketTypes.map((type) => ({ id: type.key, label: type.label })));
  return options;
}

/** Overview tab: read-only profile, additional info, wallet placeholder, event items, and
 * delivery history - extracted out of the component (SonarCloud S3776: keeps this tab's own
 * conditional rendering out of the component's cognitive-complexity count). */
function AttendeeOverviewTab({
  detail,
  ticketTypes,
  attendeeSource,
  customDataEntries,
  guestQuestions,
  canReveal,
  companionCard,
  eventItems,
  event,
  walletPlatforms,
}: Readonly<{
  detail: AttendeeDetailDto;
  ticketTypes: TicketTypeDto[];
  attendeeSource: string | null;
  customDataEntries: Array<[string, string, string]>;
  /** The questions about the guest: the sensitive ones are drawn masked, with "Show" for whoever `canReveal`. */
  guestQuestions: CustomDataFieldDef[];
  canReveal: boolean;
  /** The card of the person the guest brings, or nothing for a guest who brings nobody. */
  companionCard: ReactNode;
  eventItems: AttendeeDetailDto["event_items"];
  event: EventDto;
  walletPlatforms: EnabledWalletPlatforms;
}>) {
  const [sentMessageRow, setSentMessageRow] = useState<DeliveryDto | null>(null);
  const [detailsRow, setDetailsRow] = useState<DeliveryDto | null>(null);
  const deliveryCounts = countDeliveryOutcomes(detail.deliveries);
  const sensitiveAnswers =
    sensitiveQuestions(guestQuestions).length > 0 ? (
      <AttendeeSensitiveAnswers
        key={`${detail.id}:${detail.updated_at}`}
        eventId={event.id}
        attendeeId={detail.id}
        questions={guestQuestions}
        slot={null}
        who="guest"
        canReveal={canReveal}
        timezone={event.timezone}
      />
    ) : null;
  // The install links open the public Add to Wallet route, which does nothing for a pass that was
  // removed at the provider, so an admin must not be offered them to copy and send.
  const removedAtProvider = !!detail.wallet_pass?.provider_removed_at;

  // React Router reuses this same AttendeeDetailPage/AttendeeOverviewTab instance across
  // :attendeeId param changes - without this, a delivery modal left open while navigating to a
  // different attendee would keep showing the previous attendee's delivery.
  useEffect(() => {
    setSentMessageRow(null);
    setDetailsRow(null);
  }, [detail.id]);

  const deliveryHistoryActions =
    detail.deliveries.length > 0 ? (
      <div
        className="attendee-delivery-stats"
        aria-label={`Delivery summary: ${deliveryCounts.sent} sent, ${deliveryCounts.bounced} bounced`}
      >
        <span className="attendee-delivery-stats__item attendee-delivery-stats__item--sent" title="Sent">
          <i className="ti ti-mail-check" aria-hidden="true" />
          <span>{deliveryCounts.sent}</span>
        </span>
        <span className="attendee-delivery-stats__item attendee-delivery-stats__item--bounced" title="Bounced">
          <i className="ti ti-mail-x" aria-hidden="true" />
          <span>{deliveryCounts.bounced}</span>
        </span>
      </div>
    ) : undefined;
  return (
    <div className="attendee-detail-grid">
      <div className="attendee-detail-main">
        <Card title="Profile" className="attendee-detail-profile">
          <div className="attendee-detail-readonly">
            <div className="attendee-detail-row">
              <span>Email</span>
              <span className="mono">{detail.email}</span>
            </div>
            <div className="attendee-detail-row">
              <span>Ticket type</span>
              <TicketTypeBadge ticketType={detail.ticket_type} catalog={ticketTypes} />
            </div>
            <div className="attendee-detail-row">
              <span>Company</span>
              <span>{detail.company ?? "-"}</span>
            </div>
            <div className="attendee-detail-row">
              <span>Department</span>
              <span>{detail.department ?? "-"}</span>
            </div>
            {attendeeSource && (
              <div className="attendee-detail-row">
                <span>Added via</span>
                <span>{attendeeSource}</span>
              </div>
            )}
            <div className="attendee-detail-row">
              <span>Registered on</span>
              <EventTime iso={detail.created_at} eventZone={event.timezone} actor={{ zone: detail.client_timezone, label: ACTOR_CLOCK }} />
            </div>
          </div>
        </Card>

        {/* Right after the profile: the person the guest brings is part of who is coming, and the card should not sit below an empty
            "Additional information" on a phone. */}
        {companionCard}

        <Card title="Additional information">
          {customDataEntries.length === 0 && !sensitiveAnswers ? (
            <EmptyState
              icon={<i className="ti ti-list-details" aria-hidden="true" />}
              title="No additional information"
              description="Custom fields will appear here once this attendee has some."
            />
          ) : (
            <div className="attendee-detail-readonly">
              {customDataEntries.map(([key, label, value]) => (
                <div className={`attendee-detail-row${isLongAnswer(value) ? " attendee-detail-row--long" : ""}`} key={key}>
                  <span>{label}</span>
                  <span>{value}</span>
                </div>
              ))}
              {sensitiveAnswers}
            </div>
          )}
        </Card>

        {/* Deliberately not walletPlatforms.any (Apple/Google only, see its own doc comment) -
            unlike the pass-lifecycle menu items further up this file (real actions on a real
            pass, which can only exist for Apple/Google), this card's own Samsung row reads real
            registration data the same way Apple/Google's do, so it must still show for an event
            that enables Samsung alone. */}
        {(walletPlatforms.apple || walletPlatforms.google || walletPlatforms.samsung) && (
          <Card
            title="Wallet"
            actions={
              <WalletLinksMenu
                appleUrl={walletPlatforms.apple && !removedAtProvider ? detail.wallet_apple_link : null}
                androidUrl={walletPlatforms.google && !removedAtProvider ? detail.wallet_google_link : null}
                samsungEnabled={walletPlatforms.samsung && !removedAtProvider}
              />
            }
          >
            {detail.wallet_pass ? (
              <div className="attendee-detail-readonly">
                {walletPlatforms.apple && (
                  <div className="attendee-detail-row">
                    <span>Apple Wallet</span>
                    <span>
                      {walletRegistrationLabel(
                        detail.wallet_pass.apple_active_registrations,
                        detail.wallet_pass.apple_inactive_registrations,
                        !!detail.wallet_pass.provider_removed_at,
                      )}
                    </span>
                  </div>
                )}
                {walletPlatforms.google && (
                  <div className="attendee-detail-row">
                    <span>Google Wallet</span>
                    <span>
                      {walletRegistrationLabel(
                        detail.wallet_pass.google_active_registrations,
                        detail.wallet_pass.google_inactive_registrations,
                        !!detail.wallet_pass.provider_removed_at,
                      )}
                    </span>
                  </div>
                )}
                {/* Same registration-status mechanism as Apple/Google above (confirmed live against
                    PassCreator's GET /api/v3/pass search response, 2026-09-02) - reads real data,
                    it just stays 0/null for every attendee today since PassCreator hasn't finished
                    activating Samsung Wallet for any template yet (walletApps.android.samsung.
                    templateCreated: false). No code change needed once that flips. */}
                {walletPlatforms.samsung && (
                  <div className="attendee-detail-row">
                    <span>Samsung Wallet</span>
                    <span>
                      {walletRegistrationLabel(
                        detail.wallet_pass.samsung_active_registrations,
                        detail.wallet_pass.samsung_inactive_registrations,
                        !!detail.wallet_pass.provider_removed_at,
                      )}
                    </span>
                  </div>
                )}
                {/* None of these timestamps carries the zone it happened in (the pass is created by
                    the first tap on Add to Wallet, which may be a mail scanner's; voided_at,
                    last_synced_at and registration_checked_at are admin or worker actions with no
                    persisted zone; first_downloaded_at is PassCreator's own UTC value), so every
                    row reads on the event's clock, the same text for every viewer, and its tooltip
                    names UTC only. The zone an admin acted in is in the tooltip of the Activity tab
                    (standards/admin-spa/time-display.md). */}
                {detail.wallet_pass.first_downloaded_at && (
                  <div className="attendee-detail-row">
                    <span>First downloaded</span>
                    <FirstDownloaded raw={detail.wallet_pass.first_downloaded_at} eventZone={event.timezone} />
                  </div>
                )}
                {/* Admitto's own capture (WalletPass.user_agent's schema comment) - same source
                    Passcreator's hosted pass page reads its own device info from, just seen on our
                    own redirect hop instead. Labeled "Added from", not "Device": the browser that
                    opened the wallet link isn't guaranteed to be the device the pass ends up
                    installed on (e.g. Google Wallet's own "save to your account" flow can add it to
                    a different, already-signed-in Android phone - CodeRabbit review), so this row
                    states only what Admitto actually knows. Gated on first_confirmed_at too, not
                    just user_agent: a corporate mail scanner pre-fetching the wallet link can create
                    a real pass and populate user_agent with its own identity before the attendee
                    ever opens the email, but it can't fake a real wallet app confirming the pass was
                    added, so first_confirmed_at stays null for it - showing this row only once a
                    confirmed registration exists keeps a bot's hit from ever surfacing here. */}
                {detail.wallet_pass.user_agent && detail.wallet_pass.first_confirmed_at && (
                  <div className="attendee-detail-row">
                    <span>Added from</span>
                    <span>{parseUserAgentWithVersion(detail.wallet_pass.user_agent)}</span>
                  </div>
                )}
                {detail.wallet_pass.issued_at && (
                  <div className="attendee-detail-row">
                    <span>Pass created</span>
                    <EventTime iso={detail.wallet_pass.issued_at} eventZone={event.timezone} />
                  </div>
                )}
                {detail.wallet_pass.voided_at && (
                  <div className="attendee-detail-row">
                    <span>Voided</span>
                    <EventTime iso={detail.wallet_pass.voided_at} eventZone={event.timezone} />
                  </div>
                )}
                {/* Set once "Remove from provider" has run (PR 3) - status above stays whatever
                    it was (voided/expired); this is a separate, provider-presence fact. */}
                {detail.wallet_pass.provider_removed_at && (
                  <div className="attendee-detail-row">
                    <span>Removed from provider</span>
                    <EventTime iso={detail.wallet_pass.provider_removed_at} eventZone={event.timezone} />
                  </div>
                )}
                {detail.wallet_pass.last_synced_at && (
                  <div className="attendee-detail-row">
                    <span>Last updated</span>
                    <EventTime iso={detail.wallet_pass.last_synced_at} eventZone={event.timezone} />
                  </div>
                )}
                {detail.wallet_pass.registration_checked_at && (
                  <div className="attendee-detail-row">
                    <span>Last system status update</span>
                    <EventTime iso={detail.wallet_pass.registration_checked_at} eventZone={event.timezone} />
                  </div>
                )}
                {detail.wallet_pass.last_error_code && (
                  <div className="attendee-detail-row">
                    <span>Last error</span>
                    <span className="mono">{detail.wallet_pass.last_error_code}</span>
                  </div>
                )}
              </div>
            ) : (
              <EmptyState
                icon={<i className="ti ti-wallet" aria-hidden="true" />}
                title="Not added to a wallet"
                description="This attendee hasn't added their ticket to a wallet yet."
              />
            )}
          </Card>
        )}
      </div>

      <div className="attendee-detail-side">
        <Card title="Event items">
          {eventItems.length === 0 ? (
            <EmptyState
              icon={<i className="ti ti-package" aria-hidden="true" />}
              title="No event items"
              description="This event has no hand-out items configured yet."
            />
          ) : (
            <ul className="attendee-items-list">
              {eventItems.map((item) => (
                <li className="attendee-items-row" key={item.key}>
                  <span
                    className={[
                      "attendee-items-row__icon",
                      itemIconModifier(item.state) &&
                        `attendee-items-row__icon--${itemIconModifier(item.state)}`,
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    <i
                      className={`ti ti-${item.state === "issued" || item.state === "returned" ? "circle-check" : (item.icon ?? "package")}`}
                      aria-hidden="true"
                    />
                  </span>
                  <span className="attendee-items-row__label">{item.label}</span>
                  <span
                    className={`attendee-items-row__state attendee-items-row__state--${itemStateTone(item.state)}`}
                  >
                    {itemStateLabel(item.state)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Delivery history" actions={deliveryHistoryActions}>
          {detail.deliveries.length === 0 ? (
            <EmptyState
              icon={<i className="ti ti-mail-off" aria-hidden="true" />}
              title="No delivery attempts yet"
              description="Ticket emails and resends will appear here once one is sent."
            />
          ) : (
            <div className="attendee-deliveries-scroll at-scroll">
              <ul className="attendee-deliveries">
                {detail.deliveries.map((delivery) => {
                  const statusMeta = resolveStatusMeta(deliveryStatusBadgeKey(delivery.status));
                  const iconTone = statusMeta.variant;
                  const deliveredAt = rowTimestamp(delivery);
                  const timeParts = deliveryHistoryTimeParts(deliveredAt, event.timezone);
                  return (
                    <li className="attendee-delivery" key={delivery.id}>
                      <Tooltip content={statusMeta.label} className="attendee-delivery__icon-tip">
                        <span
                          className={`attendee-delivery__icon attendee-delivery__icon--${iconTone}`}
                          aria-label={statusMeta.label}
                        >
                          <i
                            className={`ti ti-${deliveryHistoryIcon(delivery.purpose, delivery.status)}`}
                            aria-hidden="true"
                          />
                        </span>
                      </Tooltip>
                      <div className="attendee-delivery__body">
                        <div className="attendee-delivery__subject">
                          {delivery.rendered_subject ?? "Ticket email"}
                        </div>
                        {delivery.recipient_email && (
                          <div className="attendee-delivery__to">
                            <span aria-hidden="true">→</span> {delivery.recipient_email}
                          </div>
                        )}
                      </div>
                      {timeParts && deliveredAt ? (
                        <time
                          className="attendee-delivery__time time-text"
                          dateTime={deliveredAt}
                          title={otherClocks(deliveredAt, event.timezone, { zone: delivery.client_timezone, label: SENDER_CLOCK })}
                        >
                          <span className="attendee-delivery__time-date">{timeParts.date}</span>
                          <span className="attendee-delivery__time-clock">{timeParts.time}</span>
                        </time>
                      ) : (
                        <span className="attendee-delivery__time time-text">-</span>
                      )}
                      <DeliveryRowMenu
                        row={delivery}
                        onViewSentMessage={setSentMessageRow}
                        onViewDetails={setDetailsRow}
                      />
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </Card>
      </div>
      {sentMessageRow && (
        <SentMessagePreviewModal
          eventId={event.id}
          row={sentMessageRow}
          onClose={() => setSentMessageRow(null)}
        />
      )}
      {detailsRow && (
        <DeliveryDetailsModal
          eventId={event.id}
          timezone={event.timezone}
          row={detailsRow}
          showOpenAttendee={false}
          onClose={() => setDetailsRow(null)}
          onViewSentMessage={(row) => {
            setDetailsRow(null);
            setSentMessageRow(row);
          }}
        />
      )}
    </div>
  );
}

/** Activity tab: chronological action log — extracted out of the component (SonarCloud S3776:
 * keeps this tab's own conditional rendering out of the component's cognitive-complexity count). */
function AttendeeActivityTab({
  actionLog,
  timezone,
  total,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  attributeFields,
  eventItems,
  ticketTypes,
}: Readonly<{
  actionLog: AttendeeDetailDto["action_log"];
  /** The event's zone: the clock every time of the page is read on. */
  timezone: string;
  total: number;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  attributeFields: CustomDataFieldDef[];
  eventItems: AttendeeDetailDto["event_items"];
  ticketTypes: TicketTypeDto[];
}>) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  return (
    <Card padded>
      {actionLog.length === 0 ? (
        <EmptyState
          icon={<i className="ti ti-history" aria-hidden="true" />}
          title="No activity yet"
          description="Events will appear here as you work with this attendee."
        />
      ) : (
        <ul className="at-timeline">
          {actionLog.map((entry) => {
            const detailText = getTimelineDetail(entry, attributeFields, eventItems, ticketTypes);
            return (
              <li key={entry.id} className="at-tl-item">
                <div className={`at-tl-dot at-tl-dot--${getTimelineTone(entry)}`}>
                  <i className={`ti ti-${getTimelineIcon(entry.action_type)}`} aria-hidden="true" />
                </div>
                <div className="at-tl-body">
                  <b>{getTimelineLabel(entry)}</b>
                  {detailText && <span>{detailText}</span>}
                </div>
                <div className="at-tl-meta">
                  <EventTime className="at-tl-time" iso={entry.created_at} eventZone={timezone} actor={{ zone: entry.client_timezone, label: ACTOR_CLOCK }} />
                  <span className="at-tl-actor">
                    <i className="ti ti-user" aria-hidden="true" />
                    {getTimelineActor(entry)}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {total > 0 && (
        <PaginationFooter
          idPrefix="attendee-activity"
          page={page}
          pageSize={pageSize}
          totalPages={pageCount}
          totalRows={total}
          pageSizeOptions={ACTIVITY_PAGE_SIZE_OPTIONS}
          onPageSizeChange={onPageSizeChange}
          onPrevious={() => onPageChange(page - 1)}
          onNext={() => onPageChange(page + 1)}
        />
      )}
    </Card>
  );
}

type AssignedNoteAuthorRole = Exclude<NoteAuthorRole, null>;

// Same role → color/label mapping used everywhere else a role reads to a human (Staff users,
// topbar user menu) - this used to keep its own two-letter-code copy ("SA"/"AD"/"OP"), which
// read as a stale/legacy badge next to the canonical full-word one shown elsewhere (PO report).
function noteRoleBadgeVariant(role: AssignedNoteAuthorRole): BadgeProps["variant"] {
  return ROLE_BADGE_VARIANT[role];
}

function noteRoleShort(role: AssignedNoteAuthorRole): string {
  return ROLE_LABELS[role];
}

/** Delete rule (PO): admins may delete their own note or one written by an operator, but not
 * another admin's or a superadmin's; a superadmin may delete any note. Edit stays own-note-only
 * for every role - the server re-enforces both authoritatively regardless of what these hide. */
function canDeleteNote(
  note: AttendeeDetailDto["notes"][number],
  currentUserId: string | undefined,
  superadminUser: boolean,
  orgAdminUser: boolean,
): boolean {
  if (note.author_user_id === currentUserId) return true;
  if (superadminUser) return true;
  return orgAdminUser && note.author_role === "operator";
}

/** "Show" for sensitive answers is offered only while the detail on screen is the attendee of the address: the page keeps the previous
 * attendee's detail until the next one is in, and a reveal that began there must neither stay nor finish on a person the address has
 * left. The server decides who may read the answers; this is only what the page offers. */
function canRevealOn(orgAdminUser: boolean, shownId: string, addressId: string): boolean {
  return orgAdminUser && shownId === addressId;
}

type NoteEditState = {
  noteId: string | null;
  draft: string;
  submitting: boolean;
};

/** Internal, staff-only notes on this attendee - shares the same AttendeeNote rows as the
 * check-in operator's own "Add note" action, so a note added on either side shows up on the
 * other (matches the mockup's "Internal, visible to staff only, never shown to the attendee"). */
function AttendeeNotesTab({
  notes,
  event,
  notesTotal,
  notesPage,
  notesPageSize,
  onPageChange,
  draft,
  onDraftChange,
  onSubmit,
  submitting,
  currentUserId,
  superadminUser,
  orgAdminUser,
  editState,
  onEditDraftChange,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onRequestDelete,
  mutationsDisabled,
}: Readonly<{
  notes: AttendeeDetailDto["notes"];
  notesTotal: number;
  notesPage: number;
  notesPageSize: number;
  onPageChange: (page: number) => void;
  event: EventDto;
  draft: string;
  onDraftChange: (value: string) => void;
  onSubmit: () => void;
  submitting: boolean;
  currentUserId: string | undefined;
  superadminUser: boolean;
  orgAdminUser: boolean;
  editState: NoteEditState;
  onEditDraftChange: (value: string) => void;
  onStartEdit: (note: AttendeeDetailDto["notes"][number]) => void;
  onCancelEdit: () => void;
  onSaveEdit: () => void;
  onRequestDelete: (noteId: string) => void;
  mutationsDisabled: boolean;
}>) {
  const pageCount = Math.max(1, Math.ceil(notesTotal / notesPageSize));
  return (
    <Card padded>
      <div className="at-flow at-flow--end">
        <Notice variant="info" className="at-notes-hint">
          Internal notes are visible to staff only and are never shown to the attendee.
        </Notice>
      </div>
      <div className="at-notes-form">
        <textarea
          id="attendee-new-note"
          name="note"
          className="at-textarea at-notes-form__textarea"
          rows={2}
          aria-label="New internal note"
          // 2000-char cap matches NoteModal.tsx (check-in) and the backend's MAX_ATTENDEE_NOTE_LENGTH.
          maxLength={2000}
          placeholder="Add a note about this attendee…"
          value={draft}
          disabled={mutationsDisabled || submitting}
          onChange={(e) => onDraftChange(e.target.value)}
        />
        <div className="at-notes-form__actions">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={mutationsDisabled || !draft.trim() || submitting}
            loading={submitting}
            onClick={onSubmit}
          >
            Add
          </Button>
        </div>
      </div>
      {notes.length === 0 ? (
        <EmptyState
          icon={<i className="ti ti-notes" aria-hidden="true" />}
          title="No notes yet"
          description="Notes added about this attendee will appear here."
        />
      ) : (
        <ul className="at-notes-list">
          {notes.map((note) => {
            const isOwn = !mutationsDisabled && note.author_user_id === currentUserId;
            const canDelete = !mutationsDisabled && canDeleteNote(note, currentUserId, superadminUser, orgAdminUser);
            const isEditing = !mutationsDisabled && editState.noteId === note.id;
            return (
              <li key={note.id} className="at-notes-list__item">
                <div className="at-notes-list__head">
                  <div className="at-notes-list__author-group">
                    <Avatar name={note.author_display} size="sm" />
                    <span className="at-notes-list__author">{note.author_display}</span>
                    {note.author_role && (
                      <Badge variant={noteRoleBadgeVariant(note.author_role)} title={note.author_role}>
                        {noteRoleShort(note.author_role)}
                      </Badge>
                    )}
                  </div>
                  {/* AttendeeNote has no per-note captured timezone (unlike Activity log entries), so the
                   * tooltip names UTC only (standards/admin-spa/time-display.md). */}
                  <EventTime className="at-notes-list__time" iso={note.created_at} eventZone={event.timezone} />
                </div>
                {isEditing ? (
                  <div className="at-notes-list__edit">
                    <textarea
                      id={`attendee-edit-note-${note.id}`}
                      name="note"
                      className="at-textarea at-notes-form__textarea"
                      rows={2}
                      aria-label="Edit note"
                      maxLength={2000}
                      value={editState.draft}
                      disabled={editState.submitting}
                      onChange={(e) => onEditDraftChange(e.target.value)}
                    />
                    <div className="at-notes-form__actions">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={editState.submitting}
                        onClick={onCancelEdit}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={
                          !editState.draft.trim() ||
                          editState.submitting ||
                          editState.draft.trim() === note.body.trim()
                        }
                        loading={editState.submitting}
                        onClick={onSaveEdit}
                      >
                        Save
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="at-notes-list__text">{note.body}</p>
                    {(isOwn || canDelete) && (
                      <div className="at-notes-list__actions">
                        {isOwn && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            icon={<i className="ti ti-pencil" aria-hidden="true" />}
                            aria-label={`Edit note by ${note.author_display}`}
                            onClick={() => onStartEdit(note)}
                          >
                            Edit
                          </Button>
                        )}
                        {canDelete && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            icon={<i className="ti ti-trash" aria-hidden="true" />}
                            aria-label={`Delete note by ${note.author_display}`}
                            onClick={() => onRequestDelete(note.id)}
                          >
                            Delete
                          </Button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {notesTotal > notesPageSize && (
        <nav className="at-notes-pagination" aria-label="Notes pagination">
          {/* aria-disabled, never disabled (see PaginationFooter): the button just pressed becomes the edge one. */}
          <Button type="button" variant="ghost" size="sm" aria-disabled={notesPage <= 1} onClick={() => onPageChange(notesPage - 1)}>
            Previous
          </Button>
          <span>Page {notesPage} of {pageCount}</span>
          <Button type="button" variant="ghost" size="sm" aria-disabled={notesPage >= pageCount} onClick={() => onPageChange(notesPage + 1)}>
            Next
          </Button>
        </nav>
      )}
    </Card>
  );
}

/** The answers an edit changes, by key. Only the questions that are asked: what is typed for one that a condition hides is not sent, and what
 * is saved for it stays. A sensitive question is write-only (D-E6): an empty box is no change and is never sent, so it cannot clear the answer. */
function customDataPatchOf(
  form: AttendeeFormState,
  detail: AttendeeDetailDto,
  attributeFields: CustomDataFieldDef[],
): Record<string, string | null> {
  const customDataPatch: Record<string, string | null> = {};
  for (const field of shownCustomFields(attributeFields, form.customFields)) {
    const key = field.source_field;
    // The form holds an entry for every question that is asked (toAttendeeForm, mergeFormAfterReload): the fallback only satisfies the index type.
    /* v8 ignore next */
    const next = form.customFields[key] ?? "";
    if (field.sensitive === true && next === "") continue;
    const current = readCustomDataField(detail.custom_data, key) ?? "";
    if (next !== current) customDataPatch[key] = next || null;
  }
  return customDataPatch;
}

/** Event attendee detail: profile edit, pass revoke/restore, resend, and activity log. */
/** Diffs the edit form against the loaded attendee to build the PATCH body — top-level fields
 * plus any changed custom-data attributes — extracted out of handleSave (SonarCloud S3776). */
function buildAttendeePatch(
  form: AttendeeFormState,
  detail: AttendeeDetailDto,
  attributeFields: CustomDataFieldDef[],
): UpdateAttendeePatch {
  const patch: UpdateAttendeePatch = {};
  if (form.first_name !== (detail.first_name ?? "")) patch.first_name = form.first_name;
  if (form.last_name !== (detail.last_name ?? "")) patch.last_name = form.last_name;
  if (form.email !== detail.email) patch.email = form.email;
  if (form.company !== (detail.company ?? "")) patch.company = form.company || null;
  if (form.department !== (detail.department ?? "")) patch.department = form.department || null;
  if (form.ticket_type !== (detail.ticket_type ?? "")) patch.ticket_type = form.ticket_type || null;
  if (form.rsvp_status !== detail.rsvp_status) patch.rsvp_status = form.rsvp_status;

  const customDataPatch = customDataPatchOf(form, detail, attributeFields);
  if (Object.keys(customDataPatch).length > 0) patch.custom_data_fields = customDataPatch;

  return patch;
}

/** True once the edit form differs from the loaded attendee on a WALLET_RELEVANT_ATTENDEE_FIELDS
 * field, and the attendee has a confirmed device registration to actually receive the resulting
 * push - extracted out of AttendeeDetailPage (SonarCloud S3776), same reasoning as
 * isAttendeeFormDirty above. Deliberately NOT isWalletPassInstalled(detail.wallet_pass,
 * walletPlatforms) - that helper's platform gating is correct for the status badge (don't claim
 * "Added" from a disabled platform's stale registration), but wrong here:
 * pushWalletUpdateOnAttendeeChangeBestEffort (attendees-api-routes.ts) pushes to any *active* pass
 * regardless of which platform toggles are currently on, so a registration on a since-disabled
 * platform still gets pushed - hiding the notice there would under-warn (CodeRabbit review). A
 * pass with zero registrations at all (never actually added) still doesn't count - nobody has it
 * to be bothered by an update. status === "active" is required too - pushWalletUpdateOnAttendeeChangeBestEffort
 * itself skips a voided pass on an ordinary profile edit (it only pushes a voided one when that
 * same request is the one that just voided it), and voiding never clears the registration counts,
 * so a voided pass would otherwise still read as "confirmed installed" here (CodeRabbit review).
 * Informational only, not a blocking ConfirmDialog (unlike the
 * event-wide cascade in EventSettingsPage.tsx) - editing one attendee's profile is a frequent,
 * single-target action that only ever reaches their own already-installed pass, not hundreds of
 * others (AGENTS.md's toast/Notice/ConfirmDialog table: a persistent fact about the surrounding
 * view, not a destructive confirmation). */
function computeWalletPushNoticeVisible(
  form: AttendeeFormState,
  detail: AttendeeDetailDto,
  attributeFields: CustomDataFieldDef[],
): boolean {
  const hasConfirmedWalletRegistration =
    !!detail.wallet_pass &&
    detail.wallet_pass.status === "active" &&
    ((detail.wallet_pass.apple_active_registrations ?? 0) > 0 ||
      (detail.wallet_pass.google_active_registrations ?? 0) > 0 ||
      (detail.wallet_pass.samsung_active_registrations ?? 0) > 0);
  if (!hasConfirmedWalletRegistration) return false;
  return Object.keys(buildAttendeePatch(form, detail, attributeFields)).some(
    (key) =>
      (WALLET_RELEVANT_ATTENDEE_FIELDS as readonly string[]).includes(key) &&
      isWalletFieldMappingRelevant(key, ATTENDEE_FIELD_PLACEHOLDERS, detail.wallet_field_mapping),
  );
}

type SaveErrorOutcome =
  | { kind: "email_conflict" }
  | { kind: "stale_write" }
  | { kind: "message"; message: string };

/** Classifies a failed profile save into the UI action it should trigger — extracted out of
 * handleSave (SonarCloud S3776). Shares its custom-data-error copy with AddAttendeeModal via
 * `customDataApiErrorMessage` (docs/dev/error-and-notice-copy.md rule 1: one message per cause,
 * not the same generic string reimplemented at every call site). Async: on a custom-data error it
 * re-fetches the field defs before describing the failure, since another admin may have changed
 * options/type between this page's load and this save, and the server just validated against
 * whatever is current now - describing the failure from stale local state can quote a value as a
 * valid option in the same sentence that rejects it. */
async function classifySaveError(
  err: unknown,
  eventId: string,
  attributeFields: CustomDataFieldDef[],
  setAttributeFields: (fields: CustomDataFieldDef[]) => void,
): Promise<SaveErrorOutcome> {
  if (err instanceof ApiError && err.status === 409) {
    if (hasApiErrorCode(err, "email_conflict")) return { kind: "email_conflict" };
    if (hasApiErrorCode(err, "stale_write")) return { kind: "stale_write" };
    return { kind: "message", message: "Could not save changes." };
  }
  if (
    err instanceof ApiError &&
    err.status === 400 &&
    (hasApiErrorCode(err, "unknown_custom_data_field") ||
      hasApiErrorCode(err, "required_custom_data_field_missing") ||
      hasApiErrorCode(err, "validation_failed"))
  ) {
    const freshFields = await fetchAttendeeCustomFields(eventId).catch(() => attributeFields);
    setAttributeFields(freshFields);
    return {
      kind: "message",
      message:
        customDataApiErrorMessage(freshFields, err) ??
        "Check the attribute fields and try again.",
    };
  }
  return { kind: "message", message: operatorApiErrorMessage(err, "Failed to save changes.") };
}

type PassStatusErrorOutcome =
  | { kind: "capacity"; eventFull: EventFullMeta }
  | { kind: "stale_write" }
  | { kind: "message"; message: string };

/** Next form value after a pass-status change lands — merges onto any in-progress edit, or falls
 * back to a fresh form when there's none to merge onto — extracted out of handlePassStatusChange
 * (SonarCloud S3776: keeps this nested branch out of its cognitive-complexity count). */
function nextFormAfterPassStatusChange(
  currentForm: AttendeeFormState | null,
  previousDetail: AttendeeDetailDto,
  updated: AttendeeDetailDto,
  attributeFields: CustomDataFieldDef[],
): AttendeeFormState {
  if (!currentForm) return toAttendeeForm(updated, attributeFields);
  return mergeFormAfterReload(currentForm, previousDetail, updated, attributeFields);
}

/** Why restoring a pass was refused for want of room: one seat for an attendee alone, and more (in places, not in
 * people) when their companions come back with them. */
function restoreCapacityMessage({ current, capacity, incoming }: EventFullMeta): string {
  if (incoming != null && incoming > 1) {
    const free = Math.max(0, capacity - current);
    const companions = incoming === 2 ? "their companion" : "their companions";
    return `Not enough free places: this attendee and ${companions} need ${incoming}, and ${free} ${free === 1 ? "is" : "are"} free. Free a place or increase capacity before restoring this pass.`;
  }
  return `Event is at capacity (${current}/${capacity}). Free a slot or increase capacity before restoring this pass.`;
}

/** What the toast says after a pass was revoked or restored. When the staff member asked to tell the guest, it says what became of the
 * email: the pass is revoked either way, so a notice that could not be queued is a warning, not an error. It says queued, not sent: the
 * worker sends it a moment later, and the delivery history shows what became of it. */
function passStatusToast(
  nextStatus: "registered" | "revoked",
  guestNotice: UpdateAttendeeResponse["guest_notice"],
): { message: string; variant: "success" | "warning" } {
  if (nextStatus === "registered") return { message: "Pass restored", variant: "success" };
  if (guestNotice === "queued") return { message: "Pass revoked. The email to the guest is queued.", variant: "success" };
  if (guestNotice === "not_queued") return { message: "Pass revoked. The email to the guest could not be queued.", variant: "warning" };
  return { message: "Pass revoked", variant: "success" };
}

/** Classifies a failed pass status change into the UI action it should trigger — extracted out
 * of handlePassStatusChange (SonarCloud S3776). */
function classifyPassStatusError(err: unknown): PassStatusErrorOutcome {
  if (err instanceof ApiError && err.status === 409) {
    if (err.code === "event_full" && err.eventFull) return { kind: "capacity", eventFull: err.eventFull };
    if (err.code === "stale_write") return { kind: "stale_write" };
    return { kind: "message", message: "Could not update pass status." };
  }
  return { kind: "message", message: operatorApiErrorMessage(err, "Could not update pass status.") };
}

/** The Pass/Attendance/Ticket delivery/Check-in/Wallet chip strip at the top of the page -
 * extracted out of AttendeeDetailPage (SonarCloud S3776, and to stop this specific block from
 * repeatedly tipping the mega-component over the cognitive-complexity budget every time a wallet
 * platform check here changes - see AttendeeOverviewTab above for the same reasoning applied to a
 * different part of this same page). Purely presentational - reads props, renders chips, no
 * handlers or local state of its own. */
/** The day and time of a check-in as the status strip shows them, or nothing for an attendee who has not been admitted. */
function admissionPartsOf(admittedAt: string | null, timezone: string): AdmissionDisplayParts | null {
  return admittedAt === null ? null : formatAdmissionDisplayParts(admittedAt, timezone);
}

function AttendeeStatusStrip({
  detail,
  lastMail,
  admissionParts,
  walletPlatforms,
  erased = false,
}: Readonly<{
  detail: AttendeeDetailDto;
  lastMail: string | null;
  admissionParts: AdmissionDisplayParts | null;
  walletPlatforms: EnabledWalletPlatforms;
  /** An erased attendee: the wallet chip says what became of the pass at the provider. */
  erased?: boolean;
}>) {
  return (
    <div className="attendee-status-strip">
      <div className="attendee-status-chip">
        <span className={`attendee-status-chip__icon attendee-status-chip__icon--${passStatusTone(detail.status)}`}>
          <i className="ti ti-user-check" aria-hidden="true" />
        </span>
        <div className="attendee-status-chip__body">
          <strong>Pass</strong>
          <PassStatusBadge status={detail.status} />
        </div>
      </div>
      <div className="attendee-status-chip">
        <span className={`attendee-status-chip__icon attendee-status-chip__icon--${rsvpTone(detail.rsvp_status)}`}>
          <i className="ti ti-calendar-question" aria-hidden="true" />
        </span>
        <div className="attendee-status-chip__body">
          <strong>Attendance</strong>
          <RsvpStatusBadge status={detail.rsvp_status} />
        </div>
      </div>
      <div className="attendee-status-chip">
        <span className={`attendee-status-chip__icon attendee-status-chip__icon--${mailTone(lastMail)}`}>
          <i className="ti ti-mail" aria-hidden="true" />
        </span>
        <div className="attendee-status-chip__body">
          <strong>Ticket delivery</strong>
          <MailStatusBadge status={lastMail} />
        </div>
      </div>
      <div className="attendee-status-chip">
        <span className={`attendee-status-chip__icon attendee-status-chip__icon--${detail.admitted_at ? "ok" : "neutral"}`}>
          <i className="ti ti-qrcode" aria-hidden="true" />
        </span>
        <div className="attendee-status-chip__body">
          <strong>Check-in</strong>
          {admissionParts ? (
            <span className="attendee-status-chip__checkin" title={`${admissionParts.day}, ${admissionParts.time}`}>
              <span className="attendee-status-chip__checkin-day">{admissionParts.day}</span>
              <span className="attendee-status-chip__checkin-time">{admissionParts.time}</span>
            </span>
          ) : (
            <span>Not yet</span>
          )}
        </div>
      </div>
      {/* Deliberately not walletPlatforms.any (Apple/Google only, see its own doc comment) - this
       * status chip reads real per-attendee Samsung registration data the same way it already
       * does for Apple/Google (isWalletPassInstalled below), so a Samsung-only event must still
       * get a chip. hasWalletStatusChip is the question the placeholder asks too. */}
      {hasWalletStatusChip(walletPlatforms) && (
        <div className="attendee-status-chip">
          <span className={`attendee-status-chip__icon attendee-status-chip__icon--${walletTone(detail.wallet_pass)}`}>
            <i className="ti ti-wallet" aria-hidden="true" />
          </span>
          <div className="attendee-status-chip__body">
            <strong>Wallet</strong>
            {erased ? (
              <span>{erasedWalletChipLabel(detail)}</span>
            ) : (
              <WalletStatusBadge
                status={detail.wallet_pass?.status ?? null}
                installed={!!detail.wallet_pass && isWalletPassInstalled(detail.wallet_pass, walletPlatforms)}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function AttendeeDetailPage() {
  const { eventId, attendeeId } = useParams();
  const { event, refreshEvent } = useOutletContext<{ event: EventDto; refreshEvent?: () => Promise<unknown> }>();
  // Stable across re-renders that don't change the event's own wallet toggles - enabledWalletPlatforms
  // returns a fresh object each call, and this reference flows down to AttendeeOverviewTab (a plain
  // function component, not memoized, so this doesn't currently gate a re-render skip either way -
  // kept stable anyway so a future memo() on that component, or on WalletsReportsTab.tsx's own
  // consumer of the same helper, doesn't silently stop working because of an unmemoized prop here).
  // Built from the individual toggle fields rather than passing `event` itself - `event`'s own
  // object reference is unstable across re-renders that don't change any wallet toggle, which
  // would defeat the memoization above; the callback below only reads the four fields already in
  // the dependency array, satisfying react-hooks/exhaustive-deps without reintroducing that (bot
  // review).
  const walletPlatforms = useMemo(
    () =>
      enabledWalletPlatforms({
        wallet_enabled: event.wallet_enabled,
        wallet_apple_enabled: event.wallet_apple_enabled,
        wallet_google_enabled: event.wallet_google_enabled,
        wallet_samsung_enabled: event.wallet_samsung_enabled,
      }),
    [
      event.wallet_enabled,
      event.wallet_apple_enabled,
      event.wallet_google_enabled,
      event.wallet_samsung_enabled,
    ],
  );
  const { assignments, user } = useAuth();
  const superadmin = isSuperadmin(assignments);
  const orgAdmin = isOrgAdmin(assignments, event.organization_id);
  const navigate = useNavigate();
  const { addToast } = useToast();
  // Edit folds into the "More actions" menu below this breakpoint instead of its own header
  // button - not enough width for Edit + Revoke/Restore + More + Back at once (PO report).
  const isDesktop = useIsDesktop();
  const resendTitleId = useId();
  const resendPanelRef = useRef<HTMLFormElement>(null);
  const editTitleId = useId();
  const editPanelRef = useRef<HTMLFormElement>(null);

  const [searchParams, setSearchParams] = useSearchParams();
  const tab = attendeeTabFromSearch(searchParams);
  // replace, so Back leaves the attendee instead of stepping through every tab visited;
  // Overview is the default and keeps the URL clean.
  const selectTab = (id: TabId) =>
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (id === "overview") next.delete("tab");
        else next.set("tab", id);
        return next;
      },
      { replace: true },
    );
  const [detail, setDetail] = useState<AttendeeDetailDto | null>(null);
  const [attributeFields, setAttributeFields] = useState<CustomDataFieldDef[]>([]);
  // The questions about the person the guest brings, read with the guest's own in one request.
  const [companionFields, setCompanionFields] = useState<CustomDataFieldDef[]>([]);
  const [ticketTypes, setTicketTypes] = useState<TicketTypeDto[]>([]);
  const [ticketTypesError, setTicketTypesError] = useState<string | null>(null);
  const ticketTypesRetry = useRetry();
  const { token: ticketTypesToken, begin: beginTicketTypes, end: endTicketTypes } = ticketTypesRetry;
  const [form, setForm] = useState<AttendeeFormState | null>(null);
  const [initialEmail, setInitialEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [itemsWarning, setItemsWarning] = useState<string | null>(null);
  const [emailConflict, setEmailConflict] = useState(false);
  const [staleWrite, setStaleWrite] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [resendOpen, setResendOpen] = useState(false);
  const [resendMode, setResendMode] = useState<"same" | "other">("same");
  const [resendEmail, setResendEmail] = useState("");
  const [resending, setResending] = useState(false);
  const [resendError, setResendError] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  // Which action the pending discard-confirm resolves to: navigating back away from the page,
  // or just closing edit mode in place (#361) - same dialog, different consequence on confirm.
  const [discardIntent, setDiscardIntent] = useState<"back" | "cancel-edit">("back");
  const [editMode, setEditMode] = useState(false);
  // Which of the three "revoke" confirm flows is active — mutually exclusive
  // by construction, replacing six independent booleans that could
  // technically both be true at once (review finding).
  const [activeRevoke, setActiveRevoke] = useState<ActiveRevokeAction>(null);
  const [revokeBusy, setRevokeBusy] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);
  // "Tell the guest by email" of the Revoke pass dialog: off every time the dialog opens (D-B8).
  const [revokeNotifyGuest, setRevokeNotifyGuest] = useState(false);
  // Same mutually-exclusive-by-construction shape as activeRevoke above, for the wallet pass's
  // own three lifecycle actions.
  const [activeWalletAction, setActiveWalletAction] = useState<ActiveWalletAction>(null);
  const [walletBusy, setWalletBusy] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [restoreCapacityBlocked, setRestoreCapacityBlocked] = useState<EventFullMeta | null>(null);
  const [restoreForceCapacity, setRestoreForceCapacity] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [eraseOpen, setEraseOpen] = useState(false);
  const [erasing, setErasing] = useState(false);
  const [eraseError, setEraseError] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [noteSubmitting, setNoteSubmitting] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteEditDraft, setNoteEditDraft] = useState("");
  const [noteEditSubmitting, setNoteEditSubmitting] = useState(false);
  const [noteDeleteId, setNoteDeleteId] = useState<string | null>(null);
  const [noteDeleting, setNoteDeleting] = useState(false);
  const [noteDeleteError, setNoteDeleteError] = useState<string | null>(null);
  const [notesPage, setNotesPage] = useState(1);
  const activity = useActivityLog({
    eventId,
    attendeeId,
    onError: (err) => addToast(operatorApiErrorMessage(err, "Could not load activity."), "error"),
  });
  const resetActivity = activity.reset;
  // The detail on screen, for applyDetail: an answer can come from a request started long ago, in a closure that
  // rendered before the detail it would replace, so the state it sees would be stale.
  const heldDetailRef = useRef<AttendeeDetailDto | null>(null);
  const pageRef = useRef<HTMLElement>(null);
  const [tabFocusRequests, setTabFocusRequests] = useState(0);
  useEffect(() => {
    if (tabFocusRequests > 0) pageRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
  }, [tabFocusRequests]);
  // Every whole-detail replacement (edit, note, wallet action, reload) also reseeds the Activity log,
  // which invalidates any page request still in flight. The one answer that is refused is an older one
  // than the erasure (see isOlderThanErasure): nothing of an erased person comes back, by any path.
  const applyDetail = useCallback(
    (next: AttendeeDetailDto) => {
      if (isOlderThanErasure(heldDetailRef.current, next)) return;
      heldDetailRef.current = next;
      resetActivity(next);
      setDetail(next);
    },
    [resetActivity],
  );

  /** Guards async handlers when route params change before a request completes. */
  const selectionRef = useRef({ eventId, attendeeId });
  selectionRef.current = { eventId, attendeeId };
  const notesPageRef = useRef(notesPage);
  notesPageRef.current = notesPage;

  function isStillSelected(target: { eventId: string; attendeeId: string }): boolean {
    const current = selectionRef.current;
    return current.eventId === target.eventId && current.attendeeId === target.attendeeId;
  }

  /** Aborted when the page is left: a read on its way stops, and says nothing. */
  const lifeRef = useRef<AbortController | null>(null);
  useEffect(() => {
    const life = new AbortController();
    lifeRef.current = life;
    return () => life.abort();
  }, []);

  /** Which read of the detail is the newest. A read that answers after a newer one never replaces it, because the
   * newer one saw the pass, the check-in or the erasure after the older one did. */
  const loadSeqRef = useRef(0);

  const loadDetail = useCallback(async () => {
    if (!eventId || !attendeeId) return;
    const target = { eventId, attendeeId, notesPage };
    const seq = ++loadSeqRef.current;
    // Changing attendee resets the page to one, but the previous page's request can still
    // finish afterwards. Only let the currently selected page update the detail view.
    const isCurrentRequest = () =>
      isStillSelected(target) && notesPageRef.current === target.notesPage && loadSeqRef.current === seq;
    // The 30 second limit (AGENTS.md "Admin SPA loading and busy states"): after it the request is given up, with an error
    // and a Retry, instead of a skeleton, or a page that never settles, for ever.
    const limit = loadWithTimeout(lifeRef.current?.signal);
    // The page was left, not the wait that ran out: nothing to say, nothing to update.
    const left = () => limit.signal.aborted && !limit.timedOut();
    setLoading(true);
    setError(null);
    setNotFound(false);
    setRestoreCapacityBlocked(null);
    setRestoreForceCapacity(false);
    setRevokeError(null);
    setRevokeBusy(false);
    setRevokeNotifyGuest(false);
    setActiveRevoke(null);
    setWalletError(null);
    setWalletBusy(false);
    setActiveWalletAction(null);
    setNoteDraft("");
    setNoteSubmitting(false);
    setEditingNoteId(null);
    setNoteEditDraft("");
    setNoteEditSubmitting(false);
    setNoteDeleteId(null);
    setNoteDeleting(false);
    setNoteDeleteError(null);
    try {
      const { detail: d, attributeFields: fields, companionFields: companion, itemsWarning: warn } = await rejectOnAbort(
        loadAttendeeDetailData(eventId, attendeeId, notesPage, limit.signal),
        limit.signal,
      );
      if (!isCurrentRequest()) return;
      applyDetail(d);
      setAttributeFields(fields);
      setCompanionFields(companion);
      setForm(toAttendeeForm(d, fields));
      setInitialEmail(d.email);
      setItemsWarning(warn);
      setStaleWrite(false);
      setEmailConflict(false);
    } catch (err) {
      if (!isCurrentRequest() || left()) return;
      if (limit.timedOut()) {
        setError(`Could not load attendee. ${LOAD_TIMEOUT_MESSAGE}`);
      } else if (err instanceof ApiError && (err.status === 403 || err.status === 404)) {
        setNotFound(true);
      } else {
        setError(operatorApiErrorMessage(err, "Could not load attendee."));
      }
    } finally {
      limit.done();
      if (isCurrentRequest() && !left()) setLoading(false);
    }
  }, [eventId, attendeeId, notesPage, applyDetail]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  // The dialog that says a wallet pass is still at the provider after an erasure, and repeats it. What the retry
  // did to the pass is shown on the page at once, so a read that fails afterwards cannot make it look lost.
  const afterWalletRetry = useCallback(
    (result: EraseAttendeesResponse) => {
      const held = heldDetailRef.current!;
      const removedAt = result.wallet_removed_ids.includes(held.id) ? new Date().toISOString() : null;
      applyDetail(withWalletOutcome(held, { pending: result.wallet_pending > 0, removedAt }));
      void loadDetail();
    },
    [applyDetail, loadDetail],
  );
  const eraseWalletResult = useEraseWalletResult({ scopeKey: `${eventId}/${attendeeId}`, onSettled: afterWalletRetry });

  useEffect(() => {
    setNotesPage(1);
  }, [eventId, attendeeId]);

  const loadTicketTypes = useCallback(() => {
    if (!eventId || !attendeeId) return;
    const target = { eventId, attendeeId };
    setTicketTypes([]);
    // A retry keeps its error, and the busy Retry next to it, on screen until the answer is in.
    if (!beginTicketTypes()) setTicketTypesError(null);
    fetchTicketTypes(eventId)
      .then((types) => {
        if (!isStillSelected(target)) return;
        setTicketTypes(types);
        setTicketTypesError(null);
      })
      .catch((err: unknown) => {
        if (!isStillSelected(target)) return;
        setTicketTypesError(operatorApiErrorMessage(err, "Could not load ticket types."));
      })
      .finally(() => {
        if (isStillSelected(target)) endTicketTypes();
      });
  }, [eventId, attendeeId, beginTicketTypes, endTicketTypes]);

  useEffect(() => {
    loadTicketTypes();
  }, [loadTicketTypes, ticketTypesToken]);

  // Whether "Resend ticket" should work at all — same check as the Attendees list's "Send
  // tickets" button, shared via useMailConfigured.
  const mailConfigured = useMailConfigured(eventId);

  const baseline = detail != null ? toAttendeeForm(detail, attributeFields) : null;
  const isDirty = isAttendeeFormDirty(form, baseline, attributeFields);

  /** Removes this attendee from the event for good, with the reason chosen in the dialog. The attendee's page is gone
   * after that, so the operator goes back to the list. */
  async function handleRemoveConfirm(reason: AttendeeRemovalReason) {
    if (!eventId || !attendeeId) return;
    const target = { eventId, attendeeId };
    setRemoving(true);
    setRemoveError(null);
    try {
      const result = await removeAttendee(eventId, attendeeId, reason);
      if (!isStillSelected(target)) return;
      addToast(removedToast(result), "success");
      void navigate(`/admin/events/${eventId}/attendees`);
    } catch (err) {
      if (!isStillSelected(target)) return;
      setRemoveError(operatorApiErrorMessage(err, "Could not remove attendee. Try again."));
    } finally {
      if (isStillSelected(target)) setRemoving(false);
    }
  }

  /** Erases this attendee's personal data. The page then reloads and shows the read-only page of an
   * erased attendee. If the wallet pass could not be deleted at the provider the data is gone all
   * the same, and a dialog offers Try again. */
  async function handleEraseConfirm() {
    // The dialog exists only on a page that has both ids (the page above returns early without them).
    const target = { eventId: eventId!, attendeeId: attendeeId! };
    setErasing(true);
    setEraseError(null);
    try {
      const result = await eraseAttendee(target.eventId, target.attendeeId);
      if (!isStillSelected(target)) return;
      setEraseOpen(false);
      // Nothing of the person stays on screen while the page reads the server's version (or if that read fails), and
      // an answer that was already on its way cannot bring them back (applyDetail refuses it).
      const redacted = redactedAfterErasure(
        detail!,
        { at: new Date().toISOString(), timezone: event.timezone, eventArchived: isEventArchived(event) },
        { pending: result.wallet_pending > 0, removed: result.wallet_removed_ids.includes(target.attendeeId) },
      );
      applyDetail(redacted);
      setForm(toAttendeeForm(redacted, attributeFields));
      if (result.wallet_pending > 0) {
        eraseWalletResult.open(result.wallet_pending, () => eraseAttendee(target.eventId, target.attendeeId));
      } else {
        addToast(erasedToast(result), "success");
      }
      await loadDetail();
    } catch (err) {
      if (!isStillSelected(target)) return;
      setEraseError(operatorApiErrorMessage(err, "Could not erase personal data. Try again."));
    } finally {
      if (isStillSelected(target)) setErasing(false);
    }
  }

  function cancelRemove() {
    if (!removing) {
      setRemoveOpen(false);
      setRemoveError(null);
    }
  }

  /** The server answered a change of the guest's companion with the attendee as it is now. A read that started before the change is
   * older than this answer and must not put back the companion it took away or corrected, so it is dropped (`loadSeqRef`). */
  function handleCompanionChanged(next: AttendeeDetailDto, target: { eventId: string; attendeeId: string }): boolean {
    // The card, and the hook that calls this, go with the attendee they were made for (an answer after they are gone never gets here),
    // so this only guards the moment between the route changing and the card going. The hook says nothing for an answer dropped here.
    /* v8 ignore if */
    if (!isStillSelected(target)) return false;
    loadSeqRef.current += 1;
    // A removal takes the card, and the button the keyboard was on, away: the focus goes to the tab that is open.
    if (heldDetailRef.current?.companion && !next.companion) setTabFocusRequests((count) => count + 1);
    applyDetail(next);
    return true;
  }

  function handleCancelEdit() {
    if (isDirty) {
      setDiscardIntent("cancel-edit");
      setDiscardOpen(true);
    } else {
      setEditMode(false);
      setError(null);
      setEmailConflict(false);
    }
  }

  useModalFocusTrap(resendPanelRef, resendOpen, () => setResendOpen(false));
  useModalFocusTrap(editPanelRef, editMode, handleCancelEdit);

  async function handleReload() {
    if (!eventId || !attendeeId) return;
    const target = { eventId, attendeeId };
    const previousDetail = detail;
    setReloading(true);
    setError(null);
    try {
      const { detail: d, attributeFields: fields, companionFields: companion, itemsWarning: warn } =
        await loadAttendeeDetailData(eventId, attendeeId);
      if (!isStillSelected(target)) return;
      setAttributeFields(fields);
      setCompanionFields(companion);
      setForm((currentForm) => {
        if (!currentForm || !previousDetail) return toAttendeeForm(d, fields);
        return mergeFormAfterReload(currentForm, previousDetail, d, fields, attributeFields);
      });
      applyDetail(d);
      setInitialEmail(d.email);
      setStaleWrite(false);
      setItemsWarning(warn);
    } catch (err) {
      if (!isStillSelected(target)) return;
      setError(operatorApiErrorMessage(err, "Failed to reload. Please try again."));
    } finally {
      if (isStillSelected(target)) setReloading(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!eventId || !attendeeId || !detail || !form) return;

    const patch = buildAttendeePatch(form, detail, attributeFields);

    const customValidation = validateCustomFieldsForm(attributeFields, form.customFields, true);
    if (customValidation) {
      setError(customValidation);
      return;
    }

    patch.expected_updated_at = detail.updated_at;
    const target = { eventId, attendeeId };
    setSaving(true);
    setEmailConflict(false);
    setError(null);
    try {
      const updated = await updateAttendee(eventId, attendeeId, patch);
      if (!isStillSelected(target)) return;
      applyDetail(updated);
      setForm(toAttendeeForm(updated, attributeFields));
      setInitialEmail(updated.email);
      setStaleWrite(false);
      setEditMode(false);
      addToast("Profile saved", "success");
    } catch (err) {
      if (!isStillSelected(target)) return;
      const outcome = await classifySaveError(err, eventId, attributeFields, setAttributeFields);
      if (outcome.kind === "email_conflict") {
        setEmailConflict(true);
      } else if (outcome.kind === "stale_write") {
        // Inline modal warning + Reload button only, no toast - same error, actionable
        // retry control already visible in the still-open modal (bot review, matches the
        // ConfirmDialog convention of not duplicating an actionable inline error as a toast).
        setStaleWrite(true);
        void handleReload();
      } else {
        setError(outcome.message);
      }
    } finally {
      if (isStillSelected(target)) setSaving(false);
    }
  }

  async function handleResend(e: React.FormEvent) {
    e.preventDefault();
    if (!eventId || !attendeeId || !detail) return;
    const target = { eventId, attendeeId };
    if (resendMode === "other" && !resendEmail.trim()) {
      setResendError("Enter an email address for the alternate recipient.");
      return;
    }
    setResending(true);
    setResendError(null);
    try {
      const body = resendMode === "other" ? { to: resendEmail.trim() } : {};
      const delivery = await resendTicket(eventId, attendeeId, body);
      if (!isStillSelected(target)) return;
      const refreshed = await fetchAttendeeDetail(eventId, attendeeId);
      if (!isStillSelected(target)) return;
      applyDetail(refreshed);
      setResendOpen(false);
      addToast(
        delivery.status === "failed"
          ? `Resend queued but delivery failed (${delivery.error_code ?? "unknown"}).`
          : "Ticket resent successfully.",
        delivery.status === "failed" ? "warning" : "success",
      );
    } catch (err) {
      if (!isStillSelected(target)) return;
      setResendError(operatorApiErrorMessage(err, "Resend failed."));
    } finally {
      if (isStillSelected(target)) setResending(false);
    }
  }

  async function handleCopyTicketLink() {
    if (!eventId || !attendeeId) return;
    const target = { eventId, attendeeId };
    try {
      const { url } = await fetchTicketLink(eventId, attendeeId);
      if (!isStillSelected(target)) return;
      await navigator.clipboard.writeText(url);
      addToast("Ticket link copied to clipboard", "success");
    } catch (err) {
      if (!isStillSelected(target)) return;
      addToast(operatorApiErrorMessage(err, "Could not copy the ticket link."), "error");
    }
  }

  /** Revoke or restore wallet pass; preserves unsaved profile edits in the form. */
  async function handlePassStatusChange(
    nextStatus: "registered" | "revoked",
    opts?: { force?: boolean },
  ) {
    if (!eventId || !attendeeId || !detail || !form) return;
    const target = { eventId, attendeeId };
    const previousDetail = detail;
    setRevokeBusy(true);
    setRevokeError(null);
    try {
      const updated = await updateAttendee(
        eventId,
        attendeeId,
        {
          status: nextStatus,
          expected_updated_at: detail.updated_at,
          ...(nextStatus === "revoked" && revokeNotifyGuest ? { notify_guest: true } : {}),
        },
        { force: opts?.force },
      );
      if (!isStillSelected(target)) return;
      applyDetail(updated);
      setForm((currentForm) =>
        nextFormAfterPassStatusChange(currentForm, previousDetail, updated, attributeFields),
      );
      setActiveRevoke(null);
      setRestoreCapacityBlocked(null);
      setRestoreForceCapacity(false);
      const toast = passStatusToast(nextStatus, updated.guest_notice);
      addToast(toast.message, toast.variant);
    } catch (err) {
      if (!isStillSelected(target)) return;
      const outcome = classifyPassStatusError(err);
      if (outcome.kind === "capacity") {
        setRestoreCapacityBlocked(outcome.eventFull);
        setRevokeError(restoreCapacityMessage(outcome.eventFull));
      } else if (outcome.kind === "stale_write") {
        addToast("Someone else updated this attendee. Page will reload.", "warning");
        void handleReload();
      } else {
        setRevokeError(outcome.message);
      }
    } finally {
      if (isStillSelected(target)) setRevokeBusy(false);
    }
  }

  /** Un-admits this attendee regardless of who checked them in or when — distinct from the operator-facing device-scoped undo on the Check-in page. */
  async function handleRevokeCheckIn() {
    if (!eventId || !attendeeId || !detail) return;
    const target = { eventId, attendeeId };
    setRevokeBusy(true);
    setRevokeError(null);
    try {
      await revokeAttendeeCheckIn(eventId, attendeeId);
      if (!isStillSelected(target)) return;
      await loadDetail();
      setActiveRevoke(null);
    } catch (err) {
      if (!isStillSelected(target)) return;
      setRevokeError(operatorApiErrorMessage(err, "Could not revoke check-in."));
    } finally {
      if (isStillSelected(target)) setRevokeBusy(false);
    }
  }

  /** Resets every issued/returned item back to pending for just this attendee — there's no
   * attendee-scoped endpoint, so this reuses the Attendees list's bulk revoke-items endpoint
   * with a single-element id array (PO report: "brakuje nam opcji revoke items w osobie, mamy
   * chyba już mechanizm utworzony"). */
  async function handleRevokeItems() {
    // This handler is reachable only from the loaded attendee view, which already returns early
    // for missing route params or detail. Keeping that invariant here avoids a second, unreachable
    // guard and makes the single-attendee bulk request explicit.
    const target = { eventId: eventId!, attendeeId: attendeeId! };
    setRevokeBusy(true);
    setRevokeError(null);
    try {
      const { revokedCount } = await bulkRevokeItems(target.eventId, [target.attendeeId]);
      if (!isStillSelected(target)) return;
      await loadDetail();
      setActiveRevoke(null);
      const toast = revokeItemsToast(revokedCount);
      addToast(toast.message, toast.variant);
    } catch (err) {
      if (!isStillSelected(target)) return;
      setRevokeError(operatorApiErrorMessage(err, "Could not revoke items."));
    } finally {
      if (isStillSelected(target)) setRevokeBusy(false);
    }
  }

  /** Voids the wallet pass at the provider (e.g. PassCreator) - it stays installed on the
   * attendee's phone but shows as invalid there. */
  async function handleWalletVoid() {
    if (!eventId || !attendeeId) return;
    const target = { eventId, attendeeId };
    setWalletBusy(true);
    setWalletError(null);
    try {
      await voidWalletPass(eventId, attendeeId);
      if (!isStillSelected(target)) return;
      await loadDetail();
      setActiveWalletAction(null);
    } catch (err) {
      if (!isStillSelected(target)) return;
      setWalletError(operatorApiErrorMessage(err, "Could not void the wallet pass."));
    } finally {
      if (isStillSelected(target)) setWalletBusy(false);
    }
  }

  /** Reverses a previous void, restoring the wallet pass to active at the provider. */
  async function handleWalletRestore() {
    if (!eventId || !attendeeId) return;
    const target = { eventId, attendeeId };
    setWalletBusy(true);
    setWalletError(null);
    try {
      await restoreWalletPass(eventId, attendeeId);
      if (!isStillSelected(target)) return;
      await loadDetail();
      setActiveWalletAction(null);
    } catch (err) {
      if (!isStillSelected(target)) return;
      setWalletError(operatorApiErrorMessage(err, "Could not restore the wallet pass."));
    } finally {
      if (isStillSelected(target)) setWalletBusy(false);
    }
  }

  /** Pushes the attendee's current name/ticket type/event details to the already-issued wallet
   * pass, e.g. after a ticket type change or a corrected name. */
  async function handleWalletReissue() {
    if (!eventId || !attendeeId) return;
    const target = { eventId, attendeeId };
    setWalletBusy(true);
    setWalletError(null);
    try {
      await reissueWalletPass(eventId, attendeeId);
      if (!isStillSelected(target)) return;
      await loadDetail();
      setActiveWalletAction(null);
      addToast("Wallet pass updated.", "success");
    } catch (err) {
      if (!isStillSelected(target)) return;
      setWalletError(operatorApiErrorMessage(err, "Could not push updates to the wallet pass."));
    } finally {
      if (isStillSelected(target)) setWalletBusy(false);
    }
  }

  /** Pulls the pass's current device-registration status directly from the provider (a read, not
   * a push - the opposite direction from Push updates above), instead of waiting for the
   * periodic background sync to get to this one row. No confirm dialog - unlike the other wallet
   * actions, this never changes anything at the provider. */
  async function handleWalletRefreshStatus() {
    if (!eventId || !attendeeId) return;
    const target = { eventId, attendeeId };
    setWalletBusy(true);
    try {
      await refreshWalletPassStatus(eventId, attendeeId);
      if (!isStillSelected(target)) return;
      await loadDetail();
      addToast("Wallet status refreshed.", "success");
    } catch (err) {
      if (!isStillSelected(target)) return;
      // No confirm dialog for this action (unlike void/restore/reissue/delete above), so there's
      // nowhere for walletError's inline text to render - toast instead, same as Test connection
      // (EventSettingsPage.tsx's handleTestWallet) does for its own dialog-less wallet action.
      addToast(operatorApiErrorMessage(err, "Could not refresh the wallet status."), "error");
    } finally {
      if (isStillSelected(target)) setWalletBusy(false);
    }
  }

  /** Permanently removes the pass at the provider - distinct from void, which leaves it
   * installed but marked invalid. Irreversible; a later "Add to Wallet" click starts fresh. */
  async function handleWalletDelete() {
    if (!eventId || !attendeeId) return;
    const target = { eventId, attendeeId };
    setWalletBusy(true);
    setWalletError(null);
    try {
      await deleteWalletPass(eventId, attendeeId);
      if (!isStillSelected(target)) return;
      await loadDetail();
      setActiveWalletAction(null);
      addToast("Wallet pass deleted.", "success");
    } catch (err) {
      if (!isStillSelected(target)) return;
      setWalletError(operatorApiErrorMessage(err, "Could not delete the wallet pass."));
    } finally {
      if (isStillSelected(target)) setWalletBusy(false);
    }
  }

  /** Permanently removes a voided/expired pass at the provider while keeping the local WalletPass
   * row and its history (Reports, registration counts) - unlike handleWalletDelete above, which
   * wipes the row. This is what actually stops the provider counting the pass towards its own
   * registration plan. Irreversible. */
  async function handleWalletRemove() {
    if (!eventId || !attendeeId) return;
    const target = { eventId, attendeeId };
    setWalletBusy(true);
    setWalletError(null);
    try {
      await removeWalletPassFromProvider(eventId, attendeeId);
      if (!isStillSelected(target)) return;
      await loadDetail();
      setActiveWalletAction(null);
      addToast("Wallet pass removed from the provider.", "success");
    } catch (err) {
      if (!isStillSelected(target)) return;
      setWalletError(operatorApiErrorMessage(err, "Could not remove the wallet pass from the provider."));
    } finally {
      if (isStillSelected(target)) setWalletBusy(false);
    }
  }

  /** Adds a staff note from the Notes tab - same AttendeeNote model as check-in's note
   * composer, so the response's full detail DTO (incl. the new note) replaces local state
   * directly, matching handlePassStatusChange's toast-on-success / inline-error-on-failure split. */
  async function handleAddNote() {
    const body = noteDraft.trim();
    // The Notes tab only renders after the route and detail are present, and the Add button is
    // disabled for an empty draft. The server remains authoritative for the same validation.
    const target = { eventId: eventId!, attendeeId: attendeeId! };
    setNoteSubmitting(true);
    try {
      const updated = await addAttendeeNote(eventId!, attendeeId!, body);
      if (!isStillSelected(target)) return;
      applyDetail(updated);
      setNotesPage(updated.notes_page);
      setNoteDraft("");
      addToast("Note added", "success");
    } catch (err) {
      if (!isStillSelected(target)) return;
      addToast(operatorApiErrorMessage(err, "Could not add note."), "error");
    } finally {
      if (isStillSelected(target)) setNoteSubmitting(false);
    }
  }

  /** Opens the inline editor on a note's own body - server re-checks own-note-only regardless
   * of what the Edit button's visibility already hides. */
  function handleStartEditNote(note: AttendeeDetailDto["notes"][number]) {
    setEditingNoteId(note.id);
    setNoteEditDraft(note.body);
  }

  function handleCancelEditNote() {
    setEditingNoteId(null);
    setNoteEditDraft("");
  }

  async function handleSaveEditNote() {
    const body = noteEditDraft.trim();
    // Save is only rendered for the selected note, and disabled until its draft is non-empty.
    const target = { eventId: eventId!, attendeeId: attendeeId! };
    setNoteEditSubmitting(true);
    try {
      const updated = await updateAttendeeNote(eventId!, attendeeId!, editingNoteId!, body);
      if (!isStillSelected(target)) return;
      applyDetail(updated);
      setNotesPage(updated.notes_page);
      setEditingNoteId(null);
      setNoteEditDraft("");
      addToast("Note updated", "success");
    } catch (err) {
      if (!isStillSelected(target)) return;
      addToast(operatorApiErrorMessage(err, "Could not update note."), "error");
    } finally {
      if (isStillSelected(target)) setNoteEditSubmitting(false);
    }
  }

  /** Confirm-dialog-driven delete - canDeleteNote() in AttendeeNotesTab already hides the
   * Delete button when neither ownership nor role rules allow it, but the server is the
   * authority (resolves the note author's role itself before deciding). */
  async function handleConfirmDeleteNote() {
    // This callback is mounted only while a note id is selected in the open confirmation dialog.
    const target = { eventId: eventId!, attendeeId: attendeeId! };
    setNoteDeleting(true);
    setNoteDeleteError(null);
    try {
      const updated = await deleteAttendeeNote(eventId!, attendeeId!, noteDeleteId!);
      if (!isStillSelected(target)) return;
      applyDetail(updated);
      setNotesPage(updated.notes_page);
      setNoteDeleteId(null);
      addToast("Note deleted", "success");
    } catch (err) {
      if (!isStillSelected(target)) return;
      setNoteDeleteError(operatorApiErrorMessage(err, "Could not delete note."));
    } finally {
      if (isStillSelected(target)) setNoteDeleting(false);
    }
  }

  // Only the first load of an attendee has nothing to show yet. A fetch that resolves near-instantly
  // (localhost, a warm cache) shows no skeleton at all; a slower one shows it for at least 400ms so it
  // never flickers, and until its 200ms have passed it is in the page but invisible, so the space is
  // already reserved and nothing jumps. After 8 seconds it says that it is taking longer than usual. A Retry of a
  // failed first load is not a first load: its error stays on screen, with the Retry busy, until the answer is in.
  const failure = useRetryKeepingError(error, loadDetail);
  const waiting = loading && !detail && !failure.running;
  const { showIndicator: showLoadingSkeleton, showContent } = useLoadingGate(waiting);
  const slow = useDelayedLoading(waiting, SLOW_NOTICE_MS);

  if (!eventId || !attendeeId) return <p>Missing event or attendee.</p>;

  const goBack = () => {
    void navigate(`/admin/events/${eventId}/attendees`);
  };

  const handleBack = () => {
    if (isDirty) {
      setDiscardIntent("back");
      setDiscardOpen(true);
    } else {
      goBack();
    }
  };

  if (!showContent) {
    return (
      <div
        key="loading"
        className={`attendee-detail-page screen ${showLoadingSkeleton ? "at-fade-in" : "at-loading-hold"}`}
        aria-busy="true"
      >
        <AttendeeDetailSkeleton slow={slow} isDesktop={isDesktop} onBack={goBack} walletPlatforms={walletPlatforms} tab={tab} />
      </div>
    );
  }

  // The page, the not-found notice and the error all replace the skeleton (same key: none of them
  // renders next to another), fading in over 150ms. They are one region, named for the hand-over of the keyboard focus to
  // it when the Retry of a failed read works and the error that held the focus goes.
  if (notFound) {
    return (
      <section key="page" className="attendee-detail-page screen at-fade-in" aria-label="Attendee">
        <PageHeader title="Attendee not found" actions={<Button variant="secondary" onClick={goBack}>Back</Button>} />
        <p>The attendee could not be found or you do not have access.</p>
      </section>
    );
  }

  if (!detail || !form) {
    return (
      <section key="page" className="attendee-detail-page screen at-fade-in" aria-label="Attendee">
        <PageHeader title="Attendee" actions={<Button variant="secondary" onClick={goBack}>Back</Button>} />
        {failure.error && (
          <RetryEmptyState
            title="Could not load attendee"
            message={failure.error}
            retrying={failure.retrying}
            onRetry={failure.retry}
            landmark=".attendee-detail-page"
          />
        )}
      </section>
    );
  }

  const lastMail = detail.deliveries[0]?.status ?? null;
  const canRevealHere = canRevealOn(orgAdmin, detail.id, attendeeId);
  const emailChanged = form.email !== initialEmail;
  const walletPushNoticeVisible = computeWalletPushNoticeVisible(form, detail, attributeFields);
  const isRevoked = detail.status === "revoked";
  // A stored ticket_type with no matching catalog entry (type deleted after assignment, or
  // legacy pre-catalog data) has no option to bind to — the picker would otherwise silently
  // fall back to the blank "—" option while form.ticket_type still holds the orphaned value,
  // hiding it from the admin. Surface it as its own option instead (fail-open, same philosophy
  // as ticketTypeBadge.tsx's catalog resolver).
  const orphanedTicketType = resolveOrphanedTicketType(form.ticket_type, ticketTypes);
  const attendeeSource = deriveAttendeeSource(detail.action_log_first_action_type);
  // Seeded together with `detail` by applyDetail, so it exists whenever a detail does.
  const activityLog = activity.log!;
  const customDataEntries = allCustomDataEntries(detail.custom_data, attributeFields, humanizeFieldKey, event.timezone);
  // Falls back to [] against a stale API response missing this field (e.g. an apps/web dev
  // server running from before event_items was added - it doesn't hot-reload) instead of
  // crashing the whole page on detail.event_items.length.
  const eventItems = detail.event_items ?? [];
  // Same has_issued_items && status !== "cancelled" && status !== "revoked" gate as the
  // Attendees list's bulk "Revoke items" (revokableItemsCount), checked for just this attendee.
  const hasIssuedItems = eventItems.some((item) => item.state === "issued" || item.state === "returned");
  const canRevokeItemsForAttendee =
    hasIssuedItems && detail.status !== "cancelled" && detail.status !== "revoked";
  // Menu item stays visible and just disables instead of vanishing (PO report on "Revoke
  // check-in" popping in/out of the menu) - blocked: isRevoked folds the "pass revoked" case
  // into the same disabled state instead of a separate hide condition.
  const canRevokeCheckInForAttendee = canRevokeCheckIn({
    checkInStatus: detail.check_in_status,
    blocked: isRevoked,
  });
  // Stacked day/time (e.g. "Today" / "14:51 UTC+2"), same shape as the Attendees list's check-in
  // cell - a single truncated line hid the time on narrow chips (PO report: "godziny na mobile
  // nie widzimy"). Usually short enough to never truncate, but the numeric UTC offset can push a
  // same-day fallback ("28 Jul 2026" / "04:30 PM UTC+5:30") past the chip's width for a
  // half-hour-offset zone like India's - title carries the untruncated text as a hover fallback.
  const admissionParts = admissionPartsOf(detail.admitted_at, event.timezone);

  // One strip for every attendee, erased or not: the placeholder draws these tabs, and the page that follows it keeps them.
  const tabStrip = (
    <Tabs
      value={tab}
      onChange={(id) => selectTab(id as TabId)}
      tabs={[
        { id: "overview", label: "Overview" },
        { id: "activity", label: "Activity log" },
        { id: "notes", label: "Notes", count: detail.erased_at ? undefined : detail.notes_total || undefined },
      ]}
    />
  );

  if (detail.erased_at) {
    return (
      <section key="page" className="attendee-detail-page screen at-fade-in" aria-label="Attendee">
        <ErasedAttendeeView
          detail={detail}
          erasedAt={detail.erased_at}
          event={event}
          ticketTypes={ticketTypes}
          walletPlatforms={walletPlatforms}
          tabStrip={tabStrip}
          tab={tab}
          statusStrip={
            <AttendeeStatusStrip
              detail={detail}
              lastMail={lastMail}
              admissionParts={erasedCheckInParts(detail.admitted_at, event.timezone)}
              walletPlatforms={walletPlatforms}
              erased
            />
          }
          error={failure.error}
          onRetry={failure.retry}
          onBack={goBack}
          onRemove={() => {
            setRemoveError(null);
            setRemoveOpen(true);
          }}
          onWalletTryAgain={() => eraseWalletResult.open(1, () => eraseAttendee(eventId, attendeeId))}
        />
        {/* No way across to Erase: this person is erased already. The check-in the entry keeps (to the hour) goes
            out of Reports with it, so the dialog says so as for anyone else. */}
        <RemoveAttendeeDialog
          open={removeOpen}
          name={ERASED_ATTENDEE_LABEL}
          checkedIn={detail.admitted_at !== null}
          busy={removing}
          error={removeError}
          onConfirm={(reason) => void handleRemoveConfirm(reason)}
          onCancel={cancelRemove}
        />
        <EraseWalletResultDialog {...eraseWalletResult.dialogProps} />
      </section>
    );
  }

  return (
    <section ref={pageRef} key="page" className="attendee-detail-page screen at-fade-in" aria-label="Attendee">
      <PageHeader
        title={
          <span className="attendee-detail-title">
            <Avatar name={detail.name} size="lg" aria-hidden="true" />
            <span>{detail.name}</span>
          </span>
        }
        subtitle="Manage this attendee's profile, ticket, and check-in status."
        className="attendee-detail-pageheader"
        actions={
          <>
            {isDesktop && (
              <ArchivedGuard event={event} reasonId="edit-profile-reason">
                {(guard) => (
                  <Button
                    type="button"
                    variant="secondary"
                    icon={<i className="ti ti-pencil" aria-hidden="true" />}
                    {...guard}
                    onClick={() => setEditMode(true)}
                  >
                    Edit
                  </Button>
                )}
              </ArchivedGuard>
            )}
            {/* Revoke pass/check-in/items and Restore pass all live only in the More actions
             * menu now, on every viewport (see RevokeActionMenuItems above) - the standalone header
             * "Revoke" dropdown was folded in there too (PO report: "te revoke przenieś też na
             * desktop do more actions"), and Restore pass followed the same move so it sits "w
             * miejscu revoke pass" and goes through the same confirm-dialog gate instead of
             * firing immediately on click (PO report). */}
            <MoreActionsMenu
              event={event}
              mailConfigured={mailConfigured}
              showEdit={!isDesktop}
              onEdit={() => setEditMode(true)}
              onResend={() => setResendOpen(true)}
              onCopyTicketLink={() => void handleCopyTicketLink()}
              onRemove={() => {
                setRemoveError(null);
                setRemoveOpen(true);
              }}
              onErase={() => {
                setEraseError(null);
                setEraseOpen(true);
              }}
              canRevokeCheckIn={canRevokeCheckInForAttendee}
              revokeCheckInTooltip={revokeCheckInMenuTooltip(detail.check_in_status, isRevoked)}
              canRevokeItems={canRevokeItemsForAttendee}
              revokeItemsTooltip={revokeItemsMenuTooltip(eventItems.length, canRevokeItemsForAttendee)}
              isRevoked={isRevoked}
              revokeBusy={revokeBusy}
              onRevokeCheckIn={() => {
                setRevokeError(null);
                setActiveRevoke("checkin");
              }}
              onRevokeItems={() => {
                setRevokeError(null);
                setActiveRevoke("items");
              }}
              onRestorePass={() => {
                setRevokeError(null);
                setRestoreCapacityBlocked(null);
                setRestoreForceCapacity(false);
                setActiveRevoke("restore");
              }}
              onRevokePass={() => {
                setRevokeError(null);
                setRevokeNotifyGuest(false);
                setActiveRevoke("pass");
              }}
              walletPlatforms={walletPlatforms}
              walletConfigured={event.wallet_configured}
              eventEnded={hasEventEnded(event)}
              walletPass={detail.wallet_pass}
              walletBusy={walletBusy}
              onVoidWallet={() => {
                setWalletError(null);
                setActiveWalletAction("void");
              }}
              onRestoreWallet={() => {
                setWalletError(null);
                setActiveWalletAction("restore");
              }}
              onReissueWallet={() => {
                setWalletError(null);
                setActiveWalletAction("reissue");
              }}
              onRefreshStatusWallet={() => {
                setWalletError(null);
                void handleWalletRefreshStatus();
              }}
              onDeleteWallet={() => {
                setWalletError(null);
                setActiveWalletAction("delete");
              }}
              onRemoveWallet={() => {
                setWalletError(null);
                setActiveWalletAction("remove");
              }}
            />
            <Button variant="secondary" onClick={handleBack}>
              Back
            </Button>
          </>
        }
      />

      {/* The notices and the status strip are one stack (attendees.css), so a notice keeps the same step from the header and from the strip. */}
      <div className="attendee-detail-head">
        {/* Not shown while the Edit modal is open - that error text renders inside the modal
            itself instead, otherwise it's stuck behind the modal's opaque backdrop, invisible
            (bot review), and duplicated in the DOM behind it if left unconditional here. */}
        {error && !editMode && <Notice variant="error" role="alert">{error}</Notice>}
        {itemsWarning && <Notice variant="warning">{itemsWarning}</Notice>}

        <AttendeeStatusStrip
          detail={detail}
          lastMail={lastMail}
          admissionParts={admissionParts}
          walletPlatforms={walletPlatforms}
        />
      </div>

      {tabStrip}

      {tab === "overview" && (
        <AttendeeOverviewTab
          detail={detail}
          ticketTypes={ticketTypes}
          attendeeSource={attendeeSource}
          customDataEntries={customDataEntries}
          guestQuestions={attributeFields}
          canReveal={canRevealHere}
          companionCard={
            detail.companion ? (
              <CompanionCard
                key={detail.id}
                eventId={event.id}
                attendeeId={detail.id}
                event={event}
                companion={detail.companion}
                fields={companionFields}
                fieldsLoaded={itemsWarning === null}
                canReveal={canRevealHere}
                savedAt={detail.updated_at}
                onChanged={handleCompanionChanged}
                onArchived={() => void refreshEvent?.()}
                onOutOfDate={() => void loadDetail()}
              />
            ) : null
          }
          eventItems={eventItems}
          event={event}
          walletPlatforms={walletPlatforms}
        />
      )}

      {tab === "activity" && (
        <AttendeeActivityTab
          actionLog={activityLog.action_log}
          timezone={event.timezone}
          total={activityLog.action_log_total}
          page={activityLog.action_log_page}
          pageSize={activityLog.action_log_page_size}
          onPageChange={activity.goToPage}
          onPageSizeChange={activity.setPageSize}
          attributeFields={attributeFields}
          eventItems={eventItems}
          ticketTypes={ticketTypes}
        />
      )}

      {tab === "notes" && (
        <AttendeeNotesTab
          notes={detail.notes ?? []}
          notesTotal={detail.notes_total ?? detail.notes?.length ?? 0}
          notesPage={detail.notes_page ?? 1}
          notesPageSize={detail.notes_page_size ?? 50}
          onPageChange={setNotesPage}
          event={event}
          draft={noteDraft}
          onDraftChange={setNoteDraft}
          onSubmit={() => void handleAddNote()}
          submitting={noteSubmitting}
          currentUserId={user?.id}
          superadminUser={superadmin}
          orgAdminUser={orgAdmin}
          editState={{
            noteId: editingNoteId,
            draft: noteEditDraft,
            submitting: noteEditSubmitting,
          }}
          onEditDraftChange={setNoteEditDraft}
          onStartEdit={handleStartEditNote}
          onCancelEdit={handleCancelEditNote}
          onSaveEdit={() => void handleSaveEditNote()}
          onRequestDelete={setNoteDeleteId}
          mutationsDisabled={isEventArchived(event)}
        />
      )}

      {editMode && (
        <dialog className="attendee-edit-modal" open aria-modal="true" aria-labelledby={editTitleId}>
          <ModalBackdrop />
          <form ref={editPanelRef} className="attendee-edit-modal__panel at-flow" onSubmit={(e) => void handleSave(e)}>
            <DialogHeader
              titleId={editTitleId}
              title="Edit attendee"
              icon={<i className="ti ti-pencil" />}
              description="Update this attendee's profile and ticket details."
            />
            {error && (
              <Notice variant="error" role="alert">
                {error}
              </Notice>
            )}
            {staleWrite && (
              <Notice
                variant="warning"
                role="alert"
                actionBusy={reloading}
                action={
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleReload()}
                    disabled={reloading}
                    loading={reloading}
                  >
                    Reload
                  </Button>
                }
              >
                Someone else updated this attendee. Reload and reapply your edits.
              </Notice>
            )}
            {walletPushNoticeVisible && (
              <Notice variant="info">
                This will also update their installed wallet pass.
              </Notice>
            )}
            <Tooltip
              content={isEventArchived(event) ? ARCHIVED_ACTION_TOOLTIP : undefined}
              className="attendee-form__fieldset-wrapper"
            >
              <fieldset className="attendee-form__fieldset" disabled={isEventArchived(event)}>
                <div className="attendee-fields-grid">
                  <div className="at-field">
                    <label className="at-label" htmlFor="attendee-edit-rsvp-status">
                      Attendance
                    </label>
                    <SearchableSelect
                      id="attendee-edit-rsvp-status"
                      label="Attendance"
                      placeholder="Select attendance…"
                      searchPlaceholder="Search attendance…"
                      emptyLabel="No attendance options found"
                      showLabel={false}
                      value={form.rsvp_status}
                      options={RSVP_STATUS_OPTIONS}
                      onChange={(id) => setForm({ ...form, rsvp_status: id as RsvpStatus })}
                    />
                  </div>
                  <div className="at-field">
                    <label className="at-label" htmlFor="attendee-edit-ticket-type">
                      Ticket type
                    </label>
                    <SearchableSelect
                      id="attendee-edit-ticket-type"
                      label="Ticket type"
                      placeholder="Select ticket type…"
                      searchPlaceholder="Search ticket types…"
                      emptyLabel="No ticket types found"
                      showLabel={false}
                      value={form.ticket_type}
                      options={buildTicketTypeOptions(orphanedTicketType, ticketTypes)}
                      onChange={(id) => setForm({ ...form, ticket_type: id })}
                    />
                  </div>
                  {ticketTypesError && (
                    <Notice
                      variant="error"
                      role="alert"
                      className="attendee-fields-grid__full"
                      actionBusy={ticketTypesRetry.busy}
                      action={
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          loading={ticketTypesRetry.busy}
                          onClick={ticketTypesRetry.retry}
                        >
                          Retry
                        </Button>
                      }
                    >
                      {ticketTypesError}
                    </Notice>
                  )}
                  <div className="attendee-fields-grid__full">
                    <Input
                      label="Email"
                      type="text"
                      inputMode="email"
                      icon={<i className="ti ti-mail" aria-hidden="true" />}
                      value={form.email}
                      onChange={(e) => setForm({ ...form, email: e.target.value })}
                      required
                      {...attendeeFieldAttrs("edit-attendee-contact")}
                    />
                  </div>
                  {emailChanged && (
                    <Notice variant="warning">
                      This changes the attendee&apos;s primary address. To send a ticket elsewhere, use Resend ticket.
                    </Notice>
                  )}
                  {emailConflict && (
                    <Notice variant="error" role="alert" className="attendee-fields-grid__full">
                      This email is already used by another attendee in this event. Use a different email address.
                    </Notice>
                  )}
                  <Input
                    label="First name"
                    icon={<i className="ti ti-user" aria-hidden="true" />}
                    value={form.first_name}
                    onChange={(e) => setForm({ ...form, first_name: e.target.value })}
                    required
                    {...attendeeFieldAttrs("edit-attendee-given")}
                  />
                  <Input
                    label="Last name"
                    icon={<i className="ti ti-user" aria-hidden="true" />}
                    value={form.last_name}
                    onChange={(e) => setForm({ ...form, last_name: e.target.value })}
                    required
                    {...attendeeFieldAttrs("edit-attendee-family")}
                  />
                  <Input
                    label="Company"
                    icon={<i className="ti ti-building" aria-hidden="true" />}
                    value={form.company}
                    onChange={(e) => setForm({ ...form, company: e.target.value })}
                    {...attendeeFieldAttrs("edit-attendee-org")}
                  />
                  <Input
                    label="Department"
                    icon={<i className="ti ti-sitemap" aria-hidden="true" />}
                    value={form.department}
                    onChange={(e) => setForm({ ...form, department: e.target.value })}
                  />
                  {attributeFields.length > 0 && <SectionLabel className="attendee-fields-grid__full">Custom fields</SectionLabel>}
                  {shownCustomFields(attributeFields, form.customFields).map((field) => (
                    <CustomDataFieldInput
                      key={field.source_field}
                      field={field}
                      eventTimeZone={event.timezone}
                      // A custom field is always in the form with an answer (empty when there is none); the fallback is for the type only.
                      /* v8 ignore next */
                      value={form.customFields[field.source_field] ?? ""}
                      disabled={saving || reloading || staleWrite}
                      // Functional, so that an answer that arrives later (Show current answer) never puts back an older copy of the form.
                      /* v8 ignore next 3 -- the form is always there while its fields are on screen */
                      onChange={(next) =>
                        setForm((current) =>
                          current ? { ...current, customFields: { ...current.customFields, [field.source_field]: next } } : current,
                        )
                      }
                      mode="replace"
                      revealCurrent={
                        canRevealHere && field.sensitive === true
                          ? async () => guestAnswers(await revealAttendeeSensitive(event.id, attendeeId))[field.source_field] ?? ""
                          : undefined
                      }
                    />
                  ))}
                </div>
              </fieldset>
            </Tooltip>
            <div className="attendee-form__actions">
              <Button type="button" variant="secondary" onClick={handleCancelEdit} disabled={saving}>
                Cancel
              </Button>
              <ArchivedGuard
                event={event}
                reasonId="save-changes-reason"
                disabled={saving || reloading || staleWrite || !isDirty}
              >
                {(guard) => (
                  <Button type="submit" variant="primary" {...guard} loading={saving}>
                    Save
                  </Button>
                )}
              </ArchivedGuard>
            </div>
          </form>
        </dialog>
      )}

      {resendOpen && (
        <dialog className="attendee-resend-modal" open aria-modal="true" aria-labelledby={resendTitleId}>
          <ModalBackdrop onClose={() => setResendOpen(false)} />
          <form ref={resendPanelRef} className="attendee-resend-modal__panel" onSubmit={(e) => void handleResend(e)}>
            <DialogHeader
              headingLevel="h3"
              titleId={resendTitleId}
              title="Resend ticket"
              icon={<i className="ti ti-send" />}
            />
            {resendError && <Notice variant="error" role="alert">{resendError}</Notice>}
            <div className="attendee-resend-options">
              <label>
                <input type="radio" name="resendMode" checked={resendMode === "same"} onChange={() => setResendMode("same")} />
                Same address ({detail.email})
              </label>
              <label>
                <input type="radio" name="resendMode" checked={resendMode === "other"} onChange={() => setResendMode("other")} />{" "}
                Other address
              </label>
            </div>
            {resendMode === "other" && (
              <Input label="Recipient email" type="email" value={resendEmail} onChange={(e) => setResendEmail(e.target.value)} />
            )}
            <div className="attendee-form__actions">
              <Button type="button" variant="secondary" onClick={() => setResendOpen(false)}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={resending} loading={resending}>
                Send
              </Button>
            </div>
          </form>
        </dialog>
      )}

      <ConfirmDialog
        open={discardOpen}
        title="Discard unsaved changes?"
        message={
          discardIntent === "back"
            ? "You have unsaved profile edits. Leave without saving?"
            : "You have unsaved profile edits. Discard them?"
        }
        confirmLabel={discardIntent === "back" ? "Leave" : "Discard"}
        onConfirm={() => {
          setDiscardOpen(false);
          if (discardIntent === "back") {
            goBack();
          } else {
            if (baseline) setForm(baseline);
            setEditMode(false);
            setError(null);
            setEmailConflict(false);
          }
        }}
        onCancel={() => setDiscardOpen(false)}
      />

      <ConfirmDialog
        open={activeRevoke === "pass"}
        title="Revoke pass?"
        message="This attendee will no longer be able to check in. You can restore the pass later if capacity allows."
        confirmLabel="Revoke"
        confirmVariant="danger"
        loading={revokeBusy}
        errorMessage={revokeError ?? undefined}
        onConfirm={() => void handlePassStatusChange("revoked")}
        onCancel={() => {
          if (!revokeBusy) {
            setActiveRevoke(null);
            setRevokeError(null);
          }
        }}
      >
        <GuestNoticeOption many={false} checked={revokeNotifyGuest} disabled={revokeBusy} onChange={setRevokeNotifyGuest} />
      </ConfirmDialog>

      <ConfirmDialog
        open={activeRevoke === "restore"}
        title="Restore pass?"
        message={`This re-enables check-in for ${detail.name}.`}
        confirmLabel="Restore"
        confirmVariant="primary"
        loading={revokeBusy}
        errorMessage={revokeError ?? undefined}
        onConfirm={() =>
          void handlePassStatusChange("registered", { force: restoreForceCapacity && superadmin })
        }
        onCancel={() => {
          if (!revokeBusy) {
            setActiveRevoke(null);
            setRevokeError(null);
          }
        }}
      >
        {restoreCapacityBlocked && superadmin && (
          <label className="attendee-restore-force">
            <input
              type="checkbox"
              name="force-capacity"
              checked={restoreForceCapacity}
              onChange={(e) => setRestoreForceCapacity(e.target.checked)}
              disabled={revokeBusy}
            />
            <span>Override capacity limit (superadmin)</span>
          </label>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={activeRevoke === "checkin"}
        title="Revoke check-in?"
        message={`This un-admits ${detail.name}. They'll show as not checked in and will need to be scanned or admitted again to re-enter. This works regardless of when or how they were originally checked in.`}
        confirmLabel="Revoke"
        confirmVariant="warning"
        loading={revokeBusy}
        errorMessage={revokeError ?? undefined}
        onConfirm={() => void handleRevokeCheckIn()}
        onCancel={() => {
          if (!revokeBusy) {
            setActiveRevoke(null);
            setRevokeError(null);
          }
        }}
      />

      <ConfirmDialog
        open={activeRevoke === "items"}
        title="Revoke items?"
        message={`Every issued item (badge, wristband, giftbag, …) for ${detail.name} is reset to pending. Items can be re-issued from the check-in screen at any time.`}
        confirmLabel="Revoke"
        confirmVariant="warning"
        loading={revokeBusy}
        errorMessage={revokeError ?? undefined}
        onConfirm={() => void handleRevokeItems()}
        onCancel={() => {
          if (!revokeBusy) {
            setActiveRevoke(null);
            setRevokeError(null);
          }
        }}
      />

      <ConfirmDialog
        open={activeWalletAction === "void"}
        title="Void wallet pass?"
        message={`Marks ${detail.name}'s pass as invalid on their phone. You can restore it afterward.`}
        confirmLabel="Void"
        confirmVariant="danger"
        loading={walletBusy}
        errorMessage={walletError ?? undefined}
        onConfirm={() => void handleWalletVoid()}
        onCancel={() => {
          if (!walletBusy) {
            setActiveWalletAction(null);
            setWalletError(null);
          }
        }}
      />

      <ConfirmDialog
        open={activeWalletAction === "restore"}
        title="Restore wallet pass?"
        message={`This makes ${detail.name}'s pass show as valid again on their phone.`}
        confirmLabel="Restore"
        confirmVariant="primary"
        loading={walletBusy}
        errorMessage={walletError ?? undefined}
        onConfirm={() => void handleWalletRestore()}
        onCancel={() => {
          if (!walletBusy) {
            setActiveWalletAction(null);
            setWalletError(null);
          }
        }}
      />

      <ConfirmDialog
        open={activeWalletAction === "reissue"}
        title="Push updates to their wallet pass?"
        message={`This sends ${detail.name}'s current name, ticket type, and event details to the pass on their phone.`}
        confirmLabel="Push updates"
        confirmVariant="primary"
        loading={walletBusy}
        errorMessage={walletError ?? undefined}
        onConfirm={() => void handleWalletReissue()}
        onCancel={() => {
          if (!walletBusy) {
            setActiveWalletAction(null);
            setWalletError(null);
          }
        }}
      />

      <ConfirmDialog
        open={activeWalletAction === "delete"}
        title="Delete wallet pass?"
        message={`Deletes ${detail.name}'s pass and its history from Reports. Use Remove from provider instead to keep that history.`}
        confirmLabel="Delete"
        confirmVariant="danger"
        loading={walletBusy}
        errorMessage={walletError ?? undefined}
        onConfirm={() => void handleWalletDelete()}
        onCancel={() => {
          if (!walletBusy) {
            setActiveWalletAction(null);
            setWalletError(null);
          }
        }}
      />

      <ConfirmDialog
        open={activeWalletAction === "remove"}
        title="Remove from provider?"
        message={`Deletes ${detail.name}'s pass from the wallet service - the pass record and history in Reports stay. This can't be undone there.`}
        confirmLabel="Remove"
        confirmVariant="danger"
        loading={walletBusy}
        errorMessage={walletError ?? undefined}
        onConfirm={() => void handleWalletRemove()}
        onCancel={() => {
          if (!walletBusy) {
            setActiveWalletAction(null);
            setWalletError(null);
          }
        }}
      />

      <ConfirmDialog
        open={noteDeleteId !== null}
        title="Delete this note?"
        message="This permanently removes the note. This cannot be undone."
        confirmLabel="Delete"
        confirmVariant="danger"
        loading={noteDeleting}
        errorMessage={noteDeleteError ?? undefined}
        onConfirm={() => void handleConfirmDeleteNote()}
        onCancel={() => {
          if (!noteDeleting) {
            setNoteDeleteId(null);
            setNoteDeleteError(null);
          }
        }}
      />

      <RemoveAttendeeDialog
        open={removeOpen}
        name={detail.name}
        checkedIn={detail.admitted_at !== null}
        busy={removing}
        error={removeError}
        onConfirm={(reason) => void handleRemoveConfirm(reason)}
        onCancel={cancelRemove}
        onUseErase={() => {
          setRemoveOpen(false);
          setRemoveError(null);
          setEraseError(null);
          setEraseOpen(true);
        }}
      />

      <EraseAttendeeDialog
        open={eraseOpen}
        name={detail.name}
        freesPlace={erasureFreesPlace(detail, isEventArchived(event))}
        busy={erasing}
        error={eraseError}
        onConfirm={() => void handleEraseConfirm()}
        onCancel={() => {
          if (!erasing) {
            setEraseOpen(false);
            setEraseError(null);
          }
        }}
        eventArchived={isEventArchived(event)}
        onUseRemove={() => {
          setEraseOpen(false);
          setEraseError(null);
          setRemoveError(null);
          setRemoveOpen(true);
        }}
      />

      <EraseWalletResultDialog {...eraseWalletResult.dialogProps} />
    </section>
  );
}
