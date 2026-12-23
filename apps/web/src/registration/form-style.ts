/**
 * The stylesheet of the guest pages (the registration form and its closed state).
 *
 * It is three layers, in this order, so each can override the one before it:
 *
 * 1. the product's own tokens, element rules and component rules ({@link GUEST_PAGE_PRODUCT_CSS},
 *    derived from `packages/ui/src/styles` and kept in step by a test);
 * 2. the ticket page's shell and the instance branding (`buildTicketPageStyles`): the card frame
 *    (`.ticket*`), the accent colour and the font the organisation chose for the form (else for the ticket page, else the admin's);
 * 3. what the form adds and the product does not have: the layout of the form, the rows of options,
 *    the message slot under a field, and the status screens ({@link REGISTRATION_PAGE_CSS}).
 *
 * Every colour in the third layer is a token, and so is the spacing between the rows of the form: `--space-4` between
 * fields, the gap of the admin forms (`apps/admin/src/attendees/attendee-fields-grid.css`), so a change of tokens or
 * branding reaches it.
 */
import type { BrandingTheme } from "@admitto/auth";
import { resolveThemeVars } from "@admitto/ui";
import { buildTicketPageStyles } from "../ticket-inline-styles.js";
import type { StyledNeeds } from "./form-controls.js";
import { GUEST_PAGE_PRODUCT_CSS } from "./guest-page-css.generated.js";
import { registrationBrandingTheme } from "./registration-theme.js";

/** What the form adds. The state classes are set by the page script: `has-error` on a field whose
 * message slot shows an error. A slot with a note keeps its height either way; one without takes no
 * room until it has an error. */
