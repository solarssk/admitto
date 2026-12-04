import { useCallback, useMemo, useState } from "react";
import { useOutletContext, useParams, useSearchParams } from "react-router";
import { useToast } from "@admitto/ui";
import { ApiError, fetchLegalDocuments } from "../api/client.js";
import type { EventDto } from "../api/types.js";
import { ConfirmDialog } from "../components/ConfirmDialog.js";
import { RefetchRegion } from "../components/RefetchRegion.js";
import { RefreshWarning } from "../components/RefreshWarning.js";
import { RetryEmptyState } from "../components/RetryEmptyState.js";
import { useConnectionState } from "../connection/ConnectionStateProvider.js";
import { useCardLoad } from "../hooks/useCardLoad.js";
import { useListLoad } from "../hooks/useListLoad.js";
import { orLoginRedirect } from "../identity/loginRedirect.js";
import { SettingsPanelSkeleton } from "../settings/SettingsPanelSkeleton.js";
import { assertPresent } from "../utils/assert-present.js";
import { pluralSuffix } from "../utils/pluralize.js";
import { CopyLegalTextsDialog } from "./CopyLegalTextsDialog.js";
import { LegalTextEditor } from "./LegalTextEditor.js";
import { LegalTextsList } from "./LegalTextsList.js";
import { useLegalTextActions } from "./useLegalTextActions.js";
import { CONSENT_REF_PREFIX, WITHDRAW_COPY, consentTarget, legalTextRows, missingTextName, type LegalTextRow, type LegalTextTarget } from "./legalTexts.js";
import { useAfterFirstAnswer } from "./useAfterFirstAnswer.js";

/** The text open in the editor: one the event has, one it has not written yet, or a consent that is about to be added. */
type OpenText = { target: LegalTextTarget; exists: boolean; newConsent: boolean };

/** The query parameter that names the open text. */
const OPEN_TEXT_PARAM = "text";
/** What the parameter says while a consent is being added. A saved consent's name is `consent-<key>`, so this is never one. */
const NEW_CONSENT_PARAM = "new";

const NEW_CONSENT: OpenText = { target: { ref: "", kind: "consent", key: null }, exists: false, newConsent: true };

/** One event, one tab: a different `:eventId` is a fresh tab (its own read and editor), never the previous one's. */
export function RegistrationLegalTab({ registrationOn = null, onChecksStale }: Readonly<{ registrationOn?: boolean | null; onChecksStale?: () => void }>) {
  const { eventId } = useParams();
  if (!eventId) return <p>Missing event.</p>;
  return <RegistrationLegalBody key={eventId} eventId={eventId} registrationOn={registrationOn} onChecksStale={onChecksStale} />;
}

/**
 * The legal texts of the event: a list of what guests read (the privacy notice, the terms, the extra consents), and the
 * editor of the text that is opened from it. It follows the loading standard of a card with a list (`useListLoad` and
 * `useCardLoad`): a placeholder in the card's own shape for the first read, an error with a busy Retry that stays on screen
 * until the answer is in, and the list kept, blocked and dimmed, while the read that follows a change runs.
 */
