/**
 * The registration page as HTML: the form, the "Check your inbox" screen that replaces it after a
 * send, and the "Registration is closed" page of an event that is over. The pages of the link that
 * confirms an address (./confirm-page.ts) are built from the same shell: the document, the header and
 * the footer.
 *
 * Pure: it takes the model of ./form-model.ts and returns a string, so the same text is built for
 * the same event every time. The page is the ticket page's card (`.ticket*`, its brand header and
 * its footer) filled with the product's own form classes (`at-field`, `at-input`, `at-check`,
 * `at-btn`, `at-notice`, ...). It follows the mockup Filip approved (`_ops/v08-registration/mockups`).
 *
 * Every string the organiser wrote is escaped here or in ./form-fields.ts. There is no HTML of the
 * organiser's anywhere on this page. The script and the Turnstile widget are added only to the form:
 * the closed page has neither.
 *
 * An event whose way in is the company sign-in (D-C4) shows the gate card (the name of the event, one line and a sign-in button:
 * no form, no script, nothing else of the event) to a guest who has not signed in, and the form, with the address the provider
 * gave locked and with no bot check, to one who has. Whether the guest has is the route's to say (./form-routes.ts reads the
 * signed cookie); the page only draws what it is told.
 *
 * An event whose way in is the password (D-C3) shows its password screen first, as the mockup does, with the hero, the
 * notices, the form and the contact of the event written hidden behind it (`data-after-password`). The page script shows
 * them when a password has been typed ("Continue" checks nothing else) and the server judges that password with the form,
 * once: there is no route that only checks it. So the questions are in the page for anyone who knows its address, and
 * the password protects the registration and not the page.
 *
 * The two gates are one card (`renderGateCard`), so they read the same and a guest sees nothing else of the event on either.
 */
import type { BrandingTheme } from "@admitto/auth";
import { composeContactLine, sourceFieldOfSsoQuestion } from "@admitto/shared";
import { renderAdmittoFaviconLink } from "../favicon.js";
import { TURNSTILE_ORIGIN } from "../registration-page-security.js";
import { esc } from "../ticket-page.js";
import { renderStyledControls, styledNeedsOf, type StyledNeeds } from "./form-controls.js";
import { legalLink, renderAgreement, renderCompanion, renderPasswordField, renderPersonalFields, renderQuestions, type SignedInGuest } from "./form-fields.js";
import { icon, renderIconSprite, type GuestIcon } from "./form-icons.js";
import type { ClosedFormModel, FormContact, FormEvent, FormFooter, RegistrationFormModel } from "./form-model.js";
import { renderFormScript } from "./form-script.js";
import { renderSsoScript } from "./sso-page-script.js";
import { buildRegistrationPageStyles } from "./form-style.js";
import type { LockedDetail } from "./sso-details.js";
import type { SsoNotice } from "./sso-identity.js";

/** Where a guest stands on an event whose way in is the company sign-in: signed in (with the address the provider gave, and the fields the
 * account filled and locks, if the event fills any), or not (with the notice a refused sign-in came back with, if one did). */
export type SsoPageState = { signedInAs: string; locked?: readonly LockedDetail[] } | { signedInAs: null; notice: SsoNotice | null };

export interface RegistrationPageOptions {
  /** The nonce of this response, the one in its `Content-Security-Policy`. */
  nonce: string;
  theme?: BrandingTheme | null;
  /** For an event whose way in is the company sign-in (`model.needsSso`); left out for the others. */
  sso?: SsoPageState;
}

/** Cloudflare's widget script. Its origin is the one the policy allows when Turnstile is on. */
const TURNSTILE_SCRIPT_URL = `${TURNSTILE_ORIGIN}/turnstile/v0/api.js`;

/** Both pages tell iOS not to turn what looks like a phone number into a call link: an organiser's example of a phone
 * answer ("For example: +1 555 0100") would become one, and so would any other run of digits in a note. */
export function renderDocument(
  title: string,
  content: string,
  scripts: string,
  theme?: BrandingTheme | null,
  styled: StyledNeeds | null = null,
  companySignIn = false,
  withSteps = false,
): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="format-detection" content="telephone=no">
  <title>${esc(title)}</title>
  ${renderAdmittoFaviconLink()}
  <style>${buildRegistrationPageStyles(theme, styled, companySignIn, withSteps)}</style>
</head>
<body class="ticket-page">
  ${renderIconSprite()}
  <main class="ticket ticket--registration">
    ${content}
  </main>
  ${scripts}
