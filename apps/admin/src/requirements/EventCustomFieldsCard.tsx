import { useEffect, useRef, useState } from "react";
import { Button, Card, EmptyState, HintLabel, IconButton, Switch, Tooltip, useToast } from "@admitto/ui";
import { ApiError, deleteEventCustomField } from "../api/client.js";
import { hasApiErrorCode, operatorApiErrorMessage } from "../api/operator-api-error.js";
import type { AddSuggestedFieldsResponse, EventCustomFieldDto, EventDto } from "../api/types.js";
import { ArchivedGuard } from "../components/ArchivedGuard.js";
import { ConfirmDialog } from "../components/ConfirmDialog.js";
import { useRowSlide } from "../hooks/useRowSlide.js";
import { SuggestedQuestionsDialog } from "../registration/SuggestedQuestionsDialog.js";
import { addedMessage } from "../registration/suggestedQuestions.js";
import { isCompanionQuestion } from "../utils/questionRecipient.js";
import { customFieldTypeIcon, customFieldTypeLabel } from "./customFieldType.js";
import { disambiguatedLabel, findDuplicateLabels } from "./duplicateLabels.js";
import { EventCustomFieldModal } from "./EventCustomFieldModal.js";
import { conditionAnswerLine, conditionLine, deleteBlockedMessage } from "./fieldDependencies.js";
import { fieldTreeRows, siblingBlocks } from "./fieldTree.js";
import { useSsoQuestionClaims } from "./ssoQuestionClaims.js";
import { useFieldDrag } from "./useFieldDrag.js";
import { moveKey, useFieldFormControls, type FieldsChange, type MoveDirection } from "./useFieldFormControls.js";
import "../attendees/attendees.css";
import "../components/item-table.css";
import "./requirements.css";

const CARD_TEXT = {
  title: "Attendee fields",
  hint: "Questions about each guest. The ones switched on are asked on the registration form. A question marked Companion is about the person a guest brings.",
  emptyTitle: "No attendee fields yet",
  emptyText: "Add a field to ask guests a question on the registration form, like dietary requirements or shirt size.",
} as const;

/** The question of the delete dialog. The answers to a sensitive question are deleted with it, and the dialog says so. */
function deleteMessage(field: EventCustomFieldDto | null): string {
  const answers = field?.sensitive === true ? " The answers already given to it are deleted too." : "";
  return `Delete "${field?.label}"?${answers} This cannot be undone.`;
}

export interface EventCustomFieldsCardProps {
  readonly eventId: string;
  readonly event: EventDto;
  readonly fields: EventCustomFieldDto[];
  /** A field was added, changed or deleted, or the list is out of date: the host reads it again. A host that returns the
   * read lets the card wait for it after a refused move, before it sends what is queued behind that move. */
  readonly onChanged: () => void | Promise<void>;
  /** Shows what the server answered to a switch or a move on the list the host has now, at once. Left out, the host reads
   * the list again (`onChanged`) instead. */
  readonly onUpdated?: (change: FieldsChange) => void;
}

/** What a row does besides showing its field: the "On the form" switch and the handle that orders the fields. */
interface RowFormControls {
  readonly switchBusy: boolean;
  /** The handles whose reorder is on its way (`moveKey`). */
  readonly moving: ReadonlySet<string>;
  readonly onToggleOnForm: () => void;
  /** One place up or down, with the arrow keys on the handle. */
  readonly onMove: (direction: MoveDirection) => void;
  /** The handle is pressed: a drag may start. */
  readonly onDragStart: (event: React.PointerEvent<HTMLElement>) => void;
}

function OnFormCell({
  field,
  event,
  name,
  busy,
  onToggle,
}: Readonly<{ field: EventCustomFieldDto; event: EventDto; name: string; busy: boolean; onToggle: () => void }>) {
  return (
    <td className="requirements-item-form-col">
      <div className="requirements-status-cell">
        <ArchivedGuard event={event} reasonId={`on-form-custom-field-reason-${field.id}`}>
          {(guard) => (
            <Switch
              id={`custom-field-on-form-${field.id}`}
              aria-label={`${name} on the form`}
              checked={field.show_on_form}
              // Off while its own request is on its way, but still focusable: a switch that turns `disabled` under the
              // keyboard that has just flipped it would drop the focus on <body>. A change made meanwhile is ignored.
              aria-disabled={busy || undefined}
              aria-busy={busy || undefined}
              onChange={onToggle}
              {...guard}
            />
          )}
        </ArchivedGuard>
      </div>
    </td>
  );
}

