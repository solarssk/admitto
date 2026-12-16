import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from "react";
import {
  disallowedPlaceholdersForTemplate,
  isSystemTemplateName,
  requiredPlaceholdersForTemplate,
  systemTemplateLabel,
  type SystemTemplateName,
} from "@admitto/mail-templates/systemTemplates";
import { useBlocker, useOutletContext, useParams, useSearchParams } from "react-router";
import type { EditorView, ReactCodeMirrorRef } from "@uiw/react-codemirror";
import {
  Badge,
  Button,
  Card,
  HintLabel,
  Input,
  Notice,
  Spinner,
  Tooltip,
  useToast,
  type ToastVariant,
} from "@admitto/ui";
import {
  ApiError,
  createEventTemplate,
  deleteEventTemplate,
  fetchEventMailSettings,
  fetchEventOverview,
  fetchEventSystemTemplate,
  fetchEventTemplate,
  fetchEventTemplateById,
  fetchEventTemplates,
  previewEventSystemTemplate,
  previewEventTemplate,
  previewEventTemplateById,
  saveEventSystemTemplate,
  saveEventTemplate,
  saveEventTemplateById,
  TemplateValidationError,
  testSendEventSystemTemplate,
  testSendEventTemplate,
  testSendEventTemplateById,
  updateEventTemplateMetadata,
} from "../api/client.js";
import { hasApiErrorCode, operatorApiErrorMessage } from "../api/operator-api-error.js";
import type {
  EventDto,
  EventTemplateDto,
  EventTemplateSourceDto,
  MailTemplateDetail,
  MailTemplateListItem,
  PreviewTemplateResponse,
  SaveTemplateBody,
  TemplateTestSendResponse,
} from "../api/types.js";
import { useConnectionState } from "../connection/ConnectionStateProvider.js";
import { browserClockTime, formatEventDate } from "../utils/event-dates.js";
import { usePanelLoad } from "../hooks/usePanelLoad.js";
import { redirectToLogin } from "../identity/loginRedirect.js";
import { COMMUNICATION_TAB_IDS, CommunicationHeader } from "../communication/CommunicationHeader.js";
import { CommunicationSkeleton, TemplateEditorFallback } from "../communication/CommunicationSkeleton.js";
import { PanelLoadError } from "../settings/PanelLoadError.js";
import { PageRetryPanel } from "../components/PageRetryPanel.js";
import { useFocusAfterPageRetry } from "../hooks/useFocusAfterPageRetry.js";
import { ArchivedGuard, isEventArchived } from "../components/ArchivedGuard.js";
import { ConfirmDialog } from "../components/ConfirmDialog.js";
import { SearchableSelect, type SearchableSelectOption } from "../components/SearchableSelect.js";
import { NO_AUTOFILL_PROPS } from "../settings/mailTransportFormParts.js";
import { CommunicationSendPanel } from "../communication/CommunicationSendPanel.js";
import { WalletsTab } from "../communication/WalletsTab.js";
import { CreateTemplateDialog } from "../communication/CreateTemplateDialog.js";
import { EditTemplateModal } from "../communication/EditTemplateModal.js";
import { DEFAULT_TEMPLATE_ICON } from "../communication/templateIcons.js";
import {
  VIRTUAL_TICKET_KEY,
  activeSystemName,
  isVirtualKey,
  systemPickerOptions,
  virtualSystemKey,
  virtualSystemName,
} from "../communication/systemTemplates.js";
import { DeliveryLogTab } from "../communication/DeliveryLogTable.js";
import { useDeliveryLog } from "../communication/useDeliveryLog.js";
import "../communication/communication.css";
import { isTemplateDirty } from "../communication/templateDirty.js";
import { forcePreviewColorScheme } from "../communication/forcePreviewColorScheme.js";
import { makeEmailPreviewInert } from "../communication/inertEmailPreview.js";
import { setMailPreviewPrefs, useMailPreviewPrefs } from "../communication/mailPreviewPrefs.js";

// Lazy: pulls in CodeMirror plus its language/lint/autocomplete extensions, which pushed this
// page's own chunk over Vite's 500kB warning threshold even though most visits never open the
// Templates tab at all (see issue #1331). Only actually imported the first time that tab renders.
const TemplateEditorCard = lazy(() =>
  import("../communication/TemplateEditorCard.js").then((m) => ({ default: m.TemplateEditorCard })),
);

export type ActiveField = "subject" | "body";

/** The two ways to edit the body of a template: Write (blocks and a toolbar) or the MJML source. */
export type EditorMode = "write" | "mjml";

/** Result of the last "Send test" attempt. `template`/`subject` are only meaningful on success -
 * they name exactly what got sent, since "Test email sent." alone doesn't say which template or
 * confirm the subject line actually used. */
type TestSendStatus =
  | { kind: "ok"; message: string; template: string; subject: string | null; email: string }
  | { kind: "error"; message: string; email: string };

/** Placeholders that stay valid (already-saved templates using them keep rendering) but are no
 * longer offered as an insertable chip: `header_image_url` has no organisation-level branding
 * field to fall back to (org branding only manages a logo, see BrandingSettingsPanel) and
 * the per-event header image override was intentionally dropped in favour of the general-purpose
 * image asset library — inserting it would always produce a permanently empty image with no way
 * to fill it in. Filtered client-side, not removed from the server's ALLOWED_PLACEHOLDERS
 * whitelist, so it's not a backward-compat break for any already-saved template. */
export const HIDDEN_PLACEHOLDERS = new Set(["header_image_url"]);

/** Wallet-add links get a ticket icon on their chip (like the image chips get a photo icon) -
 * they're not images, but they're just as easy to skim past as a bare token otherwise. */
export const WALLET_PLACEHOLDERS = new Set(["apple_wallet_url", "google_wallet_url"]);

/** One-line explanation shown as the chip's tooltip - what a token actually resolves to, not
 * just its name. Custom image asset tokens (dynamic, not in this map) fall back to a generic
 * description rather than showing no tooltip at all. */
export function placeholderDescription(name: string, isImage: boolean): string {
  const known: Record<string, string> = {
    first_name: "Attendee's first name.",
    last_name: "Attendee's last name.",
    full_name: "Attendee's full name.",
    email: "Attendee's email address.",
    event_name: "This event's title.",
    event_date: "This event's date, formatted for the event's own timezone.",
    event_hours: "This event's start-end time (HH:MM-HH:MM), if set in Event settings.",
    event_location: "Venue name.",
    event_address: "Venue's street address.",
    event_map_url: "Static map image of the venue.",
    google_maps_url: "Link to open the venue in Google Maps.",
    apple_maps_url: "Link to open the venue in Apple Maps.",
    directions_text: "Getting-there directions, if set in Event settings.",
    accessibility_text: "Accessibility notes, if set in Event settings.",
    ticket_type: "Attendee's ticket type (e.g. Standard, VIP).",
    ticket_url: "Link to the attendee's own ticket page.",
    qr_image_url: "The attendee's scannable QR code image.",
    download_page_url: "Link to the ticket download page.",
    apple_wallet_url: "Link to add the ticket to Apple Wallet.",
    google_wallet_url: "Link to add the ticket to Google Wallet.",
    logo_url: "Your organisation's logo image.",
    confirm_url: "The link the guest opens to confirm their email address.",
    contact_name: "Who guests can write to: the event's first contact with an email, else your organisation's support contact.",
    contact_email: "That contact's email address.",
    contact_line: "A ready sentence naming that contact, or nothing when the event has none.",
  };
  return known[name] ?? (isImage ? "Custom image asset for this event." : `{{${name}}}`);
}

/** Insert placeholder text at the textarea cursor selection. */
function insertAtCursor(value: string, insertion: string, start: number, end: number): string {
  return value.slice(0, start) + insertion + value.slice(end);
}

/** Human-readable alt text for a known image placeholder; custom asset tokens just use their
 * own name (they have no separate display-name field). */
function imagePlaceholderAltText(name: string): string {
  switch (name) {
    case "logo_url":
      return "Logo";
    case "header_image_url":
      return "Header image";
    case "qr_image_url":
      return "Ticket QR code";
    case "event_map_url":
      return "Event location map";
    default:
      return name;
  }
}

/** Markup inserted for an image placeholder — a ready-to-use image element, not a bare
 * `{{name}}` token. A bare token never displays a picture on its own; it needs to be the `src`
 * of an actual image element, so the picker inserts one directly. */
function imagePlaceholderMarkup(name: string): string {
  const alt = imagePlaceholderAltText(name);
  return `<mj-image src="{{${name}}}" alt="${alt}" width="200px" />`;
}

/** The real wallet badge PNGs (see PlaceholderChips' `samples`/apps/web/src/wallet-badges.ts),
 * used as the *image* half of the ready-made button below - the placeholder itself is only ever
 * the link half (`href`), never the image `src`. PNG, not SVG: classic Outlook desktop (Word
 * rendering engine) does not display SVG `<img>` sources at all in mail bodies. */
const WALLET_BADGE_ASSET: Record<string, { src: string; alt: string }> = {
  apple_wallet_url: { src: "/assets/apple-wallet-badge.png", alt: "Add to Apple Wallet" },
  google_wallet_url: { src: "/assets/google-wallet-badge.png", alt: "Add to Google Wallet" },
};

/** Markup inserted for a wallet placeholder: a ready-to-use badge button (the real Apple/Google
 * badge image, linked to `{{name}}`), not a bare token. Unlike imagePlaceholderMarkup, `{{name}}`
 * itself goes in `href`, not `src` - a wallet placeholder is a link value, the badge graphic is a
 * fixed asset, not something the placeholder resolves to. Relative `/assets/...` src values are
 * absolutized at render/send time via `BASE_URL` (see absolutizeBundledTicketAssetUrls). */
export function walletButtonMarkup(name: string): string {
  const badge = WALLET_BADGE_ASSET[name];
  if (!badge) return `{{${name}}}`;
  return `<mj-image href="{{${name}}}" src="${badge.src}" alt="${badge.alt}" width="200px" />`;
}

/** Body insert for a placeholder chip: image markup, wallet badge button, or a bare token. */
export function bodyPlaceholderInsert(name: string, imagePlaceholders: readonly string[]): string {
  if (imagePlaceholders.includes(name)) return imagePlaceholderMarkup(name);
  if (WALLET_PLACEHOLDERS.has(name)) return walletButtonMarkup(name);
  return `{{${name}}}`;
}

/** True when [start, end] falls inside the `<mjml>...</mjml>` root found in `value` — strictly
 * after the opening tag's closing `>` and at/before the closing tag's start. Returns true (i.e.
 * "assume fine, don't second-guess it") when no recognizable `<mjml ...>`/`</mjml>` pair exists,
 * since we can't reason about a template shape we don't recognize. */
function isWithinMjmlRoot(value: string, start: number, end: number): boolean {
  const openMatch = /<mjml[^>]*>/i.exec(value);
  const closeIdx = value.lastIndexOf("</mjml>");
  if (!openMatch || closeIdx === -1) return true;
  const openTagEnd = openMatch.index + openMatch[0].length;
  return start >= openTagEnd && end <= closeIdx;
}

/** Last `</mj-column>` position in an MJML body, or -1 if none is found. Used as a safe fallback
 * insertion point — see `insertPlaceholder` for why this is needed. */
function findMjmlColumnFallbackIndex(value: string): number {
  return value.lastIndexOf("</mj-column>");
}

/** True when [start, end] falls inside some `<mj-column ...>...</mj-column>` pair in `value`.
 * Being "within the `<mjml>` root" isn't enough on its own — a cursor can sit inside the root
 * but between components (e.g. right after `</mj-section>` and before `</mj-body>`, or between
 * two sibling `<mj-section>` blocks), which is just as much a loose-text-drop hazard as being
 * outside the root entirely (see the comment in `insertTokenIntoBody`). `<mj-column>` is the
 * innermost element every real template's text content actually lives inside (see
 * DEFAULT_BODY_MJML in packages/mail-templates), and MJML doesn't nest one `<mj-column>` inside
 * another, so a simple sequential tag scan — matching the pragmatic style of
 * `findMjmlColumnFallbackIndex` above — is enough without a full XML parser. */
