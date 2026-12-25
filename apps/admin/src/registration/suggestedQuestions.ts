import {
  MAX_CUSTOM_FIELDS_PER_EVENT,
  SUGGESTED_EVENT_FIELDS,
  type SuggestedEventField,
  type SuggestedFieldsPlan,
} from "@admitto/shared";
import type { EventCustomFieldDto } from "../api/types.js";
import { customFieldTypeLabel } from "../requirements/customFieldType.js";
import { answerLabel } from "../requirements/fieldDependencies.js";
import { pluralSuffix } from "../utils/pluralize.js";

/** What "Add suggested questions" does with one question of the set: add it, leave the one the event has under its key as it is, or
 * leave it out because it cannot be added (see `SuggestedFieldsPlan`). */
export type SuggestedRowState = "add" | "present" | "blocked";

export interface SuggestedRow {
  readonly key: string;
  /** The question a guest reads. */
  readonly label: string;
  readonly state: SuggestedRowState;
  /** The kind of answer it takes: the window shows its icon, and its name is the icon's name. */
  readonly type: string;
  readonly typeLabel: string;
  /** What the icon does not say: the choices of a list, and the question it waits for ("Shown only when “Do you need a parking space?” is Yes"). Empty for a plain question. */
  readonly meta: string;
  /** Why a question that cannot be added is not; empty for the others. */
  readonly note: string;
  /** What the organiser should know before adding a question whose answers are sensitive; empty for the others. */
  readonly warning: string;
}

/** Said under a suggested question that is created sensitive (the one about accessibility needs, which can hold health data). */
export const SENSITIVE_SUGGESTION_WARNING =
  "Answers about accessibility can be health data. This question is optional and its answers are sensitive: they are hidden in lists and exports and shown only on request to administrators.";

/** Said under the sensitive suggestion when the event already has a question with its key that is not sensitive: the window leaves that
 * question as it is, so it cannot promise the protection it promises for a question it adds. */
export const PRESENT_ORDINARY_WARNING =
  "This question is already on your form as an ordinary question and stays as it is: its answers are not hidden. Turn on Sensitive in its editor if they should be.";

/** The same, for a question of the event that the registration form does not ask: it is not "on your form", but it exists and its answers are
 * not hidden either. */
export const PRESENT_ORDINARY_OFF_FORM_WARNING =
  "This question already exists as an ordinary question that the registration form does not ask, and it stays as it is: its answers are not hidden. Turn on Sensitive in its editor if they should be.";

const quoted = (name: string): string => `“${name}”`;

/** What a question of the set that depends on another is called in a sentence: the label of the field the event has under that key, and
 * when it has none yet, the label of the suggested question that will be added under it. */
function controllerName(key: string, fields: readonly EventCustomFieldDto[]): string {
  // A condition names a field of the event or of the set; the key is the last resort for the type only.
  /* v8 ignore next */
  return fields.find((field) => field.source_field === key)?.label ?? SUGGESTED_EVENT_FIELDS.find((suggested) => suggested.source_field === key)?.label ?? key;
}

function metaOf(suggested: SuggestedEventField, fields: readonly EventCustomFieldDto[]): string {
  const parts = suggested.options ? [`Choices: ${suggested.options.join(", ")}`] : [];
  const condition = suggested.rules?.show_when;
  if (condition) parts.push(`Shown only when ${quoted(controllerName(condition.field, fields))} is ${answerLabel(condition.value)}`);
  return parts.join(". ");
}

/** Why a question that depends on another field of the event cannot be added: that field is not what it needs to be. */
function blockedNote(suggested: SuggestedEventField, fields: readonly EventCustomFieldDto[]): string {
  const condition = suggested.rules?.show_when;
  // A question is blocked only for the condition it has; the empty note is for the type only.
  /* v8 ignore next */
  return condition ? `It needs ${quoted(controllerName(condition.field, fields))} to be a Yes / No question on the registration form.` : "";
}

/** What the plan does with the question: every question of the set is in one of its three lists, and a question that is neither to add nor
 * left out is one the event has. */
function stateOf(plan: SuggestedFieldsPlan, key: string): SuggestedRowState {
  if (plan.add.some((suggested) => suggested.source_field === key)) return "add";
  if (plan.blocked.some((suggested) => suggested.source_field === key)) return "blocked";
  return "present";
}

/** What the window says about the privacy of a sensitive suggestion: the assurance only for a question it adds; for one the event
 * already has, only when that one is not sensitive (it is left as it is), and nothing when it is. */
function warningOf(suggested: SuggestedEventField, state: SuggestedRowState, fields: readonly EventCustomFieldDto[]): string {
  if (suggested.sensitive !== true) return "";
  if (state === "add") return SENSITIVE_SUGGESTION_WARNING;
  // A question that is left out as blocked is one the event does not have, so the lookup finds nothing for it.
  const existing = fields.find((field) => field.source_field === suggested.source_field);
  if (existing === undefined || existing.sensitive === true) return "";
  return existing.show_on_form ? PRESENT_ORDINARY_WARNING : PRESENT_ORDINARY_OFF_FORM_WARNING;
}

/** The questions of the set in their own order, each with what will happen to it in an event that has these fields. */
export function suggestedRows(plan: SuggestedFieldsPlan, fields: readonly EventCustomFieldDto[]): SuggestedRow[] {
  return SUGGESTED_EVENT_FIELDS.map((suggested) => {
    const state = stateOf(plan, suggested.source_field);
    return {
      key: suggested.source_field,
      label: suggested.label,
      state,
      type: suggested.type,
      typeLabel: customFieldTypeLabel(suggested.type),
      meta: metaOf(suggested, fields),
      note: state === "blocked" ? blockedNote(suggested, fields) : "",
      warning: warningOf(suggested, state, fields),
    };
  });
}

/** What the window says under its title: that the questions can be changed afterwards, or why there is nothing to confirm. */
export function dialogMessage(plan: SuggestedFieldsPlan): string {
  if (plan.add.length > 0) return "These questions go on the registration form. You can change or remove them afterwards.";
  return plan.blocked.length > 0
    ? "None of the suggested questions can be added right now."
    : "Every suggested question is already in your list.";
}

/** The sentence for questions that would take the event over its limit of fields: how many it has, what adding them would make, and how
 * many to delete. Empty when they fit. The server refuses them all in that case, so the window does not offer to try. */
export function limitMessage(plan: SuggestedFieldsPlan, existing: number): string {
  if (plan.overLimitBy === 0) return "";
  const adding = plan.add.length;
  return `This event has ${existing} of ${MAX_CUSTOM_FIELDS_PER_EVENT} fields, and adding ${adding} question${pluralSuffix(adding)} would take it to ${existing + adding}. Delete ${plan.overLimitBy} field${pluralSuffix(plan.overLimitBy)} first, or add the questions you want one at a time with Add field.`;
}

/** The label of the confirm button. */
export function confirmLabel(count: number): string {
  return count > 0 ? `Add ${count} question${pluralSuffix(count)}` : "Add questions";
}

/** What the toast says once the server has answered: how many questions were added (none when another admin had added them already). */
export function addedMessage(count: number): string {
  return count > 0 ? `Added ${count} suggested question${pluralSuffix(count)}.` : "The suggested questions are already in your list.";
}
