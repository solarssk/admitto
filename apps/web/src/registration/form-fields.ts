/**
 * The fields of the registration form, as HTML.
 *
 * Everything the organiser typed (a question's label, its note, its choices, its suggestions, the title of an extra
 * consent) goes through `esc` and ends up in element text or in a double-quoted attribute, nowhere
 * else: not in an `id`, a selector, a style or a script. The one address built from a name is the
 * form's own (`/r/<slug>`, and the paths of the legal texts), and the model only holds a slug that
 * is lowercase letters, digits, `_` and `-`. Elements the page script needs to find carry fixed
 * `data-*` names; the ids of the organiser's questions are their position (`f-q0`, `f-q1`, ...),
 * never their key. A suggestion is a row of the list (`<li>`) whose text is escaped and whose `data-value`
 * is the same text as an escaped attribute: the script reads it with `getAttribute` and sets it with
 * `textContent`, so the suggestions are data in the page, never code and never built into a script. The
 * condition of a question is two attributes, `data-show-when-field` (the key of the question it names) and
 * `data-show-when-value`; the script compares them as strings and builds no selector from them.
 *
 * Each field that can say something has one message slot under it, which keeps its height whether
 * it shows the field's note or an error, so an error never moves what is next to it. The field is
 * described by its slot (`aria-describedby`), which is how a screen reader hears the error. The one field that is not part
 * of the form, the event password (./form-page.ts shows it on a screen of its own), keeps its room whether or not it has
 * an error, and its slot is also a live region, because the answer that sends the guest back to it arrives while the
 * form, where the focus was, is going out of sight.
 *
 * The questions are drawn by type. {@link QUESTION_RENDERERS} is the one place that knows which
 * types the page can draw: a new type of answer is added there (and to `EVENT_CUSTOM_FIELD_TYPES`).
 *
 * A question can carry an icon (`rules.icon`): a Yes/No row shows it before the text, a one-line field (text,
 * date, date and time, phone) shows it inside the box, as the mockup does. A choice list and a long text have
 * no place for one in the product's controls and draw none.
 *
 * A question with a condition (`rules.show_when`) is not in the main run. It waits, hidden and disabled and
 * without `required`, in a panel (`.reg-reveal`) that follows the question it names, which is a Yes/No or a
 * choice. All the questions that depend on one question share its panel, in the organiser's order. The page script
 * shows each of them when the condition is met (see ./form-script.ts); this module only writes the condition
 * down as data. A question whose controlling question is not on the form is not drawn at all: nothing can ever
 * show it.
 *
 * The format rules of a question (`rules`) are hints here and nothing more: a length, "digits only"
 * and an example are printed in the question's message slot, and "digits only" sets `inputmode` for a
 * numeric keypad. There is no `pattern`, `minlength`, `min` or `max` on any control, because a browser
 * rule would block a send in a way the server does not; the server is the one judge of an answer.
 * A control's `maxlength` is the longest raw text the server looks at, never less.
 */
import { REGISTRATION_PASSWORD_MAX, type EventCustomFieldRules, type EventCustomFieldType, type ShowWhen, type SsoFormField } from "@admitto/shared";
import {
  REGISTRANT_EMAIL_MAX,
  REGISTRANT_LONG_TEXT_MAX,
  REGISTRANT_NAME_MAX,
  REGISTRANT_TEXT_MAX,
  registrantRawLimit,
} from "@admitto/tickets";
import { esc } from "../ticket-page.js";
import {
  ERROR_KEY_CHALLENGE,
  ERROR_KEY_COMPANIONS,
  ERROR_KEY_COMPANION_NAME,
  ERROR_KEY_COMPANY,
  ERROR_KEY_DEPARTMENT,
  ERROR_KEY_EMAIL,
  ERROR_KEY_FIRST_NAME,
  ERROR_KEY_LAST_NAME,
  ERROR_KEY_TERMS,
  companionAnswerErrorKey,
  customDataErrorKey,
} from "./form-contract.js";
import { styledKindOf, type StyledKind } from "./form-controls.js";
import { eventTimeNote } from "./event-place-name.js";
import { checkTick, icon, type GuestIcon } from "./form-icons.js";
import type { FormConsent, FormQuestion, RegistrationFormModel } from "./form-model.js";
import type { LockedDetail } from "./sso-details.js";
import { botChallengeCData } from "./bot-challenge.js";

/** The kinds of answer the page can draw: the types a custom field can have. */
export type FormQuestionType = EventCustomFieldType;

type Attribute = readonly [name: string, value: string | true | undefined];

/** Attributes as markup. A value is escaped; `true` is a bare attribute; `undefined` is left out. */
function attrs(list: readonly Attribute[]): string {
  return list
    .map(([name, value]) => {
      if (value === undefined) return "";
      return value === true ? ` ${name}` : ` ${name}="${esc(value)}"`;
    })
    .join("");
}

const REQUIRED_MARK = '<span class="reg-req" aria-hidden="true">*</span>';

/**
 * The slot under a field: its note (when it has one) and, hidden until the script needs it, the error. A slot with a note
 * keeps the height of that note, so an error that takes its place moves nothing. A slot without one (a name, the
 * company, the terms, the security check) takes no room until it has an error to show: the fields stand one gap apart,
 * as they do in the admin forms, and the error opens under its field, as an inline error does there.
 */
function slot(id: string, note: string | null, options: { keepRoom?: boolean; live?: boolean } = {}): string {
  const hint = note ? `<span class="reg-slot__hint">${esc(note)}</span>` : "";
  const kind = note || options.keepRoom ? "at-hint reg-slot" : "at-hint reg-slot reg-slot--collapsed";
  const live = options.live ? ' aria-live="polite" aria-atomic="true"' : "";
  return `<p class="${kind}" id="m-${id}"${live} data-slot>${hint}<span class="reg-slot__err at-hint--error">${icon("alert")}<span data-msg-text></span></span></p>`;
}