function isInsideMjColumn(value: string, start: number, end: number): boolean {
  const openTagPattern = /<mj-column[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = openTagPattern.exec(value))) {
    const openEnd = match.index + match[0].length;
    const closeIdx = value.indexOf("</mj-column>", openEnd);
    if (closeIdx !== -1 && start >= openEnd && end <= closeIdx) return true;
  }
  return false;
}

/** True when [start, end] falls inside some `<mj-text ...>...</mj-text>` or
 * `<mj-raw ...>...</mj-raw>` pair in `value`: the two elements that hold plain HTML, not MJML
 * components. A bare `{{token}}` inserted there is fine, but an image element (`<mj-image>`) is
 * not. MJML rejects it nested in mj-text at compile time (bot review), and mj-raw (where the
 * migration keeps the body of an old HTML template) passes its content through uncompiled, so
 * the email would carry the literal tag instead of the picture (bot review). Same
 * sequential-scan approach as `isInsideMjColumn`. */
function isInsideMjHtmlBlock(value: string, start: number, end: number): boolean {
  const openTagPattern = /<(mj-text|mj-raw)[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = openTagPattern.exec(value))) {
    const openEnd = match.index + match[0].length;
    const closeIdx = value.indexOf(`</${match[1]!.toLowerCase()}>`, openEnd);
    if (closeIdx !== -1 && start >= openEnd && end <= closeIdx) return true;
  }
  return false;
}

/** True when `index` sits inside a quoted HTML attribute value, e.g. between the quotes of an
 * existing `<mj-image src="|">` an admin is editing. Splicing a full element there (instead of a
 * bare token) produces markup nested inside an attribute value, which fails to compile (bot
 * review) — `insertTokenIntoBody` uses this to always fall back to the bare token in that one
 * spot, regardless of placeholder type. Ported from `isInsideQuotedAttribute` in
 * `packages/mail-templates/src/htmlContext.ts` (kept in sync manually, same pattern as
 * `apps/admin/src/utils/safeBrandingLogoHref.ts`) — not imported directly, since that package
 * pulls in the MJML compiler and DB access, neither of which belong in this client bundle. */
function isInsideQuotedAttributeValue(value: string, index: number): boolean {
  const tagStart = value.lastIndexOf("<", index);
  if (tagStart === -1) return false;
  if (value[tagStart + 1] === "/" || value[tagStart + 1] === "!") return false;

  let inQuote: '"' | "'" | null = null;
  for (let i = tagStart + 1; i < index; i++) {
    const ch = value[i]!;
    if (inQuote) {
      if (ch === inQuote) inQuote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch;
      continue;
    }
    if (ch === ">" || (ch === "/" && value[i + 1] === ">")) return false;
  }
  return inQuote !== null;
}

/**
 * Resolves where and what to insert into an MJML template body — adjusting away from the raw
 * cursor selection when it's somewhere the requested markup can't safely land. Three MJML-
 * specific hazards this guards against, in order — each one found by bot review on a previous
 * edit:
 *
 * 1. Cursor inside an existing quoted attribute value (e.g. filling in `<mj-image src="">`):
 *    always the bare token, right there, never a full element — an element spliced inside an
 *    attribute value is nested-inside-a-string markup that fails to compile.
 * 2. Cursor outside the `<mjml>...</mjml>` root, or inside the root but between components
 *    (not inside any `<mj-column>`): MJML silently drops content there with no error — redirect
 *    into the template's last `<mj-column>` instead, wrapping a bare token in its own
 *    `<mj-text>` so it isn't itself dropped as loose text between components.
 * 3. Image markup specifically landing inside an existing `<mj-text>` or `<mj-raw>`: wrong
 *    either way. `<mj-image>` can't nest inside `<mj-text>` (MJML rejects it), and `<mj-raw>`
 *    passes its content through uncompiled, so the literal tag would reach the email instead of
 *    the picture. Redirect the same way as (2). A bare token inside either is fine as-is and
 *    skips this case.
 *
 * Returns the unchanged selection and `token` as-is when none of the hazards apply.
 */
function resolveMjmlInsertion(
  value: string,
  start: number,
  end: number,
  token: string,
  bareToken: string,
): { start: number; end: number; insertion: string } {
  if (isInsideQuotedAttributeValue(value, start)) {
    return { start, end, insertion: bareToken };
  }
  const isImageMarkup = token.startsWith("<mj-");
  const needsFallback =
    !isWithinMjmlRoot(value, start, end) ||
    !isInsideMjColumn(value, start, end) ||
    (isImageMarkup && isInsideMjHtmlBlock(value, start, end));
  if (!needsFallback) {
    return { start, end, insertion: token };
  }
  const fallbackIdx = findMjmlColumnFallbackIndex(value);
  if (fallbackIdx === -1) {
    return { start, end, insertion: token };
  }
  const insertion = token.startsWith("<mj-") ? token : `<mj-text>${token}</mj-text>`;
  return { start: fallbackIdx, end: fallbackIdx, insertion };
}

type DirtyProtectedAction =
  | { kind: "select"; key: string }
  | { kind: "create" }
  | { kind: "delete"; templateId: string; name: string };

type TemplateDetailSnapshot = {
  name: string;
  subject_template: string;
  body_template: string;
};

type DeleteRecoveryContext = {
  seq: number;
  scopeEventId: string;
  deleteTemplateSeqRef: RefObject<number>;
  currentEventIdRef: RefObject<string | undefined>;
};

type TicketDeleteRecoveryOptions = DeleteRecoveryContext & {
  ticket: MailTemplateListItem;
  applyDetailTemplate: (detail: TemplateDetailSnapshot) => void;
  setActiveKey: Dispatch<SetStateAction<string>>;
  setEditorSnapshotMissing: Dispatch<SetStateAction<boolean>>;
  setSubject: Dispatch<SetStateAction<string>>;
  setBody: Dispatch<SetStateAction<string>>;
  setSavedSubject: Dispatch<SetStateAction<string>>;
  setSavedBody: Dispatch<SetStateAction<string>>;
  setValidationErrors: Dispatch<SetStateAction<string[]>>;
  setPreviewOutdated: Dispatch<SetStateAction<boolean>>;
  setPreviewSubject: Dispatch<SetStateAction<string | null>>;
  setPreviewHtml: Dispatch<SetStateAction<string | null>>;
  reportApiError: (status: number) => void;
  addToast: (message: string, variant?: ToastVariant, duration?: number) => void;
};

type LegacyDeleteRecoveryOptions = DeleteRecoveryContext & {
  legacyTemplateRef: MutableRefObject<EventTemplateDto | null>;
  applyLegacyTemplate: (data: EventTemplateDto) => void;
  setActiveKey: Dispatch<SetStateAction<string>>;
  addToast: (message: string, variant?: ToastVariant, duration?: number) => void;
};

/** Sort template list items by label for the sidebar. */
function sortTemplates(items: MailTemplateListItem[]): MailTemplateListItem[] {
  return [...items].sort((a, b) => a.label.localeCompare(b.label));
}

/** Strip editor-only fields from a template detail row for list display. */
function templateListItemFromDetail(detail: MailTemplateDetail): MailTemplateListItem {
  const { body_template: _body, compiled_html_template: _compiled, ...item } = detail;
  return item;
}

/** Map API delete errors to operator-facing copy. */
function mailTemplateDeleteErrorMessage(err: ApiError): string {
  return operatorApiErrorMessage(err, "Delete failed.");
}

/** True once a delete flow's in-flight seq/event guard has gone stale — a newer delete request or
 * an event switch has superseded the async continuation currently running. Shared by
 * `executeDeleteTemplate` and its post-delete recovery helpers so they all bail out the same way. */
function isDeleteStale(
  seq: number,
  scopeEventId: string,
  currentSeq: number,
  currentEventId: string | undefined,
): boolean {
  return seq !== currentSeq || scopeEventId !== currentEventId;
}

/** What a failed first read of the page does besides being an error to show: the status is reported to the connection
 * state, a 401 hands the browser to the login page (and never answers, so no error flashes up first), and whether the
 * failure was a 403 is remembered, so that the error says the viewer has no access (the Retry stays, since access can be
 * granted meanwhile). It is set when the answer is in, never when a Retry starts, so the wording of the error on screen does
 * not change while the Retry runs. The failure is rethrown for `usePanelLoad`, which turns it into the message. Extracted
 * from the load so its own cognitive complexity stays low. */
function failInitialTemplateLoad(
  err: unknown,
  reportApiError: (status: number) => void,
  setAccessDenied: (denied: boolean) => void,
): Promise<never> {
  const status = err instanceof ApiError ? err.status : null;
  if (status !== null) {
    reportApiError(status);
    if (status === 401) {
      redirectToLogin();
      return new Promise<never>(() => {});
    }
  }
  setAccessDenied(status === 403);
  // The server's own wording is not shown for this read: it is a fixed message, as it has always been.
  throw new Error("Could not load template.");
}

/** Retries loading the "ticket" template detail after a delete (the template that just got deleted
 * was the active one, and a "ticket" template still exists), applying it once loaded, or falling
 * back to a blank/missing editor snapshot if both attempts fail. Extracted from
 * `executeDeleteTemplate` so that function's own cognitive complexity stays low. */
async function recoverTicketAfterDelete({
  ticket,
  seq,
  scopeEventId,
  deleteTemplateSeqRef,
  currentEventIdRef,
  applyDetailTemplate,
  setActiveKey,
  setEditorSnapshotMissing,
  setSubject,
  setBody,
  setSavedSubject,
  setSavedBody,
  setValidationErrors,
  setPreviewOutdated,
  setPreviewSubject,
  setPreviewHtml,
  reportApiError,
  addToast,
}: Readonly<TicketDeleteRecoveryOptions>): Promise<void> {
  let loaded = false;
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2 && !loaded; attempt++) {
    if (isDeleteStale(seq, scopeEventId, deleteTemplateSeqRef.current, currentEventIdRef.current)) return;
    try {
      const detail = await fetchEventTemplateById(scopeEventId, ticket.id);
      if (isDeleteStale(seq, scopeEventId, deleteTemplateSeqRef.current, currentEventIdRef.current)) return;
      applyDetailTemplate(detail);
      setActiveKey(ticket.id);
      loaded = true;
    } catch (err) {
      lastErr = err;
    }
  }
  if (loaded) return;
  if (isDeleteStale(seq, scopeEventId, deleteTemplateSeqRef.current, currentEventIdRef.current)) return;
  if (lastErr instanceof ApiError) reportApiError(lastErr.status);
  setActiveKey(ticket.id);
  setEditorSnapshotMissing(true);
  setSubject("");
  setBody("");
  setSavedSubject("");
  setSavedBody("");
  setValidationErrors([]);
  setPreviewOutdated(false);
  setPreviewSubject(null);
  setPreviewHtml(null);
  addToast("Template deleted. Could not load ticket template. Reload the page.", "warning");
}

/** Refetches the inherited (legacy) ticket template after a delete leaves no explicit "ticket"
 * template, applying it, or falling back to the last-known cached copy (or an operator-facing
 * warning) if the refetch fails. Extracted from `executeDeleteTemplate` so that function's own
 * cognitive complexity stays low. */
/** Exported for unit tests - the null-cache branch is hard to reach through the mounted page
 * because a successful initial load always populates `legacyTemplateRef` first. */
export async function recoverLegacyAfterDelete({
  scopeEventId,
  seq,
  deleteTemplateSeqRef,
  currentEventIdRef,
  legacyTemplateRef,
  applyLegacyTemplate,
  setActiveKey,
  addToast,
}: Readonly<LegacyDeleteRecoveryOptions>): Promise<void> {
  try {
    legacyTemplateRef.current = await fetchEventTemplate(scopeEventId);
    if (isDeleteStale(seq, scopeEventId, deleteTemplateSeqRef.current, currentEventIdRef.current)) return;
    applyLegacyTemplate(legacyTemplateRef.current);
    setActiveKey(VIRTUAL_TICKET_KEY);
  } catch {
    if (isDeleteStale(seq, scopeEventId, deleteTemplateSeqRef.current, currentEventIdRef.current)) return;
    if (legacyTemplateRef.current) {
      applyLegacyTemplate(legacyTemplateRef.current);
      setActiveKey(VIRTUAL_TICKET_KEY);
      addToast(
        "Template deleted. Inherited ticket could not be refreshed. Showing last known copy.",
        "warning",
      );
    } else {
      setActiveKey(VIRTUAL_TICKET_KEY);
      addToast("Template deleted. Could not load default ticket. Reload the page.", "warning");
    }
  }
}