</body>
</html>`;
}

/** The ticket page's header: the event's logo, else the Admitto mark. */
export function renderHeader(event: FormEvent): string {
  const brand = event.logoUrl
    ? `<img class="ticket__brand-logo" src="${esc(event.logoUrl)}" alt="${esc(event.title)}">`
    : `<img class="ticket__brand-mark" src="/assets/admitto-mark.svg" width="30" height="30" alt=""><span>Admitto</span>`;
  return `<header class="ticket__top"><div class="ticket__brand">${brand}</div><small>Registration</small></header>`;
}

/** The attributes of what waits behind the password screen: written hidden, and shown by the script. Nothing for an event
 * that has no password screen. */
function behindPassword(model: Pick<RegistrationFormModel, "needsPassword">): string {
  return model.needsPassword ? " data-after-password hidden" : "";
}

/** One thing the page tells a guest about the registration: an icon and a few words, like the date and the place above it. */
interface Fact {
  icon: GuestIcon;
  text: string;
}

/** What happens after the send (D-B1, D-C5). */
function modeFact(model: RegistrationFormModel): Fact {
  if (model.mode === "approval") return { icon: "hourglass", text: "Ticket by email once the organisers approve" };
  return { icon: "mail", text: model.verifyEmail ? "Ticket by email after you confirm your address" : "Ticket by email right after you register" };
}

/** One fact as the line of an icon and a few words, the way the date and the place above it are. */
function renderFact(fact: Fact): string {
  return `<span>${icon(fact.icon)}${esc(fact.text)}</span>`;
}

function renderHero(event: FormEvent, gate: string, facts: readonly Fact[]): string {
  const venue = event.venue ? `<span>${icon("pin")}${esc(event.venue)}</span>` : "";
  // The rows say what is true of the event, then what is true of the registration, each in the same way: an icon and a few words.
  return `<div class="reg-hero" data-hide-when-done${gate}><h1 class="reg-hero__title">${esc(event.title)}</h1><p class="reg-meta"><span>${icon("calendar")}${esc(event.when)}</span>${venue}</p><p class="reg-how">${facts.map(renderFact).join("")}</p><p class="reg-lede">Fill in your details to register for this event.</p></div>`;
}

/** The answer for a browser without scripts: the page needs its script to send the form, and to get past the password. */
function renderNoScript(): string {
  return `<noscript><div class="at-notice at-notice--error">${icon("alert", "ic at-notice__icon")}<div class="at-notice__body">This form needs JavaScript. Turn it on in your browser, then reload the page.</div></div></noscript>`;
}

/** The error notice the script fills in, and the answer for a browser without scripts. Nothing else is a notice: the rest is said in the hero. */
function renderNotices(model: RegistrationFormModel): string {
  const error = `<div class="at-notice at-notice--error" id="reg-error" role="alert" tabindex="-1" hidden>${icon("alert", "ic at-notice__icon")}<div class="at-notice__body" id="reg-error-text"></div></div>`;
  return `<div class="reg-notices" data-hide-when-done${behindPassword(model)}>${error}${renderNoScript()}</div>`;
}

/**
 * The card both gates draw: the lock, the name of the event as its heading, one line that says what to do, and `controls`, what
 * gets the guest in. Nothing else of the event is on the card (no date, place, intro or contact). `id` is the card's own;
 * `prompt` is plain text and is escaped here, `controls` are markup that the builders of each gate have already escaped.
 */
function renderGateCard(event: FormEvent, gate: { id: string; prompt: string; controls: readonly string[] }): string {
  return `<section class="reg-center" id="${gate.id}" aria-labelledby="${gate.id}-title">
      <div class="reg-badge">${icon("lock")}</div>
      <h1 id="${gate.id}-title">${esc(event.title)}</h1>
      <p>${esc(gate.prompt)}</p>
      ${gate.controls.filter((part) => part !== "").join("\n      ")}
    </section>`;
}

/**
 * The screen an event with a password shows first (D-C3): the gate card with the field, and a button that only looks at whether
 * something is typed. It is the mockup's "Event password" screen. The field and the error under it are the script's
 * (./form-script.ts); with no script the button stays off and the page says why.
 */
function renderPasswordScreen(model: RegistrationFormModel): string {
  return renderGateCard(model.event, {
    id: "reg-password",
    prompt: "This registration needs the event password. You will find it in your invitation.",
    controls: [
      renderPasswordField(),
      `<button class="at-btn at-btn--primary at-btn--lg" type="button" id="reg-password-continue" disabled>Continue</button>`,
      renderNoScript(),
    ],
  });
}

/** The screen that replaces the form after a send. The script fills in the address and shows it. */
function renderInbox(model: RegistrationFormModel): string {
  const next = model.verifyEmail
    ? " Open the link in it to confirm your address. The link works for 24 hours."
    : " It tells you what happens next.";
  return `<section class="reg-center" id="reg-done" aria-labelledby="reg-done-title" hidden>
      <div class="reg-badge">${icon("mail")}</div>
      <h1 id="reg-done-title" tabindex="-1">Check your inbox</h1>
      <p>We sent a message to <b id="reg-done-email"></b>.${next}</p>
      <div class="reg-facts"><span>${icon("clock")}It can take a few minutes</span><span>${icon("mail")}Look in your spam folder too</span></div>
      <p class="reg-fine">Wrong address? <button class="reg-linkbtn" type="button" id="reg-again">Start again</button></p>
    </section>`;
}

/** An address that is safe in a `mailto:` link: letters, digits and `. _ + -` before the `@`, a name with a dot and a top-level name after it
 * (letters, or the `xn--` form of a name that is not in ASCII). */
const LINKABLE_ADDRESS = /^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.(?:[A-Za-z]{2,}|xn--[A-Za-z0-9-]{2,})$/;

/** An address as a link a guest can press. An address with a character that a mail client reads as more than the address (a `?` that adds a field, a
 * `%`, a `,`) stays text: the link is for the plain addresses, which are nearly all of them. */
function addressHtml(email: string): string {
  return LINKABLE_ADDRESS.test(email) ? `<a href="mailto:${esc(email)}">${esc(email)}</a>` : esc(email);
}

/** The sentence the pages always had, for an organisation that wrote no text of its own: who to write to, when the event has a contact. */
function defaultContactHtml(contact: FormContact | null): string {
  if (!contact) return "";
  const who = contact.name ? `<b>${esc(contact.name)}</b> at ${esc(contact.email)}` : esc(contact.email);
  // The whole contact is one link here, as it has always been.
  const text = LINKABLE_ADDRESS.test(contact.email) ? `<a href="mailto:${esc(contact.email)}">${who}</a>` : who;
  return `Questions? Contact ${text}`;
}

/** The organisation's own text, as text with the variables filled in: the name in bold, the address a link, everything else escaped. Nothing at all
 * when the line is dropped (an empty text, or a variable the text uses has no value here). */
function ownContactHtml(text: string, contact: FormContact | null, organisation: string): string {
  const pieces = composeContactLine(text, {
    contact_name: contact?.name ?? "",
    contact_email: contact?.email ?? "",
    organisation,
  });
  if (pieces === null) return "";
  return pieces
    .map((piece) => {
      if (piece.kind === "text") return esc(piece.text);
      if (piece.variable === "contact_name") return `<b>${esc(piece.value)}</b>`;
      return piece.variable === "contact_email" ? addressHtml(piece.value) : esc(piece.value);
    })
    .join("");
}

/** The foot of the sign-in screen: the product line when the organisation left it on, and no contact line, whatever the footer says. The screen shows
 * nothing of the event until the guest is in, and a text with no variable (an address typed out) would be seen by anybody who has the link. */
function renderGateFoot(footer: FormFooter): string {
  return renderFoot(null, { ...footer, setting: { ...footer.setting, text: "" } });
}

/** The footer of the card: the contact line the organisation chose (today's sentence when it chose none), and the product line when it left that on.
 * Nothing when both are off. `gate`: the attributes of what waits behind the password screen, which the mockup shows without the contact line. */
export function renderFoot(contact: FormContact | null, footer: FormFooter, gate = ""): string {
  const { text, powered_by: poweredBy } = footer.setting;
  const inner = text === null ? defaultContactHtml(contact) : ownContactHtml(text, contact, footer.organisation);
  const line = inner === "" ? "" : `<p class="reg-foot-line"${gate}>${icon("mail")}${inner}</p>`;
  const product = poweredBy ? "<div>Powered by Admitto</div>" : "";
  return line === "" && product === "" ? "" : `<div class="ticket__foot">${line}${product}</div>`;
}

/** The sentence a refused sign-in comes back with: a fixed set, chosen by a word of the address (./sso-identity.ts). */
const SSO_NOTICE_TEXT: Readonly<Record<SsoNotice, string>> = {
  failed: "We could not sign you in. Try again. If it keeps failing, ask the organisers.",
  no_email: "Your company account did not give us a verified email address, so we cannot register you with it.",
  not_allowed: "This event is not open to your company account.",
};

function renderSsoNotice(notice: SsoNotice | null): string {
  if (notice === null) return "";
  return `<div class="at-notice at-notice--error" id="reg-sso-notice" role="alert">${icon("alert", "ic at-notice__icon")}<div class="at-notice__body">${esc(SSO_NOTICE_TEXT[notice])}</div></div>`;
}

/** What a guest who has not signed in sees on an event whose way in is the company sign-in: the gate card, with one button that
 * leaves for the provider, and the product line. The date, the place, the intro and the contact of the event wait for the sign-in
 * (they are not in this page at all). No form is drawn and no script runs, so there is nothing here to fill in or to send. */
function renderSignInPage(model: RegistrationFormModel, notice: SsoNotice | null, options: RegistrationPageOptions): string {
  const content = [
    renderHeader(model.event),
    renderGateCard(model.event, {
      id: "reg-sign-in",
      prompt: "This registration is for people with a company account. Sign in with it to continue.",
      controls: [
        renderSsoNotice(notice),
        `<a class="at-btn at-btn--primary at-btn--lg" id="reg-sign-in-link" href="/r/${esc(model.event.slug)}/sso/start" rel="nofollow">Sign in</a>`,
        `<p class="reg-fine">How we use your details is in the ${legalLink(model.privacyPath, "privacy notice")}.</p>`,
      ],
    }),
    renderGateFoot(model.footer),
  ].join("\n    ");
  return renderDocument(`Registration - ${model.event.title}`, content, "", options.theme, null, true);
}

/** The script that follows the form's own: the widget's for a page that has the bot check, the small one of the company sign-in,
 * and none for a form whose bot protection is "not used". */
function extraScriptOf(model: RegistrationFormModel, nonce: string): string {
  if (model.needsSso) return `\n  ${renderSsoScript(nonce)}`;
  return model.needsChallenge ? `\n  <script src="${TURNSTILE_SCRIPT_URL}" async defer></script>` : "";
}

/** What the company account gave the guest's questions, by the key of the question: the locked details whose field is a `question:` one. */
function lockedAnswers(signedIn: SignedInGuest | null): ReadonlyMap<string, string> {
  const answers = new Map<string, string>();
  for (const { field, value } of signedIn?.locked ?? []) {
    const key = sourceFieldOfSsoQuestion(field);
    if (key !== null) answers.set(key, value);
  }
  return answers;
}

/** The form page, for the nonce of one response. */
export function renderRegistrationFormPage(model: RegistrationFormModel, options: RegistrationPageOptions): string {
  const sso = options.sso;
  // A page for the company sign-in that was not told the guest has signed in is the sign-in page: it fails closed.
  if (model.needsSso && (sso === undefined || sso.signedInAs === null)) {
    return renderSignInPage(model, sso?.signedInAs === null ? sso.notice : null, options);
  }
  const gate = behindPassword(model);
  const signedIn: SignedInGuest | null = sso !== undefined && sso.signedInAs !== null ? { email: sso.signedInAs, locked: sso.locked ?? [] } : null;
  const questions = renderQuestions(model.questions, { timeZone: model.event.timezone, locked: lockedAnswers(signedIn) });
  const form = `<form class="reg-form" id="reg-form" method="post" action="/r/${esc(model.event.slug)}" novalidate data-hide-when-done${model.keepOrigin ? " data-keep-origin" : ""}${gate}>
      <p class="reg-legend"><span class="reg-req" aria-hidden="true">*</span> Required</p>
      ${renderPersonalFields(model, signedIn)}${questions}${renderCompanion(model)}${renderAgreement(model)}
    </form>`;
  const content = [
    renderHeader(model.event),
    model.needsPassword ? renderPasswordScreen(model) : "",
    renderHero(model.event, gate, [modeFact(model), ...(signedIn === null ? [] : [{ icon: "lock" as const, text: "Locked fields come from your company account" }])]),
    renderNotices(model),
    form,
    renderStyledControls(model),
    renderInbox(model),
    renderFoot(model.contact, model.footer, gate),
  ]
    .filter((part) => part !== "")
    .join("\n    ");
  const styled = styledNeedsOf(model);
  // The widget's script only where there is a widget; the company sign-in has none, and has a small script of its own.
  const extra = extraScriptOf(model, options.nonce);
  const scripts = `${renderFormScript(options.nonce, styled)}${extra}`;
  return renderDocument(`Registration - ${model.event.title}`, content, scripts, options.theme, styled, model.needsSso);
}

/** The page of an event that is over. No form, no script, no widget. */
export function renderRegistrationClosedPage(page: ClosedFormModel, theme?: BrandingTheme | null): string {
  const content = [
    renderHeader(page.event),
    `<div class="reg-center">
      <div class="reg-badge reg-badge--muted">${icon("calendar-off")}</div>
      <h1>Registration is closed</h1>
      <p>Registration for ${esc(page.event.title)} has ended.</p>
    </div>`,
    renderFoot(page.contact, page.footer),
  ].join("\n    ");
  return renderDocument(`Registration closed - ${page.event.title}`, content, "", theme);
}