function labelOf(id: string, text: string, required: boolean): string {
  return `<label class="at-label" for="${id}">${esc(text)}${required ? REQUIRED_MARK : ""}</label>`;
}

/** The wrapper every field has: the key of its error, what kind of field it is and what to say when
 * it is empty. The script reads these and nothing else to validate. */
function fieldAttrs(errorKey: string, kind: string, required: boolean, message: string | null, extra: readonly Attribute[] = []): string {
  return attrs([
    ["data-field", errorKey],
    ["data-kind", kind],
    ["data-required", required ? true : undefined],
    ["data-message", message || undefined],
    ...extra,
  ]);
}

/** The `required` and `disabled` of a control. A question that waits to be asked (under a condition, or a companion's, which
 * waits for the guest to bring one) starts disabled and without `required`: while it is not asked, nothing of it is sent
 * and no browser rule can stop the form. The page script turns both on when it is asked (and `data-required` on its field
 * says it is required then). */
function stateAttrs(required: boolean, waiting: boolean): Attribute[] {
  return [
    ["required", required && !waiting ? true : undefined],
    ["disabled", waiting ? true : undefined],
  ];
}

/** The condition of a question as data on its field, and the field hidden until the script asks it: when the condition is
 * met, or, for a companion's question, when the guest brings a companion. `true` is the answer of a Yes/No, written the
 * way the script reads one: "true". */
function conditionAttrs(showWhen: ShowWhen | null | undefined, waiting: boolean): Attribute[] {
  const attributes: Attribute[] = [];
  if (showWhen) {
    attributes.push(["data-show-when-field", showWhen.field], ["data-show-when-value", showWhen.value === true ? "true" : showWhen.value]);
  }
  if (waiting) attributes.push(["hidden", true]);
  return attributes;
}

interface TextFieldSpec {
  id: string;
  errorKey: string;
  kind: "name" | "email" | "text" | "phone" | "date" | "datetime";
  label: string;
  required: boolean;
  /** What to say when the field is required and empty. */
  message: string;
  /** What to say when the answer is not one: a date or time the browser cannot read, or an answer the server refused.
   * Absent: the page shows the message the server sends for the field. Always a text the page wrote itself. */
  invalid?: string;
  note: string | null;
  /** The longest answer in characters, as the server counts them. Absent for a date or a time, whose control has no length. */
  maxLength?: number;
  inputType?: "text" | "email" | "tel" | "date" | "datetime-local";
  /** `numeric` for an answer that is digits only. */
  inputMode?: "numeric";
  autocomplete?: string;
  placeholder?: string;
  leadingIcon?: GuestIcon;
  /** `source_field` of an organiser's question; absent for a fixed field. */
  answerKey?: string;
  /** The condition of an organiser's question; absent for a fixed field and a question that is always asked. */
  showWhen?: ShowWhen | null;
  /** The field waits to be asked: it has a condition, or it is the companion's. It starts hidden and disabled. */
  waiting?: boolean;
  /** What to offer while the guest types: a list of rows under the box (see {@link renderCombo}). Absent: a plain box. */
  suggestions?: readonly string[];
  /** The kind of own box the second script (./form-controls-script.ts) is to make of this field. Absent: the browser's box
   * stays (a phone question whose rules shape the number, and every other kind of question). */
  styled?: StyledKind;
  /** The value the box holds when the page is drawn, for a field the guest does not type (the address a sign-in gave). */
  value?: string;
  /** The box shows its value and cannot be changed. It is `readonly`, not `disabled`: it stays in the order of the keys, is read
   * out, and is sent with the form. */
  readOnly?: boolean;
}

/**
 * The `maxlength` of a text input: the longest raw text the server looks at (`registrantRawLimit`). The browser counts the
 * UTF-16 units of what is typed, while the server counts the characters (code points) of the trimmed, composed text, so a
 * smaller cap would block some answer the server takes (100 emoji, a name with spaces around it). The exact limit is the
 * server's, which answers on the field; the cap only stops a huge paste.
 */
function nativeMaxLength(spec: TextFieldSpec): string | undefined {
  return spec.maxLength === undefined ? undefined : String(registrantRawLimit(spec.maxLength));
}

/** The ARIA 1.2 combobox attributes of a box that has a list of suggestions under it: the box is the combobox, the
 * list its popup. `aria-expanded` is kept up to date by the page script, which also sets `aria-activedescendant`. */
function comboAttrs(id: string, suggestions: readonly string[]): Attribute[] {
  if (suggestions.length === 0) return [];
  return [
    ["role", "combobox"],
    ["aria-autocomplete", "list"],
    ["aria-expanded", "false"],
    ["aria-controls", `${id}-list`],
  ];
}

/**
 * A box with a list of suggestions under it (`rules.suggestions` of a text question), after the product's searchable
 * select. The list is a panel of fixed rows, hidden until the guest focuses the box: one row for each suggestion, a
 * line "Not on the list" and a row that offers what was typed as it is. The page script filters the rows, marks what
 * matches and shows the panel. Any text is welcome, so the box is a plain text box that the list only helps.
 *
 * A suggestion is printed twice, as the text of its row and as the escaped `data-value` the script reads and picks.
 * The ids are positions (`f-q3-opt0`), never text.
 */
function renderCombo(id: string, control: string, suggestions: readonly string[]): string {
  const rows = suggestions
    .map(
      (text, index) =>
        `<li class="searchable-select__option" id="${id}-opt${index}" role="option" aria-selected="false"${attrs([["data-value", text]])}><span class="searchable-select__name">${esc(text)}</span></li>`,
    )
    .join("");
  const empty = '<li class="searchable-select__empty" role="presentation" data-combo-empty hidden>Not on the list. That is fine.</li>';
  const custom = `<li class="searchable-select__option combo__custom" id="${id}-custom" role="option" aria-selected="false" data-combo-custom hidden>${icon("plus")}<span class="searchable-select__name"></span></li>`;
  const list = `<ul class="searchable-select__list" id="${id}-list" role="listbox" aria-label="Suggestions">${rows}${empty}${custom}</ul>`;
  return `<div class="combo" data-combo>${control}<div class="searchable-select__panel combo__panel" data-combo-panel hidden>${list}</div></div>`;
}