/** How far the revert of a registration mail got: the row is gone and the page has what the event runs on now
 * (`reverted`); the row is gone but the page could not read that (`refresh_failed`); or nothing was deleted (`failed`). */
type RevertResult =
  | { kind: "reverted"; items: MailTemplateListItem[]; defaults: EventTemplateSourceDto }
  | { kind: "refresh_failed" | "failed"; err: unknown };

/** Deletes the saved row of a registration mail, then reads the list and the default the event resolves in its place:
 * the organization's text, else the built-in one. Never throws, so that the caller can tell the two failures apart. */
async function revertSystemTemplateRow(
  eventId: string,
  templateId: string,
  name: SystemTemplateName,
): Promise<RevertResult> {
  try {
    await deleteEventTemplate(eventId, templateId);
  } catch (err) {
    return { kind: "failed", err };
  }
  try {
    const [items, defaults] = await Promise.all([fetchEventTemplates(eventId), fetchEventSystemTemplate(eventId, name)]);
    return { kind: "reverted", items, defaults };
  } catch (err) {
    return { kind: "refresh_failed", err };
  }
}

/** What the revert confirmation says when the delete failed: the operator's wording of the code, never the server's text. */
function revertErrorMessage(err: unknown): string {
  return err instanceof ApiError ? operatorApiErrorMessage(err, "Revert failed.") : "Revert failed.";
}

/** `legacy` is a template that has no row of its own and runs on the default: the ticket template, or a registration
 * mail (`name`), with the source the editor opens. */
type TemplateSelectionLoad =
  | { kind: "legacy"; name: string; data: EventTemplateSourceDto }
  | {
      kind: "detail";
      data: {
        name: string;
        subject_template: string;
        body_template: string;
      };
    };

/** Minimal client-side email shape check (submit is via button, not native form validation). */
function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@.]+\.[^\s@]+$/.test(value);
}

/** The preview call of the open template: the ticket's own route while it has no row, a registration mail's route by name
 * while it has none, else the route by id. */
function previewOpenTemplate(
  eventId: string,
  key: string,
  payload: SaveTemplateBody,
): Promise<PreviewTemplateResponse> {
  if (key === VIRTUAL_TICKET_KEY) return previewEventTemplate(eventId, payload);
  const systemName = virtualSystemName(key);
  if (systemName) return previewEventSystemTemplate(eventId, systemName, payload);
  return previewEventTemplateById(eventId, key, payload);
}

/** The test-send call of the open template, routed like {@link previewOpenTemplate}. */
function testSendOpenTemplate(
  eventId: string,
  key: string,
  body: { to: string },
): Promise<TemplateTestSendResponse> {
  if (key === VIRTUAL_TICKET_KEY) return testSendEventTemplate(eventId, body);
  const systemName = virtualSystemName(key);
  if (systemName) return testSendEventSystemTemplate(eventId, systemName, body);
  return testSendEventTemplateById(eventId, key, body);
}

/** Label shown in the test-send result card for whichever template was just sent. */
export function resolveTestSendTemplateLabel(
  activeKey: string,
  templates: ReadonlyArray<{ id: string; label: string }>,
): string {
  if (activeKey === VIRTUAL_TICKET_KEY) return "Ticket email";
  const systemName = virtualSystemName(activeKey);
  if (systemName) return systemTemplateLabel(systemName);
  return templates.find((t) => t.id === activeKey)?.label ?? "Template";
}

/** Test-send always renders from the saved template, not the live draft - only report the
 * previewed subject when it's known to match (no unsaved edits), rather than claiming an
 * unsaved draft subject was what actually went out. */
function testSendReportedSubject(isDirty: boolean, previewSubject: string | null): string | null {
  return isDirty ? null : previewSubject;
}

/** The template id to send from the Send tab (`CommunicationSendPanel`) — the current explicit
 * template's id, or (for the virtual/inherited ticket) whichever real "ticket" template exists.
 * `undefined` covers two different cases the caller must not conflate: the editor snapshot
 * couldn't be loaded (sending is unavailable — see `editorSnapshotMissing`), or the event never
 * saved an explicit "ticket" override (sending is fine — the backend's `sendEventBulk` already
 * falls back to the built-in default template when `templateId` is omitted). */
function resolveSendTemplateId(
  editorSnapshotMissing: boolean,
  activeKey: string,
  templates: MailTemplateListItem[],
): string | undefined {
  if (editorSnapshotMissing) return undefined;
  if (activeKey === VIRTUAL_TICKET_KEY) return templates.find((t) => t.name === "ticket")?.id;
  return activeKey;
}

/** Options for the template picker `SearchableSelect` — shared by the Send tab's Message card
 * and the Templates tab's picker bar so both list the templates the same way, icon included.
 * The virtual "Ticket email" entry only appears when there's no explicit "ticket" override yet
 * (same condition TemplatePickerBar's own count/badge logic uses) - it keeps the ticket icon (it
 * IS the built-in ticket template); every real saved template uses its own chosen icon (set via
 * the edit modal), falling back to the same default shown there when unset, so the two read as
 * visually distinct kinds of thing by default without needing a text label to say so.
 *
 * The four registration mails come last, each as its saved row or, while it has none, as an entry
 * for its built-in default (`systemPickerOptions`). The Send tab never offers them: a guest's
 * mail answers one registration and is not a mass mailing (the server refuses it, 422). */
function templatePickerOptions(
  templates: MailTemplateListItem[],
  forSend = false,
): SearchableSelectOption[] {
  return [
    ...(!templates.some((t) => t.name === "ticket")
      ? [{ id: VIRTUAL_TICKET_KEY, label: "Ticket email", icon: "ticket", description: VIRTUAL_TICKET_DESCRIPTION }]
      : []),
    ...templates
      .filter((t) => !isSystemTemplateName(t.name))
      .map((t) => ({ id: t.id, label: t.label, icon: t.icon ?? DEFAULT_TEMPLATE_ICON, description: t.description ?? undefined })),
    ...(forSend ? [] : systemPickerOptions(templates)),
  ];
}

/** The virtual "Ticket email" entry has no MailTemplateListItem row of its own to read a
 * description from (see templatePickerOptions above) - it gets a fixed, built-in one instead, so
 * the Send tab's picker never reads as blank for the one template every event actually starts
 * with. */
const VIRTUAL_TICKET_DESCRIPTION =
  "The built-in ticket confirmation email. Used as the fallback when you send until this event saves its own override.";

/** Selected template's own description, shown under the Send tab's picker so an admin can tell
 * what a template is for without leaving this tab to open its edit modal. Null (real template,
 * never given one) renders nothing here - unlike the virtual entry, there's no sensible default
 * text to invent for someone else's saved template. */
function activeTemplateDescription(activeKey: string, templates: MailTemplateListItem[]): string | null {
  if (activeKey === VIRTUAL_TICKET_KEY) return VIRTUAL_TICKET_DESCRIPTION;
  return templates.find((t) => t.id === activeKey)?.description ?? null;
}

/** Bounced-email warning banner shown above the tabs; renders nothing when there are no bounces. */
function EmailBounceBanner({ count, onViewLog }: Readonly<{ count: number; onViewLog: () => void }>) {
  if (count <= 0) return null;
  return (
    <Notice variant="warning" role="alert">
      <strong>
        {count} email{count !== 1 ? "s" : ""} bounced
      </strong>
      {". Check these addresses before sending again. "}
      <button type="button" className="bounce-banner__link" onClick={onViewLog}>
        View delivery log
      </button>
    </Notice>
  );
}

/** Send tab: template picker (shares the same selection/preview state as the Templates tab, so
 * either tab reflects what the other last picked/rendered) plus the recipients/send panel. */
