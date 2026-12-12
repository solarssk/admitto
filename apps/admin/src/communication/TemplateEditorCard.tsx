import {
  useCallback,
  useMemo,
  useRef,
  useState,
  useEffect,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import CodeMirror, {
  EditorView,
  keymap,
  tooltips,
  type ReactCodeMirrorRef,
} from "@uiw/react-codemirror";
import { html } from "@codemirror/lang-html";
import { placeholderHighlightViewPlugin } from "./placeholderHighlightViewPlugin.js";
import { createUnknownPlaceholderLinter } from "./placeholderUnknownLint.js";
import { createPlaceholderAutocomplete, placeholderBracesConfig } from "./placeholderAutocomplete.js";
import { Button, Card, EmptyState, Input, Notice, Tooltip } from "@admitto/ui";
import type { EventDto } from "../api/types.js";
import { ARCHIVED_ACTION_TOOLTIP, ArchivedGuard, isEventArchived } from "../components/ArchivedGuard.js";
import { CODE_EDITOR_BASIC_SETUP } from "../components/codeEditorSetup.js";
import { Reveal } from "../components/Reveal.js";
import { Segmented } from "../components/Segmented.js";
import "./communication.css";
import { ChipPreview } from "./ChipPreview.js";
import { InsertVariableMenu } from "./InsertVariableMenu.js";
import { parseMailMjml } from "./mailDoc.js";
import { MailWriteEditor, type MailWriteHandle } from "./write/MailWriteEditor.js";
import {
  HIDDEN_PLACEHOLDERS,
  WALLET_PLACEHOLDERS,
  bodyPlaceholderInsert,
  placeholderDescription,
  svgDataUri,
  type ActiveField,
  type EditorMode,
} from "../pages/CommunicationPage.js";

/** Groups the insert-placeholder chips into readable sections instead of one long flat row -
 * a custom asset token (name not listed in any group) falls back to its own trailing "Images"
 * group, added dynamically below. */
const PLACEHOLDER_GROUPS: ReadonlyArray<{ label: string; names: readonly string[] }> = [
  // Only the confirmation email may use it, so it is the first thing that email's editor offers.
  { label: "Confirmation", names: ["confirm_url"] },
  { label: "Attendee", names: ["first_name", "last_name", "full_name", "email"] },
  {
    label: "Event",
    names: [
      "event_name",
      "event_date",
      "event_hours",
      "event_location",
      "event_address",
      "event_map_url",
      "google_maps_url",
      "apple_maps_url",
      "directions_text",
      "accessibility_text",
    ],
  },
  // The registration emails only (the ticket email and the operator's own templates may not use them).
  { label: "Contact", names: ["contact_name", "contact_email", "contact_line"] },
  {
    label: "Ticket & QR",
    names: ["ticket_type", "ticket_url", "qr_image_url", "download_page_url"],
  },
  { label: "Wallet", names: ["apple_wallet_url", "google_wallet_url"] },
  { label: "Branding", names: ["logo_url"] },
];

/** A real-looking (but not scannable) QR pattern: the three corner finder squares every QR code
 * has, plus a fixed, deterministic scatter of data modules elsewhere - recognizable as "this is
 * a QR code" at a glance, unlike a text-labeled box. */
function sampleQrDataUri(): string {
  const modules = 20;
  const m = 200 / modules;
  const finder = (mx: number, my: number) =>
    `<rect x="${mx * m}" y="${my * m}" width="${7 * m}" height="${7 * m}" fill="#1a1a1a"/>` +
    `<rect x="${(mx + 1) * m}" y="${(my + 1) * m}" width="${5 * m}" height="${5 * m}" fill="#fff"/>` +
    `<rect x="${(mx + 2) * m}" y="${(my + 2) * m}" width="${3 * m}" height="${3 * m}" fill="#1a1a1a"/>`;
  const inFinderZone = (x: number, y: number) =>
    (x < 8 && y < 8) || (x >= modules - 8 && y < 8) || (x < 8 && y >= modules - 8);
  let cells = "";
  for (let y = 0; y < modules; y++) {
    for (let x = 0; x < modules; x++) {
      if (inFinderZone(x, y)) continue;
      if ((x * 7 + y * 13 + x * y) % 3 === 0) {
        cells += `<rect x="${x * m}" y="${y * m}" width="${m}" height="${m}" fill="#1a1a1a"/>`;
      }
    }
  }
  return svgDataUri(
    '<rect width="200" height="200" fill="#fff"/>' +
      finder(0, 0) +
      finder(modules - 7, 0) +
      finder(0, modules - 7) +
      cells,
  );
}

/** Placeholder-chip hover preview for qr_image_url (see PlaceholderChips) - QR has no real
 * until-sent equivalent (it's generated per attendee), so this stays an illustrative sample
 * that looks like a QR code, for recognition in the picker. logo_url/header_image_url/
 * event_map_url use the real configured/resolved values instead (built in PlaceholderChips). */
const CHIP_QR_SAMPLE_DATA_URI = sampleQrDataUri();

/** The picture each image variable stands for, by variable name: on its chip, and in an image block of the Write view.
 *
 * Only for placeholders that actually render as <img src>, i.e. IMAGE_PLACEHOLDERS (see
 * packages/mail-templates/src/placeholders.ts) - apple_wallet_url/google_wallet_url are link
 * values (an <mj-button href>, same category as ticket_url), not images, so a picture-style
 * preview would wrongly imply inserting the chip renders a picture. They keep the plain
 * icon+tooltip treatment instead (WALLET_PLACEHOLDERS' ti-ticket icon, below).
 *
 * The real per-event/org values a send would actually use - not samples. qr_image_url has no
 * real-until-sent equivalent (it's generated per attendee), so it keeps an illustrative sample
 * instead (see CHIP_QR_SAMPLE_DATA_URI). event_map_url always points at the real static-map
 * route; PlaceholderChip falls back to the generic icon itself if that 404s (no location set).
 * header_image_url is in HIDDEN_PLACEHOLDERS (no insert chip), so no sample entry is needed. */
function placeholderSamples(eventId: string, logoUrl: string): Record<string, string> {
  const samples: Record<string, string> = {
    qr_image_url: CHIP_QR_SAMPLE_DATA_URI,
    event_map_url: `/m/${encodeURIComponent(eventId)}.png`,
  };
  if (logoUrl) samples.logo_url = logoUrl;
  return samples;
}

/** One placeholder chip - required ones are outlined, wallet-add links get a ticket icon so
 * they read as "important" the same way an image chip does instead of blending into a bare-
 * token wall of text. A chip with a `sample` image (see PlaceholderChips - the real configured
 * logo/header, the real per-event map, or an illustrative QR graphic) shows that image instead
 * of a text tooltip - a picture of what the placeholder looks like is more useful than a
 * description once there are several image placeholders to tell apart, and required-ness still
 * reads from the chip's own outline styling either way. It's always visible as a small
 * thumbnail (not hover-only - a hidden-until-hover preview is easy to miss entirely), plus a
 * larger version on hover/focus for anyone who wants a closer look (ChipPreview, drawn in the page
 * body: the Insert variable panel scrolls, and would clip it). A sample that fails to load
 * (event_map_url 404s when the event has no location set) falls back to the plain icon+tooltip
 * presentation, same as a chip with no sample at all. Chips without a (working) sample - plain
 * text/link placeholders, and per-event custom image tokens with no fixed sample - keep the
 * app's own Tooltip (@admitto/ui), not a native browser title tooltip. */
function PlaceholderChip({
  name,
  isImage,
  isRequired,
  onInsert,
  sample,
  disabled,
}: Readonly<{
  name: string;
  isImage: boolean;
  isRequired: boolean;
  onInsert: (name: string) => void;
  sample?: string;
  disabled: boolean;
}>) {
  const [sampleFailed, setSampleFailed] = useState(false);
  useEffect(() => {
    setSampleFailed(false);
  }, [sample]);
  const showSample = !!sample && !sampleFailed;
  // The larger picture exists only while the person is on the chip, and is placed against the chip's own element.
  const chipRef = useRef<HTMLButtonElement>(null);
  const [previewing, setPreviewing] = useState(false);
  const previewEvents = showSample
    ? {
        onMouseEnter: () => setPreviewing(true),
        onMouseLeave: () => setPreviewing(false),
        onFocus: () => setPreviewing(true),
        onBlur: () => setPreviewing(false),
      }
    : undefined;
  const titleParts = [
    isRequired && "Required placeholder",
    placeholderDescription(name, isImage),
  ].filter((part): part is string => Boolean(part));
  const chip = (
    <button
      ref={chipRef}
      type="button"
      className={["communication-chip", isRequired && "communication-chip--required"]
        .filter(Boolean)
        .join(" ")}
      // aria-disabled, not disabled: an archived event's chips stay a reference list, so they keep
      // their place in the tab order (and the focus preview of an image chip) while inserting nothing.
      aria-disabled={disabled || undefined}
      onClick={() => {
        if (!disabled) onInsert(name);
      }}
      {...previewEvents}
    >
      {showSample ? (
        <img
          className="communication-chip-thumb"
          src={sample}
          alt=""
          width={16}
          height={16}
          onError={() => setSampleFailed(true)}
        />
      ) : (
        isImage && <i className="ti ti-photo" aria-hidden="true" />
      )}
      {WALLET_PLACEHOLDERS.has(name) && <i className="ti ti-ticket" aria-hidden="true" />}
      {`{{${name}}}`}
      {showSample && previewing && (
        <ChipPreview anchorRef={chipRef} src={sample} onClose={() => setPreviewing(false)} />
      )}
    </button>
  );
  return showSample ? chip : <Tooltip content={titleParts.join(" · ")}>{chip}</Tooltip>;
}

/** Insert-placeholder chips, grouped into readable sections (Attendee/Event/Ticket & QR/Wallet/
 * Branding) instead of one long flat row - a placeholder outside every fixed group (a custom
 * per-event image asset token) falls into its own trailing "Images" group. They are the content
 * of the Insert variable menu, narrowed to what its search box holds. */
function PlaceholderChips({
  allowedPlaceholders,
  imagePlaceholders,
  requiredPlaceholders,
  onInsertPlaceholder,
  eventId,
  logoUrl,
  disabled,
  query,
}: Readonly<{
  allowedPlaceholders: string[];
  imagePlaceholders: string[];
  requiredPlaceholders: string[];
  onInsertPlaceholder: (name: string) => void;
  eventId: string;
  /** The text of the menu's search box: only the names that contain it are listed. */
  query: string;
  /** An archived event's template is read-only, so inserting into it is off (the chips stay as a reference). */
  disabled: boolean;
  /** Resolved real branding (event -> organization -> "") - shown as-is when configured; no
   * preview at all (falls back to the generic photo icon) when neither scope has one set, since
   * there's no further built-in default to show. */
  logoUrl: string;
}>) {
  const allowedSet = new Set(allowedPlaceholders);
  const grouped = new Set<string>();
  const groups = PLACEHOLDER_GROUPS.map((g) => ({
    label: g.label,
    names: g.names.filter((n) => allowedSet.has(n)),
  })).filter((g) => g.names.length > 0);
  groups.forEach((g) => g.names.forEach((n) => grouped.add(n)));
  const custom = allowedPlaceholders.filter((n) => !grouped.has(n));
  if (custom.length > 0) groups.push({ label: "Images", names: custom });
  // A group left with no name that matches the search is not drawn at all.
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? groups
        .map((g) => ({ label: g.label, names: g.names.filter((n) => n.toLowerCase().includes(needle)) }))
        .filter((g) => g.names.length > 0)
    : groups;

  const samples = placeholderSamples(eventId, logoUrl);

  const showWalletNotice = !disabled && shown.some((g) => g.label === "Wallet");

  return (
    <>
      {shown.length === 0 && (
        <EmptyState
          icon={<i className="ti ti-search-off" aria-hidden="true" />}
          title="No matching variables"
          description="Try a different search."
        />
      )}
      {shown.map((group) => (
        <div key={group.label} className="communication-ph-row">
          <span className="communication-overline">{group.label}</span>
          <div className="communication-chips">
            {group.names.map((p) => (
              <PlaceholderChip
                key={p}
                name={p}
                isImage={imagePlaceholders.includes(p)}
                isRequired={requiredPlaceholders.includes(p)}
                onInsert={onInsertPlaceholder}
                sample={samples[p]}
                disabled={disabled}
              />
            ))}
          </div>
        </div>
      ))}
      {/* No at-flow wrapper: it would add its own distance below, and the panel's list already pads its bottom edge. */}
      {showWalletNotice && (
        <Notice variant="info">
          Wallet chips insert an Add to Wallet badge button. Apple and Google Wallet links are not
          generated yet, so do not use these badges in messages you send to attendees.
        </Notice>
      )}
    </>
  );
}

/** Placeholder chips, subject/body editor fields, validation errors, and the
 * preview/save actions row for the currently selected template.
 *
 * Lazy-loaded from CommunicationPage (see the `lazy(() => import(...))` there): this is the only
 * place CodeMirror and its language/lint/autocomplete extensions are needed, and pulling them in
 * statically pushed CommunicationPage's own chunk over Vite's 500kB warning threshold even though
 * most visits to the page never open the Templates tab at all (see issue #1331). */
export function TemplateEditorCard({
  event,
  activeKey,
  activeTemplateName,
  allowedPlaceholders,
  imagePlaceholders,
  requiredPlaceholders,
  onInsertPlaceholder,
  brandingLogoUrl,
  subjectRef,
  subject,
  setSubject,
  activeField,
  setActiveField,
  viewChoice,
  setViewChoice,
  editorSnapshotMissing,
  bodyRef,
  body,
  savedBody,
  setBody,
  validationErrors,
  saving,
  templateActionBusy,
  isDirty,
  onSave,
  canRevert,
  onRevert,
  revertButtonRef,
}: Readonly<{
  event: EventDto;
  activeKey: string;
  activeTemplateName: string;
  allowedPlaceholders: string[];
  imagePlaceholders: string[];
  requiredPlaceholders: string[];
  onInsertPlaceholder: (name: string) => void;
  brandingLogoUrl: string;
  subjectRef: RefObject<HTMLInputElement | null>;
  subject: string;
  setSubject: Dispatch<SetStateAction<string>>;
  /** The field the person worked in last: Insert variable fills it. */
  activeField: ActiveField;
  setActiveField: Dispatch<SetStateAction<ActiveField>>;
  /** The view the person chose for this template (the switch, or typing in the MJML); the page keeps it, since this card is gone while another tab is open. */
  viewChoice: EditorMode | null;
  setViewChoice: Dispatch<SetStateAction<EditorMode | null>>;
  editorSnapshotMissing: boolean;
  bodyRef: RefObject<ReactCodeMirrorRef | null>;
  body: string;
  /** The body as it is stored. The note about a template Write cannot show follows it, not the draft. */
  savedBody: string;
  setBody: Dispatch<SetStateAction<string>>;
  validationErrors: string[];
  saving: boolean;
  templateActionBusy: boolean;
  isDirty: boolean;
  onSave: () => void;
  /** The open template is the saved row of a registration mail, so it can go back to the default. */
  canRevert: boolean;
  onRevert: () => void;
  revertButtonRef: RefObject<HTMLButtonElement | null>;
}>) {
  // The lint's "known" set is a superset of the chip list's own allowedPlaceholders: chips hide
  // header_image_url (HIDDEN_PLACEHOLDERS - no way to fill it in through this UI), but a template
  // that already contains it is still genuinely valid server-side, so the linter must not flag it.
  const knownPlaceholders = useMemo(
    () => new Set([...allowedPlaceholders, ...HIDDEN_PLACEHOLDERS]),
    [allowedPlaceholders],
  );

  // Autocomplete suggestions use the chip-visible list (not knownPlaceholders' HIDDEN_PLACEHOLDERS
  // superset) - same reasoning as the chips themselves: header_image_url has no way to be filled
  // in through this UI, so it shouldn't be actively suggested for insertion, just tolerated by the
  // linter when a template already contains one. Same description text the chip tooltips show.
  const placeholderCompletionItems = useMemo(
    () =>
      allowedPlaceholders.map((name) => ({
        name,
        description: placeholderDescription(name, imagePlaceholders.includes(name)),
      })),
    [allowedPlaceholders, imagePlaceholders],
  );

  // Recomputed only when `knownPlaceholders`/`placeholderCompletionItems` change, not on
  // every keystroke (`body` re-renders this component on every keystroke too) - a fresh
  // extensions array reference on every render would make CodeMirror reconfigure itself
  // constantly instead of just applying the controlled `value`. Content edits alone still re-lint
  // live - that's the linter extension's own job (debounced internally), not something this
  // recompute needs to drive.
  const archived = isEventArchived(event);
  // One function for the life of the card: @uiw/react-codemirror reconfigures the editor whenever `onChange` is a new function, which
  // closes the search panel (Ctrl+F) on every render of the page, so it is never written inline in the markup.
  const onBodyChange = useCallback(
    (value: string) => {
      setViewChoice((current) => current ?? "mjml");
      setBody(value);
    },
    [setViewChoice, setBody],
  );
  const bodyExtensions = useMemo(
    () => [
      html(),
      // Visually marks {{placeholder}} tokens so they stand out from surrounding static markup -
      // see placeholderHighlightViewPlugin.ts for the technique and edge cases it handles.
      placeholderHighlightViewPlugin,
      // Flags a {{typo}} placeholder inline, live, with the same "Unknown placeholder: X" wording
      // the server returns on Save/Preview - see placeholderUnknownLint.ts.
      createUnknownPlaceholderLinter(knownPlaceholders),
      // Typing "{{" offers this template's own placeholders instead of only being reachable via
      // a chip click above the editor - see placeholderAutocomplete.ts (also the reason
      // basicSetup disables its own autocompletion below: lang-html's tag/attribute completions
      // would otherwise compete with this one).
      createPlaceholderAutocomplete(placeholderCompletionItems),
      // Stops closeBrackets from auto-closing "{" - see placeholderBracesConfig's own doc comment
      // for why that otherwise matters here specifically (a real live-preview 400, not just a
      // cosmetic issue).
      placeholderBracesConfig,
      // CodeMirror's own default tooltip-positioning space is the full 0..clientWidth/clientHeight
      // viewport with no margin of its own - confirmed empirically on a 375px-wide phone, where
      // the autocomplete popup's right edge landed at exactly 375px (real PO report). Shrinking
      // the space it's allowed to use by 16px on every side keeps it (and the lint hover tooltip,
      // which shares the same positioning extension) off the screen edge on narrow viewports.
      tooltips({
        tooltipSpace: (view) => {
          const doc = view.dom.ownerDocument.documentElement;
          return { top: 16, bottom: doc.clientHeight - 16, left: 16, right: doc.clientWidth - 16 };
        },
      }),
      EditorView.contentAttributes.of({
        id: "communication-body",
        "aria-label": "MJML body",
        // A read-only editor is still a contenteditable element, which raises the on-screen keyboard
        // on a phone, with nothing to type into.
        ...(archived ? { inputmode: "none" } : {}),
      }),
      // Mirrors the old textarea's Tab handling: plain Tab inserts two spaces (code-editor
      // habit) instead of the browser's default focus-cycling; Shift+Tab is deliberately left
      // unbound (rather than using CodeMirror's own indentWithTab, which traps both directions)
      // so keyboard users can still Shift+Tab out of the editor. Doesn't conflict with the
      // placeholder-completion popup above - its own keymap binds Enter/Escape/arrows, not Tab.
      keymap.of([
        {
          key: "Tab",
          // No `preventDefault: true`: it would also swallow the Tab when this returns false, so
          // a read-only editor (an archived event) would trap the keyboard focus. Returning true
          // already stops the browser's own Tab handling.
          run: (view) => {
            if (view.state.readOnly) return false;
            view.dispatch(view.state.replaceSelection("  "));
            return true;
          },
        },
      ]),
    ],
    [knownPlaceholders, placeholderCompletionItems, archived],
  );

  // Write opens a template only when it can write it back unchanged; otherwise the MJML is the one view, and the switch says why.
  const parsed = useMemo(() => parseMailMjml(body), [body]);
  const writeRefusal = parsed.ok ? undefined : `The visual editor cannot show this template: ${parsed.reason}`;
  // The person's choice (the switch, or typing in the MJML) holds the view: a source that turns readable as it is typed must not
  // swap the editor under the caret.
  const wantsWrite = viewChoice !== "mjml";
  const view = wantsWrite && parsed.ok ? ({ mode: "write", doc: parsed.doc } as const) : ({ mode: "mjml" } as const);
  // The note speaks of the template as it is stored. `parsed` changes at every key typed in the source, and a note that followed it
  // would come and go under the caret and move the editor; the stored body changes only when the template opens or is saved.
  const storedParsed = useMemo(() => parseMailMjml(savedBody), [savedBody]);
  const storedRefusal = storedParsed.ok ? undefined : `The visual editor cannot show this template: ${storedParsed.reason}`;
  const showNote = storedRefusal !== undefined && view.mode === "mjml";

  const writeRef = useRef<MailWriteHandle>(null);
  const imagePreviews = useMemo(() => placeholderSamples(event.id, brandingLogoUrl), [event.id, brandingLogoUrl]);
  const insertVariable = (name: string) => {
    // In Write the variable goes where the person works in the body: the Write view knows where that is (a block's own
    // field, the text, a block of its own). The Subject, and the MJML source, are filled by the page.
    if (view.mode === "write" && activeField === "body") {
      (writeRef.current as MailWriteHandle).insertVariable(name, bodyPlaceholderInsert(name, imagePlaceholders));
    } else {
      onInsertPlaceholder(name);
    }
  };
  // Beside the body editor, at the right end of the row above it, in either view. It fills the Subject and the body alike (the
  // last field the admin touched), and outside the Tooltips below it never pops one up over its own menu.
  const insertMenu = (
    <InsertVariableMenu requiredPlaceholders={requiredPlaceholders}>
      {({ query, close }) => (
        <PlaceholderChips
          allowedPlaceholders={allowedPlaceholders}
          imagePlaceholders={imagePlaceholders}
          requiredPlaceholders={requiredPlaceholders}
          onInsertPlaceholder={(name) => {
            close();
            insertVariable(name);
          }}
          eventId={event.id}
          logoUrl={brandingLogoUrl}
          disabled={archived}
          query={query}
        />
      )}
    </InsertVariableMenu>
  );

  return (
    <Card
      title={activeTemplateName === "ticket" ? "Ticket template" : "Template"}
      actions={
        <Segmented<EditorMode>
          ariaLabel="Template editor"
          size="sm"
          value={view.mode}
          onChange={setViewChoice}
          options={[
            { value: "write", label: "Visual", disabled: !parsed.ok, tooltip: writeRefusal },
            { value: "mjml", label: "MJML" },
          ]}
        />
      }
    >
      {/* The note stands where the person will look first while the MJML is open and the stored template is one Write cannot show.
          It slides in or out when the template is saved or the view is switched, never as the source is typed. */}
      <Reveal open={showNote}>
        {showNote && (
          <div className="at-flow at-flow--end">
            <Notice variant="info">{storedRefusal}. It stays editable as MJML, and nothing is lost.</Notice>
          </div>
        )}
      </Reveal>

      {/* The two fields are blocks of one stack, so the stack's gap (12px) spaces them and no block writes a margin of its own. */}
      <div className="settings-card-stack">
        <Tooltip
          content={isEventArchived(event) ? ARCHIVED_ACTION_TOOLTIP : undefined}
          className="communication-editor-fieldset-wrapper"
          anchor=".at-input"
        >
          <fieldset className="communication-editor-fieldset" disabled={isEventArchived(event)}>
            <Input
              ref={subjectRef}
              label="Subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              onFocus={() => setActiveField("subject")}
              onClick={() => setActiveField("subject")}
              disabled={editorSnapshotMissing}
            />
          </fieldset>
        </Tooltip>

        <Tooltip
          content={archived ? ARCHIVED_ACTION_TOOLTIP : undefined}
          className="communication-editor-fieldset-wrapper"
          anchor={view.mode === "write" ? ".mail-write__surface" : ".cm-editor"}
        >
          <div className="communication-editor-fieldset">
            {/* The same row above either editor, so Insert variable stays where it is when the view is switched: what this is
                on the left, the button at the right end. A contenteditable div is not a labelable element, so the editors are
                named by their aria-label and not by a <label for>. */}
            <div className="communication-code-bar">
              <span className="communication-code-bar__text">
                <span key={view.mode} className="at-label">{view.mode === "write" ? "Visual editor" : "MJML source"}</span>
                {view.mode === "mjml" && (
                  <span className="at-hint communication-code-bar__tip">
                    Type <code>{"{{"}</code> for variables, or use Insert variable.
                  </span>
                )}
              </span>
              <div className="communication-code-bar__end">{insertMenu}</div>
            </div>
            {/* The editor fades in when the view is switched (the row above it stays), so the switch reads as one move. */}
            <div key={view.mode} className="communication-editor-swap">
              {view.mode === "write" ? (
                <MailWriteEditor
                  // A fresh editor, and with it a fresh undo history, for every template (see the key of the MJML editor).
                  key={activeKey}
                  ref={writeRef}
                  body={body}
                  doc={view.doc}
                  onChange={setBody}
                  readOnly={archived || editorSnapshotMissing}
                  ariaLabel="Mail body"
                  imagePlaceholders={imagePlaceholders}
                  imagePreviews={imagePreviews}
                  onWork={() => setActiveField("body")}
                />
              ) : (
                <div className="communication-code-field">
                  {/* No `<fieldset disabled>` around this field: it would only reach native form controls,
                      and CodeMirror's contenteditable root isn't one, so the archived/missing-snapshot
                      states below are wired explicitly instead - while the same fieldset would also
                      disable the inputs of the editor's own search panel. An archived event's body stays
                      focusable and read-only (`readOnly`, not `editable={false}`), so its text can be
                      selected and copied and Ctrl/Cmd+F opens that search - the editor only draws the
                      lines in view, so the browser's find cannot see the rest. */}
                  <CodeMirror
                    // Forces a fresh EditorView (and with it, a fresh undo history) whenever the admin
                    // switches to a different template - @uiw/react-codemirror
                    // otherwise keeps the SAME instance across a controlled `value` swap (it applies the
                    // new value as just another transaction, same as any edit), so Ctrl+Z right after
                    // switching templates could undo straight through into the PREVIOUS template's body -
                    // which could then get saved over the one actually being edited (real bot-review find).
                    // A switch to a DIFFERENT event doesn't need event.id here too, even though activeKey
                    // alone can stay unchanged across one (e.g. both events fall back to the same default
                    // virtual-ticket template): CommunicationPage is keyed by its event, so every eventId
                    // change replaces this entire subtree, which already forces a fresh CodeMirror mount
                    // with a blank undo history - proven by
                    // "resets the body editor's undo history on an event switch" in
                    // CommunicationPage.placeholders.test.tsx, which passes with or without event.id in
                    // this key (verified both ways; a second bot-review report of this same finding is a
                    // false positive for that reason).
                    key={activeKey}
                    ref={bodyRef}
                    className={[
                      "communication-code-editor",
                      (archived || editorSnapshotMissing) && "communication-code-editor--disabled",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    value={body}
                    // Height comes from CSS (.communication-code-editor .cm-editor), not this prop -
                    // it's drag-resizable there (`resize: vertical`), which a prop-set fixed height
                    // would fight against.
                    theme="light"
                    // Turns off basicSetup's own autocompletion instance, which would source
                    // suggestions from @codemirror/lang-html's language data - built for standard HTML
                    // tags/attributes, not MJML's custom <mj-*> elements, so wrong/noisy here.
                    // createPlaceholderAutocomplete (in bodyExtensions above) brings autocompletion back
                    // as its own separate instance, scoped to only ever suggest {{placeholder}} tokens.
                    basicSetup={CODE_EDITOR_BASIC_SETUP}
                    extensions={bodyExtensions}
                    editable={!editorSnapshotMissing}
                    readOnly={archived}
                    indentWithTab={false}
                    onChange={onBodyChange}
                    onFocus={() => setActiveField("body")}
                  />
                </div>
              )}
            </div>
          </div>
        </Tooltip>
      </div>

      {validationErrors.length > 0 && (
        <div className="at-flow at-flow--start at-flow--end">
          {validationErrors.length === 1 ? (
            <Notice variant="error" role="alert" className="communication-errors">
              {validationErrors[0]}
            </Notice>
          ) : (
            <Notice variant="error" role="alert" className="communication-errors">
              <ul>
                {validationErrors.map((msg) => (
                  <li key={msg}>{msg}</li>
                ))}
              </ul>
            </Notice>
          )}
        </div>
      )}

      <div className="communication-actions">
        {canRevert && (
          <ArchivedGuard event={event} reasonId="revert-template-reason" disabled={templateActionBusy || saving}>
            {(guard) => (
              <Button
                ref={revertButtonRef}
                variant="secondary"
                icon={<i className="ti ti-arrow-back-up" aria-hidden="true" />}
                onClick={onRevert}
                {...guard}
              >
                Revert to default
              </Button>
            )}
          </ArchivedGuard>
        )}
        <ArchivedGuard
          event={event}
          reasonId="save-template-reason"
          disabled={editorSnapshotMissing}
        >
          {(guard) => (
            <Button
              variant="primary"
              icon={<i className="ti ti-device-floppy" aria-hidden="true" />}
              onClick={onSave}
              {...guard}
              loading={saving}
              // Off with aria-disabled, not `disabled`: the button that has just saved turns off on the same commit
              // (nothing is unsaved any more) and would lose the keyboard focus.
              aria-disabled={!isDirty || templateActionBusy}
            >
              {isDirty ? "Save *" : "Saved"}
            </Button>
          )}
        </ArchivedGuard>
      </div>
    </Card>
  );
}
