import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from "react";
import { useBlocker } from "react-router";
import { Badge, Button, Card, Input, Notice, Tooltip, useToast } from "@admitto/ui";
import {
  ApiError,
  deleteLegalDocument,
  fetchLegalDocument,
  previewLegalHtml,
  publishLegalDocument,
  saveLegalDocument,
  unpublishLegalDocument,
} from "../api/client.js";
import { operatorApiErrorMessage } from "../api/operator-api-error.js";
import type { EventDto, LegalDocumentDraftDto, LegalDocumentLimitsDto, LegalDocumentWithContentDto } from "../api/types.js";
import { isEventArchived } from "../components/ArchivedGuard.js";
import { ConfirmDialog } from "../components/ConfirmDialog.js";
import { EventTime } from "../components/EventTime.js";
import { RetryEmptyState } from "../components/RetryEmptyState.js";
import { RowsSkeleton } from "../components/RowsSkeleton.js";
import { useConnectionState } from "../connection/ConnectionStateProvider.js";
import { useCardLoad } from "../hooks/useCardLoad.js";
import { useDelayedLoading, useLoadingGate } from "../hooks/useDelayedLoading.js";
import { useListLoad } from "../hooks/useListLoad.js";
import { DiscardUnsavedChangesDialogs } from "../identity/DiscardUnsavedChangesDialogs.js";
import { orLoginRedirect } from "../identity/loginRedirect.js";
import { SettingsPanelSkeleton } from "../settings/SettingsPanelSkeleton.js";
import { assertPresent } from "../utils/assert-present.js";
import { formatRelativeTime } from "../utils/event-dates.js";
import { SLOW_NOTICE_MS } from "../utils/loading-timing.js";
import { normalizeLegalHtml } from "./legalHtml.js";
import {
  KIND_LABEL,
  consentKeyFromTitle,
  consentTarget,
  defaultTitle,
  legalFormState,
  type LegalTextTarget,
} from "./legalTexts.js";
import type { LegalEditorMode } from "./LegalHtmlEditor.js";
import { useLegalDraft, type LegalDraftStatus } from "./useLegalDraft.js";
import { handedToSignIn } from "./useLegalTextActions.js";
import "./legal-texts.css";

// The editor library is the heaviest part of this page, so it is read only when a text is opened, never with the list.
const LegalHtmlEditor = lazy(() => import("./LegalHtmlEditor.js").then((module) => ({ default: module.LegalHtmlEditor })));

/** The editor's own placeholder while its code is on its way: a box of its size, held invisibly for the first 200ms. */
function EditorFallback() {
  const gate = useLoadingGate(true);
  const slow = useDelayedLoading(true, SLOW_NOTICE_MS);
  return <RowsSkeleton label="Loading editor" held={!gate.showIndicator} slow={slow} rows={1} rowHeight={260} />;
}

function editorMode(archived: boolean, saving: boolean): LegalEditorMode {
  if (archived) return "view";
  return saving ? "busy" : "edit";
}

/** What saving does to a text guests can read, under the editor. The badge in the header already says a text is a draft or not saved. */
function editorHint(saved: LegalDocumentWithContentDto | null): string | null {
  return saved?.published ? "Published. Saving changes what guests read at once." : null;
}

function stateBadge(saved: LegalDocumentWithContentDto | null) {
  if (saved === null) return <Badge variant="neutral">Not saved</Badge>;
  return <Badge variant={saved.published ? "ok" : "warn"}>{saved.published ? "Published" : "Draft"}</Badge>;
}

/** The header of the card: the page guests read (for a published text) and the state of the text. */
function HeaderActions({ saved }: Readonly<{ saved: LegalDocumentWithContentDto | null }>) {
  return (
    <div className="legal-editor__header-actions">
      {stateBadge(saved)}
      {saved?.published && (
        <a
          className="at-btn at-btn--secondary at-btn--sm"
          href={saved.public_path}
          target="_blank"
          rel="noopener noreferrer"
          title="View as a guest (opens in a new tab)"
        >
          <span className="at-btn__icon">
            <i className="ti ti-external-link" aria-hidden="true" />
          </span>
          <span>View as a guest</span>
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      )}
    </div>
  );
}