export const REGISTRATION_PAGE_CSS = `
:root { color-scheme: light; }
[hidden] { display: none !important; }
.ic { width: 1em; height: 1em; flex: none; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.reg-sprite { position: absolute; width: 0; height: 0; overflow: hidden; }
.reg-sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
.ticket--registration { width: min(560px, 100%); }
.reg-hero { padding: 20px 24px 4px; text-align: center; }
.reg-hero__title { margin: 0; font-size: var(--fs-h2); letter-spacing: var(--ls-normal); line-height: 1.3; overflow-wrap: anywhere; }
.reg-meta { margin: 8px 0 0; display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 18px; font-size: var(--fs-sm); color: var(--text-secondary); }
.reg-meta span { display: inline-flex; align-items: center; gap: 6px; overflow-wrap: anywhere; }
.reg-meta .ic { color: var(--text-muted); font-size: 15px; }
.reg-lede { margin: 8px 0 0; font-size: var(--fs-body); color: var(--text-secondary); }
.reg-notices { display: grid; gap: 8px; padding: 14px 24px 0; }
.reg-notices .at-notice { animation: none; }
.reg-form { padding: 16px 24px 22px; display: grid; gap: var(--space-4); }
.reg-legend { margin: 0; font-size: var(--fs-xs); color: var(--text-muted); }
.reg-req { color: var(--status-error-fg); margin-left: 2px; }
.reg-legend .reg-req { margin: 0; }
.reg-row { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-4); align-items: start; }
.reg-form .at-field { min-width: 0; align-content: start; }
/* The product's textarea is a code box (monospace). A long answer is prose, so it is set like the other fields. A phone keeps the product's 16 px, which stops the zoom on focus. */
.reg-form .at-textarea { font-family: var(--font-sans); font-size: var(--fs-body); }
@media (pointer: coarse) {
  .reg-form .at-textarea { font-size: 16px; }
}
/* Mobile Safari lays a date input out by its own rules unless it is told to drop them: it does not take the product's border-box sizing, so the box is wider than its field and its right and bottom edges are cut off. It also centres the date it shows. */
.reg-form .at-input[type="date"], .reg-form .at-input[type="datetime-local"] { -webkit-appearance: none; appearance: none; }
.reg-form .at-input::-webkit-date-and-time-value { text-align: left; }
/* A browser extension (a password manager, for one) adds its own control next to the input, and in the box with an icon that is one more item of the flex row: it takes a share of the row and squeezes the input. The box wraps instead, so the input keeps the whole row and anything added beside it lands on a row of its own below. The icon is placed by the height of the input, not by half of the box, so it stays on the input when the box grows. A touch screen keeps the product's one-row box, which is a fixed height that clips whatever does not fit; a box with an icon button (a date) is not touched. */
.reg-form .at-inputgroup:not(:has(.at-inputgroup__icon--action)) { flex-wrap: wrap; }
.reg-form .at-inputgroup:not(:has(.at-inputgroup__icon--action)) > .at-inputgroup__icon { top: calc(var(--control-h) / 2); }
@media (pointer: coarse) {
  .reg-form .at-inputgroup:not(:has(.at-inputgroup__icon--action)) { flex-wrap: nowrap; }
}
/* The note and the error sit in one grid cell, so the slot is as tall as the taller of the two and an error that takes the place of a note moves nothing below it, whether the note is one line or several. */
.reg-slot { display: grid; min-height: 1rem; line-height: 1rem; }
.reg-slot > * { grid-area: 1 / 1; }
.reg-slot__hint { white-space: pre-line; overflow-wrap: anywhere; }
.reg-slot__err { display: flex; visibility: hidden; align-items: flex-start; gap: 4px; line-height: 1.25; }
.reg-slot__err .ic { margin-top: 2px; font-size: 13px; }
.has-error .reg-slot__hint { visibility: hidden; }
.has-error .reg-slot__err { visibility: visible; }
/* A slot with no note (a name, the company, the terms, the security check) takes no room until it has an error: the fields stand one gap apart, as in the admin forms, and the error opens under its field. */
.reg-slot--collapsed { display: none; }
.has-error .reg-slot--collapsed { display: grid; }
.has-error .at-check__box { border-color: var(--status-error); }
.reg-section { display: grid; gap: var(--space-4); padding-top: var(--space-4); border-top: 1px solid var(--border); }
.reg-section__label { margin: 0; font-size: var(--fs-xs); font-weight: var(--fw-semibold); letter-spacing: 0.08em; text-transform: uppercase; color: var(--text-muted); }
.reg-opts { display: grid; gap: var(--space-2); }
.reg-opt { display: flex; width: 100%; align-items: center; padding: var(--space-2) var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--surface-card); }
.reg-opt:hover { background: var(--surface-hover); }
.reg-opt:has(input:checked) { border-color: color-mix(in srgb, var(--primary) 50%, var(--border)); background: color-mix(in srgb, var(--primary) 5%, var(--surface-card)); }
.reg-opt .ic { font-size: 18px; color: var(--text-muted); }
.reg-opt:has(input:checked) .ic { color: var(--primary); }
.reg-opt__text { color: var(--text-primary); line-height: 1.35; overflow-wrap: anywhere; }
.reg-opt__text small { display: block; margin-top: 1px; white-space: pre-line; }
/* In a run where some row has an icon, a row with none keeps its text in line with the others: the icon's width and the gap. */
.reg-opts--icons > .reg-opt--bare .reg-opt__text { margin-left: calc(18px + var(--space-2)); }
/* The questions that wait for another answer, under its row or its field. The small negative margin joins the panel to the row above it. */
.reg-reveal { margin: -2px 0 2px; padding: var(--space-3); background: var(--surface-sunken); border: 1px solid var(--border); border-radius: var(--radius-md); display: grid; gap: var(--space-3); }
/* A text box with suggestions: the product's searchable-select panel under it, over what follows. A long suggestion wraps instead of being cut. Any text is welcome. */
.combo { position: relative; }
.combo__panel { position: absolute; left: 0; right: 0; top: calc(100% + 4px); margin: 0; }
.combo .searchable-select__option[aria-selected="true"] { background: var(--surface-hover, var(--surface-sunken)); }
.combo .searchable-select__option .ic { font-size: 16px; color: var(--text-muted); }
.combo .searchable-select__name { white-space: normal; overflow-wrap: anywhere; }
.combo .searchable-select__name strong { font-weight: var(--fw-semibold); color: var(--primary); }
.combo__custom { border-top: 1px solid var(--border); border-radius: 0 0 var(--radius) var(--radius); margin-top: 2px; }
.combo .searchable-select__empty { padding: var(--space-1) var(--space-2) 0; }
/* A choice is the product's searchable select: a button and a panel of rows. The panel is a floating layer, fixed (the card of the page clips what sticks out of it) and placed by the script as the staff app places its lists: under the button, or above it when there is no room below, and as wide as the button. The real select is hidden (reg-sr) and holds the answer. A phone keeps the 16 px of the search box, which stops the zoom on focus. */
.picker { position: relative; }
.picker__panel { position: fixed; left: 0; top: 0; z-index: var(--z-dropdown); margin: 0; max-width: calc(100vw - 16px); }
@media (pointer: coarse) {
  .picker .searchable-select__search { font-size: 16px; }
}
.reg-checks { display: grid; gap: var(--space-2); }
/* The row of the terms sits in a box of its own (it has an error slot). A grid makes its tick a block like the other ticks, so the box is no taller than the tick and the rows stand one gap apart. */
.reg-checks > [data-field] { display: grid; }
.reg-checks .at-check { align-items: flex-start; font-size: var(--fs-sm); color: var(--text-primary); line-height: 1.45; }
.reg-checks .at-check__box { margin-top: 2px; }
.reg-checks small { display: block; margin-top: 1px; }
.reg-checks .reg-slot { margin-top: 2px; padding-left: calc(1rem + var(--space-2)); }
.reg-captcha { min-height: 65px; max-width: 100%; overflow-x: auto; }
.reg-fine { margin: 0; font-size: var(--fs-xs); color: var(--text-muted); text-align: center; line-height: 1.5; }
.reg-fine a, .reg-link { font-weight: var(--fw-semibold); }
/* The line under Send: why the button is off, and the note on the details. Together, so the button keeps its distance. */
.reg-send-note { display: grid; gap: 4px; margin-top: calc(var(--space-2) - var(--space-4)); }
.reg-send-hint { color: var(--text-secondary); }
.reg-btn-icon { font-size: 18px; }
.reg-linkbtn { appearance: none; background: none; border: 0; padding: 0; font: inherit; font-weight: var(--fw-semibold); color: var(--text-link); cursor: pointer; }
.reg-linkbtn:hover { text-decoration: underline; }
.reg-center { padding: 28px 24px 24px; display: grid; gap: 14px; justify-items: center; text-align: center; }
.reg-badge { width: 52px; height: 52px; border-radius: 50%; display: grid; place-items: center; font-size: 26px; color: var(--primary); background: var(--primary-tint); }
.reg-badge--muted { color: var(--text-secondary); background: var(--surface-sunken); border: 1px solid var(--border); }
.reg-badge--ok { color: var(--status-ok-fg); background: var(--status-ok-tint); }
.reg-badge--warn { color: var(--status-warn-fg); background: var(--status-warn-tint); }
.reg-center h1 { margin: 0; font-size: var(--fs-h2); letter-spacing: var(--ls-normal); line-height: 1.3; overflow-wrap: anywhere; }
.reg-center h1:focus-visible { box-shadow: none; }
.reg-center p { margin: 0; max-width: 40ch; color: var(--text-secondary); overflow-wrap: anywhere; }
.reg-center p b { color: var(--text-primary); font-weight: var(--fw-semibold); overflow-wrap: anywhere; }
.reg-center form { display: grid; width: 100%; justify-items: center; }
.reg-center .at-btn { width: 100%; max-width: 320px; }
/* The field of the password screen: as wide as the button under it, and set from the left whatever the screen centres. Its sentence for a wrong password takes two lines at that width, so the slot under it keeps two, and the button does not move when the sentence comes. */
.reg-center .at-field { width: 100%; max-width: 320px; text-align: left; }
.reg-center .reg-slot { min-height: 2rem; }
.reg-facts { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px 16px; padding: 10px 14px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--surface-sunken); font-size: var(--fs-sm); color: var(--text-secondary); }
.reg-facts span { display: inline-flex; align-items: center; gap: 6px; }
.reg-facts .ic { color: var(--text-muted); font-size: 15px; }
.reg-foot-line { margin: 0 0 3px; font-size: var(--fs-sm); color: var(--text-muted); overflow-wrap: anywhere; }
.reg-foot-line b { color: var(--text-secondary); font-weight: var(--fw-semibold); }
/* The contact is a link: the colour of a link, and the name in it keeps that colour. */
.reg-foot-line a { color: var(--text-link); text-decoration: none; }
.reg-foot-line a:hover, .reg-foot-line a:focus-visible { text-decoration: underline; }
.reg-foot-line a b { color: inherit; }
/* The icon is part of the line of text, as on the ticket page's venue line, so it stays beside the first words however the text wraps. */
.reg-foot-line .ic { display: inline-block; margin-right: 6px; font-size: 14px; vertical-align: -0.15em; }
/* A screen comes in with a short fade and a small rise, the badge with a small pop, and the form goes out with a fade. A guest who asked for less motion sees none of it.
   The screen's entrance keeps nothing once it has run (no forwards fill): a kept transform, even a resting one, makes the form the frame of the lists that float over it
   (position: fixed), and they would be placed from its corner and not from the screen's. */
@keyframes reg-enter { from { opacity: 0; transform: translateY(8px); } }
@keyframes reg-pop { from { opacity: 0; transform: scale(0.85); } }
@media (prefers-reduced-motion: no-preference) {
  .reg-center, .reg-enter { animation: reg-enter 0.3s var(--ease-out) backwards; }
  .reg-center .reg-badge { animation: reg-pop 0.4s var(--ease-out) 0.08s both; }
  .reg-leave { opacity: 0; pointer-events: none; transition: opacity 0.14s ease-in; }
}
@media (max-width: 480px) {
  .reg-row { grid-template-columns: 1fr; }
  .reg-hero, .reg-form, .reg-center, .reg-notices { padding-left: 18px; padding-right: 18px; }
}
`;

