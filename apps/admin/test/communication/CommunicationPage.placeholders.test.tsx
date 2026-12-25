// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { undo } from "@codemirror/commands";
import { openSearchPanel } from "@codemirror/search";
import { act } from "@testing-library/react";
import { CommunicationPage } from "../../src/pages/CommunicationPage.js";
import { renderWithToast } from "../test-utils.js";
import { communicationApiMocks } from "./communicationApiMock.js";
import { bodyValue, focusBodyAtEnd, getBodyView, setBodyCursor } from "./codeMirrorTestUtils.js";
import { openVariableMenu, queryVariableChip, variableChip } from "./insertVariableMenu.js";

const { fetchEventTemplates, fetchEventTemplate, fetchEventOverview } = communicationApiMocks;

vi.mock("../../src/connection/ConnectionStateProvider.js");

// buildCommunicationApiMock is loaded via a dynamic import *inside* the factory (same technique
// as checkInScanApiSetup.ts) rather than a plain top-level import - vi.mock() calls hoist above
// regular imports, and this factory calls it in an immediately-evaluated position, which hits a
// temporal-dead-zone ReferenceError on a plain static import (confirmed by trying it first).
vi.mock("../../src/api/client.js", async (importOriginal) => {
  const { buildCommunicationApiMock } = await import("./communicationApiMock.js");
  return buildCommunicationApiMock(await importOriginal<typeof import("../../src/api/client.js")>());
});

vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router")>();
  return {
    ...actual,
    useBlocker: () => ({ state: "unblocked" as const, proceed: vi.fn(), reset: vi.fn() }),
    useOutletContext: () => ({
      event: { id: "evt-1", title: "Demo", archived_at: null },
    }),
  };
});

const legacyTemplate = {
  source: "builtin" as const,
  allowed_placeholders: ["first_name", "logo_url"],
  required_url_placeholders: [],
  image_placeholders: ["logo_url"],
  subject_template: "Hello",
  body_template: "<p>Hi</p>",
  logo_url: "",
  header_image_url: "",
};