function renderTextField(spec: TextFieldSpec): string {
  const suggestions = spec.suggestions ?? [];
  const input = `<input class="at-input" id="${spec.id}" name="${spec.id.slice(2)}"${attrs([
    ["type", spec.inputType ?? "text"],
    ["autocomplete", spec.autocomplete ?? "off"],
    ["maxlength", nativeMaxLength(spec)],
    ["placeholder", spec.placeholder],
    ["value", spec.value],
    ["readonly", spec.readOnly ? true : undefined],
    ["inputmode", spec.inputMode ?? (spec.inputType === "email" ? "email" : undefined)],
    ["autocapitalize", spec.inputType === "email" ? "none" : undefined],
    ["spellcheck", spec.inputType === "email" ? "false" : undefined],
    ...stateAttrs(spec.required, spec.waiting === true),
    ["aria-describedby", `m-${spec.id}`],
    ...comboAttrs(spec.id, suggestions),
    ["data-control", true],
  ])}>`;
  const box = spec.leadingIcon
    ? `<div class="at-inputgroup">${icon(spec.leadingIcon, "ic at-inputgroup__icon")}${input}</div>`
    : `<div class="at-control">${input}</div>`;
  const control = suggestions.length > 0 ? renderCombo(spec.id, box, suggestions) : box;
  const wrapper = fieldAttrs(spec.errorKey, spec.kind, spec.required, spec.message, [
    ["data-custom", spec.answerKey],
    ["data-invalid", spec.invalid],
    ...conditionAttrs(spec.showWhen, spec.waiting === true),
    ["data-styled", spec.styled],
  ]);
  return `<div class="at-field"${wrapper}>${labelOf(spec.id, spec.label, spec.required)}${control}${slot(spec.id, spec.note)}</div>`;
}

function emailNote(model: RegistrationFormModel, locked: boolean): string {
  if (locked) return "We send our messages to this address.";
  return model.verifyEmail ? "We send a confirmation link to this address." : "We send our messages to this address.";
}

/** Two fields side by side on a wide screen, one under the other on a phone. `extra` stands in the row beside them (out of the flow of the grid). */
function pair(first: string, second: string, extra = ""): string {
  return `<div class="reg-row">${first}${second}${extra}</div>`;
}

/** The small pencil that opens the two names for typing, for a guest whose name the company account gave and who does not agree with it (the script of
 * the form does it, see `data-edit-name` in ./form-script.ts). It stands at the right end of the label row of the pair, so it adds no row. The words
 * "Edit name" are its name for a screen reader and the text of its tooltip (`data-tip`, drawn by the stylesheet of this way in, ./form-style.ts). */
const EDIT_NAME = `<button type="button" class="reg-edit-name" data-edit-name data-tip="Edit name" aria-label="Edit name">${icon("pencil")}</button>`;

/** What the page knows of a guest who signed in with the company's identity provider (D-C4): the address the provider gave, and the fields
 * the event fills from the account with what the account gave them. */
export interface SignedInGuest {
  email: string;
  /** The fields that are shown filled and locked (./sso-details.ts). A field the account gave nothing for is not here: the guest types it. */
  locked: readonly LockedDetail[];
}

/**
 * First and last name, the email, and the company and department when the event asks for them. `signedIn`: the guest signed
 * in with the company's identity provider (D-C4), and the address the provider gave is the one the form shows, locked: it is
 * contact data from the provider, and the server takes it from the signed cookie and ignores what the body says. A field the event
 * fills from the account (and the account gave a value) is locked too, with the value in the signed cookie, and the server ignores what the
 * body says of it as well. When a name is locked the row of the two names carries a pencil ("Edit name" in its tooltip), the one way out: the names can be wrong (a
 * provider that has only a full name puts it all in the first name), and the guest may type them themselves.
 */
export function renderPersonalFields(model: RegistrationFormModel, signedIn: SignedInGuest | null = null): string {
  const valueOf = (field: SsoFormField): string | undefined => signedIn?.locked.find((entry) => entry.field === field)?.value;
  const name = (field: "first_name" | "last_name", id: string, errorKey: string, label: string, message: string, autocomplete: string) => {
    const value = valueOf(field);
    return renderTextField({
      id,
      errorKey,
      kind: "name",
      label,
      required: true,
      message,
      note: null,
      maxLength: REGISTRANT_NAME_MAX,
      autocomplete,
      ...(value === undefined ? {} : { value, readOnly: true, leadingIcon: "lock" as const }),
    });
  };
  const profile = (field: "company" | "department", id: string, errorKey: string, label: string, leadingIcon: GuestIcon, autocomplete?: string) => {
    const value = valueOf(field);
    return renderTextField({
      id,
      errorKey,
      kind: "text",
      label,
      required: false,
      message: "",
      note: null,
      maxLength: REGISTRANT_TEXT_MAX,
      leadingIcon: value === undefined ? leadingIcon : "lock",
      autocomplete,
      ...(value === undefined ? {} : { value, readOnly: true }),
    });
  };
  const signedInEmail = signedIn?.email ?? null;

  const namesLocked = valueOf("first_name") !== undefined || valueOf("last_name") !== undefined;
  const parts = [
    pair(
      name("first_name", "f-first_name", ERROR_KEY_FIRST_NAME, "First name", "Enter your first name.", "given-name"),
      name("last_name", "f-last_name", ERROR_KEY_LAST_NAME, "Last name", "Enter your last name.", "family-name"),
      namesLocked ? EDIT_NAME : "",
    ),
    renderTextField({
      id: "f-email",
      errorKey: ERROR_KEY_EMAIL,
      kind: "email",
      label: "Email",
      required: true,
      message: "Enter a full address, like name@company.com.",
      note: emailNote(model, signedInEmail !== null),
      maxLength: REGISTRANT_EMAIL_MAX,
      inputType: "email",
      autocomplete: "email",
      placeholder: "name@company.com",
      leadingIcon: signedInEmail === null ? "mail" : "lock",
      ...(signedInEmail === null ? {} : { value: signedInEmail, readOnly: true }),
    }),
  ];
  const company = model.askCompany ? profile("company", "f-company", ERROR_KEY_COMPANY, "Company", "building", "organization") : "";
  const department = model.askDepartment ? profile("department", "f-department", ERROR_KEY_DEPARTMENT, "Department", "users") : "";
  if (company && department) parts.push(pair(company, department));
  else parts.push(company || department);
  return parts.join("");
}