/**
 * What the own boxes add (D-E9), only to the page of a form that has a question one of them takes over: the page of a form
 * with none does not carry a byte of it. The phone box is the country button beside the number, laid out as the staff app lays out its phone fields
 * (the phone row of `apps/admin/src/components/phone-number-input.css`: the button keeps 8.5rem and the number takes the rest).
 * The button is the product's searchable-select trigger and the list under it its panel, so they come from the product's own rules
 * (above); these rules place them. Every colour is a token.
 */
export const REGISTRATION_STYLED_CONTROLS_CSS = `
.reg-phone { display: flex; gap: var(--space-2); align-items: flex-start; }
.reg-phone > .at-control, .reg-phone > .at-inputgroup { flex: 1; min-width: 0; }
.reg-phone__code { position: relative; flex: 0 0 8.5rem; min-width: 0; }
.reg-phone__flag { font-family: "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif; }
.reg-phone__dial { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.reg-phone__dial--empty { color: var(--text-muted); }
/* The list is a floating layer over what follows, as in the staff app: fixed (so the card of the page, which clips what sticks out of it,
   does not clip it), at the stacking token of the staff app's lists, and placed by the script (under the button, or above it when there is
   no room, and inside the screen). It is wider than the button (a country's name needs the room) and never wider than the screen. */
.reg-phone__panel { position: fixed; left: 0; top: 0; z-index: var(--z-dropdown); width: 17.5rem; max-width: calc(100vw - 16px); margin: 0; }
.reg-phone__option[aria-selected="true"] { background: var(--surface-hover, var(--surface-sunken)); }
.reg-phone__option[aria-current="true"] .searchable-select__name { font-weight: var(--fw-semibold); }
.reg-phone__option-code { flex-shrink: 0; font-size: var(--fs-xs); color: var(--text-muted); font-variant-numeric: tabular-nums; }
@media (pointer: coarse) {
  .reg-phone .searchable-select__search { font-size: 16px; }
}
`;

