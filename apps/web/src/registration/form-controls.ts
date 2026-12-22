/**
 * The product's own boxes of the registration form (D-E9), as far as the server writes them.
 *
 * Every form has them: there is no switch. Every box is still the browser's own control in the HTML, with the same ids, names and
 * messages, and a second script (./form-controls-script.ts) turns the ones it knows into the product's own boxes. If that script
 * does not run, the browser's boxes are what the guest has, and they work.
 *
 * What the server adds, only when the form has a question that needs it:
 * - `data-styled="<kind>"` on the field of a question that the second script is to take over (./form-fields.ts). The kind is
 *   `phone`, `date` or `datetime`;
 * - a `<template>` with the markup of each box's parts (the phone's country button and its list, the calendar button and its
 *   month, the clock button and its lists of hours and minutes), so that the script clones markup that was written, tested and
 *   escaped here, and builds none of its own. A form gets the templates of the boxes it has and no other, and the script gets the
 *   code of the same boxes (./form-controls-script.ts), so a page without a date or a time is not heavier for them;
 * - the countries as a hidden list of data rows, `<li data-iso="PL" data-dial="+48">Poland</li>`: the same list the staff app
 *   shows (`@admitto/shared/phone-countries`), one row for each, with the name as the text of the row. The script reads them with
 *   `getAttribute` and `textContent` and sets what it draws as text, so they are data in the page and never code. They are the
 *   same for every event and every request, and nothing of the database is among them.
 *
 * A date and a date and time have no rule an organiser can set that a calendar could not keep (the rules of a question are
 * lengths, digits, an example, an icon and a condition, and only the first three touch the answer, which they do for text and
 * phone only), so every question of those two types is taken over. A phone question with a rule that shapes the number stays the
 * browser's box. A form with no question that the script would take over has none of this: no script, no style rules, no template.
 */
import { PHONE_COUNTRIES } from "@admitto/shared/phone-countries";
import { esc } from "../ticket-page.js";
import { icon } from "./form-icons.js";
import type { FormQuestion, RegistrationFormModel } from "./form-model.js";

/** What a form needs beyond the phone box. `date`: some question is a date or a date and time. `time`: some question is a
 * date and time. */
export interface StyledNeeds {
  date: boolean;
  time: boolean;
}

/** The kind of own box a question gets, or undefined when the browser's box stays. */
export type StyledKind = "phone" | "date" | "datetime";

/**
 * Whether the styled phone box (a list of countries beside the number) fits a phone question. It does not when the organiser's
 * rules shape the answer as a bare number: `digits_only` refuses the `+` that a country code puts in front, and a length counts
 * the characters of the stored answer, the code included. The server keeps the answer as `+` and the digits, so a country picked
 * for such a question would make an answer the server refuses. That question keeps the browser's box, which is what its rules are
 * written for (a desk extension, say).
 */
export function wantsCountryPicker(question: FormQuestion): boolean {
  if (question.type !== "phone") return false;
  const rules = question.rules;
  return !rules || (rules.digits_only !== true && rules.min_length === undefined && rules.max_length === undefined);
}

/**
 * The country button and its list, for a script to clone. The button is the product's searchable-select button and the list its
 * panel (a search box and the rows), laid out by ./form-style.ts. The ids and the rows are the script's: it gives each box its own
 * ids from the id of the field, and builds the rows from the data list below. The list has `tabindex="-1"`: a list that scrolls
 * is a stop of the Tab key in Chrome, and this one is driven from the search box (`aria-activedescendant`), so Tab goes from the
 * search box on to the next field.
 */
const PHONE_KIT = `<template id="reg-phone-kit"><div class="reg-phone__code" data-phone-code><button type="button" class="searchable-select__trigger" aria-haspopup="listbox" aria-expanded="false" data-phone-trigger><span class="reg-phone__flag" aria-hidden="true" data-phone-flag></span><span class="reg-phone__dial" data-phone-dial></span>${icon("chevron-down", "ic searchable-select__chevron")}</button><div class="searchable-select__panel reg-phone__panel" data-phone-panel hidden><input type="text" class="searchable-select__search" role="combobox" aria-autocomplete="list" aria-expanded="true" aria-label="Search country or dial code" placeholder="Search country or code" autocomplete="off" autocapitalize="none" spellcheck="false" data-phone-search><ul class="searchable-select__list" role="listbox" aria-label="Countries" tabindex="-1" data-phone-list><li class="searchable-select__empty" role="presentation" data-phone-empty hidden>No countries match.</li></ul></div></div></template>`;

/** One row for each country, in the order of `PHONE_COUNTRIES` (by name). Built once, as the countries never change. */
const COUNTRY_DATA = `<ul id="reg-phone-countries" hidden>${PHONE_COUNTRIES.map(
  (country) => `<li data-iso="${esc(country.iso2)}" data-dial="${esc(country.dialCode)}">${esc(country.name)}</li>`,
).join("")}</ul>`;

/** The kind of own box a question gets, or undefined when the question keeps the browser's box:
 * a phone question the rules of which leave room for a country code, and every date and every date and time. */