/** What the renderers know besides the question. */
export interface QuestionContext {
  /** The IANA time zone the event's clock times are in. */
  timeZone: string;
  /** The id of the panel that follows this question and holds the questions that depend on its answer. Absent when
   * nothing depends on it. Only a Yes/No or a choice has one, and it names it in `aria-controls`. */
  panelId?: string;
  /** Whose answers the questions ask for. Absent: the guest's own. A companion's questions wait for the guest to bring one,
   * so they start hidden and disabled, as a question that waits for another answer does, and their errors have a name of
   * their own (see `companionAnswerErrorKey`). */
  recipient?: "guest" | "companion";
  /** The answers the company account gave the guest's questions, by the key of the question (`LockedDetail` of a `question:` field). A short text question with
   * one is drawn filled and locked, as the fixed fields are, and without its suggestions. Only the guest's own questions have them. */
  locked?: ReadonlyMap<string, string>;
}

/** True when the question waits to be asked: it has a condition, or it is a companion's. */
function waits(question: FormQuestion, context: QuestionContext): boolean {
  return question.showWhen !== null || context.recipient === "companion";
}

/** The name of the error of a question in the answer of the route. */
function errorKeyOf(question: FormQuestion, context: QuestionContext): string {
  return context.recipient === "companion" ? companionAnswerErrorKey(question.key) : customDataErrorKey(question.key);
}

function questionKeyAttrs(question: FormQuestion, kind: string, message: string | null, context: QuestionContext): string {
  return fieldAttrs(errorKeyOf(question, context), kind, question.required, message, [
    ["data-custom", question.key],
    ...conditionAttrs(question.showWhen, waits(question, context)),
  ]);
}

type QuestionRenderer = (question: FormQuestion, id: string, context: QuestionContext) => string;