/**
 * What the date box and the time box add (D-E9), only to the page of a form that asks a date or a date and time: the page of any
 * other form does not carry a byte of it. A date is a text box with a square calendar button beside it, a date and time is two such
 * boxes side by side (one under the other on a phone), and the month or the lists of times open as a floating layer over the form, as the
 * staff app's pickers do: fixed (the card of the page clips what sticks out of it, a fixed layer is not clipped), at the stacking token of
 * the staff app's lists, placed by the script under the box, or above it when there is no room, and inside the screen. Nothing below the
 * box moves. The wrapper of a panel does not take part in the layout (`display: contents`), so the icon button is a part of the box.
 * Every colour is a token.
 *
 * The cells of the month and the options of a list are 44 px high; the month is as wide as the row on a phone, which makes its cells
 * 44 px wide on a screen of 390 px, and a compact month and list on a wide screen with a pointer.
 */
export const REGISTRATION_DATE_CONTROLS_CSS = `
.reg-dt { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2); align-items: start; }
.reg-dt__pop { display: contents; }
/* The boxes are the product's bordered box with an icon button at its left inside (at-inputgroup with at-inputgroup__icon--action,
   whose rules are the shared ones), as the staff app's date and time boxes are. These add only the colour of the icon, and the red
   border of a box that holds an answer the page refused: the shared rule paints the border of the input, which this box does not have. */
.reg-dt .at-inputgroup__icon--action { color: var(--text-muted); font-size: 1.05rem; padding: 0; }
.reg-dt .at-inputgroup__icon--action:disabled { cursor: not-allowed; opacity: 0.6; }
.reg-dt .at-inputgroup:has(.at-input--invalid) { border-color: var(--status-error); }
.reg-dt__panel { position: fixed; left: 0; top: 0; z-index: var(--z-dropdown); margin: 0; box-sizing: border-box; width: 19rem; max-width: calc(100vw - 16px); border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--surface-card); box-shadow: var(--shadow-md); }
@keyframes reg-dt-in { from { opacity: 0; } to { opacity: 1; } }
.reg-dt__panel { animation: reg-dt-in 0.15s ease-out; }
.reg-date { padding: var(--space-2) var(--space-1); }
.reg-date__head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); padding: 0 var(--space-1) var(--space-2); }
.reg-date__month { flex: 1; min-width: 0; text-align: center; font-weight: var(--fw-semibold); color: var(--text-primary); }
.reg-date__nav { flex: none; display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box; width: 2.25rem; height: 2.25rem; padding: 0; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface-card); color: var(--text-secondary); font-size: 1.1rem; cursor: pointer; transition: border-color 0.12s, color 0.12s; }
.reg-date__nav:hover { border-color: var(--at-gray-400); color: var(--text-primary); }
.reg-date__nav:focus-visible { outline: none; border-color: var(--border-focus); box-shadow: var(--ring); }
.reg-date__grid { width: 100%; border-collapse: collapse; table-layout: fixed; }
.reg-date__wd { padding: var(--space-1) 0; text-align: center; font-size: var(--fs-xs); font-weight: var(--fw-semibold); color: var(--text-muted); }
.reg-date__day { height: 2.25rem; padding: 0; text-align: center; vertical-align: middle; font-size: var(--fs-body); font-variant-numeric: tabular-nums; color: var(--text-primary); border-radius: var(--radius); cursor: pointer; transition: background-color 0.12s; }
.reg-date__day--blank { cursor: default; }
.reg-date__day[aria-selected="false"]:hover { background: var(--surface-hover); }
.reg-date__day[aria-current="date"] { box-shadow: inset 0 0 0 1px var(--primary); }
.reg-date__day[aria-selected="true"] { background: var(--primary); color: var(--text-on-primary); font-weight: var(--fw-semibold); }
.reg-date__day:focus-visible { outline: 2px solid var(--border-focus); outline-offset: -2px; }
.reg-date__foot { display: flex; justify-content: space-between; gap: var(--space-2); margin-top: var(--space-2); padding: var(--space-1) var(--space-1) 0; border-top: 1px solid var(--border); }
.reg-date__action { min-height: 2.25rem; padding: 0 var(--space-3); border: 0; border-radius: var(--radius); background: transparent; font: inherit; font-size: var(--fs-sm); font-weight: var(--fw-semibold); color: var(--text-link); cursor: pointer; }
.reg-date__action:last-child { margin-left: auto; }
.reg-date__action:hover { text-decoration: underline; }
.reg-date__action:focus-visible { outline: 2px solid var(--border-focus); outline-offset: -2px; }
.reg-dt--pair { grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); }
/* The list of times is the staff app's own popup (time-input-picker.css, copied by the generator): the look is its, and only the place is the form's. A fixed
   layer at the corner of the screen that the script moves (a transform), as the calendar is, and the same short fade. */
.reg-time-panel { left: 0; top: 0; z-index: var(--z-dropdown); animation: reg-dt-in 0.15s ease-out; }
@media (prefers-reduced-motion: reduce) {
  .reg-date__nav, .reg-date__day { transition: none; }
  .reg-dt__panel, .reg-time-panel { animation: none; }
}
`;