function RegistrationLegalBody({ eventId, registrationOn, onChecksStale }: Readonly<{ eventId: string; registrationOn: boolean | null; onChecksStale?: () => void }>) {
  // What the checklist needs (a required text published, a required question) changes with this list: the page reads it again.
  const onData = useAfterFirstAnswer(onChecksStale);
  const { event } = useOutletContext<{ event: EventDto }>();
  const { reportApiError } = useConnectionState();
  const { addToast } = useToast();
  const [open, setOpen] = useState<OpenText | null>(null);
  // The text that is open is in the address (`?text=privacy-notice`), so a reload or a link comes back to it and Back leaves it.
  // A consent that is being added is `?text=new`, so the Legal tab (an address without it) leaves the form like it leaves any text.
  const [searchParams, setSearchParams] = useSearchParams();
  const askedRef = searchParams.get(OPEN_TEXT_PARAM);
  const showText = useCallback(
    (next: OpenText | null, replace = next === null) => {
      setOpen(next);
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current);
          if (next) params.set(OPEN_TEXT_PARAM, next.newConsent ? NEW_CONSENT_PARAM : next.target.ref);
          else params.delete(OPEN_TEXT_PARAM);
          return params;
        },
        { replace },
      );
    },
    [setSearchParams],
  );
  const [copyOpen, setCopyOpen] = useState(false);
  // A failure is told to the connection state when the answer is in, never when a Retry starts, so the wording of the error on
  // screen does not change while a Retry runs; a 401 hands the browser to the login page instead, and no error flashes up first.
  const fetchList = useMemo(
    () =>
      orLoginRedirect(async (signal: AbortSignal) => {
        try {
          return await fetchLegalDocuments(eventId, signal);
        } catch (err) {
          if (err instanceof ApiError) reportApiError(err.status);
          throw err;
        }
      }),
    [eventId, reportApiError],
  );
  const list = useListLoad({ fetcher: fetchList, fallback: "Could not load the legal texts.", onData });
  const card = useCardLoad(list);
  const actions = useLegalTextActions({ eventId, items: list.data?.items ?? [], reload: list.reload, update: list.update });
  const { confirm } = actions;
  const confirmCopy = WITHDRAW_COPY[confirm?.action ?? "unpublish"];

  if (!card.gate.showContent) {
    return (
      <SettingsPanelSkeleton
        label="Loading legal texts"
        held={!card.gate.showIndicator}
        slow={card.slow}
        cards={[
          { id: "required", title: "Required texts", intro: 1, rows: 2, rowHeight: 60 },
          { id: "consents", title: "Extra consents", intro: 1, rows: 2, rowHeight: 60 },
        ]}
        footer={false}
      />
    );
  }
  if (card.failure.error) {
    return (
      <RetryEmptyState
        title="Could not load the legal texts"
        message={card.failure.error}
        retrying={card.failure.retrying}
        onRetry={card.failure.retry}
      />
    );
  }
  assertPresent(list.data);
  const { items, missing, limits } = list.data;

  // The address leads: a text it names is opened, and Back (an address without one) closes the editor.
  const askedRow = askedRef === null ? undefined : legalTextRows(items).find((row) => row.target.ref === askedRef);
  if (askedRow && open?.target.ref !== askedRow.target.ref) {
    setOpen({ target: askedRow.target, exists: askedRow.document !== null, newConsent: false });
  } else if (askedRef === NEW_CONSENT_PARAM && !open?.newConsent) {
    setOpen(NEW_CONSENT);
  } else if (askedRef === null && open) {
    setOpen(null);
  }

  if (open) {
    return (
      // Its own key: the list is a div in the same place, and a div that React keeps would not play the fade again.
      <div key="editor" className="at-fade-in">
        <LegalTextEditor
          // A text is its own editor: another one never starts from the previous one's words.
          key={open.target.ref}
          eventId={eventId}
          event={event}
          target={open.target}
          exists={open.exists}
          newConsent={open.newConsent}
          usedKeys={new Set(items.flatMap((item) => (item.key === null ? [] : [item.key])))}
          limits={limits}
          onBack={() => showText(null)}
          onChanged={(ref) => {
            // A new consent that has just been saved is a text like the others: the address names it, so a reload comes back to it.
            if (open.newConsent) showText({ target: consentTarget(ref.slice(CONSENT_REF_PREFIX.length)), exists: true, newConsent: false }, true);
            void list.reload();
          }}
          onDeleted={() => {
            showText(null);
            void list.reload();
          }}
        />
      </div>
    );
  }

  function openRow(row: LegalTextRow) {
    showText({ target: row.target, exists: row.document !== null, newConsent: false });
  }

  return (
    // What replaces the placeholder, or the editor, fades in.
    <div key="list" className="at-fade-in">
      {list.refreshError && <RefreshWarning message={list.refreshError} onRetry={list.reload} />}
      <RefetchRegion refreshing={list.refreshing} label="Refreshing legal texts">
        <LegalTextsList
          controls={{
            event,
            registrationOn,
            pending: actions.pending,
            onOpen: openRow,
            onToggleAsked: actions.toggleAsked,
            onPublish: actions.publish,
            onUnpublish: actions.askToUnpublish,
            onDelete: actions.askToDelete,
          }}
          rows={legalTextRows(items)}
          missingNames={missing.map((entry) => missingTextName(entry, items))}
          limits={limits}
          onAddConsent={() => showText(NEW_CONSENT)}
          onCopy={() => setCopyOpen(true)}
        />
      </RefetchRegion>
      <ConfirmDialog
        open={confirm !== null}
        title={`${confirmCopy.verb} "${confirm?.row.document?.title ?? ""}"?`}
        message={confirmCopy.message}
        confirmLabel={confirmCopy.verb}
        confirmVariant={confirmCopy.variant}
        errorMessage={actions.confirmError}
        loading={actions.confirmBusy}
        onConfirm={actions.answerYes}
        onCancel={actions.cancelConfirm}
      />
      <CopyLegalTextsDialog
        open={copyOpen}
        eventId={eventId}
        current={items}
        limits={limits}
        onClose={() => setCopyOpen(false)}
        onCopied={(count, sourceTitle) => {
          setCopyOpen(false);
          addToast(`Copied ${count} legal text${pluralSuffix(count)} from ${sourceTitle}.`, "success");
          void list.reload();
        }}
        onPartial={() => void list.reload()}
      />
    </div>
  );
}