/** What the server did to the text, and what the editor could not show of it. */
function FormNotices({ changed, lossy }: Readonly<{ changed: boolean; lossy: boolean }>) {
  return (
    <>
      {changed && (
        <Notice variant="warning" role="alert">
          Some formatting could not be kept when the text was saved. The editor now shows the text as it was saved.
        </Notice>
      )}
      {lossy && (
        <Notice variant="warning" role="status">
          This text has formatting the editor cannot show, such as line breaks. It is shown without it, and saving removes it.
        </Notice>
      )}
    </>
  );
}

interface FormFieldsProps {
  kind: LegalTextTarget["kind"];
  /** The page address of the text: made from the name while a consent is new, the saved one after, and fixed for the privacy notice and the terms. */
  idText: string;
  /** True when a new consent's name has nothing an address can be made from. */
  idMissing: boolean;
  title: string;
  titleMax: number;
  /** A save is on its way: the fields cannot be typed in. */
  saving: boolean;
  /** An archived event: nothing can be changed. */
  archived: boolean;
  onTitle: (value: string) => void;
}

/** The title of the text and its page address: made from the name while a consent is new, then fixed. */
function FormFields({ kind, idText, idMissing, title, titleMax, saving, archived, onTitle }: Readonly<FormFieldsProps>) {
  const isConsent = kind === "consent";
  const labelProblem = idMissing ? "Too many consents have this name. Change it a little." : undefined;
  return (
    <div className="legal-consent-row">
      <Input
        label={isConsent ? "Name" : "Title"}
        value={title}
        maxLength={titleMax}
        autoComplete="off"
        placeholder={isConsent ? "Photo consent" : undefined}
        hint={
          isConsent
            ? "Guests read this next to the checkbox. It is also the title of the page the checkbox links to."
            : "The title of the page guests read, and its tab when the event has more than one text."
        }
        error={labelProblem}
        readOnly={saving}
        disabled={archived}
        onChange={(event) => onTitle(event.target.value)}
      />
      <Input
        label="Page address"
        value={idText}
        readOnly
        disabled
        hint={isConsent ? "Made from the name. It cannot be changed later." : "It cannot be changed."}
      />
    </div>
  );
}

/** The way back to the list, in the footer. Inert while a request is out: discarding does not stop a save, which would still land after the person was told the changes went. */
function BackButton({ busy, onBack }: Readonly<{ busy: boolean; onBack: () => void }>) {
  return (
    <Button variant="ghost" icon={<i className="ti ti-arrow-left" aria-hidden="true" />} aria-disabled={busy} onClick={onBack}>
      Back
    </Button>
  );
}

interface FormFooterProps {
  saved: LegalDocumentWithContentDto | null;
  /** Leaves the editor: the way back to the list. */
  onBack: () => void;
  dirty: boolean;
  canSave: boolean;
  saving: boolean;
  publishing: boolean;
  deleting: boolean;
  onSave: () => void;
  onTogglePublished: () => void;
  onDelete: () => void;
}

/** What can be done with the text: go back, save it, publish or unpublish it once it is saved, delete it. */
function FormFooter({ saved, onBack, dirty, canSave, saving, publishing, deleting, onSave, onTogglePublished, onDelete }: Readonly<FormFooterProps>) {
  const busy = saving || publishing || deleting;
  return (
    <div className="settings-footer legal-editor__footer">
      <BackButton busy={busy} onBack={onBack} />
      <div className="settings-footer__status">
        {dirty && (
          <span className="settings-footer__save-state">
            <i className="ti ti-alert-triangle" aria-hidden="true" /> Unsaved changes
          </span>
        )}
      </div>
      <div className="settings-footer__buttons legal-editor__buttons">
        {saved !== null && (
          <Button variant="danger" icon={<i className="ti ti-trash" aria-hidden="true" />} aria-disabled={busy} onClick={onDelete}>
            Delete
          </Button>
        )}
        {saved !== null && (
          <Button variant="secondary" loading={publishing} aria-disabled={busy || dirty} onClick={onTogglePublished}>
            {saved.published ? "Unpublish" : "Publish"}
          </Button>
        )}
        <Tooltip content={dirty ? "Unsaved changes" : null}>
          <Button className="settings-footer__save" loading={saving} aria-disabled={!canSave || publishing || deleting} onClick={onSave}>
            Save
          </Button>
        </Tooltip>
      </div>
    </div>
  );
}

