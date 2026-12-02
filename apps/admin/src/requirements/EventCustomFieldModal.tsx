import { useEffect, useRef, useState, type RefObject } from "react";
import type { EventCustomFieldType } from "@admitto/shared";
import { Button, IconButton, ModalBackdrop, Notice, Tooltip, useToast } from "@admitto/ui";
import { ApiError, createEventCustomField, updateEventCustomField } from "../api/client.js";
import { hasApiErrorCode, operatorApiErrorMessage } from "../api/operator-api-error.js";
import type { EventCustomFieldDto, EventCustomFieldRecipient } from "../api/types.js";
import { CUSTOM_FIELD_TYPES } from "./customFieldType.js";
import { dependencyMessage, dependencyProblem } from "./fieldDependencies.js";
import { companionCopyOf, createFieldBody, fieldSaveOf, recipientOfField, sameFieldSave, updateFieldPatch, type FieldSave } from "./fieldRequests.js";
import { BOTH_RECIPIENT, FieldRecipientPicker, FIELD_RECIPIENTS, type FieldRecipientChoice } from "./FieldRecipientPicker.js";
import { FieldRulesEditor } from "./FieldRulesEditor.js";
import { FieldTypePicker } from "./FieldTypePicker.js";
import {
  EMPTY_RULES_DRAFT,
  formatRulesFromDraft,
  hasRulesProblem,
  rulesDraftFromRules,
  rulesLengthCap,
  rulesProblems,
  rulesToSave,
  sameRules,
  typeTakesRules,
  type RulesDraft,
} from "./fieldRules.js";
import { FormRulesEditor } from "./FormRulesEditor.js";
import { slugifyItemKey, uniqueItemKey } from "./itemKey.js";
import { SensitiveFieldSwitch } from "./SensitiveFieldSwitch.js";
import { editOf, optionRowsFromOptions, OptionsEditor, type OptionRow } from "./OptionsEditor.js";
import { SectionLabel } from "../attendees/SectionLabel.js";
import { ConfirmDialog } from "../components/ConfirmDialog.js";
import { RetryHint } from "../components/RetryHint.js";
import { Reveal } from "../components/Reveal.js";
import { useModalFocusTrap } from "../components/useModalFocusTrap.js";
import { useOverscrollBounceGuard } from "../hooks/useOverscrollBounceGuard.js";
import { useOptionUsage } from "./useOptionUsage.js";
import "./requirements.css";

export interface EventCustomFieldModalProps {
  eventId: string;
  /** null = create a new field; a field row = edit it (source_field becomes read-only). */
  field: EventCustomFieldDto | null;
  /** The event's fields as the card shows them, the one being edited among them: the question a condition depends on is picked from
   * them, and the ones that depend on this field hold back a change that would leave them without their answer. */
  fields: readonly EventCustomFieldDto[];
  onClose: () => void;
  onSaved: () => void;
  /** A new field is created on the registration form, which is where the Registration page adds it from; left out, it starts
   * off the form, as the API does by default. Only a new field takes it: an edit leaves the form alone. */
  showOnForm?: boolean;
}

/** What the editor of a sensitive question says before it removes or renames an option that exists: it cannot count the answers. */
const HIDDEN_ANSWERS_MESSAGE =
  "Answers to this question are hidden, so Admitto cannot tell whether anyone chose this option. Removing or renaming it can leave answers that no longer match any option. Continue?";

/** The two 409s that refuse turning a question sensitive: an item shows it, or the wallet field mapping names it. Both are told under the switch. */
function isSensitiveRefusal(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409 && (hasApiErrorCode(err, "field_in_use") || hasApiErrorCode(err, "field_in_wallet_mapping"));
}

/** A hidden count (a sensitive question): any option that exists may have answers on it, and one added in this edit (no original text) has none. */
function mayHaveHiddenAnswers(row: OptionRow): boolean {
  return row.originalText !== "";
}