/** "1 digit", "6 digits". */
function countOf(count: number, unit: "digit" | "character"): string {
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/** What the length rules and "digits only" ask for, in words ("3 to 6 digits"), or null when they ask for nothing. */
function lengthClause(rules: EventCustomFieldRules): string | null {
  const unit = rules.digits_only ? "digit" : "character";
  const { min_length: min, max_length: max } = rules;
  if (min !== undefined && max !== undefined) return min === max ? `exactly ${countOf(min, unit)}` : `${min} to ${countOf(max, unit)}`;
  if (min !== undefined) return `at least ${countOf(min, unit)}`;
  if (max !== undefined) return `up to ${countOf(max, unit)}`;
  return rules.digits_only ? "digits only" : null;
}

/** The rules of a question as a hint, or null when there is nothing to say. Only a hint: the server decides. */
function rulesHint(rules: EventCustomFieldRules | null): string | null {
  if (!rules) return null;
  const length = lengthClause(rules);
  const parts: string[] = [];
  if (length) parts.push(`${length.charAt(0).toUpperCase()}${length.slice(1)}.`);
  if (rules.example) parts.push(`For example: ${rules.example}`);
  return parts.length > 0 ? parts.join(" ") : null;
}

/** The note under a question: the organiser's own words, then what its rules ask, then anything its type adds. */
function questionNote(question: FormQuestion, ...more: readonly string[]): string | null {
  const lines = [question.description, rulesHint(question.rules), ...more].filter((line): line is string => Boolean(line));
  return lines.length > 0 ? lines.join("\n") : null;
}

/** The note of a date and time: the organiser's words and rules, and then, on the same line, whose clock to use. */
function dateTimeNote(question: FormQuestion, timeZone: string): string {
  const base = questionNote(question);
  const zone = eventTimeNote(timeZone);
  return base === null ? zone : `${base} ${zone}`;
}

/** A numeric keypad for an answer that is digits only. */
function inputModeOf(question: FormQuestion): "numeric" | undefined {
  return question.rules?.digits_only ? "numeric" : undefined;
}

/**
 * What the page says when a long text, a date, a time or a phone number is not accepted: when the browser
 * cannot read a date or time, and when the server refuses the answer. It is the page's own sentence and
 * the server's text for the field is not shown, so nothing a response carries reaches the page. Absent for
 * the other types, which show the message the server sends.
 */
function invalidMessage(question: FormQuestion): string | undefined {
  const clause = question.rules ? lengthClause(question.rules) : null;
  switch (question.type) {
    case "long_text": {
      const limit = clause ?? "up to " + countOf(REGISTRANT_LONG_TEXT_MAX, "character");
      return `Check your answer. Use ${limit}.`;
    }
    case "date":
      return "Enter a valid date.";
    case "datetime":
      return "Enter a valid date and time.";
    case "phone":
      return clause ? `Enter a valid phone number. Use ${clause}.` : "Enter a valid phone number.";
    default:
      return undefined;
  }
}

/** A one-line control for a question: the spec of a fixed field, filled in from the question, with the question's icon
 * inside the box. */
function questionField(
  question: FormQuestion,
  id: string,
  context: QuestionContext,
  own: Pick<TextFieldSpec, "kind" | "message"> & Partial<TextFieldSpec>,
): string {
  return renderTextField({
    id,
    errorKey: errorKeyOf(question, context),
    label: question.label,
    required: question.required,
    note: questionNote(question),
    inputMode: inputModeOf(question),
    answerKey: question.key,
    showWhen: question.showWhen,
    waiting: waits(question, context),
    leadingIcon: question.icon ?? undefined,
    ...own,
  });
}

/** A short text. With suggestions it is a box with a list under it that helps and never limits. */
function renderTextQuestion(question: FormQuestion, id: string, context: QuestionContext): string {
  const locked = question.ssoClaim === undefined ? undefined : context.locked?.get(question.key);
  return questionField(question, id, context, {
    kind: "text",
    message: "Answer this question.",
    maxLength: REGISTRANT_TEXT_MAX,
    // A locked answer is the account's: the box is read only, with a lock where the question's icon would be, and nothing to suggest.
    ...(locked === undefined ? { suggestions: question.suggestions } : { value: locked, readOnly: true, leadingIcon: "lock" as const }),
  });
}

/** A long text is a box of several lines. Line breaks are kept; the server counts the characters. */
function renderLongTextQuestion(question: FormQuestion, id: string, context: QuestionContext): string {
  const textarea = `<textarea class="at-textarea" id="${id}" name="${id.slice(2)}"${attrs([
    ["rows", "4"],
    ["maxlength", String(registrantRawLimit(REGISTRANT_LONG_TEXT_MAX))],
    ["inputmode", inputModeOf(question)],
    ...stateAttrs(question.required, waits(question, context)),
    ["aria-describedby", `m-${id}`],
    ["data-control", true],
  ])}></textarea>`;
  const wrapper = fieldAttrs(errorKeyOf(question, context), "longtext", question.required, "Answer this question.", [
    ["data-custom", question.key],
    ["data-invalid", invalidMessage(question)],
    ...conditionAttrs(question.showWhen, waits(question, context)),
  ]);
  return `<div class="at-field"${wrapper}>${labelOf(id, question.label, question.required)}${textarea}${slot(id, questionNote(question))}</div>`;
}

/** A date is the browser's own date control, which gives `YYYY-MM-DD`. The second script turns it into a
 * text box with a calendar beside it; the control in the page is the same one, with the same id, label, note and message. */
function renderDateQuestion(question: FormQuestion, id: string, context: QuestionContext): string {
  return questionField(question, id, context, {
    kind: "date",
    message: "Enter a date.",
    invalid: invalidMessage(question),
    inputType: "date",
    styled: styledKindOf(question),
  });
}

/** A date and time is the browser's own control, which gives `YYYY-MM-DDTHH:mm` with no zone. The answer is
 * read as the clock of the event, so the note names the event's time zone. The second script makes
 * a date box and a time box of it, side by side; the note stays under them. */
function renderDateTimeQuestion(question: FormQuestion, id: string, context: QuestionContext): string {
  return questionField(question, id, context, {
    kind: "datetime",
    message: "Enter a date and time.",
    invalid: invalidMessage(question),
    inputType: "datetime-local",
    note: dateTimeNote(question, context.timeZone),
    styled: styledKindOf(question),
  });
}

/** A phone number is typed freely; the server accepts spaces, dashes, dots, brackets and a leading + and keeps the digits.
 * A question whose rules leave room for a country code is marked for the second script, which
 * puts a list of countries beside the box (see {@link styledKindOf}); the box itself is the same one. */
function renderPhoneQuestion(question: FormQuestion, id: string, context: QuestionContext): string {
  return questionField(question, id, context, {
    kind: "phone",
    message: "Enter a phone number.",
    invalid: invalidMessage(question),
    maxLength: REGISTRANT_TEXT_MAX,
    inputType: "tel",
    styled: styledKindOf(question),
  });
}

function option(value: string, text: string): string {
  return `<option${attrs([["value", value]])}>${esc(text)}</option>`;
}

/** What the empty choice says: on the button while nothing is chosen, and as the first row of the panel. */
const NO_CHOICE = "Choose one";

/** Past this many options a choice has a search box in its panel, as the admin's searchable select does. */
const SEARCH_FROM = 6;

/** One answer of a choice: the value that is kept, and the words the guest reads. */
type Choice = readonly [value: string, text: string];

/**
 * A choice, drawn as the admin's searchable select (its classes, so the same CSS): a button that shows the answer and,
 * under it, a panel of rows, with a search box past six of them. The real `<select>` stays in the form, out of sight and
 * hidden from assistive technology: it holds the answer, which the page script reads and a browser restores, and the
 * panel only writes into it. The button is what a guest sees and uses, so the label, the message slot and the focus go
 * to it. A text of the organiser's is printed as the words of its row and as the escaped `data-value` the script picks;
 * the ids are positions, never text.
 */
function renderChoice(question: FormQuestion, id: string, kind: "select" | "choice", choices: readonly Choice[], context: QuestionContext): string {
  const message = kind === "select" ? "Choose one option." : "Choose Yes or No.";
  const native = `<select class="at-select reg-sr" id="${id}" name="${id.slice(2)}"${attrs([
    ...stateAttrs(question.required, waits(question, context)),
    ["tabindex", "-1"],
    ["aria-hidden", "true"],
    ["aria-describedby", `m-${id}`],
    ["aria-controls", context.panelId],
    ["data-control", true],
  ])}>${option("", NO_CHOICE)}${choices.map(([value, text]) => option(value, text)).join("")}</select>`;
  const trigger = `<button type="button" class="searchable-select__trigger" id="${id}-trigger"${attrs([
    ["aria-expanded", "false"],
    ["aria-controls", context.panelId ? `${id}-panel ${context.panelId}` : `${id}-panel`],
    ["aria-labelledby", `${id}-label ${id}-text`],
    ["aria-describedby", `m-${id}`],
    ["disabled", waits(question, context) ? true : undefined],
    ["data-picker-trigger", true],
  ])}><span class="searchable-select__placeholder" id="${id}-text" data-picker-text>${NO_CHOICE}</span>${icon("chevron-down", "ic searchable-select__chevron")}</button>`;
  const rows = [["", NO_CHOICE] as const, ...choices]
    .map(
      ([value, text], index) =>
        `<li><button type="button" class="searchable-select__option" id="${id}-opt${index}"${attrs([["data-value", value]])}><span class="searchable-select__name">${esc(text)}</span></button></li>`,
    )
    .join("");
  const search =
    choices.length > SEARCH_FROM
      ? '<input type="text" class="searchable-select__search" autocomplete="off" placeholder="Search options…" aria-label="Search options" data-picker-search>'
      : "";
  const empty = '<li class="searchable-select__empty" data-picker-empty hidden>No options found</li>';
  const panel = `<div class="searchable-select__panel picker__panel" id="${id}-panel" data-picker-panel hidden>${search}<ul class="searchable-select__list"${attrs([["aria-label", question.label]])}>${rows}${empty}</ul></div>`;
  const label = `<label class="at-label" id="${id}-label" for="${id}-trigger">${esc(question.label)}${question.required ? REQUIRED_MARK : ""}</label>`;
  return `<div class="at-field"${questionKeyAttrs(question, kind, message, context)}>${label}<div class="picker" data-picker>${trigger}${native}${panel}</div>${slot(id, question.description)}</div>`;
}

function renderSelectQuestion(question: FormQuestion, id: string, context: QuestionContext): string {
  return renderChoice(question, id, "select", question.options.map((value) => [value, value] as const), context);
}

/** A Yes/No question. Optional, it is one checkbox: ticked is "true", and unticked sends nothing, so a
 * guest who skipped it is not recorded as having said no. Required, the guest must answer, and a
 * checkbox cannot tell "no" from "not answered", so it is a list of Yes and No. */
function renderBooleanQuestion(question: FormQuestion, id: string, context: QuestionContext): string {
  if (question.required) {
    return renderChoice(question, id, "choice", [["true", "Yes"], ["false", "No"]], context);
  }
  const note = question.description ? `<small>${esc(question.description)}</small>` : "";
  // A row with no icon is a plain checkbox and its text, like the terms. `reg-opt--bare` lets a run that has rows with
  // icons keep the text of such a row in line with the others.
  const picture = question.icon ? icon(question.icon) : "";
  const checkbox = `<input type="checkbox" id="${id}" name="${id.slice(2)}"${attrs([
    ...stateAttrs(false, waits(question, context)),
    ["aria-controls", context.panelId],
    ["data-control", true],
  ])}>`;
  return `<label class="reg-opt at-check${question.icon ? "" : " reg-opt--bare"}"${questionKeyAttrs(question, "flag", null, context)}>${checkbox}<span class="at-check__box">${checkTick()}</span>${picture}<span class="reg-opt__text">${esc(question.label)}${note}</span></label>`;
}

/** How to draw each kind of question. A kind that is not here is not drawn (see `canDrawQuestion`). */
const QUESTION_RENDERERS: ReadonlyMap<FormQuestionType, QuestionRenderer> = new Map<FormQuestionType, QuestionRenderer>([
  ["text", renderTextQuestion],
  ["long_text", renderLongTextQuestion],
  ["date", renderDateQuestion],
  ["datetime", renderDateTimeQuestion],
  ["phone", renderPhoneQuestion],
  ["select", renderSelectQuestion],
  ["boolean", renderBooleanQuestion],
]);

/** True for a type of answer the page can draw. The model refuses to open a form that has a required
 * question this says no to. */
export function canDrawQuestion(type: string): type is FormQuestionType {
  return QUESTION_RENDERERS.has(type as FormQuestionType);
}

/** An optional Yes/No question is a row of its own; a run of them is grouped in one block. */
function isOptionRow(question: FormQuestion): boolean {
  return question.type === "boolean" && !question.required;
}

/** True for a question whose answer can show others: a Yes/No or a choice that is itself always asked. A question
 * with a condition of its own is not one, so there is no chain: the server refuses chains, and the page does not
 * rely on that. */
function canControl(question: FormQuestion): boolean {
  return (question.type === "boolean" || question.type === "select") && question.showWhen === null;
}

/** The questions among `questions` that can control others, by key. */
export function controllersByKey(questions: readonly FormQuestion[]): ReadonlyMap<string, FormQuestion> {
  return new Map(questions.filter(canControl).map((question) => [question.key, question]));
}

/** True when a question with this condition has a question to wait for: it has none, or the question it names is one
 * of `controllers`. Otherwise nothing could show it, and the page leaves it out. */
function canBeShown(showWhen: ShowWhen | null | undefined, controllers: ReadonlyMap<string, FormQuestion>): boolean {
  return !showWhen || controllers.has(showWhen.field);
}

/** The answers a Yes/No or a choice can be given on this page, in the form `isQuestionShown` reads them: "true" for a
 * ticked Yes/No, and "false" as well when it is a list of Yes and No (a required one), and the text of an option for a
 * choice. */
function answersOf(question: FormQuestion): readonly string[] {
  if (question.type === "select") return question.options;
  return question.required ? ["true", "false"] : ["true"];
}

/** True when a guest of this page can show a question with this condition: it has none, or the question it names is
 * one of `controllers` and can be given the answer the condition asks for (an option that was removed, or "false" of
 * a tick, cannot be). Stricter than `canBeShown`, which the page uses to place a question, not to judge it. */
export function canBeMet(showWhen: ShowWhen | null | undefined, controllers: ReadonlyMap<string, FormQuestion>): boolean {
  if (!showWhen) return true;
  const controller = controllers.get(showWhen.field);
  return controller !== undefined && answersOf(controller).includes(showWhen.value === true ? "true" : showWhen.value);
}

/** A question and the id of its control. The id is its position in the list, never its key. */
interface Placed {
  question: FormQuestion;
  id: string;
}

/** The questions of the main run, in the organiser's order, and the ones that wait in a panel, by the key of the
 * question they depend on. A question that cannot be shown is in neither. `idPrefix` makes the ids of one set of questions
 * (`f-q`, the guest's) differ from those of the other (`f-c`, the companion's). */
function placeQuestions(
  questions: readonly FormQuestion[],
  idPrefix: string,
): { main: Placed[]; panels: Map<string, Placed[]> } {
  const controllers = controllersByKey(questions);
  const main: Placed[] = [];
  const panels = new Map<string, Placed[]>();
  questions.forEach((question, index) => {
    const placed = { question, id: `${idPrefix}${index}` };
    const condition = question.showWhen;
    if (!condition) main.push(placed);
    else if (canBeShown(condition, controllers)) panels.set(condition.field, [...(panels.get(condition.field) ?? []), placed]);
  });
  return { main, panels };
}

/** The panel that follows a question and holds the questions that depend on it. It is hidden here; the page script
 * shows it while at least one of them is asked. */
function renderReveal(id: string, entries: readonly Placed[], context: QuestionContext): string {
  return `<div class="reg-reveal" id="${id}" data-reveal hidden>${renderGroup(entries, new Map(), context)}</div>`;
}

/** The questions of `entries` in order, a run of optional Yes/No rows in one block, and after each question that has
 * one the panel of the questions that depend on it. A panel is drawn once, under the first question with its key,
 * so that two questions with one key (the page does not rely on a key being unique) cannot repeat its ids. A run in
 * which some row has an icon is marked, so that a row without one can keep its text in line. */
function renderGroup(entries: readonly Placed[], panels: Map<string, Placed[]>, context: QuestionContext): string {
  const parts: string[] = [];
  let run: string[] = [];
  let runHasIcon = false;
  const endRun = () => {
    if (run.length > 0) parts.push(`<div class="${runHasIcon ? "reg-opts reg-opts--icons" : "reg-opts"}">${run.join("")}</div>`);
    run = [];
    runHasIcon = false;
  };
  for (const { question, id } of entries) {
    const draw = QUESTION_RENDERERS.get(question.type);
    if (!draw) continue;
    const waiting = panels.get(question.key);
    panels.delete(question.key);
    const panelId = `${id}-reveal`;
    const html = draw(question, id, { ...context, panelId: waiting ? panelId : undefined }) + (waiting ? renderReveal(panelId, waiting, context) : "");
    if (isOptionRow(question)) {
      run.push(html);
      runHasIcon ||= question.icon !== null;
    } else {
      endRun();
      parts.push(html);
    }
  }
  endRun();
  return parts.join("");
}

/** The "Additional details" section: the organiser's questions, in their order. Empty without questions. */
export function renderQuestions(questions: readonly FormQuestion[], context: QuestionContext): string {
  const { main, panels } = placeQuestions(questions, "f-q");
  if (main.length === 0) return "";
  return `<div class="reg-section"><p class="reg-section__label">Additional details</p>${renderGroup(main, panels, context)}</div>`;
}

/** The name of the guest's companion: one box, "full name", the only fixed field about the companion (the rest are the
 * organiser's questions). It waits for the guest to bring a companion, like the questions about the companion. */
function renderCompanionName(): string {
  return renderTextField({
    id: "f-companion_name",
    errorKey: ERROR_KEY_COMPANION_NAME,
    kind: "name",
    label: "Full name",
    required: true,
    message: "Enter your guest's full name.",
    note: null,
    maxLength: REGISTRANT_NAME_MAX,
    autocomplete: "off",
    waiting: true,
  });
}

/** The row "I am bringing a guest": a tick box in the rows of options, with an error slot of its own, for the refusal of
 * the number of companions (the one thing the server can say about it). The page script shows the panel after it while the
 * box is ticked. */
function renderCompanionToggle(): string {
  const checkbox = `<input type="checkbox" id="f-companion" name="companion"${attrs([
    ["aria-controls", "f-companion-panel"],
    ["aria-describedby", "m-f-companion"],
    ["data-companion-toggle", true],
    ["data-control", true],
  ])}>`;
  const text = `<span class="reg-opt__text">I am bringing a guest<small>You can bring one guest.</small></span>`;
  const row = `<label class="reg-opt at-check">${checkbox}<span class="at-check__box">${checkTick()}</span>${icon("user-plus")}${text}</label>`;
  return `<div${fieldAttrs(ERROR_KEY_COMPANIONS, "flag", false, null)}>${row}${slot("f-companion", null)}</div>`;
}

/**
 * The part of the form for the guest's companion (D-E5), after the guest's own questions and before the agreement: the row
 * "I am bringing a guest" and, under it, the panel that the script opens while the row is ticked, with the companion's name
 * and the event's questions about a companion (drawn by the same renderers as the guest's own, with their own ids and
 * names of errors). Empty for an event that takes no companion. The page asks for one companion: `MAX_COMPANION_SLOTS`
 * is 1, and raising it needs a page that can ask for more.
 */
export function renderCompanion(model: RegistrationFormModel): string {
  const section = model.companion;
  if (!section) return "";
  const { main, panels } = placeQuestions(section.questions, "f-c");
  const context: QuestionContext = { timeZone: model.event.timezone, recipient: "companion" };
  const panel = `<div class="reg-reveal" id="f-companion-panel" data-companion-panel hidden>${renderCompanionName()}${renderGroup(main, panels, context)}</div>`;
  return `<div class="reg-section"><p class="reg-section__label">Your guest</p><div class="reg-opts">${renderCompanionToggle()}${panel}</div></div>`;
}

/** A link to a legal text. It opens in a new tab: the form keeps what the guest has typed. */
export function legalLink(path: string, text: string): string {
  return `<a href="${esc(path)}" target="_blank" rel="noopener noreferrer">${esc(text)}<span class="reg-sr"> (opens in a new tab)</span></a>`;
}

function renderTermsRow(model: RegistrationFormModel): string {
  const message = "Accept the event terms to continue.";
  return `<div${fieldAttrs(ERROR_KEY_TERMS, "terms", true, message)}><label class="at-check"><input type="checkbox" id="f-terms" name="terms" required aria-describedby="m-f-terms" data-control><span class="at-check__box">${checkTick()}</span><span>I accept the ${legalLink(model.termsPath, "event terms")}${REQUIRED_MARK}</span></label>${slot("f-terms", null)}</div>`;
}

function renderConsentRow(consent: FormConsent, index: number): string {
  const text = `${esc(consent.title)}<small>Optional. ${legalLink(consent.path, "Read what you agree to")}.</small>`;
  return `<label class="at-check"><input type="checkbox" id="f-consent-${index}" name="consent-${index}" data-consent="${esc(consent.key)}"><span class="at-check__box">${checkTick()}</span><span>${text}</span></label>`;
}

/**
 * The field of the password screen (D-C3), with the label, the lock and the slot of the mockup. It is not a field of the
 * form: it has no `data-field`, so the form's own checks never read it, and the script trims nothing of it (a space is part
 * of a password). The script keeps what is typed in a variable until the form is sent. It is a code from an invitation, not an
 * account, so no password manager or extension should offer to fill or save it.
 * `maxlength` is twice the longest password, in UTF-16 units, which only stops a huge paste: the server judges the length.
 *
 * What worked against Bitwarden in Brave (five boxes tried, #2214): a password box with every `data-*` ignore hint, with a
 * neutral `id` and `name`, and a text box under `-webkit-text-security` all still showed the extension. Only the last one with a
 * label that does not say "password" did not. So this is a text box that `.reg-masked` masks, with a neutral `id` and `name`,
 * and the label says "Access code". A browser that does not know the mask gets a real password box from the script, so
 * what is typed never shows. A screen reader hears a text box named "Access code": the word is shared, not a guest's secret.
 *
 * Not everything listens: Safari on an iPhone slides up "Use Strong Password?" when the box is focused, whatever the markup
 * says. It was tried with `autocomplete` as `off`, `current-password` and `one-time-code`, and with a plain text box under
 * `-webkit-text-security` (then still labelled "password"): the same sheet each time. The guest closes it and types.
 */
export function renderPasswordField(): string {
  const input = `<input class="at-input reg-masked" id="f-code" name="invite"${attrs([
    ["type", "text"],
    ["autocomplete", "off"],
    ["autocapitalize", "none"],
    ["spellcheck", "false"],
    ["maxlength", String(REGISTRATION_PASSWORD_MAX * 2)],
    ["aria-describedby", "m-f-code"],
    ["data-1p-ignore", "true"],
    ["data-lpignore", "true"],
    ["data-bwignore", "true"],
    ["data-form-type", "other"],
    ["data-control", true],
  ])}>`;
  const box = `<div class="at-inputgroup">${icon("lock", "ic at-inputgroup__icon")}${input}</div>`;
  return `<div class="at-field" data-password-field>${labelOf("f-code", "Access code", false)}${box}${slot("f-code", null, { keepRoom: true, live: true })}</div>`;
}

/** The Turnstile widget. Cloudflare's script finds the `cf-turnstile` element and draws the widget in
 * it; the callbacks are functions the page script puts on `window`. `data-cdata` binds the answer to
 * this event, and the server refuses a token made for another. */
function renderChallenge(model: RegistrationFormModel): string {
  const widget = `<div class="cf-turnstile"${attrs([
    ["data-sitekey", model.turnstileSiteKey],
    ["data-cdata", botChallengeCData(model.event.slug)],
    ["data-callback", "admittoTurnstileDone"],
    ["data-error-callback", "admittoTurnstileError"],
    ["data-expired-callback", "admittoTurnstileExpired"],
    ["data-theme", "light"],
    ["data-size", "flexible"],
    ["data-response-field", "false"],
  ])}></div>`;
  const wrapper = fieldAttrs(ERROR_KEY_CHALLENGE, "challenge", true, "Complete the security check.");
  return `<div${wrapper}><div class="reg-captcha" tabindex="-1" data-control>${widget}</div>${slot("challenge", null)}</div>`;
}

/** The label of the send button, by who decides (D-B1). */
function submitLabel(mode: RegistrationFormModel["mode"]): string {
  return mode === "approval" ? "Send registration" : "Register";
}

/** "Before you send": the terms, the extra consents, the challenge, the button and the privacy link. */
export function renderAgreement(model: RegistrationFormModel): string {
  const checks = [renderTermsRow(model), ...model.consents.map((consent, index) => renderConsentRow(consent, index))].join("");
  // The company sign-in has no bot check (the form stands behind a sign-in of the provider), and neither has a form whose bot
  // protection the superadmin set to "not used".
  const challenge = model.needsChallenge ? renderChallenge(model) : "";
  const button = `<button class="at-btn at-btn--primary at-btn--block at-btn--lg" type="submit" id="reg-submit" aria-describedby="reg-send-hint" disabled>${icon("send", "ic reg-btn-icon")}<span id="reg-submit-label">${esc(submitLabel(model.mode))}</span></button>`;
  // The button is off until the event terms are ticked (the script of the page turns it on), and this line says why. It is there from the
  // start, as the terms start unticked, and the script hides it once they are.
  const hint = `<p class="reg-fine reg-send-hint" id="reg-send-hint">Tick the event terms to send your registration.</p>`;
  const fine = `<p class="reg-fine">How we use your details is in the ${legalLink(model.privacyPath, "privacy notice")}.</p>`;
  return `<div class="reg-section"><p class="reg-section__label">Before you send</p><div class="reg-checks">${checks}</div>${challenge}${button}<div class="reg-send-note">${hint}${fine}</div></div>`;
}