function SendTab({
  event,
  templates,
  activeKey,
  requestDirtyProtectedAction,
  eventId,
  sendTemplateId,
  editorSnapshotMissing,
  isDirty,
  isActive,
  savedSubject,
  savedBody,
  previewHtml,
  previewSubject,
  previewLoading,
  senderName,
  senderAddress,
  onPreview,
}: Readonly<{
  event: EventDto;
  templates: MailTemplateListItem[];
  activeKey: string;
  requestDirtyProtectedAction: (action: DirtyProtectedAction) => void;
  eventId: string;
  sendTemplateId: string | undefined;
  editorSnapshotMissing: boolean;
  isDirty: boolean;
  /** False while the tab is kept mounted but hidden so bulk-send polling can finish. */
  isActive: boolean;
  /** Last-saved template content - Send preview must match what bulk/test send will deliver. */
  savedSubject: string;
  savedBody: string;
  previewHtml: string | null;
  previewSubject: string | null;
  previewLoading: boolean;
  senderName: string | null;
  senderAddress: string | null;
  onPreview: () => Promise<void>;
}>) {
  // The selection is shared with the Templates tab: a registration template opened there is not
  // one this tab can send (the server answers 422), so say so instead of offering a doomed send,
  // and show no preview of it under a picker that does not list it.
  const activeIsSystem = activeSystemName(activeKey, templates) !== null;

  // Preview the *saved* template when this tab is shown (or when that saved snapshot changes).
  // Skip while inactive so a Templates-tab draft preview is not overwritten in the background.
  useEffect(() => {
    if (!isActive || activeIsSystem) return;
    void onPreview();
    // onPreview is a fresh function every render; only these primitives should re-trigger it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, eventId, isActive, activeIsSystem, savedSubject, savedBody]);

  const templateDescription = activeTemplateDescription(activeKey, templates);

  return (
    <div className="communication-send-tab">
      {/* Message + test-send unmount when leaving the tab (avoid duplicate a11y tree vs Templates).
          The bulk-send panel stays mounted so an in-flight poll is not aborted. */}
      {isActive && (
        <Card
          title={
            <HintLabel hint="The template picked here is the same one shown on the Templates tab.">
              Email message
            </HintLabel>
          }
        >
          <div className="settings-card-stack">
            <p className="settings-card-intro">
              Pick which saved template this event's ticket emails use, and preview exactly what
              recipients will see before you send.
            </p>
            <div className="communication-half-field">
              <SearchableSelect
                id="communication-send-template"
                label="Template"
                placeholder="Choose a template…"
                searchPlaceholder="Search templates…"
                emptyLabel="No templates found"
                value={activeKey}
                options={templatePickerOptions(templates, true)}
                hint={templateDescription ?? undefined}
                onChange={(id) => requestDirtyProtectedAction({ kind: "select", key: id })}
              />
            </div>
            {!activeIsSystem && (
              <PreviewBody
                previewHtml={previewHtml}
                previewSubject={previewSubject}
                eventTitle={event.title}
                senderName={senderName}
                senderAddress={senderAddress}
                loading={previewLoading}
                toolbarLabel={
                  <>
                    <i className="ti ti-eye" aria-hidden="true" /> Preview
                    {previewLoading && <span className="muted"> · Updating…</span>}
                  </>
                }
              />
            )}
          </div>
        </Card>
      )}

      {/* Stays mounted either way: unmounting it would abort the status poll of a bulk send that
          is still running when the operator opens a registration template on the Templates tab. */}
      {activeIsSystem && isActive && (
        <Card title="Send">
          <Notice variant="info">
            Registration messages are sent automatically and cannot be sent in bulk. Pick another
            template above to send.
          </Notice>
        </Card>
      )}
      <div hidden={activeIsSystem}>
        <CommunicationSendPanel
          event={event}
          eventId={eventId}
          templateId={sendTemplateId}
          snapshotMissing={editorSnapshotMissing}
          isDirty={isDirty}
        />
      </div>
    </div>
  );
}

/** The Templates tab's picker trigger: the revert of a registration mail removes the button that held the focus, and the
 * picker is where the operator goes on. */
const TEMPLATES_PICKER_ID = "communication-templates-picker";

/** Why the pencil of the picker bar is off for the open template. */
const LOCKED_EDIT_TOOLTIP = "A system email keeps its name, icon and description.";

/** Top toolbar for the Templates tab: which template is open, when it was last saved (or a
 * "Default template" badge for the virtual entry, which has no save history of its own), and
 * "New template". The template list used to live in a side rail; moving the picker up here
 * frees that width for the editor/preview split below instead of splitting the page three ways. */
function TemplatePickerBar({
  event,
  templateActionBusy,
  contentSaving,
  templates,
  activeKey,
  source,
  onEdit,
  requestDirtyProtectedAction,
}: Readonly<{
  event: EventDto;
  templateActionBusy: boolean;
  /** Content Save in flight - blocks identity Edit so metadata PATCH cannot race the PUT. */
  contentSaving: boolean;
  templates: MailTemplateListItem[];
  activeKey: string;
  source: EventTemplateDto["source"];
  onEdit: () => void;
  requestDirtyProtectedAction: (action: DirtyProtectedAction) => void;
}>) {
  const activeMeta = templates.find((t) => t.id === activeKey);
  const isDefault = isVirtualKey(activeKey) && source !== "event";
  // A template that is not saved yet has no details to edit; a registration mail and the ticket email never have: their
  // name, icon and description are the product's (the server refuses to change them).
  const fixedIdentity = activeSystemName(activeKey, templates) !== null || activeMeta?.name === "ticket" || activeKey === VIRTUAL_TICKET_KEY;
  const canEdit = !isVirtualKey(activeKey) && !fixedIdentity;
  const identityBusy = templateActionBusy || contentSaving;
  // Archive and unavailable-state reasons take precedence over the informational timestamp;
  // nesting both tooltips makes two portal bubbles appear for one disabled pencil control.
  const editTimestamp = activeMeta && canEdit && !identityBusy && !isEventArchived(event)
    ? `Last edited ${formatEventDate(activeMeta.updated_at, event.timezone)}`
    : undefined;
  return (
    <Card>
      <div className="communication-template-picker">
        <div className="communication-half-field communication-template-picker__select">
          <SearchableSelect
            id={TEMPLATES_PICKER_ID}
            label="Template"
            showLabel={false}
            placeholder="Choose a template…"
            searchPlaceholder="Search templates…"
            emptyLabel="No templates found"
            value={activeKey}
            disabled={templateActionBusy}
            options={templatePickerOptions(templates)}
            onChange={(id) => requestDirtyProtectedAction({ kind: "select", key: id })}
          />
        </div>
        {isDefault ? (
          <Badge key={activeKey} variant="neutral">Default template</Badge>
        ) : (
          activeMeta && (
            <span key={activeKey} className="communication-template-picker__meta">
              <i className="ti ti-clock" aria-hidden="true" /> Last edited{" "}
              {formatEventDate(activeMeta.updated_at, event.timezone)}
            </span>
          )
        )}
        <span className="communication-template-picker__actions">
          <Tooltip
            content={editTimestamp}
          >
            <ArchivedGuard
              event={event}
              reasonId="edit-template-reason"
              disabled={!canEdit || identityBusy}
              tooltip={canEdit ? undefined : LOCKED_EDIT_TOOLTIP}
            >
              {(guard) => (
                <button
                  type="button"
                  className="communication-template-picker__edit"
                  aria-label="Edit template"
                  onClick={onEdit}
                  {...guard}
                >
                  <i className="ti ti-pencil" aria-hidden="true" />
                </button>
              )}
            </ArchivedGuard>
          </Tooltip>
          <ArchivedGuard event={event} reasonId="new-template-reason" disabled={templateActionBusy}>
            {(guard) => (
              <Button
                variant="secondary"
                icon={<i className="ti ti-file-plus" aria-hidden="true" />}
                title="New template"
                onClick={() => requestDirtyProtectedAction({ kind: "create" })}
                {...guard}
              >
                <span className="communication-template-picker__new-label">New template</span>
              </Button>
            )}
          </ArchivedGuard>
        </span>
      </div>
    </Card>
  );
}

/** Rendered email preview: the compiled HTML in a sandboxed iframe, or a prompt to run Preview. */
/** Rendered subject + sandboxed iframe body, or the empty-state prompt - no Card wrapper, so it
 * can sit inside either its own "Preview" card (Templates tab) or the Send tab's "Message" card. */
/** The preview endpoint fills {{ticket_url}}/{{qr_image_url}} with fixed sample values
 * (packages/mail-templates/src/preview.ts `DEFAULT_SAMPLE_VARS`) so a template can be validated
 * and rendered without a real attendee - but a live https:// URL to a domain nothing actually
 * hosts renders as a broken image and a dead-end link, reading as broken rather than deliberate.
 * Swapped here for a same-origin-safe, always-rendering placeholder before the admin ever sees
 * it. Links are stripped of their `href` regardless (see makeEmailPreviewInert), so this
 * substitution is purely cosmetic - a nicer-looking dead link/image, not what makes it inert. */
const SAMPLE_TICKET_URL = "https://tickets.example.com/t/sample-token";
const SAMPLE_QR_IMAGE_URL = "https://tickets.example.com/q/sample-token.png";
/** Matches `DEFAULT_SAMPLE_VARS.email` (packages/mail-templates/src/preview.ts) - the "to"
 * address every preview is rendered for, shown in the mail-client chrome below. */
const SAMPLE_RECIPIENT_EMAIL = "alex@example.com";
/** Also used by TemplateEditorCard.tsx (lazy-loaded, see the `lazy(...)` import above) to build
 * its own illustrative sample QR chip preview - exported so that code doesn't need its own copy. */
export function svgDataUri(inner: string): string {
  return (
    "data:image/svg+xml;charset=UTF-8," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200">${inner}</svg>`,
    )
  );
}

/** Swapped into the rendered *email* preview (not the Templates tab's chip picker) in place of the
 * backend's fixed sample QR URL, which nothing actually hosts - stays an honest, clearly-labeled
 * "not a real code" placeholder on purpose, unlike the chip preview's realistic graphic. */
const SAMPLE_QR_PLACEHOLDER_DATA_URI = svgDataUri(
  '<rect width="200" height="200" fill="#f1f3f5"/>' +
    '<rect x="0.5" y="0.5" width="199" height="199" fill="none" stroke="#ced4da"/>' +
    '<text x="100" y="94" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#495057">Sample QR</text>' +
    '<text x="100" y="114" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#495057">preview only</text>',
);

function sanitizeSamplePreviewHtml(html: string): string {
  return html.split(SAMPLE_QR_IMAGE_URL).join(SAMPLE_QR_PLACEHOLDER_DATA_URI).split(SAMPLE_TICKET_URL).join("#");
}

/** True on a screen of a phone's width (the one the preview's own width choice is off on). Where the browser has no media queries (a test), it is false. */
function usePhoneScreen(): boolean {
  const query = "(max-width: 640px)";
  const read = () => typeof window.matchMedia === "function" && window.matchMedia(query).matches;
  const [phone, setPhone] = useState(read);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(query);
    const onChange = (event: MediaQueryListEvent) => setPhone(event.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return phone;
}

/** Reads like a real inbox (Gmail-style toolbar + sender row) instead of a bare subject line
 * over an iframe, so a template preview looks like an email instead of pasted markup. The
 * toolbar icons are inert chrome (no back/archive/reply destination exists here) - hidden from
 * assistive tech rather than announced as buttons that do nothing. */
function PreviewBody({
  previewHtml,
  previewSubject,
  eventTitle,
  senderName,
  senderAddress,
  toolbarLabel,
  loading = false,
}: Readonly<{
  previewHtml: string | null;
  previewSubject: string | null;
  eventTitle: string;
  /** Real configured "From" display name (Settings → Mail transport → Sender), when readable -
   * falls back to the event title so the preview never shows a blank sender. */
  senderName: string | null;
  senderAddress: string | null;
  /** Renders in place of the inert back-arrow, as real (not aria-hidden) content - lets a
   * caller (Templates tab) fold its own "Preview"/"Updating…" caption into this same bar
   * instead of stacking a second one above it. Omit to keep the plain decorative arrow. */
  toolbarLabel?: ReactNode;
  /** Shows the mail-client chrome immediately with a spinner in place of the rendered body,
   * instead of the plain empty-state text, while a preview fetch is in flight - so the card
   * itself never appears to load late, only its content does. Both tabs auto-preview on every
   * mount/template switch, so both pass this instead of swapping the whole card for a bare
   * "Loading preview…" line. */
  loading?: boolean;
}>) {
  const { scheme: colorScheme, device: chosenDevice } = useMailPreviewPrefs();
  // A phone screen is the phone width already, and the desktop width cannot be shown on it: the choice is off there, with the reason as its tooltip.
  const phoneScreen = usePhoneScreen();
  const device = phoneScreen ? "phone" : chosenDevice;
  const setColorScheme = (scheme: "light" | "dark") => setMailPreviewPrefs({ scheme });
  const setDevice = (next: "desktop" | "phone") => setMailPreviewPrefs({ device: next });
  if (!previewHtml && !loading) {
    return <div className="communication-preview-empty">Preview will appear here.</div>;
  }
  const displayName = senderName || eventTitle;
  const sampleTime = browserClockTime(new Date());
  const isDark = colorScheme === "dark";
  // Computed once per render (not inline in the iframe below) - both the srcDoc content and
  // whether to apply the whole-iframe invert filter depend on the same result, and the latter
  // must be skipped for a template that already authors its own real dark palette (see
  // forcePreviewColorScheme.ts) rather than just a cosmetic swap like a logo.
  const preview = previewHtml
    ? forcePreviewColorScheme(makeEmailPreviewInert(sanitizeSamplePreviewHtml(previewHtml)), colorScheme)
    : null;
  const applyDarkSim = isDark && !preview?.hasAuthoredDarkPalette;
  return (
    <div className={isDark ? "communication-mail-client communication-mail-client--dark" : "communication-mail-client"}>
      <div className="communication-mail-client__toolbar">
        {toolbarLabel ? (
          <span className="communication-mail-client__toolbar-label">{toolbarLabel}</span>
        ) : (
          <i className="ti ti-arrow-left" aria-hidden="true" />
        )}
        {/* Forces which side of the email's own `@media (prefers-color-scheme: dark)` rules the
         * sandboxed preview iframe renders, since there's no script inside it to react to the
         * browser's actual setting (see the Safari-vs-Brave report this was built for: two
         * browsers can disagree on `prefers-color-scheme` for the same page). The inert
         * archive/trash/reply/dots icons this toolbar used to imitate a real inbox's chrome with
         * were removed - sitting next to one real, clickable control, they read as more buttons
         * that just don't work, not as decoration. */}
        <div className="communication-mail-client__toggles">
        <Tooltip content={phoneScreen ? "On a phone the preview is the width of your screen." : undefined}>
          <span className="communication-mail-client__device-tip" tabIndex={phoneScreen ? 0 : undefined}>
        <fieldset
          className="communication-mail-client__scheme-toggle communication-mail-client__device-toggle"
          disabled={phoneScreen}
        >
          <legend className="sr-only">Preview width</legend>
          <button
            type="button"
            className="communication-mail-client__scheme-toggle-btn"
            aria-label="Desktop"
            title="Desktop width"
            aria-pressed={device === "desktop"}
            onClick={() => setDevice("desktop")}
          >
            <i className="ti ti-device-desktop" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="communication-mail-client__scheme-toggle-btn"
            aria-label="Phone"
            title="Phone width"
            aria-pressed={device === "phone"}
            onClick={() => setDevice("phone")}
          >
            <i className="ti ti-device-mobile" aria-hidden="true" />
          </button>
        </fieldset>
          </span>
        </Tooltip>
        <fieldset className="communication-mail-client__scheme-toggle">
          <legend className="sr-only">Preview color scheme</legend>
          <button
            type="button"
            className="communication-mail-client__scheme-toggle-btn"
            aria-label="Light"
            aria-pressed={colorScheme === "light"}
            onClick={() => setColorScheme("light")}
          >
            <i className="ti ti-sun" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="communication-mail-client__scheme-toggle-btn"
            aria-label="Dark"
            aria-pressed={colorScheme === "dark"}
            onClick={() => setColorScheme("dark")}
          >
            <i className="ti ti-moon" aria-hidden="true" />
          </button>
        </fieldset>
        </div>
      </div>
      <div className="communication-mail-client__subject">{previewSubject}</div>
      <div className="communication-mail-client__from">
        <span className="communication-mail-client__avatar" aria-hidden="true">
          <i className="ti ti-mail" aria-hidden="true" />
        </span>
        <div className="communication-mail-client__from-text">
          <div className="communication-mail-client__from-name">
            {displayName}
            {senderAddress && <span className="communication-mail-client__from-address"> &lt;{senderAddress}&gt;</span>}
          </div>
          <div className="communication-mail-client__to">to {SAMPLE_RECIPIENT_EMAIL}</div>
        </div>
        <div className="communication-mail-client__meta" aria-hidden="true">
          <span className="communication-mail-client__folder">
            <i className="ti ti-inbox" aria-hidden="true" /> Inbox
          </span>
          <span className="communication-mail-client__time">
            <i className="ti ti-clock" aria-hidden="true" /> {sampleTime}
          </span>
        </div>
      </div>
      {preview ? (
        <iframe
          className={`communication-preview-frame${device === "phone" ? " communication-preview-frame--phone" : ""}${applyDarkSim ? " communication-preview-frame--dark-sim" : ""}`}
          title="Email preview"
          sandbox=""
          srcDoc={preview.html}
        />
      ) : (
        <div className={`communication-preview-frame communication-preview-frame--loading${device === "phone" ? " communication-preview-frame--phone" : ""}`}>
          <Spinner label="Loading preview" />
        </div>
      )}
    </div>
  );
}

/** Templates tab's preview column - no Card wrapper (the mail-client chrome below already draws
 * its own box; wrapping it in a second one nested it inside a card-in-a-card border, per PO
 * report) and no manual refresh button, since the editor auto-previews on a debounce instead of
 * requiring a click. */
function TemplatesPreviewPanel({
  previewHtml,
  previewSubject,
  eventTitle,
  senderName,
  senderAddress,
  previewLoading,
  previewStale,
}: Readonly<{
  previewHtml: string | null;
  previewSubject: string | null;
  eventTitle: string;
  senderName: string | null;
  senderAddress: string | null;
  previewLoading: boolean;
  /** The draft has an error, so what is shown is the last version that could be drawn, not the draft. */
  previewStale: boolean;
}>) {
  const updatingStatus = previewLoading ? <span className="muted"> · Updating…</span> : null;
  const staleStatus = previewStale ? <span className="muted"> · Not updated, fix the error under the editor</span> : null;
  return (
    <div className={previewStale ? "communication-templates-preview communication-templates-preview--stale" : "communication-templates-preview"}>
      <PreviewBody
        previewHtml={previewHtml}
        previewSubject={previewSubject}
        eventTitle={eventTitle}
        senderName={senderName}
        senderAddress={senderAddress}
        loading={previewLoading}
        toolbarLabel={
          <>
            <i className="ti ti-eye" aria-hidden="true" /> Preview
            {updatingStatus}
            {staleStatus}
          </>
        }
      />
    </div>
  );
}

const INVALID_RECIPIENT_REASON_ID = "send-test-invalid-recipient-reason";

/** Test-send card: recipient email input, send button, and the last test-send result. */
function SendTestCard({
  event,
  testEmail,
  setTestEmail,
  testSending,
  editorSnapshotMissing,
  onTestSend,
  testStatus,
}: Readonly<{
  event: EventDto;
  testEmail: string;
  setTestEmail: Dispatch<SetStateAction<string>>;
  testSending: boolean;
  editorSnapshotMissing: boolean;
  onTestSend: () => Promise<void>;
  testStatus: TestSendStatus | null;
}>) {
  const recipientValid = isValidEmail(testEmail.trim());
  return (
    <Card
      title={
        <HintLabel hint="Doesn't count as a delivery to any attendee, and isn't recorded in the delivery log.">
          Send test
        </HintLabel>
      }
    >
      <div className="settings-card-stack">
        <p className="settings-card-intro">
          Sends this exact template to one address, so you can check formatting and placeholders
          before sending it to attendees.
        </p>
        <div className="mail-test-send__row">
          <div className="mail-test-send__controls">
            <Input
              label="Recipient"
              type="text"
              inputMode="email"
              value={testEmail}
              onChange={(e) => setTestEmail(e.target.value)}
              placeholder="you@example.com"
              {...NO_AUTOFILL_PROPS}
            />
            <div className="mail-test-send__send-control">
              {!recipientValid && (
                <span id={INVALID_RECIPIENT_REASON_ID} className="sr-only">
                  Enter a valid email address.
                </span>
              )}
              <ArchivedGuard event={event} reasonId="send-test-reason" disabled={editorSnapshotMissing}>
                {(guard) => (
                  <Button
                    variant="secondary"
                    icon={<i className="ti ti-send" aria-hidden="true" />}
                    onClick={() => void onTestSend()}
                    {...guard}
                    // It stays focusable (aria-disabled, not disabled) while the address is not valid, so it says why.
                    aria-describedby={
                      [guard["aria-describedby"], recipientValid ? undefined : INVALID_RECIPIENT_REASON_ID]
                        .filter(Boolean)
                        .join(" ") || undefined
                    }
                    loading={testSending}
                    loadingLabel="Sending…"
                    aria-disabled={!recipientValid}
                  >
                    Send test
                  </Button>
                )}
              </ArchivedGuard>
            </div>
          </div>
        </div>
        {testStatus && <TestSendResultPreview status={testStatus} />}
      </div>
    </Card>
  );
}

/** Same "nice report" pattern as the mail transport Send test email card (Event/Organisation
 * settings) - reuses its global .mail-preview* classes so a test-send result always looks the
 * same everywhere in the app, just without that card's transport/bounce-specific fields. */
function TestSendResultPreview({ status }: Readonly<{ status: TestSendStatus }>) {
  const isOk = status.kind === "ok";
  return (
    <output className={`mail-preview ${isOk ? "mail-preview--ok" : "mail-preview--error"}`}>
      <div className="mail-preview__head">
        <div className="mail-preview__head-main">
          <i
            className={`ti ${isOk ? "ti-circle-check" : "ti-circle-x"} mail-preview__head-icon${isOk ? "" : " mail-preview__head-icon--error"}`}
            aria-hidden="true"
          />
          <div className="mail-preview__head-text">
            <b>{status.message}</b>
            <span>to {status.email}</span>
          </div>
        </div>
      </div>
      {isOk && (
        <div className="test-mail-summary">
          <div>
            <span>Template</span>
            <b>{status.template}</b>
          </div>
          {status.subject && (
            <div>
              <span>Subject</span>
              <b>{status.subject}</b>
            </div>
          )}
        </div>
      )}
    </output>
  );
}

/** What the focus of a Retry that worked goes to once the page is there: the tab that is open. */
const COMMUNICATION_RETRY_FOCUS_TARGETS = ['[role="tab"][aria-selected="true"]'] as const;

/**
 * Inserts `token` (the caller's preferred markup - possibly a full `<mj-image>`/`<img>`
 * element) at the CodeMirror body editor's cursor, falling back to `bareToken` (always just
 * `{{name}}`) instead when the preferred markup can't safely go where the cursor actually is -
 * see `resolveMjmlInsertion` for the MJML-specific hazards this guards against. Dispatching a
 * transaction is itself synchronous and authoritative (CodeMirror has no stale-DOM/stale-
 * closure gap the way reading a controlled `<textarea>`'s state used to), so repeated rapid
 * clicks on the same chip each read the just-dispatched selection, not a stale one - the same
 * regression `insertTokenIntoField` guards against for Subject.
 */
function insertTokenIntoBody(view: EditorView, token: string, bareToken: string) {
  const value = view.state.doc.toString();
  const { from, to } = view.state.selection.main;
  const { start, end, insertion } = resolveMjmlInsertion(value, from, to, token, bareToken);

  view.dispatch({
    changes: { from: start, to: end, insert: insertion },
    selection: { anchor: start + insertion.length },
  });
  view.focus();
}

/** Admin screen for event mail template editing, preview, test-send, and delivery log.
 *
 * One event, one page: a different `:eventId` is a fresh page (its own load, editor and send forms), never the previous
 * event's templates with new data under them. */
export function CommunicationPage() {
  const { eventId } = useParams();
  // The event the route is on right now. A page that is going away reads it in its cleanup, which runs after this layout
  // effect: another id means the event was switched (what is still on its way is stale), the same id means the operator
  // simply left the page (what is on its way still says how it ended, as a toast always did).
  const routeEventIdRef = useRef(eventId);
  useLayoutEffect(() => {
    routeEventIdRef.current = eventId;
  }, [eventId]);
  if (!eventId) return <p>Missing event.</p>;
  return <CommunicationPageBody key={eventId} eventId={eventId} routeEventIdRef={routeEventIdRef} />;
}

/** Whether the address bar is on a page of another event (`/admin/events/<id>/...`). It is not on any when it is on a page that
 * belongs to no event (Users, Account), which is the operator leaving the page, not switching the event. */
function addressBarIsOnAnotherEvent(eventId: string): boolean {
  const match = /^\/admin\/events\/([^/]+)/.exec(window.location.pathname);
  return match !== null && match[1] !== encodeURIComponent(eventId);
}

function CommunicationPageBody({
  eventId,
  routeEventIdRef,
}: Readonly<{ eventId: string; routeEventIdRef: RefObject<string | undefined> }>) {
  const { event } = useOutletContext<{ event: EventDto }>();
  const { reportApiError } = useConnectionState();
  const { addToast } = useToast();

  // URL is the source of truth for the active tab (matches Organisation settings' own
  // General/Mail/.../Logs tabs) - a refresh or shared link lands back on the same tab instead
  // of always resetting to Send.
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const tab = COMMUNICATION_TAB_IDS.find((id) => id === tabParam) ?? "send";
  const setTab = useCallback(
    (next: string) => {
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev);
          if (next === "send") params.delete("tab");
          else params.set("tab", next);
          return params;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );
  const [accessDenied, setAccessDenied] = useState(false);

  const [templates, setTemplates] = useState<MailTemplateListItem[]>([]);
  const [activeKey, setActiveKey] = useState<string>(VIRTUAL_TICKET_KEY);
  const [activeTemplateName, setActiveTemplateName] = useState("ticket");
  // The view of the template card that the person chose, with the switch or by typing in the MJML. It is kept here, not in the
  // card, which is gone while another tab is open. Another template starts over; the first save of a default, which gives it a
  // row and a key of its own under the same name, does not.
  const [viewChoice, setViewChoice] = useState<EditorMode | null>(null);
  const [viewChoiceOf, setViewChoiceOf] = useState(activeTemplateName);
  if (viewChoiceOf !== activeTemplateName) {
    setViewChoiceOf(activeTemplateName);
    setViewChoice(null);
  }
  const [templateActionBusy, setTemplateActionBusy] = useState(false);
  const [editorSnapshotMissing, setEditorSnapshotMissing] = useState(false);

  const [source, setSource] = useState<EventTemplateDto["source"]>("builtin");
  const [allowedPlaceholders, setAllowedPlaceholders] = useState<string[]>([]);
  const [requiredPlaceholders, setRequiredPlaceholders] = useState<string[]>([]);
  const [imagePlaceholders, setImagePlaceholders] = useState<string[]>([]);
  // One array until the list or the template changes: the editor of the MJML builds its extensions from it, and a new array on every render
  // would reconfigure that editor each time (a preview that finished, a save) and close its search panel (Ctrl+F) with it.
  const editorPlaceholders = useMemo(
    () => allowedPlaceholders.filter((p) => !disallowedPlaceholdersForTemplate(activeTemplateName).has(p)),
    [allowedPlaceholders, activeTemplateName],
  );
  /** Resolved event/org branding (event -> organization -> ""), for the placeholder-chip hover
   * preview - fetched once on load, same for every template since it's a property of the event,
   * not of whichever template is currently open. */
  const [brandingLogoUrl, setBrandingLogoUrl] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [savedSubject, setSavedSubject] = useState("");
  const [savedBody, setSavedBody] = useState("");
  const [activeField, setActiveField] = useState<ActiveField>("body");

  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  // The shown preview is of an older draft because the draft now fails the server's check. Kept apart from
  // `validationErrors`, which a save clears: a failed save must not make the old preview look current.
  const [previewOutdated, setPreviewOutdated] = useState(false);
  const [saving, setSaving] = useState(false);
  const [overrideConfirmOpen, setOverrideConfirmOpen] = useState(false);
  const [previewSubject, setPreviewSubject] = useState<string | null>(null);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [testEmail, setTestEmail] = useState("");
  const [testStatus, setTestStatus] = useState<TestSendStatus | null>(null);
  const [testSending, setTestSending] = useState(false);

  // Loads regardless of which tab is active (not gated on tab === "log") so the "Delivery log" tab's own count badge is
  // correct as soon as the page mounts, instead of staying blank until the operator actually clicks into that tab, and keeps
  // refreshing while Live, so the count and the table, once opened, both stay current without a manual refresh.
  const deliveryLog = useDeliveryLog(eventId, reportApiError);
  const [emailBounced, setEmailBounced] = useState(0);
  const [resolvedBounceRowIds, setResolvedBounceRowIds] = useState<Set<string>>(new Set());
  const [pendingBounceRowIds, setPendingBounceRowIds] = useState<Set<string>>(new Set());
  const [senderName, setSenderName] = useState<string | null>(null);
  const [senderAddress, setSenderAddress] = useState<string | null>(null);

  const bodyRef = useRef<ReactCodeMirrorRef>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const templateSelectionSeqRef = useRef(0);
  const previewSeqRef = useRef(0);
  const createTemplateSeqRef = useRef(0);
  const deleteTemplateSeqRef = useRef(0);
  const metadataSaveSeqRef = useRef(0);
  const saveSeqRef = useRef(0);
  const createInFlightRef = useRef(false);
  const currentEventIdRef = useRef(eventId);
  /** Aborts an in-flight bounce-overview fetch when a newer one starts (mount, event switch, or
   * post-Resend/Dismiss refresh) so a late response cannot restore a stale banner. */
  const bounceOverviewAcRef = useRef<AbortController | null>(null);
  /** Latest legacy ticket snapshot; refreshed on each virtual-ticket selection and after save. */
  const legacyTemplateRef = useRef<EventTemplateDto | null>(null);

  const [dirtyConfirmOpen, setDirtyConfirmOpen] = useState(false);
  const [pendingDirtyAction, setPendingDirtyAction] = useState<DirtyProtectedAction | null>(null);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [revertConfirmOpen, setRevertConfirmOpen] = useState(false);
  /** Why a revert failed, shown in its confirmation (the dialog has the focus, so the error belongs in it). */
  const [revertError, setRevertError] = useState<string | null>(null);
  const revertButtonRef = useRef<HTMLButtonElement>(null);
  /** Counts the reverts that have ended. The Revert button is gone with the row and the focus with it, and the picker, where
   * the operator goes on, is still off (the page is busy) until the page has drawn the end of the revert: so it takes the
   * focus from an effect, once that is on screen, not from the revert itself (a timer there beat the render in Chrome). */
  const [pickerFocusRequests, setPickerFocusRequests] = useState(0);
  useEffect(() => {
    if (pickerFocusRequests > 0) document.getElementById(TEMPLATES_PICKER_ID)?.focus();
  }, [pickerFocusRequests]);

  const isDirty = isTemplateDirty({ subject, body }, { subject: savedSubject, body: savedBody });
  const localConfirmOpen =
    dirtyConfirmOpen ||
    editModalOpen ||
    createDialogOpen ||
    overrideConfirmOpen ||
    revertConfirmOpen;

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      isDirty &&
      !localConfirmOpen &&
      currentLocation.pathname !== nextLocation.pathname,
  );

  const templatePayload = useCallback(
    () => ({
      subject_template: subject,
      body_template: body,
    }),
    [subject, body],
  );

  /** Payload for Send-tab preview / anything that must match bulk send (saved template only). */
  const savedTemplatePayload = useCallback(
    () => ({
      subject_template: savedSubject,
      body_template: savedBody,
    }),
    [savedSubject, savedBody],
  );

  const applyLegacyTemplate = useCallback((data: EventTemplateSourceDto, name = "ticket") => {
    setEditorSnapshotMissing(false);
    setSource(data.source);
    setSubject(data.subject_template);
    setBody(data.body_template);
    setSavedSubject(data.subject_template);
    setSavedBody(data.body_template);
    setActiveTemplateName(name);
  }, []);

  const applyDetailTemplate = useCallback((detail: {
    name: string;
    subject_template: string;
    body_template: string;
  }) => {
    setEditorSnapshotMissing(false);
    setSource("event");
    setActiveTemplateName(detail.name);
    setSubject(detail.subject_template);
    setBody(detail.body_template);
    setSavedSubject(detail.subject_template);
    setSavedBody(detail.body_template);
  }, []);

  const loadTemplateSelection = useCallback(
    async (key: string): Promise<TemplateSelectionLoad> => {
      if (key === VIRTUAL_TICKET_KEY) {
        legacyTemplateRef.current = await fetchEventTemplate(eventId);
        return { kind: "legacy", name: "ticket", data: legacyTemplateRef.current };
      }
      const systemName = virtualSystemName(key);
      if (systemName) {
        return { kind: "legacy", name: systemName, data: await fetchEventSystemTemplate(eventId, systemName) };
      }
      const detail = await fetchEventTemplateById(eventId, key);
      return { kind: "detail", data: detail };
    },
    [eventId],
  );

  const applyLoadedTemplateSelection = useCallback(
    (key: string, result: TemplateSelectionLoad) => {
      if (result.kind === "legacy") applyLegacyTemplate(result.data, result.name);
      else applyDetailTemplate(result.data);
      setActiveKey(key);
    },
    [applyDetailTemplate, applyLegacyTemplate],
  );

  const applySelectTemplate = useCallback(
    async (key: string) => {
      if (!eventId || (key === activeKey && !editorSnapshotMissing)) return;
      const seq = ++templateSelectionSeqRef.current;
      setValidationErrors([]);
      setPreviewOutdated(false);
      // Deliberately NOT clearing previewSubject/previewHtml here - the previously-rendered
      // template stays on screen (stale but not wrong) until the new one's own preview replaces
      // it a moment later, instead of the whole mail-client box collapsing to an empty state on
      // every switch (PO report: felt broken, especially since there's no manual Preview button
      // to click anymore to bring it back).
      setTemplateActionBusy(true);
      try {
        const result = await loadTemplateSelection(key);
        if (seq !== templateSelectionSeqRef.current) return;
        applyLoadedTemplateSelection(key, result);
      } catch (err) {
        if (seq !== templateSelectionSeqRef.current) return;
        const fallback = "Could not load template.";
        if (err instanceof ApiError) {
          reportApiError(err.status);
          addToast(operatorApiErrorMessage(err, fallback), "error");
        } else {
          addToast(fallback, "error");
        }
      } finally {
        if (seq === templateSelectionSeqRef.current) {
          setTemplateActionBusy(false);
        }
      }
    },
    [activeKey, applyLoadedTemplateSelection, editorSnapshotMissing, eventId, loadTemplateSelection, reportApiError, addToast],
  );

  const executeCreateTemplate = async (label: string) => {
    if (!eventId || createInFlightRef.current) return;
    createInFlightRef.current = true;
    const seq = ++createTemplateSeqRef.current;
    setTemplateActionBusy(true);
    try {
      const created = await createEventTemplate(eventId, { label });
      if (seq !== createTemplateSeqRef.current) return;
      setTemplates((prev) => sortTemplates([...prev, created]));
      applyDetailTemplate(created);
      setActiveKey(created.id);
      setCreateDialogOpen(false);
    } catch (err) {
      if (seq !== createTemplateSeqRef.current) return;
      const fallback = "Create failed.";
      if (err instanceof ApiError) {
        reportApiError(err.status);
        addToast(operatorApiErrorMessage(err, fallback), "error");
      } else {
        addToast(fallback, "error");
      }
    } finally {
      createInFlightRef.current = false;
      if (seq === createTemplateSeqRef.current) {
        setTemplateActionBusy(false);
      }
    }
  };

  const executeDeleteTemplate = useCallback(async (templateId: string) => {
    const scopeEventId = eventId;
    if (!scopeEventId) return;
    const seq = ++deleteTemplateSeqRef.current;
    const deletedWasActive = templateId === activeKey;
    setTemplateActionBusy(true);
    try {
      await deleteEventTemplate(scopeEventId, templateId);
      if (isDeleteStale(seq, scopeEventId, deleteTemplateSeqRef.current, currentEventIdRef.current)) return;

      const items = await fetchEventTemplates(scopeEventId);
      if (isDeleteStale(seq, scopeEventId, deleteTemplateSeqRef.current, currentEventIdRef.current)) return;

      setTemplates(items);
      setEditModalOpen(false);

      if (!deletedWasActive) return;

      const ticket = items.find((t) => t.name === "ticket");
      if (!ticket) {
        await recoverLegacyAfterDelete({
          scopeEventId,
          seq,
          deleteTemplateSeqRef,
          currentEventIdRef,
          legacyTemplateRef,
          applyLegacyTemplate,
          setActiveKey,
          addToast,
        });
        return;
      }
      await recoverTicketAfterDelete({
        ticket,
        seq,
        scopeEventId,
        deleteTemplateSeqRef,
        currentEventIdRef,
        applyDetailTemplate,
        setActiveKey,
        setEditorSnapshotMissing,
        setSubject,
        setBody,
        setSavedSubject,
        setSavedBody,
        setValidationErrors,
        setPreviewOutdated,
        setPreviewSubject,
        setPreviewHtml,
        reportApiError,
        addToast,
      });
    } catch (err) {
      if (isDeleteStale(seq, scopeEventId, deleteTemplateSeqRef.current, currentEventIdRef.current)) return;
      if (err instanceof ApiError) {
        reportApiError(err.status);
        addToast(mailTemplateDeleteErrorMessage(err), "error");
      } else {
        addToast("Delete failed.", "error");
      }
    } finally {
      if (seq === deleteTemplateSeqRef.current) {
        setTemplateActionBusy(false);
      }
    }
  }, [activeKey, applyDetailTemplate, applyLegacyTemplate, eventId, reportApiError, addToast]);

  /** Reverts the open registration mail to its default: deletes its row (the server records it), then opens the default the
   * event resolves now in the place of the row. */
  const executeRevertSystemTemplate = useCallback(async () => {
    const scopeEventId = eventId;
    const row = templates.find((t) => t.id === activeKey);
    // The revert button exists only for a system template that is open; the row is there.
    /* v8 ignore if */
    if (!row || !isSystemTemplateName(row.name)) return;
    const name = row.name;
    const seq = ++deleteTemplateSeqRef.current;
    setTemplateActionBusy(true);
    setRevertError(null);
    const result = await revertSystemTemplateRow(scopeEventId, row.id, name);
    if (isDeleteStale(seq, scopeEventId, deleteTemplateSeqRef.current, currentEventIdRef.current)) return;
    if (result.kind === "reverted") {
      setTemplates(result.items);
      applyLegacyTemplate(result.defaults, name);
      setActiveKey(virtualSystemKey(name));
      setValidationErrors([]);
      setRevertConfirmOpen(false);
      addToast("Reverted to the default text.", "success");
      setPickerFocusRequests((count) => count + 1);
    } else {
      if (result.err instanceof ApiError) reportApiError(result.err.status);
      if (result.kind === "refresh_failed") {
        // The mail is on its default already; only this page is behind.
        setRevertConfirmOpen(false);
        addToast("The default text is back, but this page could not be refreshed. Reload it.", "warning");
      } else {
        setRevertError(revertErrorMessage(result.err));
      }
    }
    setTemplateActionBusy(false);
  }, [activeKey, applyLegacyTemplate, eventId, reportApiError, addToast, templates]);

  const runDirtyProtectedAction = useCallback(
    (action: DirtyProtectedAction) => {
      if (action.kind === "select") {
        void applySelectTemplate(action.key);
        return;
      }
      if (action.kind === "delete") {
        void executeDeleteTemplate(action.templateId);
        return;
      }
      setCreateDialogOpen(true);
    },
    [applySelectTemplate, executeDeleteTemplate],
  );

  const requestDirtyProtectedAction = useCallback(
    (action: DirtyProtectedAction) => {
      if (!eventId) return;
      if (action.kind === "select" && action.key === activeKey && !editorSnapshotMissing) return;
      if (action.kind === "delete" && action.name === "ticket") return;
      if (isDirty) {
        setPendingDirtyAction(action);
        setDirtyConfirmOpen(true);
        return;
      }
      runDirtyProtectedAction(action);
    },
    [activeKey, editorSnapshotMissing, eventId, isDirty, runDirtyProtectedAction],
  );

  const executeSaveTemplateMetadata = useCallback(
    async (templateId: string, draft: { label: string; icon: string | null; description: string | null }) => {
      const scopeEventId = eventId;
      if (!scopeEventId || saving) return;
      const seq = ++metadataSaveSeqRef.current;
      setTemplateActionBusy(true);
      try {
        const updated = await updateEventTemplateMetadata(scopeEventId, templateId, draft);
        if (isDeleteStale(seq, scopeEventId, metadataSaveSeqRef.current, currentEventIdRef.current)) return;
        setTemplates((prev) => sortTemplates(prev.map((t) => (t.id === templateId ? updated : t))));
        setEditModalOpen(false);
        addToast("Template updated.", "success");
      } catch (err) {
        if (isDeleteStale(seq, scopeEventId, metadataSaveSeqRef.current, currentEventIdRef.current)) return;
        const fallback = "Update failed.";
        if (err instanceof ApiError) {
          reportApiError(err.status);
          addToast(operatorApiErrorMessage(err, fallback), "error");
        } else {
          addToast(fallback, "error");
        }
      } finally {
        if (seq === metadataSaveSeqRef.current) {
          setTemplateActionBusy(false);
        }
      }
    },
    [eventId, reportApiError, addToast, saving],
  );

  const sendTemplateId = resolveSendTemplateId(editorSnapshotMissing, activeKey, templates);

  useEffect(
    () => () => {
      // The page is keyed by its event, so an instance never sees its id change: it is replaced. When the event was switched,
      // what is still on its way (a save, a delete, a preview, a template that was being opened) is stale from here on, and
      // says nothing (no toast) about an event that is no longer on screen. When the operator just left the page, it is not:
      // a delete that fails after they have gone still says so. A route that moves to another event's Communication page
      // re-renders `CommunicationPage`, which updates the ref; one that goes straight to another event's other page (its
      // Overview) unmounts the page without a re-render, so the address bar, which the router has already moved, tells.
      if (routeEventIdRef.current === eventId && !addressBarIsOnAnotherEvent(eventId)) return;
      saveSeqRef.current += 1;
      deleteTemplateSeqRef.current += 1;
      previewSeqRef.current += 1;
      metadataSaveSeqRef.current += 1;
      templateSelectionSeqRef.current += 1;
      createTemplateSeqRef.current += 1;
    },
    [eventId, routeEventIdRef],
  );

  // The first read of the page (the templates, the event's ticket template and the template that opens in the editor):
  // nothing is drawn for 200ms, then the header and tabs with the open tab's own placeholder, an error with a busy Retry
  // after a failure (or 30 seconds without an answer).
  const pageRef = useRef<HTMLDivElement>(null);
  const errorHadFocusRef = useRef(false);
  const firstLoad = usePanelLoad({
    fetch: async (signal) => {
      try {
        const [items, data] = await Promise.all([fetchEventTemplates(eventId, signal), fetchEventTemplate(eventId, signal)]);
        const ticket = items.find((t) => t.name === "ticket");
        const detail = ticket ? await fetchEventTemplateById(eventId, ticket.id, signal) : null;
        return { items, data, ticket, detail };
      } catch (err) {
        return await failInitialTemplateLoad(err, reportApiError, setAccessDenied);
      }
    },
    apply: ({ items, data, ticket, detail }) => {
      legacyTemplateRef.current = data;
      setTemplates(items);
      setAllowedPlaceholders(data.allowed_placeholders.filter((p) => !HIDDEN_PLACEHOLDERS.has(p)));
      setRequiredPlaceholders(data.required_url_placeholders);
      setImagePlaceholders(data.image_placeholders);
      setBrandingLogoUrl(data.logo_url);
      if (ticket && detail) {
        setActiveKey(ticket.id);
        applyDetailTemplate(detail);
      } else {
        setActiveKey(VIRTUAL_TICKET_KEY);
        applyLegacyTemplate(data);
      }
      setValidationErrors([]);
      setPreviewOutdated(false);
      setPreviewSubject(null);
      setPreviewHtml(null);
    },
    fallback: "Could not load template.",
  });

  useLayoutEffect(() => {
    setEmailBounced(0);
    setResolvedBounceRowIds(new Set());
    setPendingBounceRowIds(new Set());
  }, [eventId]);

  const loadEmailBounced = useCallback(() => {
    if (!eventId) return;
    const requestedEventId = eventId;
    bounceOverviewAcRef.current?.abort();
    const ac = new AbortController();
    bounceOverviewAcRef.current = ac;
    void fetchEventOverview(requestedEventId, ac.signal)
      .then((data) => {
        if (ac.signal.aborted) return;
        if (currentEventIdRef.current !== requestedEventId) return;
        setEmailBounced(data.email_bounced);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (ac.signal.aborted) return;
        if (currentEventIdRef.current !== requestedEventId) return;
        setEmailBounced(0);
        if (err instanceof ApiError) {
          reportApiError(err.status);
        }
      });
  }, [eventId, reportApiError]);

  useEffect(() => {
    loadEmailBounced();
    return () => {
      bounceOverviewAcRef.current?.abort();
    };
  }, [loadEmailBounced]);

  // Preview's sender row shows the real configured "From" - falls back to the event title
  // (previous behavior) if mail settings can't be read, e.g. an operator role without access
  // to Settings - this is decorative, not worth surfacing as an error.
  useEffect(() => {
    if (!eventId) return;
    const ac = new AbortController();
    void fetchEventMailSettings(eventId, ac.signal)
      .then((data) => {
        if (ac.signal.aborted) return;
        setSenderName(data.fields.fromName.value?.trim() || null);
        setSenderAddress(data.fields.fromAddress.value?.trim() || null);
      })
      .catch(() => {
        if (ac.signal.aborted) return;
        setSenderName(null);
        setSenderAddress(null);
      });
    return () => ac.abort();
  }, [eventId]);

  useEffect(() => {
    if (!isDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  /** Insert a token at the Subject input's cursor, then move the cursor to right after it.
   *
   * Reads and writes the actual DOM element's `value`/selection synchronously (not the React
   * state closure or a `requestAnimationFrame`-deferred selection restore) so that clicking a
   * placeholder chip multiple times in a row — even faster than React can re-render between
   * clicks — always appends after the previous insertion instead of silently overwriting it or
   * splicing into the middle of it. Previously, reading `el.selectionStart` and the `subject`
   * state at click time could both be stale if a prior click's state update and rAF-scheduled
   * cursor move hadn't been committed yet, causing rapid repeated clicks to insert at the same
   * stale position. Setting `el.value`/selection directly keeps every insertion's start position
   * accurate regardless of click timing, since React skips touching the DOM value/selection of a
   * controlled input when they already match its state. Subjects are plain text, so no MJML-
   * hazard redirect is needed here - see `insertTokenIntoBody` below for the body field's
   * equivalent, which dispatches a CodeMirror transaction instead (equally synchronous/
   * authoritative, so it shares the same rapid-click guarantee without needing this DOM dance).
   */
  function insertTokenIntoField(
    el: HTMLInputElement | null,
    token: string,
    setValue: (value: string) => void,
  ) {
    if (!el) return;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;

    const newValue = insertAtCursor(el.value, token, start, end);
    const newCursorPos = start + token.length;
    el.value = newValue;
    el.setSelectionRange(newCursorPos, newCursorPos);
    el.focus();
    setValue(newValue);
  }

  const insertPlaceholder = (name: string) => {
    // Subjects are plain text (no HTML rendering), so always insert the bare token there. In the
    // body, an image placeholder gets a ready-to-use image element instead of a bare token:
    // {{logo_url}} alone never displays a picture, it needs to be an <img>/<mj-image> src. A
    // wallet placeholder similarly gets a ready-made badge button (the real Apple/Google badge
    // image, linked to the placeholder) instead of a bare token nobody would otherwise turn into
    // a clickable button by hand.
    const bareToken = `{{${name}}}`;
    const token =
      activeField === "body"
        ? bodyPlaceholderInsert(name, imagePlaceholders)
        : bareToken;
    if (activeField === "subject") {
      insertTokenIntoField(subjectRef.current, token, setSubject);
      return;
    }
    const view = bodyRef.current?.view;
    if (!view) return;
    insertTokenIntoBody(view, token, bareToken);
  };

  const runPreview = async (payload: { subject_template: string; body_template: string }) => {
    if (!eventId || editorSnapshotMissing) return;
    const scopeEventId = eventId;
    const seq = ++previewSeqRef.current;
    setPreviewLoading(true);
    setValidationErrors([]);
    try {
      const data = await previewOpenTemplate(scopeEventId, activeKey, payload);
      if (isDeleteStale(seq, scopeEventId, previewSeqRef.current, currentEventIdRef.current)) return;
      setPreviewSubject(data.subject);
      setPreviewHtml(data.html);
      setPreviewOutdated(false);
    } catch (err) {
      if (isDeleteStale(seq, scopeEventId, previewSeqRef.current, currentEventIdRef.current)) return;
      // Deliberately NOT clearing previewSubject/previewHtml here - same reasoning as
      // applySelectTemplate's own comment: the last successful preview stays on screen (stale
      // but not wrong) instead of the whole mail-client box collapsing to empty text every time
      // a keystroke makes the draft briefly invalid (PO report: the mail-client imitation must
      // never disappear - the validation error below the editor is the right place for this).
      if (err instanceof TemplateValidationError) {
        setValidationErrors(err.errors);
        setPreviewOutdated(true);
      } else {
        const fallback = "Preview failed.";
        if (err instanceof ApiError) {
          reportApiError(err.status);
          addToast(operatorApiErrorMessage(err, fallback), "error");
        } else {
          addToast(fallback, "error");
        }
      }
    } finally {
      if (seq === previewSeqRef.current) setPreviewLoading(false);
    }
  };

  /** Templates tab: live draft preview (what the editor currently holds). */
  const handlePreview = async () => {
    await runPreview(templatePayload());
  };

  /** Send tab: last-saved snapshot only - bulk/test send never use the unsaved draft. */
  const handleSendPreview = async () => {
    await runPreview(savedTemplatePayload());
  };

  // Templates tab: live preview instead of click-to-preview, debounced so rapid typing fires one
  // render request after a pause rather than one per keystroke. Only while that tab is actually
  // open - the Send tab already gets its own immediate (non-debounced) preview-on-template-switch
  // effect inside SendTab itself, since there's no draft being typed there to debounce against.
  // Not before the page has read its templates: the tabs are on screen while it waits or after it failed, and a preview of
  // the blank draft would fail over the placeholder or the error.
  const pageReady = firstLoad.gate.showContent && firstLoad.error === null;
  useEffect(() => {
    if (tab !== "templates" || editorSnapshotMissing || !pageReady) return;
    const t = window.setTimeout(() => {
      void handlePreview();
    }, 500);
    return () => window.clearTimeout(t);
    // handlePreview closes over live subject/body/activeKey state and is a fresh function
    // every render (same reasoning as SendTab's own preview-on-switch effect) - only these
    // primitives should actually restart the debounce timer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, subject, body, activeKey, editorSnapshotMissing, pageReady]);

  const toastSaveFailure = (err: unknown) => {
    const fallback = "Save failed.";
    if (err instanceof ApiError) {
      reportApiError(err.status);
      addToast(operatorApiErrorMessage(err, fallback), "error");
    } else {
      addToast(fallback, "error");
    }
  };

  const performSave = async () => {
    if (!eventId || templateActionBusy) return;
    // A save that ends after the event was switched says nothing: it is not about the event on screen.
    const seq = ++saveSeqRef.current;
    setValidationErrors([]);
    setSaving(true);
    const systemName = virtualSystemName(activeKey);
    try {
      if (activeKey === VIRTUAL_TICKET_KEY) {
        await saveEventTemplate(eventId, templatePayload());
        legacyTemplateRef.current = await fetchEventTemplate(eventId);
        const items = await fetchEventTemplates(eventId);
        setTemplates(items);
        const ticket = items.find((t) => t.name === "ticket");
        if (ticket) {
          setActiveKey(ticket.id);
          const detail = await fetchEventTemplateById(eventId, ticket.id);
          applyDetailTemplate(detail);
        } else {
          applyLegacyTemplate(legacyTemplateRef.current);
        }
      } else if (systemName) {
        // The first save of a registration mail that ran on the default: it becomes a row, and the entry for the default
        // is replaced by it in the picker.
        const saved = await saveEventSystemTemplate(eventId, systemName, templatePayload());
        applyDetailTemplate(saved);
        setTemplates((prev) =>
          sortTemplates([...prev.filter((t) => t.id !== saved.id), templateListItemFromDetail(saved)]),
        );
        setActiveKey(saved.id);
      } else {
        const saved = await saveEventTemplateById(eventId, activeKey, templatePayload());
        applyDetailTemplate(saved);
        setTemplates((prev) =>
          sortTemplates(prev.map((t) => (t.id === activeKey ? templateListItemFromDetail(saved) : t))),
        );
      }
      if (seq !== saveSeqRef.current) return;
      addToast("Template saved.", "success");
    } catch (err) {
      if (seq !== saveSeqRef.current) return;
      if (err instanceof TemplateValidationError) {
        setValidationErrors(err.errors);
      } else {
        toastSaveFailure(err);
      }
    } finally {
      setSaving(false);
      setOverrideConfirmOpen(false);
    }
  };

  const handleSave = () => {
    if (!eventId || editorSnapshotMissing) return;
    if (isVirtualKey(activeKey) && source !== "event") {
      setOverrideConfirmOpen(true);
      return;
    }
    void performSave();
  };

  const overrideConfirmMessage =
    source === "organization"
      ? "This will create an event-specific template override (replacing the organization template for this event). Continue?"
      : "This will create an event-specific template override (replacing the default template for this event). Continue?";

  const handleTestSend = async () => {
    // SendTestCard already disables the button while the editor snapshot is missing; eventId is
    // always present on this routed page. No extra guard here - it would be an untestable
    // defensive branch that Codecov flags as a forever-false partial.
    // Snapshotted once so the result below always reports the address this request actually
    // used, even if the operator edits the field again while the request is in flight or after
    // it resolves.
    const submittedEmail = testEmail.trim();
    setTestStatus(null);
    setTestSending(true);
    try {
      const result = await testSendOpenTemplate(eventId, activeKey, { to: submittedEmail });
      if (result.status === "sent") {
        setTestStatus({
          kind: "ok",
          message: "Test email sent.",
          template: resolveTestSendTemplateLabel(activeKey, templates),
          subject: testSendReportedSubject(isDirty, previewSubject),
          email: submittedEmail,
        });
      } else {
        setTestStatus({ kind: "error", message: result.error ?? "Send failed.", email: submittedEmail });
      }
    } catch (err) {
      if (err instanceof ApiError) {
        reportApiError(err.status);
        const message =
          err.status === 400 && hasApiErrorCode(err, "validation_failed")
            ? "Enter a valid email address."
            : operatorApiErrorMessage(err, "Send failed.");
        setTestStatus({ kind: "error", message, email: submittedEmail });
      } else {
        setTestStatus({ kind: "error", message: "Send failed.", email: submittedEmail });
      }
    } finally {
      setTestSending(false);
    }
  };

  useFocusAfterPageRetry(Boolean(firstLoad.error), true, pageRef, errorHadFocusRef, COMMUNICATION_RETRY_FOCUS_TARGETS);

  if (!firstLoad.gate.showContent) {
    return (
      <div ref={pageRef} className="screen">
        <CommunicationHeader tab={tab} onTabChange={setTab} />
        <CommunicationSkeleton tab={tab} held={!firstLoad.gate.showIndicator} slow={firstLoad.slow} />
      </div>
    );
  }
  if (firstLoad.error) {
    return (
      <div ref={pageRef} className="screen">
        <CommunicationHeader tab={tab} onTabChange={setTab} />
        <PageRetryPanel label="Communication" errorHadFocusRef={errorHadFocusRef}>
          <PanelLoadError
            cardTitle="Communication"
            title={accessDenied ? "You do not have access to this event" : "Could not load template"}
            message={accessDenied ? "You do not have access to this event." : firstLoad.error}
            retrying={firstLoad.retrying}
            onRetry={firstLoad.retry}
          />
        </PageRetryPanel>
      </div>
    );
  }

  // The operator's own templates: every saved one, plus the virtual "Ticket email" entry when
  // there's no explicit "ticket" override yet - that virtual entry is a real, selectable,
  // sendable template from the operator's point of view even though it has no
  // MailTemplateListItem row of its own. The four registration mails are the product's, always
  // there whether they have a row or not, so they are not counted: the number would otherwise
  // change the moment one of them is saved.
  const ownTemplates = templates.filter((t) => !isSystemTemplateName(t.name));
  const templateTabCount = ownTemplates.length + (templates.some((t) => t.name === "ticket") ? 0 : 1);

  const activeTemplateMeta = templates.find((t) => t.id === activeKey) ?? null;
  const activeSystem = activeSystemName(activeKey, templates);

  return (
    <div ref={pageRef} className="screen">
      <CommunicationHeader
        tab={tab}
        onTabChange={setTab}
        templatesLabel={isDirty ? "Templates *" : "Templates"}
        // Always ≥ 1: an empty list still counts the virtual inherited ticket row.
        templatesCount={templateTabCount}
        deliveryTotal={deliveryLog.total}
      />

      {/* The notice and the panel under the tab strip are one stack, so its gap spaces the notice from both sides (communication.css). */}
      <div className="communication-panels">
        <EmailBounceBanner
          count={emailBounced}
          onViewLog={() => {
            setTab("log");
            deliveryLog.showBounced();
          }}
        />

        {/* Keep Send mounted while other tabs are open so an in-flight bulk-send poll is not torn
            down (and the form reset) when the operator briefly opens Templates or Delivery log. */}
        <div hidden={tab !== "send"}>
          <SendTab
            event={event}
            templates={templates}
            activeKey={activeKey}
            requestDirtyProtectedAction={requestDirtyProtectedAction}
            eventId={eventId}
            sendTemplateId={sendTemplateId}
            editorSnapshotMissing={editorSnapshotMissing}
            isDirty={isDirty}
            isActive={tab === "send"}
            savedSubject={savedSubject}
            savedBody={savedBody}
            previewHtml={previewHtml}
            previewSubject={previewSubject}
            previewLoading={previewLoading}
            senderName={senderName}
            senderAddress={senderAddress}
            onPreview={handleSendPreview}
          />
        </div>

        {/* Same reasoning as the Send tab above: keep mounted so an in-flight wallet-message send
            poll survives a brief detour to another tab. */}
        <div hidden={tab !== "wallets"}>
          <WalletsTab event={event} eventId={eventId} />
        </div>

        {tab === "templates" && (
          <div className="communication-templates-tab">
            <TemplatePickerBar
              event={event}
              templateActionBusy={templateActionBusy}
              contentSaving={saving}
              templates={templates}
              activeKey={activeKey}
              source={source}
              onEdit={() => setEditModalOpen(true)}
              requestDirtyProtectedAction={requestDirtyProtectedAction}
            />

            <div className="communication-templates-split">
              <Suspense fallback={<TemplateEditorFallback ticket={activeTemplateName === "ticket"} />}>
                <TemplateEditorCard
                  event={event}
                  activeKey={activeKey}
                  activeTemplateName={activeTemplateName}
                  allowedPlaceholders={editorPlaceholders}
                  imagePlaceholders={imagePlaceholders}
                  // Backend only enforces ticket_url/qr_image_url for the "ticket" template
                  // (see requireTicketPlaceholders, communication-api-routes.ts), and the link in the
                  // confirmation mail for that mail - the "required" chip outline should follow that,
                  // not apply to every other template's editor too.
                  requiredPlaceholders={
                    activeTemplateName === "ticket"
                      ? requiredPlaceholders
                      : [...requiredPlaceholdersForTemplate(activeTemplateName)]
                  }
                  canRevert={activeSystem !== null && !isVirtualKey(activeKey)}
                  onRevert={() => setRevertConfirmOpen(true)}
                  revertButtonRef={revertButtonRef}
                  onInsertPlaceholder={insertPlaceholder}
                  brandingLogoUrl={brandingLogoUrl}
                  subjectRef={subjectRef}
                  subject={subject}
                  setSubject={setSubject}
                  activeField={activeField}
                  setActiveField={setActiveField}
                  viewChoice={viewChoice}
                  setViewChoice={setViewChoice}
                  editorSnapshotMissing={editorSnapshotMissing}
                  bodyRef={bodyRef}
                  body={body}
                  savedBody={savedBody}
                  setBody={setBody}
                  validationErrors={validationErrors}
                  saving={saving}
                  templateActionBusy={templateActionBusy}
                  isDirty={isDirty}
                  onSave={handleSave}
                />
              </Suspense>

              <TemplatesPreviewPanel
                previewHtml={previewHtml}
                previewSubject={previewSubject}
                eventTitle={event.title}
                senderName={senderName}
                senderAddress={senderAddress}
                previewLoading={previewLoading}
                previewStale={previewOutdated}
              />
            </div>

            <SendTestCard
              event={event}
              testEmail={testEmail}
              setTestEmail={setTestEmail}
              testSending={testSending}
              editorSnapshotMissing={editorSnapshotMissing}
              onTestSend={handleTestSend}
              testStatus={testStatus}
            />
          </div>
        )}

        {tab === "log" && (
          <DeliveryLogTab
            eventId={eventId}
            log={deliveryLog}
            // A registration mail is never in the Delivery log, so it is not a template to filter it by.
            templates={ownTemplates}
            resolvedBounceRowIds={resolvedBounceRowIds}
            onBounceRowResolved={(rowId) => setResolvedBounceRowIds((prev) => new Set(prev).add(rowId))}
            pendingBounceRowIds={pendingBounceRowIds}
            onBounceRowPendingChange={(rowId, pending) =>
              setPendingBounceRowIds((prev) => {
                const next = new Set(prev);
                if (pending) next.add(rowId);
                else next.delete(rowId);
                return next;
              })
            }
            onBounceHandled={loadEmailBounced}
            archived={isEventArchived(event)}
          />
        )}
      </div>

      <ConfirmDialog
        open={dirtyConfirmOpen}
        title="Discard unsaved changes?"
        message="You have unsaved template changes. Continuing will discard them."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => {
          setDirtyConfirmOpen(false);
          const action = pendingDirtyAction;
          setPendingDirtyAction(null);
          if (action) runDirtyProtectedAction(action);
        }}
        onCancel={() => {
          setDirtyConfirmOpen(false);
          setPendingDirtyAction(null);
        }}
      />
      <EditTemplateModal
        open={editModalOpen}
        template={activeTemplateMeta}
        lastEdited={
          activeTemplateMeta ? formatEventDate(activeTemplateMeta.updated_at, event.timezone) : null
        }
        busy={templateActionBusy || saving}
        onClose={() => {
          if (templateActionBusy || saving) return;
          setEditModalOpen(false);
        }}
        onSave={(templateId, draft) => void executeSaveTemplateMetadata(templateId, draft)}
        onDelete={(templateId) => {
          const name = activeTemplateMeta?.name ?? "";
          requestDirtyProtectedAction({ kind: "delete", templateId, name });
        }}
      />
      <CreateTemplateDialog
        open={createDialogOpen}
        busy={templateActionBusy}
        onClose={() => {
          if (templateActionBusy) return;
          setCreateDialogOpen(false);
        }}
        onCreate={(label) => void executeCreateTemplate(label)}
      />
      <ConfirmDialog
        open={overrideConfirmOpen}
        title="Create event template override"
        message={overrideConfirmMessage}
        confirmLabel="Continue"
        loading={saving}
        onCancel={() => setOverrideConfirmOpen(false)}
        onConfirm={() => void performSave()}
      />
      <ConfirmDialog
        open={revertConfirmOpen}
        title="Revert to the default text?"
        message="The text you saved for this email is discarded, unsaved changes included, and this event uses the default text again. This can't be undone."
        confirmLabel="Revert to default"
        loading={templateActionBusy}
        errorMessage={revertError}
        onCancel={() => {
          setRevertConfirmOpen(false);
          setRevertError(null);
          revertButtonRef.current?.focus();
        }}
        onConfirm={() => void executeRevertSystemTemplate()}
      />
      <ConfirmDialog
        open={blocker.state === "blocked" && !localConfirmOpen}
        title="Discard unsaved changes?"
        message="You have unsaved template changes. They will be lost if you leave this page."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => blocker.proceed?.()}
        onCancel={() => blocker.reset?.()}
      />
    </div>
  );
}