export function styledKindOf(question: FormQuestion): StyledKind | undefined {
  if (question.type === "date" || question.type === "datetime") return question.type;
  return wantsCountryPicker(question) ? "phone" : undefined;
}

/** Every question the form asks: the guest's own and the companion's. */
function allQuestions(model: RegistrationFormModel): readonly FormQuestion[] {
  return [...model.questions, ...(model.companion?.questions ?? [])];
}

/** What the page of this form needs, or null for a form with no question the script would take over. */
export function styledNeedsOf(model: RegistrationFormModel): StyledNeeds | null {
  const kinds = new Set(allQuestions(model).map(styledKindOf));
  const date = kinds.has("date") || kinds.has("datetime");
  return date || kinds.has("phone") ? { date, time: kinds.has("datetime") } : null;
}

/**
 * The calendar button and its month, for a script to clone. The button is the icon at the left inside the date box (the shared bordered box with an icon button, `at-inputgroup`; the script moves it there), the month is a floating
 * panel (fixed, placed by the script under the box or above it; the card of the page clips what sticks out of it, a fixed layer is not clipped).
 * The panel is a dialog that holds a month and a grid of days (ARIA's date picker dialog): the names of the days, the title of
 * the month and the days are the script's, from `Intl`, as text; the words here are the form's own. The arrows are inline
 * paths, as the sprite of the page is shared by every page and is not changed for a box that few pages have. The look is the staff app's
 * calendar: the classes are the ones of `DatePicker.tsx`, and their rules are copied from `date-picker-calendar.css` by the generator
 * (`apps/web/src/scripts/guest-page-css.ts`), so the two cannot drift. The script adds the rows and the days to the grid.
 */
const DATE_KIT = `<template id="reg-date-kit"><div class="reg-dt__pop" data-date-pop><button type="button" class="at-inputgroup__icon at-inputgroup__icon--action" aria-haspopup="dialog" aria-expanded="false" data-date-trigger>${icon("calendar")}</button><div class="reg-dt__panel date-picker__panel" role="dialog" aria-label="Choose date" data-date-panel hidden><div class="date-picker__header"><button type="button" class="date-picker__nav" aria-label="Previous month" data-date-prev><svg class="ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M15 6l-6 6l6 6"/></svg></button><div class="date-picker__month" aria-live="polite" aria-atomic="true" data-date-month></div><button type="button" class="date-picker__nav" aria-label="Next month" data-date-next><svg class="ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 6l6 6l-6 6"/></svg></button></div><div class="date-picker__weekdays" aria-hidden="true" data-date-weekdays></div><div class="date-picker__grid" role="grid" data-date-grid></div><div class="date-picker__footer"><button type="button" class="date-picker__footer-btn" data-date-clear>Clear</button><button type="button" class="date-picker__footer-btn date-picker__footer-btn--primary" data-date-today>Today</button></div></div></div></template>`;

/**
 * The time box of a date and time, for a script to clone: the box (the clock button at its left inside, and the text box) and the lists of hours, minutes and (for
 * a 12-hour clock) AM and PM. The lists are filled by the script, from numbers, as text. Each list is a listbox, driven by the keys
 * from its options; the column of AM and PM is hidden until the clock is a 12-hour one.
 */
const TIME_KIT = `<template id="reg-time-kit"><div class="at-inputgroup" data-time-root><div class="reg-dt__pop" data-time-pop><button type="button" class="at-inputgroup__icon at-inputgroup__icon--action" aria-haspopup="dialog" aria-expanded="false" data-time-trigger>${icon("clock")}</button><div class="reg-time-panel time-input__picker" role="dialog" aria-label="Choose time" data-time-panel hidden><div class="time-input__picker-column"><span class="time-input__picker-label" aria-hidden="true">Hour</span><div class="time-input__picker-scroll" role="listbox" aria-label="Hour" tabindex="-1" data-time-hours></div></div><div class="time-input__picker-column"><span class="time-input__picker-label" aria-hidden="true">Minute</span><div class="time-input__picker-scroll" role="listbox" aria-label="Minute" tabindex="-1" data-time-minutes></div></div><div class="time-input__picker-column time-input__picker-column--meridiem" data-time-meridiem-col hidden><span class="time-input__picker-label" aria-hidden="true">AM/PM</span><div class="time-input__picker-scroll" role="listbox" aria-label="AM or PM" tabindex="-1" data-time-meridiem></div></div></div></div><input class="at-input" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" data-time-input></div></template>`;

/** What the second script needs in the page, or nothing for a form with no question that the script would take over. The phone's markup and data come first, as they did before the date and the time were added. */
export function renderStyledControls(model: RegistrationFormModel): string {
  const needs = styledNeedsOf(model);
  if (!needs) return "";
  const phone = allQuestions(model).some(wantsCountryPicker) ? `${PHONE_KIT}${COUNTRY_DATA}` : "";
  return `${phone}${needs.date ? DATE_KIT : ""}${needs.time ? TIME_KIT : ""}`;
}