/** WCAG 2.x relative luminance of `#rrggbb`. */
function relativeLuminance(hex: string): number {
  const value = Number.parseInt(hex.slice(1), 16);
  const channel = (shift: number): number => {
    const srgb = ((value >> shift) & 255) / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
}

/** WCAG contrast ratio of two `#rrggbb` colours, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const first = relativeLuminance(a);
  const second = relativeLuminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

/** `hex` (`#rrggbb`) moved towards white by `amount`, 0 to 1. */
function towardWhite(hex: string, amount: number): string {
  const value = Number.parseInt(hex.slice(1), 16);
  const channel = (shift: number): string => {
    const own = (value >> shift) & 255;
    return Math.round(own + (255 - own) * amount)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${channel(16)}${channel(8)}${channel(0)}`;
}

const WHITE = "#ffffff";
/** Dark ink for a light brand colour: the product's own `--at-ink`. */
const DARK_INK = "#1d273b";
/** For the mid-tone accents, a mid blue or a grey, where neither white nor the dark ink reaches AA. */
/**
 * What the pages of the company sign-in add (D-C4): the address the provider gave, which the form shows locked, and the sign-in
 * screen. Only those pages carry these rules; every other page is the page it was, byte for byte.
 */
export const REGISTRATION_SSO_CSS = `
/* The address a company sign-in gave: shown, not editable. It reads as a value that is there, not as a box waiting for text. */
.reg-form .at-input[readonly] { background: var(--surface-sunken); color: var(--text-secondary); cursor: default; }
/* The sign-in screen: its title is a level under the event's, and the sentence of a refused sign-in is as wide as the button and does not fade in (the notices of the form do not either). */
.reg-center h2 { margin: 0; font-size: var(--fs-h3); line-height: 1.3; overflow-wrap: anywhere; }
.reg-center .at-notice { width: 100%; max-width: 360px; text-align: left; animation: none; }
`;

/**
 * What the screens of a confirmed address add (the steps under the text, D-C5): four steps, the ones done in green with a tick, the one
 * the registration is at in the accent colour, the rest grey, in a row on a wide card and in a column on a narrow one. Only those pages
 * carry these rules; every other page is the page it was, byte for byte.
 */
export const REGISTRATION_STEPS_CSS = `
.reg-steps { list-style: none; margin: 6px 0 0; padding: 0; display: flex; align-items: flex-start; width: 100%; max-width: 470px; }
.reg-steps li { flex: 1 1 0; min-width: 0; display: grid; justify-items: center; gap: 7px; position: relative; font-size: var(--fs-xs); color: var(--text-muted); text-align: center; line-height: 1.3; padding: 0 4px; }
.reg-steps li::before { content: ""; position: absolute; top: 11px; right: 50%; width: 100%; height: 2px; background: var(--border); }
.reg-steps li:first-child::before { display: none; }
.reg-steps li.is-done::before, .reg-steps li.is-now::before { background: var(--status-ok-fg); }
.reg-steps__dot { position: relative; z-index: 1; width: 24px; height: 24px; box-sizing: border-box; border-radius: 50%; display: grid; place-items: center; background: var(--surface-card); border: 2px solid var(--border); }
.reg-steps .ic { font-size: 14px; }
.reg-steps .is-done .reg-steps__dot { background: var(--status-ok-fg); border-color: var(--status-ok-fg); color: var(--surface-card); }
.reg-steps .is-now .reg-steps__dot { border-color: var(--primary); }
.reg-steps .is-now .reg-steps__dot::after { content: ""; width: 8px; height: 8px; border-radius: 50%; background: var(--primary); }
.reg-steps .is-done, .reg-steps .is-now { color: var(--text-primary); }
.reg-steps .is-now { font-weight: var(--fw-semibold); }
@media (max-width: 480px) {
  .reg-steps { flex-direction: column; gap: 14px; max-width: 250px; margin: 6px auto 0; }
  .reg-steps li { grid-template-columns: 24px 1fr; justify-items: start; text-align: left; gap: 12px; align-items: center; padding: 0; }
  .reg-steps li::before { top: -14px; right: auto; left: 11px; width: 2px; height: 14px; }
}
`;

const BLACK = "#000000";
/** WCAG AA for the 14 px and 18 px text of a button. */
const MIN_TEXT_CONTRAST = 4.5;

/**
 * The accent colour of the organisation can be any colour it likes, a light one too. The product
 * writes white on it (`--text-on-primary`), so a pale accent would leave the send button unreadable on
 * the one page every guest sees. When white would not reach AA on the accent, the text on it is the
 * product's dark ink instead, and black when the dark ink does not reach AA either. White reaches AA
 * up to a relative luminance of 0.183 and black from 0.175, so one of the three always does. Empty
 * when white is fine, which is the default blue.
 *
 * The product darkens a button under the pointer and under a press (`--primary-hover`, `--primary-active`, by 12 and
 * 22 percent). That helps white text and hurts dark text, so with dark text the two states get lighter by the same
 * amounts, and the text keeps its contrast in every state.
 */
export function inkOnPrimaryRule(theme?: BrandingTheme | null): string {
  const primary = resolveThemeVars({ ...theme, primary: theme?.ticket_primary ?? theme?.primary })["--primary"];
  if (contrastRatio(primary, WHITE) >= MIN_TEXT_CONTRAST) return "";
  const ink = contrastRatio(primary, DARK_INK) >= MIN_TEXT_CONTRAST ? DARK_INK : BLACK;
  return `:root { --text-on-primary: ${ink}; --primary-hover: ${towardWhite(primary, 0.12)}; --primary-active: ${towardWhite(primary, 0.22)}; }`;
}

/** The whole stylesheet of a guest page, for the instance branding `theme`. `styled`: what the form needs of the own
 * boxes (see `styledNeedsOf` of ./form-controls.ts); only a page with such a question has their rules, and the rules of the date and
 * the time only when the form asks a date or a time. `companySignIn`: the page is one of an event whose way in is the company
 * sign-in, which has the rules of REGISTRATION_SSO_CSS and no other page has. `withSteps`: the page is a screen of a confirmed
 * address, which has the rules of REGISTRATION_STEPS_CSS and no other page has. */
export function buildRegistrationPageStyles(
  brandingTheme?: BrandingTheme | null,
  styled: StyledNeeds | null = null,
  companySignIn = false,
  withSteps = false,
): string {
  // The colour and the font of the form: its own pick, else the ticket page's, else the admin's.
  const theme = registrationBrandingTheme(brandingTheme);
  return [
    GUEST_PAGE_PRODUCT_CSS,
    buildTicketPageStyles(theme),
    inkOnPrimaryRule(theme),
    REGISTRATION_PAGE_CSS,
    styled ? REGISTRATION_STYLED_CONTROLS_CSS : "",
    styled?.date ? REGISTRATION_DATE_CONTROLS_CSS : "",
    companySignIn ? REGISTRATION_SSO_CSS : "",
    withSteps ? REGISTRATION_STEPS_CSS : "",
  ]
    .filter((part) => part !== "")
    .join("\n");
}