/** The handle at the left of a row: drag it to put the question, with what hangs under it, in another place among the questions
 * that hang under the same one. A button, so a keyboard reaches it: Arrow up and Arrow down move the question one place. */
function MoveHandle({
  field,
  event,
  name,
  moving,
  onMove,
  onDragStart,
}: Readonly<{
  field: EventCustomFieldDto;
  event: EventDto;
  name: string;
  moving: ReadonlySet<string>;
  onMove: (direction: MoveDirection) => void;
  onDragStart: (event: React.PointerEvent<HTMLElement>) => void;
}>) {
  return (
    <ArchivedGuard event={event} reasonId={`move-custom-field-reason-${field.id}`}>
      {(guard) => (
          <IconButton
            label={`Move ${name}`}
            size="sm"
            className="requirements-item-handle"
            icon={<i className="ti ti-grip-vertical" aria-hidden="true" />}
            loading={moving.has(moveKey(field.id))}
            data-reorder={moveKey(field.id)}
            // A handle whose move is out is busy (still focusable, so not `disabled`): it starts no drag, whose drop would be refused.
            onPointerDown={guard.disabled || moving.has(moveKey(field.id)) ? undefined : onDragStart}
            onKeyDown={(key) => {
              if (guard.disabled || (key.key !== "ArrowUp" && key.key !== "ArrowDown")) return;
              key.preventDefault();
              onMove(key.key === "ArrowUp" ? "up" : "down");
            }}
            {...guard}
          />
      )}
    </ArchivedGuard>
  );
}

function CustomFieldRow({
  field,
  depth,
  fields,
  event,
  duplicateLabels,
  formControls,
  movable,
  onEdit,
  onDelete,
}: {
  readonly field: EventCustomFieldDto;
  /** How deep the question hangs under the one it waits for (0: it hangs under none). */
  readonly depth: number;
  /** All the fields of the event, to name the question this one depends on. */
  readonly fields: readonly EventCustomFieldDto[];
  readonly event: EventDto;
  readonly duplicateLabels: ReadonlySet<string>;
  readonly formControls: RowFormControls;
  /** Whether the question has a sibling to change places with: a question alone under its parent has nowhere to go, so it has no handle. */
  readonly movable: boolean;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}) {
  const description = field.description?.trim() ?? "";
  const typeLabel = customFieldTypeLabel(field.type);
  const name = disambiguatedLabel(field.label, field.source_field, duplicateLabels);
  // Under its question the line need not name it again.
  const condition = depth > 0 ? conditionAnswerLine(field) : conditionLine(field, fields);
  return (
    <tr data-row-id={field.id}>
      <td>
        <div className="requirements-item-row">
        {movable ? (
          <MoveHandle
            field={field}
            event={event}
            name={name}
            moving={formControls.moving}
            onMove={formControls.onMove}
            onDragStart={formControls.onDragStart}
          />
        ) : (
          // Keeps the place of the handle, so that the names of the questions stand on one line.
          <span className="requirements-item-handle-gap" aria-hidden="true" />
        )}
        <div
          className={depth > 0 ? "requirements-item-cell requirements-item-cell--child" : "requirements-item-cell"}
          style={depth > 0 ? ({ "--field-depth": depth } as React.CSSProperties) : undefined}
        >
          <Tooltip content={typeLabel}>
            <span className="requirements-item-type-icon" role="img" aria-label={typeLabel}>
              <i className={`ti ${customFieldTypeIcon(field.type)}`} aria-hidden="true" />
            </span>
          </Tooltip>
          <div className="requirements-item-info">
            <div className="requirements-item-name">
              {name}
              {field.sensitive === true ? (
                <Tooltip content="Sensitive">
                  <span className="requirements-item-mark requirements-item-mark--sensitive" role="img" aria-label="Sensitive">
                    <i className="ti ti-lock" aria-hidden="true" />
                  </span>
                </Tooltip>
              ) : null}
              {field.rules?.sso_claim === undefined ? null : (
                <Tooltip content={`Filled from the company account: ${field.rules.sso_claim}`}>
                  <span className="requirements-item-mark requirements-item-mark--account" role="img" aria-label={`Filled from the company account: ${field.rules.sso_claim}`}>
                    <i className="ti ti-id-badge-2" aria-hidden="true" />
                  </span>
                </Tooltip>
              )}
              {isCompanionQuestion(field) ? (
                // The For column is folded away on a phone (css); the one answer that is not the default stays here, beside the name.
                <span className="requirements-item-mark requirements-item-mark--companion" role="img" aria-label="Companion">
                  <i className="ti ti-users" aria-hidden="true" />
                </span>
              ) : null}
            </div>
            {condition ? <div className="requirements-item-condition">{condition}</div> : null}
          </div>
        </div>
        </div>
      </td>
      <td className="requirements-item-for-col">
        {isCompanionQuestion(field) ? (
          <span className="requirements-item-for requirements-item-for--companion" role="img" aria-label="Companion">
            <i className="ti ti-users" aria-hidden="true" />
            <span className="requirements-item-for__word" aria-hidden="true">Companion</span>
          </span>
        ) : (
          <span className="requirements-item-for" role="img" aria-label="Guest">
            <i className="ti ti-user" aria-hidden="true" />
            <span className="requirements-item-for__word" aria-hidden="true">Guest</span>
          </span>
        )}
      </td>
      <td className="requirements-item-desc-col">
        {description !== "" ? (
          <div className="requirements-item-desc">{description}</div>
        ) : null}
      </td>
      <td className="requirements-item-status-col">
        {field.required ? (
          <span className="requirements-item-required" role="img" aria-label="Required">
            <i className="ti ti-check" aria-hidden="true" />
          </span>
        ) : (
          <span className="requirements-item-optional" role="img" aria-label="Optional">
            –
          </span>
        )}
      </td>
      <OnFormCell field={field} event={event} name={name} busy={formControls.switchBusy} onToggle={formControls.onToggleOnForm} />
      <td className="requirements-item-actions">
        <div className="requirements-item-actions__wrap">
          <ArchivedGuard event={event} reasonId={`edit-custom-field-reason-${field.id}`}>
            {(guard) => (
              <IconButton
                label="Edit field"
                size="sm"
                icon={<i className="ti ti-pencil" aria-hidden="true" />}
                onClick={onEdit}
                {...guard}
              />
            )}
          </ArchivedGuard>
          <ArchivedGuard event={event} reasonId={`delete-custom-field-reason-${field.id}`}>
            {(guard) => (
              <IconButton
                label="Delete field"
                size="sm"
                icon={<i className="ti ti-trash" aria-hidden="true" />}
                onClick={onDelete}
                {...guard}
              />
            )}
          </ArchivedGuard>
        </div>
      </td>
    </tr>
  );
}