/** What the editor says about the autosaved copy under the text: that the server holds it, or that it could not be written. */
function draftHint(status: LegalDraftStatus, onServer: boolean): string | null {
  if (status === "saved" && onServer) return "Your changes are autosaved on the server. Save to put them in the text.";
  if (status === "conflict") return null;
  if (status === "failed") return "Could not autosave. Your changes are only in this tab until you save.";
  return null;
}

/** The tooltip of the time of a draft names the clock of the person who wrote it, when their zone was stored. */
const AUTHOR_CLOCK = (zone: string | null | undefined) => ({ zone, label: "Author's zone" });

interface DraftOfferProps {
  draft: LegalDocumentDraftDto;
  /** The event's zone: the clock the time of the draft is read on. */
  eventZone: string;
  /** The saved text changed after the copy was written. */
  outdated: boolean;
  onRestore: () => void;
  onDiscard: () => void;
}

/** An autosaved copy is waiting: take it into the editor, or throw it away. Nothing is written over it until the person answers. */
function DraftOffer({ draft, eventZone, outdated, onRestore, onDiscard }: Readonly<DraftOfferProps>) {
  return (
    <Notice
      variant="info"
      action={
        <>
          <Button size="sm" variant="secondary" onClick={onRestore}>
            Restore it
          </Button>
          <Button size="sm" variant="ghost" onClick={onDiscard}>
            Discard it
          </Button>
        </>
      }
    >
      An autosaved version of this text is waiting, written {formatRelativeTime(draft.updated_at).toLowerCase()} (<EventTime iso={draft.updated_at} eventZone={eventZone} actor={AUTHOR_CLOCK(draft.time_zone)} />) by{" "}
      {draft.by_me ? "you" : (draft.by_name ?? "someone else on your team")}.
      {outdated && " The saved text has changed since."}
    </Notice>
  );
}

interface DraftConflictProps {
  draft: LegalDocumentDraftDto;
  /** The event's zone: the clock the time of the draft is read on. */
  eventZone: string;
  /** A save, a publish or a delete is running: the choices would change the text under it. */
  busy: boolean;
  onKeepMine: () => void;
  onTakeTheirs: () => void;
}

/** Someone else autosaved this text after the copy this editor saw: nothing is written until the person chooses. */
function DraftConflict({ draft, eventZone, busy, onKeepMine, onTakeTheirs }: Readonly<DraftConflictProps>) {
  return (
    <Notice
      variant="warning"
      action={
        <>
          <Button size="sm" variant="secondary" aria-disabled={busy} onClick={() => !busy && onTakeTheirs()}>
            Use their version
          </Button>
          <Button size="sm" variant="ghost" aria-disabled={busy} onClick={() => !busy && onKeepMine()}>
            Keep mine
          </Button>
        </>
      }
    >
      {draft.by_me ? "Another tab of yours" : (draft.by_name ?? "Someone else on your team")} autosaved a different version of this text{" "}
      {formatRelativeTime(draft.updated_at).toLowerCase()} (<EventTime iso={draft.updated_at} eventZone={eventZone} actor={AUTHOR_CLOCK(draft.time_zone)} />). Autosaving is paused so
      neither version is lost. Keeping yours replaces theirs.
    </Notice>
  );
}

export interface LegalTextFormProps {
  eventId: string;
  event: EventDto;
  target: LegalTextTarget;
  /** The text as it is stored; null for one that has not been written. */
  initial: LegalDocumentWithContentDto | null;
  /** A consent that has not been written: its key is typed here, and it must not be one the event has. */
  newConsent: boolean;
  usedKeys: ReadonlySet<string>;
  limits: LegalDocumentLimitsDto;
  onBack: () => void;
  /** Something was saved, published, unpublished or deleted: the list behind this reads again. */
  /** Something was saved, published or unpublished; the ref is the one the text is stored under. */
  onChanged: (ref: string) => void;
  onDeleted: () => void;
}

/**
 * One text of the event: its title, its body in the visual editor, and the four things to do with it (save, publish or
 * unpublish, delete, and go back). A published text changes on its public page the moment it is saved, so the
 * editor says so, and Publish is for a text that is saved. The server cleans the HTML on save; when what it kept is not what
 * was sent, the editor shows what it kept and says so (the Notice).
 */