function renderPage() {
  return renderWithToast(
    <MemoryRouter initialEntries={["/admin/events/evt-comm/communication?tab=templates"]}>
      <Routes>
        <Route path="/admin/events/:eventId/communication" element={<CommunicationPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

function renderPageWithEventSwitch() {
  return renderWithToast(
    <MemoryRouter initialEntries={["/admin/events/evt-a/communication?tab=templates"]}>
      <Routes>
        <Route
          path="/admin/events/:eventId/communication"
          element={
            <>
              <Link to="/admin/events/evt-b/communication?tab=templates">Switch event</Link>
              <CommunicationPage />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

/** Focuses `el` and places the cursor at the very end of its current value, so a chip click's
 * insertion point is deterministic regardless of jsdom's default (unset) selection state. Only
 * used for Subject now (still a plain `<input>`) - see the `*Body*` helpers below for the
 * CodeMirror-backed body editor's equivalents. */
function focusAtEnd(el: HTMLInputElement) {
  fireEvent.focus(el);
  el.setSelectionRange(el.value.length, el.value.length);
}

/** Renders the page and returns the body editor's `EditorView` once it's mounted - the "arrange"
 * every chip-insertion test below starts from, before diverging into its own cursor
 * position/click scenario. */
async function renderAndGetBodyField() {
  renderPage();
  await waitFor(() => {
    expect(screen.getByLabelText("MJML body")).toBeTruthy();
  });
  return getBodyView();
}

/** Renders with `templateOverrides` applied on top of `legacyTemplate`, focuses the end of the
 * body, and clicks the `chipName` chip - the shared "arrange+act" for the placeholder-chip-list
 * tests below, which each only diverge on which chip they click and what markup they expect it
 * to insert. */
async function insertPlaceholderChip(templateOverrides: Record<string, unknown>, chipName: string) {
  fetchEventTemplate.mockResolvedValue({ ...legacyTemplate, ...templateOverrides });
  const view = await renderAndGetBodyField();
  focusBodyAtEnd(view);
  fireEvent.click(variableChip(chipName));
  return view;
}

beforeEach(() => {
  fetchEventOverview.mockResolvedValue({
    email_bounced: 0,
    email_failed: 0,
    email_sent: 0,
    email_queued: 0,
  });
  fetchEventTemplates.mockResolvedValue([]);
  fetchEventTemplate.mockResolvedValue(legacyTemplate);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  fetchEventTemplates.mockReset();
  fetchEventTemplate.mockReset();
});

// Regression coverage for a real bug: clicking a placeholder chip reads and writes the DOM
// element's value/selection synchronously (see `insertTokenIntoField` in CommunicationPage.tsx).
// Before that fix, rapid repeated clicks read a stale cursor position and a stale `body`/
// `subject` state closure, so a second/third click could land at the exact same spot as the
// first — silently overwriting it or splicing new markup into the middle of the previous
// insertion's attributes (observed live as nested, invalid MJML like
// `<mj-image src="<mj-image src="{{logo2}}" ...`).
describe("CommunicationPage placeholder chip insertion", () => {
  it("appends repeated clicks on the same image chip as separate, well-formed elements instead of overwriting or nesting them", async () => {
    const view = await renderAndGetBodyField();
    focusBodyAtEnd(view);

    // Fire 3 insertions back-to-back, with no `await`/act flush in between — the fastest possible
    // repeated use a test can express, standing in for "faster than a browser can repaint". The
    // menu closes after each insertion, so every click opens it again first.
    for (let i = 0; i < 3; i += 1) fireEvent.click(variableChip("{{logo_url}}"));

    const oneImage = '<mj-image src="{{logo_url}}" alt="Logo" width="200px" />';
    expect(bodyValue(view)).toBe(`<p>Hi</p>${oneImage}${oneImage}${oneImage}`);
  });

  it("appends repeated clicks on a plain-text placeholder chip sequentially, not overwriting", async () => {
    const view = await renderAndGetBodyField();
    focusBodyAtEnd(view);

    for (let i = 0; i < 2; i += 1) fireEvent.click(variableChip("{{first_name}}"));

    expect(bodyValue(view)).toBe("<p>Hi</p>{{first_name}}{{first_name}}");
  });

  it("keeps the search panel (Ctrl+F) of the MJML body open when the page renders again", async () => {
    const view = await renderAndGetBodyField();
    act(() => void openSearchPanel(view));
    expect(document.querySelector(".cm-search")).not.toBeNull();

    // The page renders again with the same template (a preview that finished, a change of the subject): the editor must keep its search.
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Hello again" } });
    await waitFor(() => {
      expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe("Hello again");
    });

    expect(document.querySelector(".cm-search")).not.toBeNull();
  });

  it("always inserts a bare token in Subject, even for an image placeholder", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByLabelText("Subject")).toBeTruthy();
    });

    const subjectInput = screen.getByLabelText("Subject") as HTMLInputElement;
    focusAtEnd(subjectInput);

    const chip = variableChip("{{logo_url}}");
    fireEvent.click(chip);

    expect(subjectInput.value).toBe("Hello{{logo_url}}");
  });
});

// Regression coverage for a real bug found via live-browser testing: MJML silently discards any
// markup that ends up outside the `<mjml>...</mjml>` root — no error, no warning, it just never
// reaches the compiled preview/email. This happens whenever a chip is clicked before the textarea
// has ever been focused: the browser then reports selectionStart/End as 0 (the very start of the
// raw text), which sits *before* `<mjml>` opens. `insertTokenIntoField` now detects this and
// redirects the insertion to just before the last `</mj-column>` instead, wrapping bare tokens in
// their own `<mj-text>` (loose text between components is just as silently dropped as content
// outside the root).
describe("CommunicationPage placeholder chip insertion outside the <mjml> root", () => {
  const mjmlTemplate = {
    source: "builtin" as const,
    allowed_placeholders: ["first_name", "logo_url"],
    required_url_placeholders: [],
    image_placeholders: ["logo_url"],
    subject_template: "Hello",
    body_template:
      '<mjml><mj-body><mj-section><mj-column><mj-text>{{event_name}}</mj-text></mj-column></mj-section></mj-body></mjml>',
  };

  it("redirects an image chip click to inside <mj-column> when the body was never focused (cursor defaults to 0, before <mjml>)", async () => {
    fetchEventTemplate.mockResolvedValue(mjmlTemplate);
    const view = await renderAndGetBodyField();

    // Deliberately do NOT position the cursor - this is the exact scenario that produced the
    // bug: the user's first action on the page is clicking a placeholder chip, so CodeMirror's
    // default initial selection of 0 (a fresh document always starts there) would otherwise
    // place new markup before <mjml>, same as an unfocused textarea's default selectionStart/End.
    const chip = variableChip("{{logo_url}}");
    fireEvent.click(chip);

    expect(bodyValue(view)).toBe(
      '<mjml><mj-body><mj-section><mj-column><mj-text>{{event_name}}</mj-text>' +
        '<mj-image src="{{logo_url}}" alt="Logo" width="200px" /></mj-column></mj-section></mj-body></mjml>',
    );
  });

  it("redirects a plain-text chip click the same way, wrapping the bare token in its own <mj-text>", async () => {
    fetchEventTemplate.mockResolvedValue(mjmlTemplate);
    const view = await renderAndGetBodyField();

    const chip = variableChip("{{first_name}}");
    fireEvent.click(chip);

    expect(bodyValue(view)).toBe(
      '<mjml><mj-body><mj-section><mj-column><mj-text>{{event_name}}</mj-text>' +
        "<mj-text>{{first_name}}</mj-text></mj-column></mj-section></mj-body></mjml>",
    );
  });

  it("does not redirect when the cursor is already inside the <mjml> root (normal usage is unaffected)", async () => {
    fetchEventTemplate.mockResolvedValue(mjmlTemplate);
    const view = await renderAndGetBodyField();
    // Place the cursor right after "{{event_name}}", genuinely inside <mj-column>/<mj-text> —
    // not at the very end of the whole string, which for this fixture sits right after </mjml>
    // (i.e. outside the root, a different case covered by the next test).
    const insideRootPos = bodyValue(view).indexOf("{{event_name}}") + "{{event_name}}".length;
    setBodyCursor(view, insideRootPos);

    const chip = variableChip("{{first_name}}");
    fireEvent.click(chip);

    // Cursor was already inside the root, so the token lands right there, exactly where the user
    // placed it — no redirect kicks in when the position is already valid.
    expect(bodyValue(view)).toBe(
      '<mjml><mj-body><mj-section><mj-column><mj-text>{{event_name}}{{first_name}}</mj-text></mj-column></mj-section></mj-body></mjml>',
    );
  });

  // Regression (bot review): <mj-image> is not a valid child of <mj-text> — MJML rejects the
  // nested markup at compile time. Being inside a <mj-column> was previously treated as always
  // safe, but an image chip clicked from inside an existing <mj-text> paragraph needs its own
  // redirect, unlike a bare token (which belongs inside <mj-text> just fine).
  it("redirects an image chip click out of an existing <mj-text>, instead of nesting <mj-image> inside it", async () => {
    fetchEventTemplate.mockResolvedValue(mjmlTemplate);
    const view = await renderAndGetBodyField();
    // Cursor genuinely inside the existing <mj-text>{{event_name}}</mj-text> — same position the
    // previous test used for a bare token, where inserting in place is correct.
    const insideTextPos = bodyValue(view).indexOf("{{event_name}}") + "{{event_name}}".length;
    setBodyCursor(view, insideTextPos);

    const chip = variableChip("{{logo_url}}");
    fireEvent.click(chip);

    // Must land after </mj-text>, inside <mj-column> but not nested inside the <mj-text> — not
    // '<mj-text>{{event_name}}<mj-image .../></mj-text>', which MJML would reject.
    expect(bodyValue(view)).toBe(
      '<mjml><mj-body><mj-section><mj-column><mj-text>{{event_name}}</mj-text>' +
        '<mj-image src="{{logo_url}}" alt="Logo" width="200px" /></mj-column></mj-section></mj-body></mjml>',
    );
  });

  // Regression (bot review): the migration of an old HTML template keeps its body inside
  // <mj-raw>, and MJML passes raw content through uncompiled. An image or wallet chip clicked
  // from inside that block used to splice in an <mj-image> that reached the email as literal
  // text, so it has to land outside the block, as it does for <mj-text>.
  describe("inside the <mj-raw> block of a migrated HTML template", () => {
    const wrap = (inner: string, after = "") =>
      `<mjml><mj-body><mj-section><mj-column>${inner}</mj-column></mj-section>${after}</mj-body></mjml>`;
    const raw = "<mj-raw><p>Hello </p></mj-raw>";
    const logo = '<mj-image src="{{logo_url}}" alt="Logo" width="200px" />';
    const appleBadge =
      '<mj-image href="{{apple_wallet_url}}" src="/assets/apple-wallet-badge.png" alt="Add to Apple Wallet" width="200px" />';
    const footer = "<mj-section><mj-column><mj-text>Footer</mj-text></mj-column></mj-section>";

    function renderMigrated(after = "") {
      fetchEventTemplate.mockResolvedValue({
        ...mjmlTemplate,
        allowed_placeholders: ["first_name", "logo_url", "apple_wallet_url"],
        body_template: wrap(raw, after),
      });
      return renderAndGetBodyField();
    }

    it("moves an image chip click out of the block", async () => {
      const view = await renderMigrated();
      setBodyCursor(view, bodyValue(view).indexOf("</p>"));

      fireEvent.click(variableChip("{{logo_url}}"));

      expect(bodyValue(view)).toBe(wrap(raw + logo));
    });

    it("moves a wallet chip click out of the block", async () => {
      const view = await renderMigrated();
      setBodyCursor(view, bodyValue(view).indexOf("</p>"));

      fireEvent.click(variableChip("{{apple_wallet_url}}"));

      expect(bodyValue(view)).toBe(wrap(raw + appleBadge));
    });

    it("leaves a plain-text chip where the cursor is", async () => {
      const view = await renderMigrated();
      setBodyCursor(view, bodyValue(view).indexOf("</p>"));

      fireEvent.click(variableChip("{{first_name}}"));

      expect(bodyValue(view)).toBe(wrap("<mj-raw><p>Hello {{first_name}}</p></mj-raw>"));
    });

    it("does not move an image chip clicked just after the block, in an earlier column", async () => {
      const view = await renderMigrated(footer);
      setBodyCursor(view, bodyValue(view).indexOf("</mj-raw>") + "</mj-raw>".length);

      fireEvent.click(variableChip("{{logo_url}}"));

      expect(bodyValue(view)).toBe(wrap(raw + logo, footer));
    });
  });

  // Regression (bot review): filling in an existing image element's src (a common edit — the
  // admin placed an <mj-image> earlier and now wants to pick its source) must insert the bare
  // token right there, not a second whole <mj-image> element nested inside the attribute value.
  it("inserts the bare token when the cursor is inside an existing attribute value, not a full image element", async () => {
    fetchEventTemplate.mockResolvedValue({
      ...mjmlTemplate,
      body_template:
        '<mjml><mj-body><mj-section><mj-column><mj-image src="" alt="Logo" /></mj-column></mj-section></mj-body></mjml>',
    });
    const view = await renderAndGetBodyField();
    const insideSrcPos = bodyValue(view).indexOf('src="') + 'src="'.length;
    setBodyCursor(view, insideSrcPos);

    const chip = variableChip("{{logo_url}}");
    fireEvent.click(chip);

    // Bare {{logo_url}} filled into the existing src="" — not a second <mj-image> spliced inside
    // the attribute value, which would produce unparsable, uncompilable markup.
    expect(bodyValue(view)).toBe(
      '<mjml><mj-body><mj-section><mj-column><mj-image src="{{logo_url}}" alt="Logo" /></mj-column></mj-section></mj-body></mjml>',
    );
  });

  it("redirects when the cursor sits after </mjml> (e.g. clicking at the very end of a template with no trailing content)", async () => {
    fetchEventTemplate.mockResolvedValue(mjmlTemplate);
    const view = await renderAndGetBodyField();
    focusBodyAtEnd(view);

    const chip = variableChip("{{first_name}}");
    fireEvent.click(chip);

    expect(bodyValue(view)).toBe(
      '<mjml><mj-body><mj-section><mj-column><mj-text>{{event_name}}</mj-text>' +
        "<mj-text>{{first_name}}</mj-text></mj-column></mj-section></mj-body></mjml>",
    );
  });

  // Regression coverage: `isWithinMjmlRoot` alone only checks whether the cursor sits between
  // `<mjml>` and `</mjml>` — it says nothing about whether that position is inside a text-capable
  // container. A cursor placed right after `</mj-section>` (still "within root", but between
  // components, not inside any `<mj-column>`) used to fall through with no redirect, inserting a
  // bare `{{token}}` as a loose text node that MJML silently drops. `isInsideMjColumn` closes
  // that gap.
  it("redirects a chip click when the cursor sits between components inside the <mjml> root (e.g. right after </mj-section>, before </mj-body>)", async () => {
    fetchEventTemplate.mockResolvedValue(mjmlTemplate);
    const view = await renderAndGetBodyField();
    const afterSectionPos = bodyValue(view).indexOf("</mj-section>") + "</mj-section>".length;
    setBodyCursor(view, afterSectionPos);

    const chip = variableChip("{{first_name}}");
    fireEvent.click(chip);

    // Must redirect into the last <mj-column>, wrapped in its own <mj-text> — same as the
    // outside-root cases above — not land as loose text between </mj-section> and </mj-body>.
    expect(bodyValue(view)).toBe(
      '<mjml><mj-body><mj-section><mj-column><mj-text>{{event_name}}</mj-text>' +
        "<mj-text>{{first_name}}</mj-text></mj-column></mj-section></mj-body></mjml>",
    );
  });

  it("leaves insertion untouched for a template with no <mj-column> to redirect into (no safe fallback available)", async () => {
    fetchEventTemplate.mockResolvedValue({
      ...mjmlTemplate,
      body_template: '<mj-text>orphan</mj-text><mjml><mj-body></mj-body></mjml>',
    });
    const view = await renderAndGetBodyField();

    const chip = variableChip("{{first_name}}");
    fireEvent.click(chip);

    // No </mj-column> exists anywhere, so there's no safe place to redirect to — falls back to
    // the original (still bug-prone, but no worse than before this fix) raw cursor position.
    expect(bodyValue(view)).toBe(
      '{{first_name}}<mj-text>orphan</mj-text><mjml><mj-body></mj-body></mjml>',
    );
  });
});

// Regression: header_image_url has no organisation-level branding field to fall back to (org
// branding only manages a logo) and the per-event override was intentionally dropped in favour
// of the general-purpose image asset library, so it's unreachable through any UI — offering it as
// an insertable chip would always produce a permanently empty image with no way to fill it in.
describe("CommunicationPage placeholder chip list", () => {
  it("never offers header_image_url as an insertable chip even when the server includes it in allowed_placeholders", async () => {
    fetchEventTemplate.mockResolvedValue({
      ...legacyTemplate,
      allowed_placeholders: ["first_name", "logo_url", "header_image_url"],
      image_placeholders: ["logo_url", "header_image_url"],
    });
    await renderAndGetBodyField();

    expect(variableChip("{{logo_url}}")).toBeTruthy();
    expect(queryVariableChip("{{header_image_url}}")).toBeNull();
  });

  it("inserts event_map_url with Event location map alt text", async () => {
    const view = await insertPlaceholderChip(
      { allowed_placeholders: ["first_name", "event_map_url"], image_placeholders: ["event_map_url"] },
      "{{event_map_url}}",
    );

    expect(bodyValue(view)).toContain(
      '<mj-image src="{{event_map_url}}" alt="Event location map" width="200px" />',
    );
  });

  // Regression: apple_wallet_url/google_wallet_url are link values, not images (see the
  // "Wallet" group comment in PlaceholderChips) - a bare {{apple_wallet_url}} token never
  // renders as a clickable button on its own, so the chip inserts a ready-made badge instead,
  // same "ready-to-use element" treatment as image placeholders get via imagePlaceholderMarkup.
  it("inserts a ready-to-use Apple Wallet badge button, not a bare token, when clicking {{apple_wallet_url}}", async () => {
    const view = await insertPlaceholderChip(
      { allowed_placeholders: ["first_name", "apple_wallet_url"] },
      "{{apple_wallet_url}}",
    );

    // The placeholder token is the link (href) - the badge graphic is a real, fixed asset
    // (WALLET_BADGE_ASSET), never something {{apple_wallet_url}} itself resolves to as `src`.
    expect(bodyValue(view)).toContain(
      '<mj-image href="{{apple_wallet_url}}" src="/assets/apple-wallet-badge.png" alt="Add to Apple Wallet" width="200px" />',
    );
  });

  it("inserts a ready-to-use Google Wallet badge button, not a bare token, when clicking {{google_wallet_url}}", async () => {
    const view = await insertPlaceholderChip(
      { allowed_placeholders: ["first_name", "google_wallet_url"] },
      "{{google_wallet_url}}",
    );

    expect(bodyValue(view)).toContain(
      '<mj-image href="{{google_wallet_url}}" src="/assets/google-wallet-badge.png" alt="Add to Google Wallet" width="200px" />',
    );
  });

  it("warns that wallet badge links are not generated yet", async () => {
    fetchEventTemplate.mockResolvedValue({
      ...legacyTemplate,
      allowed_placeholders: ["first_name", "apple_wallet_url"],
    });
    renderPage();
    await screen.findByRole("button", { name: "Insert variable" });
    openVariableMenu();
    expect(
      await screen.findByText(/Wallet chips insert an Add to Wallet badge button/i),
    ).toBeTruthy();
  });

  it("updates chip sample images when branding changes after an event switch", async () => {
    fetchEventTemplate.mockImplementation(async (eventId: string) => ({
      ...legacyTemplate,
      allowed_placeholders: ["first_name", "logo_url"],
      image_placeholders: ["logo_url"],
      logo_url:
        eventId === "evt-a"
          ? "https://cdn.example.com/logo-a.png"
          : "https://cdn.example.com/logo-b.png",
    }));
    fetchEventTemplates.mockResolvedValue([]);

    renderPageWithEventSwitch();
    await waitFor(() => {
      const chip = variableChip("{{logo_url}}");
      expect(chip.querySelector("img.communication-chip-thumb")?.getAttribute("src")).toBe(
        "https://cdn.example.com/logo-a.png",
      );
    });

    fireEvent.click(screen.getByRole("link", { name: "Switch event" }));
    await waitFor(() => {
      const nextChip = variableChip("{{logo_url}}");
      expect(nextChip.querySelector("img.communication-chip-thumb")?.getAttribute("src")).toBe(
        "https://cdn.example.com/logo-b.png",
      );
    });
  });

  it("resets the body editor's undo history on an event switch, even when both events land on the same default virtual-ticket template", async () => {
    // Both events have no explicit "ticket" template row (fetchEventTemplates: []), so both land
    // on activeKey "virtual-ticket" in the same (default) format - the case a bot review twice
    // flagged as unsafe for the CodeMirror key being only activeKey+format (no event id). It isn't:
    // CommunicationPage is keyed by its event, so every eventId change replaces this whole subtree
    // (confirmed via the DOM node itself: the pre-switch EditorView's .dom is disconnected once the
    // new one lands), which already forces a fresh CodeMirror mount with a blank undo history - this
    // test is the proof, and passes whether or not event.id is also in the key.
    fetchEventTemplate.mockImplementation(async (eventId: string) => ({
      ...legacyTemplate,
      body_template: eventId === "evt-a" ? "<p>Event A body</p>" : "<p>Event B body</p>",
    }));
    fetchEventTemplates.mockResolvedValue([]);

    renderPageWithEventSwitch();
    await waitFor(() => expect(bodyValue(getBodyView())).toBe("<p>Event A body</p>"));

    fireEvent.click(screen.getByRole("link", { name: "Switch event" }));
    await waitFor(() => expect(bodyValue(getBodyView())).toBe("<p>Event B body</p>"));

    // A remounted editor starts with an empty history, so this must be a no-op - if the subtree
    // hadn't actually remounted, this would revert straight back to event A's body instead.
    undo(getBodyView());
    expect(bodyValue(getBodyView())).toBe("<p>Event B body</p>");
  });

  it("indents on Tab in the body editor but lets Shift+Tab leave the field", async () => {
    fetchEventTemplate.mockResolvedValue({
      ...legacyTemplate,
      body_template:
        "<mjml><mj-body><mj-section><mj-column><mj-text>Hi</mj-text></mj-column></mj-section></mj-body></mjml>",
    });
    const view = await renderAndGetBodyField();
    setBodyCursor(view, 0);

    // CodeMirror's keymap handling listens on its own contentDOM, not the field's outer wrapper
    // (there's no React onKeyDown prop on the body field anymore - see the Tab keymap in
    // CommunicationPage.tsx's `bodyExtensions`), so the event has to be dispatched there for the
    // real keymap handler to see it, same as a real keypress would reach it in a browser.
    fireEvent.keyDown(view.contentDOM, { key: "Tab" });
    expect(bodyValue(view).startsWith("  ")).toBe(true);

    const shiftTab = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    view.contentDOM.dispatchEvent(shiftTab);
    expect(shiftTab.defaultPrevented).toBe(false);
  });
});

// The variable chips are in a menu of their own (opened with "Insert variable") so that the list
// does not push the editor down the page; the menu narrows them to what its search box holds.
describe("CommunicationPage Insert variable menu", () => {
  const richTemplate = {
    allowed_placeholders: ["first_name", "event_name", "ticket_url", "apple_wallet_url", "sponsor_banner"],
    required_url_placeholders: ["ticket_url"],
    image_placeholders: ["sponsor_banner"],
  };

  async function renderRichPage() {
    fetchEventTemplate.mockResolvedValue({ ...legacyTemplate, ...richTemplate });
    return renderAndGetBodyField();
  }

  const search = (text: string) =>
    fireEvent.change(screen.getByRole("textbox", { name: "Search variables" }), { target: { value: text } });

  it("keeps the chips out of the page until the menu is opened, and names what the template requires under them", async () => {
    await renderRichPage();
    expect(screen.queryByRole("button", { name: "{{first_name}}" })).toBeNull();

    const menu = openVariableMenu();

    expect(within(menu).getByRole("button", { name: "{{first_name}}" })).toBeTruthy();
    expect(within(menu).getByText(/Required in this template/)).toBeTruthy();
    expect(within(menu).getByText("ticket_url")).toBeTruthy();
  });

  it("narrows the chips to the names that contain what is typed, whatever its case, and drops a heading with nothing left", async () => {
    await renderRichPage();
    const menu = openVariableMenu();
    for (const heading of ["Attendee", "Event", "Ticket & QR", "Wallet", "Images"]) {
      expect(within(menu).getByText(heading), heading).toBeTruthy();
    }
    expect(within(menu).getByText(/Wallet chips insert an Add to Wallet badge button/)).toBeTruthy();
    // Its own distance below would come on top of the padding of the list, and leave more room under it than above it.
    expect(within(menu).getByText(/Wallet chips insert an Add to Wallet badge button/).closest(".at-flow")).toBeNull();

    search(" NAME ");

    expect(within(menu).getByRole("button", { name: "{{first_name}}" })).toBeTruthy();
    expect(within(menu).getByRole("button", { name: "{{event_name}}" })).toBeTruthy();
    for (const name of ["ticket_url", "apple_wallet_url", "sponsor_banner"]) {
      expect(within(menu).queryByRole("button", { name: `{{${name}}}` }), name).toBeNull();
    }
    expect(within(menu).getByText("Attendee")).toBeTruthy();
    expect(within(menu).getByText("Event")).toBeTruthy();
    for (const heading of ["Ticket & QR", "Wallet", "Images"]) {
      expect(within(menu).queryByText(heading), heading).toBeNull();
    }
    // The advice is about the wallet chips, so it goes with them.
    expect(within(menu).queryByText(/Wallet chips insert/)).toBeNull();
  });

  it("says so when no variable matches, and lists them all again once the search is cleared", async () => {
    await renderRichPage();
    const menu = openVariableMenu();

    search("zzz");
    // The shared EmptyState (an <output>, a status that is announced politely), not a bare paragraph.
    expect(within(menu).getByText("No matching variables").closest("output")).not.toBeNull();
    expect(within(menu).getByText("Try a different search.")).toBeTruthy();
    // The search box stays, so that the search can be changed or cleared.
    expect(within(menu).getByRole("textbox", { name: "Search variables" })).toBeTruthy();
    expect(within(menu).queryByRole("button", { name: "{{first_name}}" })).toBeNull();

    search("");
    expect(within(menu).queryByText("No matching variables")).toBeNull();
    expect(within(menu).getByRole("button", { name: "{{first_name}}" })).toBeTruthy();
  });

  describe("the larger picture of an image chip", () => {
    const LOGO = "https://cdn.example.com/logo.png";
    const preview = () => document.querySelector<HTMLElement>(".communication-chip-preview");

    async function renderLogoPage() {
      fetchEventTemplate.mockResolvedValue({ ...legacyTemplate, logo_url: LOGO });
      await renderAndGetBodyField();
      const menu = openVariableMenu();
      return { menu, chip: within(menu).getByRole("button", { name: "{{logo_url}}" }) };
    }

    // The panel scrolls, so a picture inside it is clipped at its top edge: the chip in the first row, right under the search
    // box, had no room above it for the picture. jsdom does no layout, so this checks where the picture is drawn.
    it("is drawn in the page body, outside the scrolling panel, while the chip is hovered", async () => {
      const { menu, chip } = await renderLogoPage();
      expect(preview()).toBeNull();

      fireEvent.mouseEnter(chip);

      const shown = preview();
      expect(shown).not.toBeNull();
      expect(menu.contains(shown)).toBe(false);
      expect(shown!.parentElement).toBe(document.body);
      expect(shown!.querySelector("img")?.getAttribute("src")).toBe(LOGO);
      // Hidden until Floating UI has placed it, then fixed against the screen.
      expect(shown!.style.opacity).toBe("0");
      await waitFor(() => expect(shown!.style.opacity).toBe(""));
      expect(shown!.style.position).toBe("fixed");

      fireEvent.mouseLeave(chip);
      expect(preview()).toBeNull();
    });

    it("opens on keyboard focus too, and closes when the chip is left", async () => {
      const { chip } = await renderLogoPage();

      fireEvent.focus(chip);
      const shown = preview();
      expect(shown).not.toBeNull();
      await waitFor(() => expect(shown!.style.opacity).toBe(""));

      fireEvent.blur(chip);
      expect(preview()).toBeNull();
    });

    // jsdom does no layout: the chip's own position is what the test moves.
    const chipRect = (top: number) => ({ top, left: 40, bottom: top + 22, right: 190, width: 150, height: 22, x: 40, y: top, toJSON: () => ({}) }) as DOMRect;

    it("closes when the list scrolls and moves the chip out from under it", async () => {
      const { menu, chip } = await renderLogoPage();
      const position = vi.spyOn(chip, "getBoundingClientRect").mockReturnValue(chipRect(300));
      fireEvent.mouseEnter(chip);
      const shown = preview();
      await waitFor(() => expect(shown!.style.opacity).toBe(""));

      position.mockReturnValue(chipRect(180));
      fireEvent.scroll(menu);

      expect(preview()).toBeNull();
    });

    // Focusing a chip scrolls it into view before its picture opens, and the scroll event for that arrives after.
    it("stays open through a scroll that does not move the chip", async () => {
      const { menu, chip } = await renderLogoPage();
      vi.spyOn(chip, "getBoundingClientRect").mockReturnValue(chipRect(300));
      fireEvent.focus(chip);
      const shown = preview();
      await waitFor(() => expect(shown!.style.opacity).toBe(""));

      fireEvent.scroll(menu);

      expect(preview()).toBe(shown);
    });

    it("leaves nothing behind when the chip is left before the picture has been placed", async () => {
      const { chip } = await renderLogoPage();

      fireEvent.mouseEnter(chip);
      fireEvent.mouseLeave(chip);
      // Let the placement that was already under way finish: it must not draw the picture again.
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(preview()).toBeNull();
    });

    it("is not drawn for a chip that has no picture", async () => {
      await renderLogoPage();
      const chip = within(openVariableMenu()).getByRole("button", { name: "{{first_name}}" });

      fireEvent.mouseEnter(chip);
      fireEvent.focus(chip);

      expect(preview()).toBeNull();
    });
  });

  it("closes once a variable is inserted and leaves the cursor in the body", async () => {
    const view = await renderRichPage();
    focusBodyAtEnd(view);

    fireEvent.click(variableChip("{{first_name}}"));

    expect(bodyValue(view)).toBe("<p>Hi</p>{{first_name}}");
    expect(screen.queryByRole("group", { name: "Insert variable" })).toBeNull();
    expect(view.hasFocus).toBe(true);
  });
});

// The Insert variable button is not a control of one field (it fills the Subject as well as the body), so it stands at the right end of
// the row above the body editor, where the editor's own hint or toolbar is. It is a small button: a default-size one is out of scale
// with that hint and that toolbar. The body is a block like the Subject, the two one step from each other
// (standards/admin-spa/ui-gotchas.md, "A block of a form").
describe("CommunicationPage template card layout", () => {
  it("puts the small Insert variable button at the right end of the row above the editor", async () => {
    const view = await renderAndGetBodyField();

    const trigger = screen.getByRole("button", { name: "Insert variable" });
    const bar = trigger.closest(".communication-code-bar") as HTMLElement;
    expect(bar.lastElementChild?.contains(trigger)).toBe(true);
    expect(bar.nextElementSibling?.contains(view.dom)).toBe(true);
    expect(trigger.closest(".at-card__header")).toBeNull();
    expect(trigger.className).toMatch(/at-btn--sm/);
  });

  it("sets the body as a row (what it is, and Insert variable) above the editor, one stack with the Subject", async () => {
    const view = await renderAndGetBodyField();

    const body = view.dom.closest(".communication-code-field") as HTMLElement;
    const bar = (body.closest(".communication-editor-swap") as HTMLElement).previousElementSibling as HTMLElement;
    expect(bar.className).toBe("communication-code-bar");
    expect(bar.querySelector(".at-label")?.textContent).toBe("MJML source");
    expect(bar.querySelector(".at-hint")?.textContent).toBe("Type {{ for variables, or use Insert variable.");
    expect(body.contains(view.dom)).toBe(true);
    expect(body.children).toHaveLength(1);
    // The stack spaces the two blocks (settings-card-stack: a column with a --space-3 gap), so neither writes a margin of its own.
    const stack = screen.getByLabelText("Subject").closest(".settings-card-stack") as HTMLElement;
    expect(stack).not.toBeNull();
    expect(stack.contains(body)).toBe(true);
  });
});