/** The card that manages the event's custom attendee data field registry (dietary, shirt size, ...): the single source of
 * truth consumed by attendee edit/create, import, export, the registration form, and referenced by items as operator hints
 * (see EventItemDrawer). It is on the Fields tab of the Registration page, with an "On the form" switch and the arrows that
 * order the fields, and a field that is added starts on the form. */
export function EventCustomFieldsCard({ eventId, event, fields, onChanged, onUpdated }: EventCustomFieldsCardProps) {
  const { addToast } = useToast();
  const sectionRef = useRef<HTMLElement>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [editField, setEditField] = useState<EventCustomFieldDto | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<EventCustomFieldDto | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const suggestButtonRef = useRef<HTMLButtonElement>(null);
  // The suggested-questions window unmounts when it closes, and a browser leaves the focus on <body> then: closing it is counted, and
  // the effect that follows the render puts the focus back on the button that opened it.
  const [suggestFocusBack, setSuggestFocusBack] = useState(0);
  const form = useFieldFormControls({ eventId, fields, onChanged, onUpdated, rootRef: sectionRef });
  // The claims a text question can be filled from, read as the window of a question opens: the event's provider may have changed since.
  const ssoClaims = useSsoQuestionClaims(eventId, addOpen || editField !== null);
  const rows = fieldTreeRows(fields);
  const drag = useFieldDrag({ rootRef: sectionRef, rows, onPlace: (fieldId, to) => void form.place(fieldId, to) });
  // A row that is moved slides to its new place instead of jumping, unless a drag has just shown it there.
  useRowSlide(
    sectionRef,
    fields.map((field) => field.id),
    drag.droppedRef,
  );

  useEffect(() => {
    if (suggestFocusBack > 0) suggestButtonRef.current?.focus();
  }, [suggestFocusBack]);

  const deleteBlocked = deleteTarget ? deleteBlockedMessage(deleteTarget, fields) : "";

  function closeModal() {
    setAddOpen(false);
    setEditField(null);
  }

  function closeSuggested() {
    setSuggestOpen(false);
    setSuggestFocusBack((count) => count + 1);
  }

  /** The server has answered: tell how many questions it added, and read the list again (it also changes when another admin added
   * the same questions first, and the answer is that none were added). */
  function handleSuggestedAdded(outcome: AddSuggestedFieldsResponse) {
    closeSuggested();
    addToast(addedMessage(outcome.added.length), outcome.added.length > 0 ? "success" : "info");
    void onChanged();
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteEventCustomField(eventId, deleteTarget.id);
      setDeleteTarget(null);
      void onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && hasApiErrorCode(err, "field_in_use")) {
        addToast(operatorApiErrorMessage(err, "Failed to delete field."), "warning");
      } else {
        addToast(operatorApiErrorMessage(err, "Failed to delete field."), "error");
      }
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  function renderBody() {
    if (fields.length === 0) {
      return (
        <EmptyState
          icon={<i className="ti ti-forms" aria-hidden="true" />}
          title={CARD_TEXT.emptyTitle}
          description={CARD_TEXT.emptyText}
        />
      );
    }
    const duplicateLabels = findDuplicateLabels(fields.map((field) => field.label));
    return (
      <div className="attendees-table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Field</th>
              <th className="requirements-item-for-col">For</th>
              <th className="requirements-item-desc-col">Description</th>
              <th className="requirements-item-status-col">Required</th>
              <th className="requirements-item-form-col">On the form</th>
              <th className="requirements-item-actions" aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {rows.map(({ field, depth }) => (
              <CustomFieldRow
                key={field.id}
                field={field}
                depth={depth}
                fields={fields}
                event={event}
                duplicateLabels={duplicateLabels}
                // The row is on the list, so it has blocks.
                movable={siblingBlocks(rows, field.id)!.blocks.length > 1}
                formControls={{
                  // Its own request only: a switch made while a move is on its way waits for the move behind it.
                  switchBusy: form.switching.has(field.id),
                  moving: form.moving,
                  onToggleOnForm: () => void form.toggleOnForm(field),
                  onMove: (direction) => void form.move(field.id, direction),
                  onDragStart: (event) => drag.start(event, field.id),
                }}
                onEdit={() => setEditField(field)}
                onDelete={() => setDeleteTarget(field)}
              />
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <section ref={sectionRef} className="requirements-section item-table requirements-section--registration">
      <Card
        className="card-actions-icons"
        title={<HintLabel hint={CARD_TEXT.hint}>{CARD_TEXT.title}</HintLabel>}
        actions={
          <>
            <ArchivedGuard event={event} reasonId="add-suggested-questions-reason">
              {(guard) => (
                <Button
                  ref={suggestButtonRef}
                  variant="secondary"
                  icon={<i className="ti ti-wand" />}
                  title="Add suggested questions"
                  {...guard}
                  onClick={() => setSuggestOpen(true)}
                >
                  Add suggested questions
                </Button>
              )}
            </ArchivedGuard>
            <ArchivedGuard event={event} reasonId="add-custom-field-reason">
              {(guard) => (
                <Button
                  variant="secondary"
                  icon={<i className="ti ti-plus" />}
                  aria-label="Add field"
                  title="Add field"
                  {...guard}
                  onClick={() => setAddOpen(true)}
                >
                  Add
                </Button>
              )}
            </ArchivedGuard>
          </>
        }
      >
        {renderBody()}
      </Card>

      {(addOpen || editField) && (
        <EventCustomFieldModal
          eventId={eventId}
          field={editField}
          fields={fields}
          showOnForm
          ssoClaims={ssoClaims}
          onClose={closeModal}
          onSaved={() => {
            closeModal();
            void onChanged();
          }}
        />
      )}

      {suggestOpen && <SuggestedQuestionsDialog eventId={eventId} fields={fields} onClose={closeSuggested} onAdded={handleSuggestedAdded} />}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete custom field"
        message={deleteBlocked || deleteMessage(deleteTarget)}
        confirmLabel="Delete"
        cancelLabel={deleteBlocked ? "Close" : "Cancel"}
        confirmVariant="danger"
        // A field that other fields are shown for is not deleted: the dialog says which, and the server would refuse it as well.
        disableConfirm={deleteBlocked !== ""}
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleDelete()}
      />
    </section>
  );
}