function LegalTextForm({ eventId, event, target, initial, newConsent, usedKeys, limits, onBack, onChanged, onDeleted }: Readonly<LegalTextFormProps>) {
  const { addToast } = useToast();
  const archived = isEventArchived(event);
  const labelId = useId();
  const hintId = useId();
  const [saved, setSaved] = useState<LegalDocumentWithContentDto | null>(initial);
  const [title, setTitle] = useState(initial?.title ?? defaultTitle(target.kind));
  // The text as the editor reports it ("" for none), and what it reported when this text was loaded: the difference is the edit.
  const [html, setHtml] = useState<string | null>(null);
  const [baseline, setBaseline] = useState<string | null>(null);
  // True when what was stored has things the editor cannot show (line breaks): it is shown without them.
  const [lossy, setLossy] = useState(false);
  // True after a save whose answer was not what was sent.
  const [changed, setChanged] = useState(false);
  // A new key makes a new editor, which shows the text as the server kept it.
  const [editorVersion, setEditorVersion] = useState(0);
  // The HTML a new editor starts with when it is not the saved text: the autosaved copy that was taken back.
  const [startHtml, setStartHtml] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);

  const isNewConsent = newConsent && saved === null;
  const keyText = isNewConsent ? consentKeyFromTitle(title, usedKeys) : "";
  // True while HTML typed in the source view is not in the editor yet: it is not saved, and leaving would lose it.
  const [sourcePending, setSourcePending] = useState(false);
  const formState = legalFormState({
    title,
    savedTitle: saved?.title ?? defaultTitle(target.kind),
    html,
    baseline,
    contentLimit: limits.content_chars,
    isNewConsent,
    keyText,
  });
  const { empty, tooLong } = formState;
  const dirty = formState.dirty || sourcePending;
  const canSave = formState.canSave && !sourcePending;
  const busy = saving || publishing || deleting;
  const draft = useLegalDraft({
    eventId,
    // A new extra consent has no address until its title makes one, and a title that keeps changing would leave copies behind.
    textRef: saved?.ref ?? (isNewConsent ? null : target.ref),
    enabled: !archived,
    title,
    html,
    dirty,
    baseContentAt: saved?.content_updated_at ?? null,
  });

  // Changes the server holds (autosaved) are not lost by leaving; the rest are, and a text typed in the HTML view that is not in the editor yet is not on it.
  const atRisk = sourcePending || (formState.dirty && !draft.onServer);

  // Set while the form itself moves the address (Discard, and the first save of a new consent): the guard does not stop that.
  const leaving = useRef(false);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      !leaving.current && atRisk && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search),
  );
  useEffect(() => {
    if (!atRisk) return undefined;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [atRisk]);

  function handleHtml(next: string) {
    setHtml(next);
    if (baseline === null) {
      setBaseline(next);
      setLossy(saved !== null && next !== normalizeLegalHtml(saved.content_html));
    }
  }

  function restoreDraft(copy: LegalDocumentDraftDto) {
    setTitle(copy.title);
    setStartHtml(copy.content_html);
    setEditorVersion((version) => version + 1);
    draft.answerOffer(copy, true);
  }

  function takeTheirs(copy: LegalDocumentDraftDto) {
    setTitle(copy.title);
    setStartHtml(copy.content_html);
    setEditorVersion((version) => version + 1);
    draft.takeTheirs(copy);
  }

  function takeSaved(answer: LegalDocumentWithContentDto, sent: string) {
    setStartHtml(null);
    setSaved(answer);
    setTitle(answer.title);
    if (normalizeLegalHtml(answer.content_html) === sent) {
      setBaseline(sent);
      // What the editor could not show is gone from what was saved: there is nothing left to warn about.
      setLossy(false);
      return;
    }
    // What the server kept is not what was sent: the editor shows what it kept, and says so.
    setChanged(true);
    setBaseline(null);
    setHtml(null);
    setLossy(false);
    setEditorVersion((version) => version + 1);
  }

  async function save() {
    // The button is off while the text cannot be saved and busy while it runs: this guards the same states.
    /* v8 ignore if */
    if (busy || html === null || !canSave) return;
    const ref = saved?.ref ?? (isNewConsent ? consentTarget(keyText).ref : target.ref);
    setSaving(true);
    setChanged(false);
    try {
      // A copy still on its way would land after the save and outlive the text it was a copy of.
      await draft.settle();
      const answer = await saveLegalDocument(eventId, ref, { title: title.trim(), content_html: html });
      draft.saved();
      takeSaved(answer, html);
      addToast("Text saved.", "success");
      // What was just saved is not unsaved, though the state that says so has not been drawn yet: the address may move to it.
      leaving.current = true;
      try {
        onChanged(answer.ref);
      } finally {
        leaving.current = false;
      }
    } catch (err) {
      draft.resume();
      if (handedToSignIn(err)) return;
      addToast(operatorApiErrorMessage(err, "Could not save this text."), "error");
    } finally {
      setSaving(false);
    }
  }

  async function togglePublished() {
    // The button is off for a text that is not saved and busy while it runs: this guards the same two states.
    /* v8 ignore if */
    if (busy || saved === null) return;
    setPublishing(true);
    try {
      const answer = saved.published ? await unpublishLegalDocument(eventId, saved.ref) : await publishLegalDocument(eventId, saved.ref);
      setSaved({ ...saved, ...answer });
      addToast(answer.published ? "Text published." : "Text unpublished. Guests can no longer read it.", "success");
      onChanged(saved.ref);
    } catch (err) {
      if (handedToSignIn(err)) return;
      addToast(operatorApiErrorMessage(err, saved.published ? "Could not unpublish this text." : "Could not publish this text."), "error");
    } finally {
      setPublishing(false);
    }
  }

  async function remove() {
    // The Delete button is off for a text that is not saved, and the dialog swallows a second press while it runs.
    /* v8 ignore if */
    if (saved === null || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    // A copy still on its way would land after the delete and bring the text back as an offer.
    await draft.settle();
    try {
      await deleteLegalDocument(eventId, saved.ref);
      draft.saved();
      setDeleteOpen(false);
      addToast("Text deleted.", "success");
      // What is deleted has nothing left to save: the guard does not stop the way out.
      leaving.current = true;
      onDeleted();
    } catch (err) {
      draft.resume();
      if (handedToSignIn(err)) return;
      setDeleteError(operatorApiErrorMessage(err, "Could not delete this text."));
    } finally {
      setDeleting(false);
    }
  }

  const hint = editorHint(saved);
  const autosaveHint = draftHint(draft.status, draft.onServer && !sourcePending);

  return (
    <div className="legal-editor">
      <Card className="card-actions-icons" title={KIND_LABEL[target.kind]} actions={<HeaderActions saved={saved} />}>
        <div className="legal-editor__body">
          <FormNotices changed={changed} lossy={lossy} />
          {draft.offer !== null && baseline !== null && (
            <DraftOffer
              draft={draft.offer}
              eventZone={event.timezone}
              outdated={draft.offer.base_content_at !== (saved?.content_updated_at ?? null)}
              onRestore={() => restoreDraft(draft.offer!)}
              onDiscard={() => draft.answerOffer(draft.offer!, false)}
            />
          )}
          {draft.conflict !== null && (
            <DraftConflict draft={draft.conflict} eventZone={event.timezone} busy={busy} onKeepMine={() => draft.keepMine(draft.conflict!)} onTakeTheirs={() => takeTheirs(draft.conflict!)} />
          )}
          <FormFields
            kind={target.kind}
            idText={isNewConsent ? keyText : (saved?.key ?? target.key ?? target.ref)}
            idMissing={isNewConsent && title.trim() !== "" && keyText === ""}
            title={title}
            titleMax={limits.title_chars}
            saving={saving}
            archived={archived}
            onTitle={setTitle}
          />
          <div className="at-field">
            <Suspense fallback={<EditorFallback />}>
              <LegalHtmlEditor
                key={editorVersion}
                initialHtml={startHtml ?? saved?.content_html ?? ""}
                labelledBy={labelId}
                labelText="Text"
                describedBy={hint === null ? undefined : hintId}
                mode={editorMode(archived, saving)}
                onHtml={handleHtml}
                previewHtml={(pasted, signal) => previewLegalHtml(eventId, pasted, signal)}
                onSourcePending={setSourcePending}
              />
            </Suspense>
            {hint !== null && (
              <p id={hintId} className="at-hint">
                {hint}
              </p>
            )}
            {autosaveHint !== null && (
              <output className="at-hint">{autosaveHint}</output>
            )}
            {empty && saved !== null && !archived && html !== null && <p className="at-hint">Write some text before saving.</p>}
            {tooLong && (
              <p className="at-hint at-hint--error" role="alert">
                This text is too long to save: the limit is {limits.content_chars} characters, formatting included.
              </p>
            )}
          </div>
        </div>
      </Card>
      {archived ? (
        // Nothing can be changed, so the way back is all there is.
        <div className="settings-footer legal-editor__footer">
          <BackButton busy={false} onBack={onBack} />
        </div>
      ) : (
        <FormFooter
          saved={saved}
          onBack={() => (atRisk ? setDiscardOpen(true) : onBack())}
          dirty={dirty}
          canSave={canSave}
          saving={saving}
          publishing={publishing}
          deleting={deleting}
          onSave={() => void save()}
          onTogglePublished={() => void togglePublished()}
          onDelete={() => {
            setDeleteError(null);
            setDeleteOpen(true);
          }}
        />
      )}
      <ConfirmDialog
        open={deleteOpen}
        title={`Delete "${saved?.title ?? ""}"?`}
        message="The text is removed for good, and its page stops working. There is no earlier version to bring back."
        confirmLabel="Delete"
        confirmVariant="danger"
        errorMessage={deleteError}
        loading={deleting}
        onConfirm={() => void remove()}
        onCancel={() => setDeleteOpen(false)}
      />
      <DiscardUnsavedChangesDialogs
        message="You have unsaved changes to this text."
        cancelDialogOpen={discardOpen}
        onCancelDialogConfirm={() => {
          setDiscardOpen(false);
          leaving.current = true;
          draft.discard();
          onBack();
        }}
        onCancelDialogDismiss={() => setDiscardOpen(false)}
        blockerDialogOpen={blocker.state === "blocked"}
        // The same while a save is out: the person stays, and the save finishes.
        onBlockerDialogConfirm={() => {
          if (saving) {
            blocker.reset?.();
            return;
          }
          draft.discard();
          blocker.proceed?.();
        }}
        onBlockerDialogDismiss={() => blocker.reset?.()}
      />
    </div>
  );
}

export type LegalTextEditorProps = Omit<LegalTextFormProps, "initial"> & {
  /** Whether the text is stored: one that is not is a form that starts empty, with nothing to read. */
  exists: boolean;
};

/**
 * The editor of one text. A stored text is read first (its HTML is not in the list), and has the same wait as any card: a
 * placeholder after 200ms, "Taking longer than usual" after 8 seconds, and an error with a Retry that stays until the
 * answer is in. A text that has not been written has nothing to read.
 */
export function LegalTextEditor({ exists, ...form }: Readonly<LegalTextEditorProps>) {
  if (!exists) return <LegalTextForm {...form} initial={null} />;
  return <StoredLegalText {...form} />;
}

function StoredLegalText(form: Readonly<Omit<LegalTextFormProps, "initial">>) {
  const { eventId, target } = form;
  const { reportApiError } = useConnectionState();
  // A failure is told to the connection state when the answer is in, and a 401 hands the browser to the login page.
  const fetchText = useMemo(
    () =>
      orLoginRedirect(async (signal: AbortSignal) => {
        try {
          return await fetchLegalDocument(eventId, target.ref, signal);
        } catch (err) {
          if (err instanceof ApiError) reportApiError(err.status);
          throw err;
        }
      }),
    [eventId, target.ref, reportApiError],
  );
  const text = useListLoad({ fetcher: fetchText, fallback: "Could not load this text." });
  const card = useCardLoad(text);

  if (!card.gate.showContent) {
    return (
      <SettingsPanelSkeleton
        label="Loading legal text"
        held={!card.gate.showIndicator}
        slow={card.slow}
        cards={[{ id: "text", title: KIND_LABEL[target.kind], fields: 1, rows: 1, rowHeight: 396 }]}
        footer={false}
      />
    );
  }
  if (card.failure.error) {
    return (
      <RetryEmptyState
        title="Could not load this text"
        message={card.failure.error}
        retrying={card.failure.retrying}
        onRetry={card.failure.retry}
      />
    );
  }
  assertPresent(text.data);
  return (
    <div className="at-fade-in">
      <LegalTextForm {...form} initial={text.data} />
    </div>
  );
}