/** An option that some attendees hold, by the counts that were read. */
function holdsAttendees(counts: Record<string, number>): (row: OptionRow) => boolean {
  return (row) => (counts[row.originalText] ?? 0) > 0;
}

/** The rows that exist and are renamed, or blanked (which the save treats as a removal), away from an option that `inUse` says has answers. */
function renamedOrBlanked(rows: readonly OptionRow[], inUse: (row: OptionRow) => boolean): OptionRow[] {
  return rows.filter((row) => editOf(row) !== "same" && inUse(row));
}

/**
 * The rows that are renamed or blanked away from an option that may have answers on it. For a sensitive question the counts are hidden,
 * so any option that exists may; otherwise the counts say; none while the counts are not read.
 */
function riskyRenamesOf(rows: readonly OptionRow[], usage: Pick<ReturnType<typeof useOptionUsage>, "counts" | "hidden">): OptionRow[] {
  if (usage.counts === null) return [];
  return renamedOrBlanked(rows, usage.hidden ? mayHaveHiddenAnswers : holdsAttendees(usage.counts));
}

type FormState = {
  label: string;
  source_field: string;
  description: string;
  type: EventCustomFieldDto["type"];
  required: boolean;
  /** Whose answer the field asks for. */
  appliesTo: EventCustomFieldRecipient;
  /** Whether the answers are sensitive (D-E6). */
  sensitive: boolean;
  options: OptionRow[];
  /** The rules, as typed: the format rules, the icon, the condition and the suggestions. What was typed for a type that does not take
   * it stays, so that going back to a type that does gives it back; what counts as an edit and what is sent follows the type
   * (`rulesToSave`). */
  rules: RulesDraft;
};

function emptyForm(): FormState {
  return { label: "", source_field: "", description: "", type: "text", required: false, appliesTo: "guest", sensitive: false, options: [], rules: EMPTY_RULES_DRAFT };
}

function formFromField(field: EventCustomFieldDto): FormState {
  return {
    label: field.label,
    source_field: field.source_field,
    description: field.description ?? "",
    type: field.type,
    required: field.required,
    appliesTo: recipientOfField(field),
    sensitive: field.sensitive === true,
    options: optionRowsFromOptions(field.options),
    rules: rulesDraftFromRules(field.rules),
  };
}

/** What the draft in the form amounts to: what a save would send, what the server would refuse, and what the save would change. */
function describeDraft(form: FormState, field: EventCustomFieldDto | null, fields: readonly EventCustomFieldDto[], showOnForm: boolean) {
  const labelTrimmed = form.label.trim();
  const selectOptions = form.options.map((r) => r.text.trim()).filter(Boolean);
  // What the server would refuse in the rules, said where the boxes are. A type that takes no format rules has none to refuse.
  const problems = rulesProblems(form.type, form.rules);
  // The rules this save would leave on the field: what the form says for its type, and the rules it has no control for.
  const nextRules = rulesToSave(form.rules, form.type, field?.rules);
  const save: FieldSave = {
    type: form.type,
    label: labelTrimmed,
    description: form.description.trim(),
    required: form.required,
    appliesTo: form.appliesTo,
    sensitive: form.sensitive,
    options: selectOptions,
    rules: nextRules,
  };
  // What the other fields of the event say about it, as the server would (the same checks): a condition on a question that is not on the
  // form, and a change that leaves a field that is shown for an answer of this one without it. An edit leaves the form flag as it is.
  const onForm = field ? field.show_on_form : showOnForm;
  const dependency = dependencyProblem(
    {
      source_field: form.source_field,
      type: form.type,
      show_on_form: onForm,
      options: form.type === "select" ? selectOptions : null,
      rules: nextRules,
      applies_to: form.appliesTo,
    },
    fields,
  );
  const canSubmit =
    labelTrimmed.length > 0 &&
    form.source_field.length > 0 &&
    (form.type !== "select" || selectOptions.length > 0) &&
    !hasRulesProblem(problems) &&
    dependency === null;
  // Create mode always has "something new to save" once canSubmit is true; edit mode also
  // requires the draft to actually differ from the field being edited.
  const dirty = field ? !sameFieldSave(save, fieldSaveOf(field)) : true;
  // Whether this changes the type or the format rules of a field that already has answers: they are not converted, only checked against
  // the new type and rules from now on. The icon, the condition and the suggestions do not judge an answer.
  const nextFormatRules = typeTakesRules(form.type) ? formatRulesFromDraft(form.rules) : null;
  const changesAnswerFormat = field !== null && (form.type !== field.type || !sameRules(nextFormatRules, field.rules));
  // Whether this moves a field that exists to the other person: the answers already given are not moved with it.
  const movesRecipient = field !== null && form.appliesTo !== recipientOfField(field);
  return { problems, save, onForm, dependency, canSubmit, dirty, changesAnswerFormat, movesRecipient };
}

/**
 * The options this edit drops by moving the question away from a single choice that attendees hold (every one for a sensitive question,
 * whose counts are not told). Their saved answers stay as they are, but are checked against the new type.
 */
function droppedOptionsOf(
  field: EventCustomFieldDto | null,
  type: EventCustomFieldType,
  usage: Pick<ReturnType<typeof useOptionUsage>, "counts" | "hidden">,
): string[] {
  const counts = usage.counts;
  if (field?.type !== "select" || type === "select" || counts === null) return [];
  return (field.options ?? []).filter((option) => usage.hidden || (counts[option] ?? 0) > 0);
}

type SaveStep = "none" | "confirm-type-change" | "confirm-renames" | "save";

/** What Save does next: nothing while it cannot save, else ask about the options a type change drops, then about the renames that may hold answers, else save. */
function nextSaveStep(ready: boolean, dropped: number, risky: number): SaveStep {
  if (!ready) return "none";
  if (dropped > 0) return "confirm-type-change";
  return risky > 0 ? "confirm-renames" : "save";
}

const attendeesOf = (count: number) => `${count} ${count === 1 ? "attendee" : "attendees"}`;

interface RiskConfirmProps {
  readonly open: boolean;
  /** A sensitive question tells no counts: the dialog says so and lists nothing. */
  readonly hidden: boolean;
  readonly usageCounts: Readonly<Record<string, number>> | null;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

/** The question before a change of type drops the options attendees may hold. */
function TypeChangeConfirm({ open, hidden, dropped, usageCounts, onCancel, onConfirm }: Readonly<RiskConfirmProps & { dropped: readonly string[] }>) {
  return (
    <ConfirmDialog
      open={open}
      icon={<i className="ti ti-alert-triangle" />}
      title="This will affect existing attendees"
      message={
        hidden
          ? "Answers to this question are hidden, so Admitto cannot tell whether anyone chose one of its options. The options are removed with the change of type, and answers saved for them are kept but checked against the new type."
          : "The options are removed with the change of type. Answers saved for them are kept, but checked against the new type, so an attendee whose answer no longer fits cannot be edited until it is replaced or cleared."
      }
      confirmLabel="Change type"
      confirmVariant="warning"
      onCancel={onCancel}
      onConfirm={onConfirm}
    >
      {hidden ? null : (
        <ul className="custom-field-risky-list">
          {dropped.map((option) => (
            <li key={option}>
              &ldquo;{option}&rdquo; is chosen by {attendeesOf(usageCounts?.[option] ?? 0)}.
            </li>
          ))}
        </ul>
      )}
    </ConfirmDialog>
  );
}

/** The question before Save renames or blanks options that attendees may hold. */
function RenameRiskConfirm({ open, hidden, renames, usageCounts, onCancel, onConfirm }: Readonly<RiskConfirmProps & { renames: readonly OptionRow[] }>) {
  return (
    <ConfirmDialog
      open={open}
      icon={<i className="ti ti-alert-triangle" />}
      title={hidden ? "Answers are hidden" : "This will affect existing attendees"}
      message={
        hidden
          ? HIDDEN_ANSWERS_MESSAGE
          : "Renaming these options changes what attendees currently have selected - they'll show as unset until reassigned."
      }
      confirmLabel={hidden ? "Continue" : "Save anyway"}
      confirmVariant="warning"
      onCancel={onCancel}
      onConfirm={onConfirm}
    >
      {hidden ? null : (
        <ul className="custom-field-risky-list">
          {renames.map((r) => {
            const trimmed = r.text.trim();
            const affected = attendeesOf(usageCounts?.[r.originalText] ?? 0);
            return (
              <li key={r.key}>
                {trimmed === "" ? (
                  <>
                    Removing &ldquo;{r.originalText}&rdquo; affects {affected}.
                  </>
                ) : (
                  <>
                    Renaming &ldquo;{r.originalText}&rdquo; to &ldquo;{trimmed}&rdquo; affects {affected}.
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </ConfirmDialog>
  );
}

/** How long the window takes to fade away once its changes are discarded (the css of `.event-item-modal--leaving`). */
const DISCARD_FADE_MS = 120;

/** Discarding fades the window away (`leaving` sets the css class) and closes it once the fade is done; with no animation to show, at once. */
function useDiscardFade(panelRef: RefObject<HTMLDivElement | null>, onClose: () => void) {
  const [leaving, setLeaving] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  function discard() {
    const canFade = typeof panelRef.current?.animate === "function" && !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (!canFade) {
      onClose();
      return;
    }
    setLeaving(true);
    timer.current = window.setTimeout(onClose, DISCARD_FADE_MS);
  }
  return { leaving, discard };
}

/** Add/edit modal for one EventCustomField registry row (dietary, shirt size, ...). */
export function EventCustomFieldModal({ eventId, field, fields, onClose, onSaved, showOnForm = false }: Readonly<EventCustomFieldModalProps>) {
  const { addToast } = useToast();
  const isEdit = field !== null;
  const [form, setForm] = useState<FormState>(() => (field ? formFromField(field) : emptyForm()));
  const [saving, setSaving] = useState(false);
  // The "Both" button of the Add window: also make the same question for the companion (a copy, separate after it is saved).
  const [alsoCompanion, setAlsoCompanion] = useState(false);
  // Why the server refused to make the question sensitive (an item still shows it): said in the editor, where the switch is.
  const [sensitiveRefusal, setSensitiveRefusal] = useState<string | null>(null);
  // How many attendees hold each option of a select field being edited (null = still being read, or the read failed): the
  // delete and rename-risk checks in OptionsEditor and below treat null as "unknown", never as "unused".
  const usage = useOptionUsage(eventId, field);
  const usageCounts = usage.counts;
  const [confirmRiskyRenames, setConfirmRiskyRenames] = useState(false);
  // A sensitive question tells no counts (usage.hidden): an option that exists is confirmed before it is removed, here, and before it is
  // renamed, at Save, because nobody can say whether an answer is on it. `null` = no removal is waiting for an answer.
  const [removalToConfirm, setRemovalToConfirm] = useState<OptionRow | null>(null);
  // Closing with the window as it was opened needs no question; closing with a change in it asks first, because it would be lost.
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // Moving a single choice question to another type drops its options, and attendees may hold them: Save asks first.
  const [confirmTypeChange, setConfirmTypeChange] = useState(false);
  const openedAs = useRef<string | null>(null);
  openedAs.current ??= JSON.stringify(form);
  const changed = alsoCompanion || JSON.stringify(form) !== openedAs.current;
  function requestClose() {
    if (changed && !saving) setConfirmDiscard(true);
    else onClose();
  }
  // Discarding fades the window and its question away as one piece, here and not by the copy that fades a closed dialog (it cannot
  // show what the window held a moment ago exactly, and the window and the question would leave one after the other).
  const panelRef = useRef<HTMLDivElement>(null);
  const { leaving, discard } = useDiscardFade(panelRef, onClose);
  // Once the window has started to leave there is no way back: Escape in that moment must not bring the question down and leave the window to close anyway.
  const keepEditing = () => !leaving && setConfirmDiscard(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Suspended while the risky-rename ConfirmDialog is open (same pattern as EventItemDrawer's
  // and UserEditModal's own nested confirm dialogs) - both dialogs otherwise register their own
  // capture-phase Escape listener on document, and this modal's runs first (mounted first), so
  // pressing Escape to dismiss just the confirmation would instead call this modal's own onClose
  // and discard the whole draft, options changes included.
  useModalFocusTrap(panelRef, !confirmRiskyRenames && removalToConfirm === null && !confirmDiscard && !confirmTypeChange, requestClose);
  useOverscrollBounceGuard(scrollRef);

  const usageUnknown = usageCounts === null;

  const { problems, save, onForm, dependency, canSubmit, dirty, changesAnswerFormat, movesRecipient } = describeDraft(form, field, fields, showOnForm);
  const recipientChoice: FieldRecipientChoice = alsoCompanion && form.appliesTo === "guest" ? "both" : form.appliesTo;
  const recipientHint = [...FIELD_RECIPIENTS, BOTH_RECIPIENT].find((recipient) => recipient.value === recipientChoice)?.hint;

  // Options renamed - or blanked, which selectOptions below treats as a removal - away from a
  // value with attendees currently on it. Save gates on these with ConfirmDialog instead of
  // sending the PATCH straight away. A row removed via OptionsEditor's own trash button is
  // already confirmed in place, so it isn't repeated here.
  const riskyRenames = riskyRenamesOf(form.options, usage);

  const droppedOptions = droppedOptionsOf(field, form.type, usage);

  function selectType(type: EventCustomFieldType) {
    setForm((f) => ({ ...f, type, options: type === "select" ? f.options : [] }));
  }

  function updateLabel(value: string) {
    setForm((f) => ({
      ...f,
      label: value,
      source_field: isEdit ? f.source_field : slugifyItemKey(value),
    }));
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    // Enter in a field submits the form without going through the Save button, which swallows a click while it works.
    const step = nextSaveStep(canSubmit && !usageUnknown && !saving, droppedOptions.length, riskyRenames.length);
    const run: Record<SaveStep, () => void> = {
      none: () => undefined,
      "confirm-type-change": () => setConfirmTypeChange(true),
      "confirm-renames": () => setConfirmRiskyRenames(true),
      save: () => void performSave(),
    };
    run[step]();
  }

  /** The question about the companion that goes with the one just made. If it fails the guest's question is already saved, so this says so and the
   * modal closes as for any save: the copy can be made again from the list. */
  async function createCompanionCopy() {
    const key = uniqueItemKey(`${form.source_field.slice(0, 50)}_companion`, [...fields.map((f) => f.source_field), form.source_field]);
    try {
      await createEventCustomField(eventId, createFieldBody(key, companionCopyOf(save), showOnForm));
    } catch (err) {
      addToast(`The question about the guest was added, but the one about the companion was not. ${operatorApiErrorMessage(err, "Failed to save field.")}`, "error");
    }
  }

  async function performSave() {
    setSaving(true);
    setSensitiveRefusal(null);
    try {
      if (isEdit) {
        await updateEventCustomField(eventId, field.id, updateFieldPatch(field, save));
      } else {
        await createEventCustomField(eventId, createFieldBody(form.source_field, save, showOnForm));
        if (alsoCompanion && form.appliesTo === "guest") await createCompanionCopy();
      }
      onSaved();
    } catch (err) {
      const message = operatorApiErrorMessage(err, "Failed to save field.");
      if (form.sensitive && isSensitiveRefusal(err)) setSensitiveRefusal(message);
      else addToast(message, "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog
      open
      className={leaving ? "event-item-modal event-item-modal--leaving" : "event-item-modal"}
      data-no-exit-fade
      aria-modal="true"
      aria-labelledby="custom-field-modal-title"
    >
      <ModalBackdrop />
      <div ref={panelRef} className="event-item-modal__panel event-item-modal__panel--wide">
        <div ref={scrollRef} className="event-item-modal__scroll at-scroll">
          <div className="event-item-modal__header">
            <div>
              <h2 id="custom-field-modal-title" className="event-item-modal__title">
                <i className="ti ti-forms" aria-hidden="true" />
                {isEdit ? "Edit custom field" : "Add custom field"}
              </h2>
              <p className="event-item-modal__subtitle">
                {isEdit
                  ? "Update how this field appears to operators."
                  : "Collect extra attendee details on import and show them to operators during check-in."}
              </p>
            </div>
            <IconButton label="Close" onClick={requestClose} icon={<i className="ti ti-x" />} />
          </div>
          <form id="custom-field-form" className="event-item-modal__body" onSubmit={handleFormSubmit}>
            <SectionLabel>Question</SectionLabel>
            <div className="at-field">
              <label className="at-label" htmlFor="cf-label">
                Display label
              </label>
              <div className="contents-row__key-row">
                <input
                  id="cf-label"
                  className="at-input"
                  value={form.label}
                  onChange={(e) => updateLabel(e.target.value)}
                  placeholder="Dietary requirements"
                  readOnly={saving}
                  autoFocus
                />
                <div className="contents-row__type-picker">
                  <Tooltip content="Required">
                    <button
                      type="button"
                      className={`contents-row__type-btn${form.required ? " contents-row__type-btn--active" : ""}`}
                      onClick={() => setForm((f) => ({ ...f, required: !f.required }))}
                      aria-pressed={form.required}
                      aria-label="Required"
                    >
                      <i className="ti ti-asterisk" />
                    </button>
                  </Tooltip>
                </div>
              </div>
            </div>
            <div className="at-field">
              <label className="at-label" htmlFor="cf-description">
                Description
              </label>
              <textarea
                id="cf-description"
                className="at-textarea"
                rows={2}
                maxLength={500}
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                placeholder="Shown to operators on the import reference table"
                readOnly={saving}
              />
            </div>
            <SectionLabel>Who answers</SectionLabel>
            <div className="at-field">
              <span className="at-label" id="cf-applies-to-label">
                Applies to
              </span>
              <FieldRecipientPicker
                value={recipientChoice}
                allowBoth={!isEdit}
                onChange={(choice) => {
                  setAlsoCompanion(choice === "both");
                  setForm((f) => ({ ...f, appliesTo: choice === "both" ? "guest" : choice }));
                }}
                labelledBy="cf-applies-to-label"
                disabled={saving}
              />
              <span className="at-hint">{recipientHint}</span>
              {movesRecipient && (
                <Notice variant="warning" as="output">
                  Answers already given stay where they are and are not moved to the other person. This question is not asked of the
                  person it used to be about any more.
                </Notice>
              )}
            </div>
            <SectionLabel>Answer</SectionLabel>
            <div className="at-field">
              <span className="at-label" id="cf-type-label">
                Field type
              </span>
              <FieldTypePicker value={form.type} onChange={selectType} labelledBy="cf-type-label" disabled={saving} />
              <span className="at-hint">
                {CUSTOM_FIELD_TYPES.find((type) => type.value === form.type)?.hint}
              </span>
              <Reveal open={form.type === "select"}>
                <>
                  <span className="at-label">Options</span>
                  {usage.error && (
                    <RetryHint
                      message={usage.error}
                      busy={usage.retrying}
                      onRetry={usage.retry}
                      retryLabel="Retry loading option usage"
                    />
                  )}
                  <OptionsEditor
                    rows={form.options}
                    usageCounts={usageCounts}
                    usageHidden={usage.hidden}
                    onConfirmRemove={usage.hidden ? setRemovalToConfirm : undefined}
                    usageLoading={usage.loading}
                    disabled={saving}
                    onChange={(rows) => setForm((f) => ({ ...f, options: rows }))}
                  />
                </>
              </Reveal>
            </div>
            <SensitiveFieldSwitch
              checked={form.sensitive}
              wasSensitive={field?.sensitive === true}
              isEdit={isEdit}
              disabled={saving}
              onChange={(sensitive) => {
                setSensitiveRefusal(null);
                setForm((f) => ({ ...f, sensitive }));
              }}
            />
            <Reveal open={sensitiveRefusal !== null}>
              <Notice variant="error" role="alert">
                {sensitiveRefusal}
              </Notice>
            </Reveal>
            {dependency?.kind === "controls_others" && (
              <Notice variant="warning" as="output">
                {dependencyMessage(dependency, fields)}
              </Notice>
            )}
            {/* Says nothing for a type that takes no rules. */}
            <Reveal open={rulesLengthCap(form.type) !== null}>
              <FieldRulesEditor
                type={form.type}
                draft={form.rules}
                problems={problems}
                saving={saving}
                onChange={(rules) => setForm((f) => ({ ...f, rules }))}
              />
            </Reveal>
            <FormRulesEditor
              type={form.type}
              required={form.required}
              draft={form.rules}
              problems={problems}
              fields={fields}
              sourceField={form.source_field}
              appliesTo={form.appliesTo}
              onForm={onForm}
              conditionError={dependency && dependency.kind !== "controls_others" ? dependencyMessage(dependency, fields) : ""}
              saving={saving}
              onChange={(rules) => setForm((f) => ({ ...f, rules }))}
            />
            <Reveal open={changesAnswerFormat}>
              <Notice variant="warning" as="output">
                Answers already saved are not changed, but they are checked against the new type and rules. An attendee whose
                saved answer no longer fits can&apos;t be edited until that answer is replaced or cleared.
              </Notice>
            </Reveal>
          </form>
          <div className="event-item-modal__footer custom-field-modal__footer">
            {/* Apart from the questions above, so that it is not read as the end of the last hint. */}
            {form.source_field && (
              <p className="at-hint custom-field-modal__footer-note">
                Column name in an import file: <code className="requirements-item-id">{form.source_field}</code>. It can&apos;t be
                changed later.
              </p>
            )}
            <div className="event-item-modal__footer-end">
              <Button type="button" variant="ghost" disabled={saving} onClick={requestClose}>
                Cancel
              </Button>
              <Button
                type="submit"
                form="custom-field-form"
                variant="primary"
                loading={saving}
                disabled={!canSubmit || !dirty || usageUnknown}
              >
                {isEdit ? "Save" : "Create field"}
              </Button>
            </div>
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={confirmDiscard}
        icon={<i className="ti ti-alert-triangle" />}
        title="Discard your changes?"
        message="This field has changes that are not saved. If you close it now, they are lost."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        confirmVariant="warning"
        onCancel={keepEditing}
        onConfirm={discard}
      />
      <TypeChangeConfirm
        open={confirmTypeChange}
        hidden={usage.hidden}
        dropped={droppedOptions}
        usageCounts={usageCounts}
        onCancel={() => setConfirmTypeChange(false)}
        onConfirm={() => {
          setConfirmTypeChange(false);
          void performSave();
        }}
      />
      <ConfirmDialog
        open={removalToConfirm !== null}
        icon={<i className="ti ti-alert-triangle" />}
        title="Answers are hidden"
        message={HIDDEN_ANSWERS_MESSAGE}
        confirmLabel="Remove anyway"
        confirmVariant="warning"
        onCancel={() => setRemovalToConfirm(null)}
        onConfirm={() => {
          const removed = removalToConfirm;
          setRemovalToConfirm(null);
          if (removed) setForm((f) => ({ ...f, options: f.options.filter((row) => row.key !== removed.key) }));
        }}
      />
      <RenameRiskConfirm
        open={confirmRiskyRenames}
        hidden={usage.hidden}
        renames={riskyRenames}
        usageCounts={usageCounts}
        onCancel={() => setConfirmRiskyRenames(false)}
        onConfirm={() => {
          setConfirmRiskyRenames(false);
          void performSave();
        }}
      />
    </dialog>
  );
}
