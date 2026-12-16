import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * What keeps text readable in the admin SPA (AGENTS.md, "Admin SPA readability"): the lines of a short block are made even so that
 * a lone word never ends it, a label wraps instead of being cut to "Attende…", and a column is never so narrow that only a word or
 * two fits on a line. All of it is CSS, which the tests in jsdom cannot see, and each rule is a guess about layout that a later
 * edit can quietly undo, so they are pinned here (the pages themselves were looked at in real Chrome, at 1280px and at 390px).
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8").replaceAll(/\/\*[\s\S]*?\*\//g, "");

interface Rule {
  /** The `@media` the rule sits in, or null. */
  media: string | null;
  selector: string;
  body: string;
}

/** Every rule of a stylesheet with the media query it sits in (these files nest only one level deep). */
function parse(css: string): Rule[] {
  const rules: Rule[] = [];
  const open: string[] = [];
  let prelude = "";
  let bodyStart = 0;
  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    if (ch === "{") {
      open.push(prelude.trim());
      prelude = "";
      bodyStart = i + 1;
    } else if (ch === "}") {
      const head = open.pop() ?? "";
      if (!head.startsWith("@")) {
        const media = open.find((p) => p.startsWith("@media") || p.startsWith("@container")) ?? null;
        rules.push({ media, selector: head.replaceAll(/\s+/g, " "), body: css.slice(bodyStart, i) });
      }
      prelude = "";
      bodyStart = i + 1;
    } else {
      prelude += ch;
    }
  }
  return rules;
}

/** The tables fold their columns only from 1024px (below it they keep every column and scroll sideways), so a ladder written as `(max-width: N)` is `(min-width: 1024px) and (max-width: N)` in the CSS. */
function foldedFrom1024(media: string | null): string | null {
  const m = media === null ? null : /^@media \(max-width: (\d+px)\)$/.exec(media);
  return m ? `@media (min-width: 1024px) and (max-width: ${m[1]})` : null;
}

function bodyOf(rules: Rule[], selector: string, media: string | null = null): string {
  const alt = foldedFrom1024(media);
  const found = rules.find((r) => r.selector === selector && r.media === media) ?? rules.find((r) => r.selector === selector && r.media === alt);
  expect(found, `no rule for ${selector}${media ? ` in ${media}` : ""}`).toBeDefined();
  return found!.body;
}

/** A property that is set, as the declaration `name: value` (not a longer property that ends in the same letters, `min-height` for `height`). */
const sets = (body: string, name: string, value: string) =>
  new RegExp(String.raw`(?:^|[;\s])${name}\s*:\s*${value}\s*(?:;|$)`).test(body.trim());
const declares = (body: string, name: string) => new RegExp(String.raw`(?:^|[;\s])${name}\s*:`).test(body);

const base = parse(read("packages/ui/src/styles/tokens/base.css"));
const emptyState = parse(read("packages/ui/src/styles/components/empty-state.css"));
const components = parse(read("packages/ui/src/styles/components.css"));
const staff = parse(read("apps/admin/src/staff.css"));
const users = parse(read("apps/admin/src/pages/users-page.css"));
const reports = parse(read("apps/admin/src/pages/reports-page.css"));
const attendees = parse(read("apps/admin/src/attendees/attendees.css"));
const requests = parse(read("apps/admin/src/registration/registration-requests.css"));
const requestDetail = parse(read("apps/admin/src/registration/request-detail.css"));
const notifications = parse(read("apps/admin/src/settings/notifications-panel.css"));
const requirements = parse(read("apps/admin/src/requirements/requirements.css"));
const importPage = parse(read("apps/admin/src/pages/import.css"));

describe("the baseline: running text runs to the edge of its column, short standalone texts are balanced", () => {
  it("is pretty on the body, so that every description, hint and paragraph inherits it and none is a narrow block with an empty strip beside it", () => {
    expect(sets(bodyOf(base, "body"), "text-wrap", "pretty")).toBe(true);
  });

  it("balances the texts that stand alone: headings, titles, an empty state and a toast", () => {
    const selector = base.find((r) => r.media === null && r.selector.startsWith("h1, h2, h3, h4, h5, h6,"))?.selector ?? "";
    for (const part of ["h1", "h6", ".at-card__title", ".at-pageheader__title", ".at-empty-state__title", ".at-empty-state__desc", ".at-toast"]) {
      expect(selector, part).toContain(part);
    }
    // A tooltip box is as wide as the unbroken text, so balancing its lines only leaves an empty strip on the right.
    expect(selector).not.toContain("tooltip");
    expect(sets(bodyOf(base, selector), "text-wrap", "balance")).toBe(true);
  });

  it("leaves what is typed, or laid out by its author, as it is (the longhand, which keeps a pre's own white-space)", () => {
    const body = bodyOf(base, "input, textarea, select, pre, code, kbd, samp");
    expect(sets(body, "text-wrap-style", "auto")).toBe(true);
    expect(declares(body, "text-wrap")).toBe(false);
  });

  it("gives the description of an empty or error state room for two even lines of a sentence of this length", () => {
    const width = /max-width:\s*(\d+)ch/.exec(bodyOf(emptyState, ".at-empty-state__desc"));
    expect(Number(width?.[1])).toBeGreaterThanOrEqual(40);
  });
});

describe("a notice with an action, on a phone", () => {
  it("puts the action under the text instead of beside it, lined up with the text", () => {
    const media = "@media (max-width: 640px)";
    expect(sets(bodyOf(components, ".at-notice--has-action", media), "flex-wrap", "wrap")).toBe(true);
    expect(sets(bodyOf(components, ".at-notice--has-action .at-notice__action", media), "flex", "1 0 100%")).toBe(true);
    expect(bodyOf(components, ".at-notice--has-action .at-notice__action", media)).toMatch(/padding-left:\s*calc\(1em \+ var\(--space-2\)\)/);
  });
});

describe("the stat tiles (Overview, Users, Reports): one tile, one sheet", () => {
  const tiles = parse(read("apps/admin/src/components/stat-tile.css"));
  const media = "@media (max-width: 640px)";

  it("is at least as tall as its icon, never exactly, so a label that wraps makes it taller", () => {
    const body = bodyOf(tiles, ".stat-tile");
    expect(sets(body, "min-height", "48px")).toBe(true);
    expect(declares(body, "height")).toBe(false);
  });

  it("lets the label wrap, where an ellipsis would hide the word", () => {
    expect(declares(bodyOf(tiles, ".stat-tile__label"), "white-space")).toBe(false);
  });

  it("gives the text more room on a phone (less padding at the sides and above, a smaller icon) and is not a fixed height", () => {
    expect(declares(bodyOf(tiles, ".stat-tile", media), "height")).toBe(false);
    expect(sets(bodyOf(tiles, ".stat-tile-card > .at-card__body", media), "padding", String.raw`var\(--space-3\) 10px`)).toBe(true);
    expect(sets(bodyOf(tiles, ".stat-tile__icon", media), "width", "30px")).toBe(true);
  });

  it("centres the tile in the height the grid gives it, so a taller sibling does not leave the text at the top", () => {
    const body = bodyOf(tiles, ".stat-tile-card > .at-card__body");
    expect(sets(body, "display", "flex")).toBe(true);
    expect(sets(body, "align-items", "center")).toBe(true);
  });

  it("is used by every page that shows the tiles, and none of them keeps a copy of its rules", () => {
    for (const [path, own] of [
      ["apps/admin/src/staff.css", ".overview-kpi"],
      ["apps/admin/src/pages/reports-page.css", ".reports-stat"],
      ["apps/admin/src/pages/users-page.css", ".users-page__stat-icon"],
    ] as const) {
      expect(read(path)).not.toContain(own);
    }
  });
});

describe("the attendee page", () => {
  it("lets the check-in time move under the day when the chip is too narrow for both on a line", () => {
    expect(sets(bodyOf(attendees, ".attendee-status-chip__checkin"), "flex-wrap", "wrap")).toBe(true);
  });

  it("gives the subtitle the whole width under the title and the actions on a phone, where beside the actions it had 127px", () => {
    const media = "@media (max-width: 767px)";
    expect(sets(bodyOf(attendees, ".attendee-detail-pageheader .at-pageheader__row", media), "display", "grid")).toBe(true);
    expect(sets(bodyOf(attendees, ".attendee-detail-pageheader .at-pageheader__row > :first-child", media), "display", "contents")).toBe(true);
    expect(sets(bodyOf(attendees, ".attendee-detail-pageheader .at-pageheader__subtitle", media), "grid-column", "1 / -1")).toBe(true);
  });
});

describe("the attendee page's Activity log, on a phone", () => {
  const media = "@media (max-width: 560px)";

  it("wraps a row, so that the time and the person can go under the text instead of beside it", () => {
    expect(sets(bodyOf(attendees, ".at-tl-item", media), "flex-wrap", "wrap")).toBe(true);
  });

  it("gives the time and the person a line of their own, lined up with the text: beside it they left it a column of 66px at 390px", () => {
    const meta = bodyOf(attendees, ".at-tl-meta", media);
    expect(sets(meta, "flex", "0 0 100%")).toBe(true);
    expect(sets(meta, "flex-direction", "row")).toBe(true);
    expect(sets(meta, "flex-wrap", "wrap")).toBe(true);
    expect(sets(meta, "padding-left", String.raw`calc\(28px \+ 12px\)`)).toBe(true);
    // The indent is the dot and the gap of the row, which are what it lines up with: changing either has to change it too.
    expect(sets(bodyOf(attendees, ".at-tl-dot"), "width", "28px")).toBe(true);
    expect(sets(bodyOf(attendees, ".at-tl-item"), "gap", "12px")).toBe(true);
  });

  it("lets the person's name wrap, where a long address would stick out of the row, and keeps the time on one line", () => {
    const actor = bodyOf(attendees, ".at-tl-actor", media);
    expect(sets(actor, "white-space", "normal")).toBe(true);
    expect(sets(actor, "overflow-wrap", "anywhere")).toBe(true);
    // A date broken in the middle is worse than a long one.
    expect(sets(bodyOf(attendees, ".at-tl-time"), "white-space", "nowrap")).toBe(true);
  });
});

describe("the attendee page's Notes", () => {
  it("lets the head of a note wrap, so that the time goes to the next line instead of past the card (it stuck out at 390px)", () => {
    expect(sets(bodyOf(attendees, ".at-notes-list__head"), "flex-wrap", "wrap")).toBe(true);
  });

  it("lets the avatar, the name and the role wrap too, and the group shrink below its content, so a long name does not hold the head wide", () => {
    const group = bodyOf(attendees, ".at-notes-list__author-group");
    expect(sets(group, "flex-wrap", "wrap")).toBe(true);
    expect(sets(group, "min-width", "0")).toBe(true);
  });

  it("breaks a name that does not fit (an address, when that is the name) only where it has to", () => {
    const author = bodyOf(attendees, ".at-notes-list__author");
    expect(sets(author, "overflow-wrap", "anywhere")).toBe(true);
    expect(declares(author, "word-break")).toBe(false);
  });
});

describe("the notification settings, on a phone and on a tablet", () => {
  // Below 1024px: the 460px box of a 768px screen would give the type 84px of a fixed layout, and the description ran to 13 lines.
  const media = "@media (max-width: 1023px)";
  const row = ".item-table .table.notifications-type-matrix tbody";

  it("shows the type x channel matrix as a block for each type: the text across the width and the toggles under it, each named", () => {
    expect(sets(bodyOf(notifications, `${row} tr`, media), "display", "grid")).toBe(true);
    expect(sets(bodyOf(notifications, `${row} td:first-child`, media), "grid-column", "1 / -1")).toBe(true);
    expect(sets(bodyOf(notifications, `${row} td:not(:first-child)::before`, media), "content", "attr\\(data-label\\)")).toBe(true);
    // The header row stays for assistive tech and is out of sight.
    expect(sets(bodyOf(notifications, ".notifications-type-matrix thead", media), "position", "absolute")).toBe(true);
  });

  it("takes the height and the padding of the shared row back for a block of a type, which holds a name, a description and its toggles", () => {
    expect(sets(bodyOf(notifications, `${row} tr`, media), "height", "auto")).toBe(true);
    expect(sets(bodyOf(notifications, `${row} td`, media), "padding", "0")).toBe(true);
    expect(sets(bodyOf(notifications, `${row} td`, media), "width", "auto")).toBe(true);
  });

  it("puts the webhook's fields one under the other, where side by side the format's select cut 'Generic JSON'", () => {
    const body = bodyOf(notifications, ".notifications-webhook-row > .mail-secret-field, .notifications-webhook-row > .at-field", "@media (max-width: 480px)");
    expect(sets(body, "flex", "1 1 100%")).toBe(true);
  });
});

describe("the Users cards", () => {
  it("wrap their head when the name and the badge with its icons do not fit side by side, instead of squeezing the name to a few letters a line", () => {
    expect(sets(bodyOf(users, ".users-page__card-head"), "flex-wrap", "wrap")).toBe(true);
    const basis = /flex:\s*1 1 ([\d.]+)rem/.exec(bodyOf(users, ".users-page__card-head > :first-child"));
    expect(Number(basis?.[1])).toBeGreaterThanOrEqual(13);
    expect(sets(bodyOf(users, ".users-page__card-head > .sessions-card-head-end"), "margin-left", "auto")).toBe(true);
  });

  it("give a cell that holds a time with its local time under it both columns, where in one it ran to three lines of one or two words", () => {
    expect(sets(bodyOf(users, ".users-page__card-meta > .users-page__card-meta-wide"), "grid-column", "1 / -1")).toBe(true);
  });
});

describe("the Users cards, on a phone", () => {
  it("name the user whole, wrapped, where a table cell truncates", () => {
    const body = bodyOf(users, ".users-page__card .users-page__user-name, .users-page__card .users-page__user-email", "@media (max-width: 768px)");
    expect(sets(body, "white-space", "normal")).toBe(true);
    expect(sets(body, "overflow-wrap", "anywhere")).toBe(true);
  });
});

describe("the sessions table (Users & roles), on a laptop", () => {
  it("drops its Sign-in column from 1181px to 1499px, right after the tablet range that drops three columns: Device and IP address stay", () => {
    expect(sets(bodyOf(staff, ".sessions-col-tablet-hide", "@media (min-width: 768px) and (max-width: 1180px)"), "display", "none")).toBe(true);
    expect(sets(bodyOf(staff, ".sessions-col-laptop-hide", "@media (min-width: 1181px) and (max-width: 1499px)"), "display", "none")).toBe(true);
  });

  it("hides nothing from 1500px, where the eight columns fit in a line or two a cell, and nothing outside that range", () => {
    expect(staff.some((r) => r.selector.includes("sessions-col-laptop-hide") && r.media === null)).toBe(false);
    expect(staff.filter((r) => r.selector.includes("sessions-col-laptop-hide")).map((r) => r.media)).toEqual(["@media (min-width: 1181px) and (max-width: 1499px)"]);
  });
});

describe("the sessions table", () => {
  it("breaks the IP cell inside a word only when it does not fit: 'Internal network' under an address was cut to 'Interna' / 'l network'", () => {
    const body = bodyOf(staff, ".sessions-ip-cell");
    expect(sets(body, "overflow-wrap", "anywhere")).toBe(true);
    expect(declares(body, "word-break")).toBe(false);
  });
});

describe("the pieces of the second review round (Reports chart, Danger zone, tabs, dialogs)", () => {
  const settings = parse(read("apps/admin/src/pages/event-settings-page.css"));
  const tabs = parse(read("apps/admin/src/components/scroll-fade-tabs.css"));
  const loader = parse(read("packages/ui/src/styles/components/loader.css"));
  const preview = parse(read("apps/admin/src/communication/wallet-message-preview.css"));

  it("grows the hourly chart into the height of the card beside it, so no empty strip is left under the hour labels", () => {
    expect(sets(bodyOf(reports, ".reports-panels > .at-card"), "display", "flex")).toBe(true);
    expect(sets(bodyOf(reports, ".reports-panels > .at-card > .at-card__body"), "flex", "1")).toBe(true);
    expect(sets(bodyOf(reports, ".reports-chart"), "flex", "1")).toBe(true);
    expect(sets(bodyOf(reports, ".reports-chart__track"), "flex", "1")).toBe(true);
    // The bar's percentage height has to resolve against a track whose height is not a fixed number.
    expect(sets(bodyOf(reports, ".reports-chart__bar"), "position", "absolute")).toBe(true);
  });

  it("lets a Danger zone description run to the button instead of stopping at 640px", () => {
    expect(declares(bodyOf(settings, ".danger-zone__desc"), "max-width")).toBe(false);
  });

  it("gives the focus ring of a tab room inside the scroll box, and takes the room back so the strip does not move", () => {
    const body = bodyOf(tabs, ".scroll-fade-tabs__scroll");
    expect(body).toMatch(/padding:\s*4px 4px 0/);
    expect(body).toMatch(/margin:\s*-4px -4px 0/);
  });

  it("brings a notice into a dialog with the dialog, without a slide of its own, and not at all for reduced motion", () => {
    expect(bodyOf(loader, "dialog[open] .at-notice")).toMatch(/animation:\s*at-fade-in 0\.15s/);
    expect(bodyOf(loader, ".at-fade-in, .content > *, :where(.scroll-fade-tabs, .at-tabs) ~ *, :where([role=\"tabpanel\"]), dialog[open], dialog[open] .at-notice, dialog[open] > :not(.at-modal-backdrop, [class*=\"backdrop\"])", "@media (prefers-reduced-motion: reduce)")).toMatch(/animation:\s*none/);
  });

  it("keeps the text under the wallet preview clear of the stacked layers that peek out under the card", () => {
    expect(sets(bodyOf(preview, ".wallet-message-preview"), "gap", "var\\(--space-4\\)")).toBe(true);
  });
});

describe("the Requests tab of the Registration page", () => {
  it("lets a name, an address, a company and a department wrap, and breaks inside a word only when it does not fit: none is cut to an ellipsis", () => {
    for (const selector of [
      ".registration-requests__name",
      ".registration-requests__email",
      ".registration-requests__company",
      ".registration-requests__department, .registration-requests__affiliation",
    ]) {
      const body = bodyOf(requests, selector);
      expect(sets(body, "overflow-wrap", "anywhere"), selector).toBe(true);
      expect(declares(body, "white-space"), selector).toBe(false);
      expect(declares(body, "text-overflow"), selector).toBe(false);
    }
  });

  it("balances a company and a department, which stand alone in their cell, so that a name of two lines does not end on a word or two", () => {
    expect(sets(bodyOf(requests, ".registration-requests__company > span"), "text-wrap", "balance")).toBe(true);
  });

  it("gives the muted texts of a selected row and card the secondary grey, which is readable on the tint (the muted one is under 4.5:1)", () => {
    for (const selector of [
      ".attendees-table-v2__row--selected .registration-requests__email, .attendees-table-v2__row--selected .registration-requests__department, .attendees-table-v2__row--selected .registration-requests__mail-kind, .attendees-table-v2__row--selected .registration-requests__none, .attendees-table-v2__row--selected .registration-requests__below-1360, .attendees-table-v2__row--selected .registration-requests__below-1180, .registration-requests__card--selected .registration-requests__email, .registration-requests__card--selected .registration-requests__affiliation, .registration-requests__card--selected .registration-requests__mail-kind, .registration-requests__card--selected .registration-requests__card-label, .registration-requests__card--selected .registration-requests__none",
    ]) {
      expect(sets(bodyOf(requests, selector), "color", "var\\(--text-secondary\\)")).toBe(true);
    }
  });

  it("leaves the colours of a time of a request to the look of every time (time-stack.css), with no colour of its own on a time in the table or the cards", () => {
    const ofATime = requests.filter((rule) => /(?:^|[\s.])time\b|time-stack/.test(rule.selector));
    expect(ofATime.length).toBeGreaterThan(0);
    for (const rule of ofATime) expect(declares(rule.body, "color"), rule.selector).toBe(false);
  });

  it("insets the banner of the waiting requests and the boxed table by the card's own spacing, so neither touches its edge", () => {
    expect(sets(bodyOf(requests, ".registration-requests__banner"), "padding", "var\\(--space-4\\) var\\(--space-4\\) 0")).toBe(true);
    expect(sets(bodyOf(requests, ".registration-requests__box"), "margin", "var\\(--space-4\\)")).toBe(true);
    expect(sets(bodyOf(requests, ".registration-requests__cards-wrap"), "margin", "var\\(--space-4\\)")).toBe(true);
  });

  it("keeps the shared fixed layout of the boxed table: no minimum width, no automatic layout and no sideways scroll of its own, which were what squeezed the guest to 59px at 1024px", () => {
    for (const rule of requests.filter((r) => r.selector.includes("registration-requests__box") || r.selector.includes("registration-requests__table"))) {
      for (const property of ["min-width", "table-layout", "overflow-x"]) expect(declares(rule.body, property), `${rule.selector} ${property}`).toBe(false);
    }
    expect(requests.some((r) => r.selector.includes("table-wrap"))).toBe(false);
  });

  it("gives the cards a box that looks like the table's: a border, rounded corners and a grey head row for Select all", () => {
    expect(sets(bodyOf(requests, ".registration-requests__cards-wrap"), "border", "1px solid var\\(--border\\)")).toBe(true);
    expect(sets(bodyOf(requests, ".registration-requests__cards-wrap"), "overflow", "hidden")).toBe(true);
    expect(sets(bodyOf(requests, ".registration-requests__selectall"), "background", "var\\(--surface-sunken\\)")).toBe(true);
  });

  it("puts the badge and the name of the last email on one line in a card, and in a column in the table", () => {
    const card = bodyOf(requests, ".registration-requests__card-mail .registration-requests__mail");
    expect(sets(card, "flex-direction", "row")).toBe(true);
    expect(sets(bodyOf(requests, ".registration-requests__mail"), "flex-direction", "column")).toBe(true);
  });

  it("gives a long answer the whole row and has one column of pairs on a phone (the name and the address wrap in the shared dialog header)", () => {
    expect(sets(bodyOf(requestDetail, ".request-detail__wide"), "grid-column", "1 / -1")).toBe(true);
    expect(sets(bodyOf(requestDetail, ".request-detail__grid", "@media (max-width: 520px)"), "grid-template-columns", "minmax\\(0, 1fr\\)")).toBe(true);
  });

  it("lets the head of an email wrap, so that its badge goes under its name on a phone, and keeps Delete apart from the decisions", () => {
    expect(sets(bodyOf(requestDetail, ".request-detail__mail-head"), "flex-wrap", "wrap")).toBe(true);
    expect(sets(bodyOf(requestDetail, ".request-detail__delete"), "margin-right", "auto")).toBe(true);
  });

  it("is a column of cards, a card a column of lines, with no fixed height", () => {
    expect(sets(bodyOf(requests, ".registration-requests__cards"), "flex-direction", "column")).toBe(true);
    const card = bodyOf(requests, ".registration-requests__card");
    expect(sets(card, "flex-direction", "column")).toBe(true);
    expect(declares(card, "height")).toBe(false);
  });
});

describe("the Registration page's suggested questions: the card header, the window and its badges (looked at in real Chrome at 1280px and 390px)", () => {
  const requirements = parse(read("apps/admin/src/requirements/requirements.css"));
  const suggested = parse(read("apps/admin/src/registration/suggested-questions.css"));

  it("lets the header of the card grow on a wide phone, with the title first and the two buttons under it, instead of a button hanging out of the card", () => {
    const media = "@media (min-width: 481px) and (max-width: 640px)";
    const header = bodyOf(requirements, ".requirements-section--registration .at-card__header", media);
    expect(sets(header, "flex-wrap", "wrap")).toBe(true);
    expect(sets(header, "height", "auto")).toBe(true);
    expect(sets(bodyOf(requirements, ".requirements-section--registration .at-card__actions", media), "flex-wrap", "wrap")).toBe(true);
  });

  it("keeps the two buttons of the header in the row of the title with only their icons from 480px down (the one standard of a card header, card-actions-icons.css)", () => {
    const icons = parse(read("apps/admin/src/components/card-actions-icons.css"));
    const media = "@media (max-width: 480px)";
    expect(sets(bodyOf(icons, ".card-actions-icons .at-card__header", media), "flex-wrap", "nowrap")).toBe(true);
    expect(sets(bodyOf(icons, ".card-actions-icons .at-card__actions .at-btn:has(> .at-btn__icon)", media), "width", String.raw`var\(--control-h-sm\)`)).toBe(true);
    expect(sets(bodyOf(icons, ".card-actions-icons .at-card__actions .at-btn:has(> .at-btn__icon) > span:not(.at-btn__icon)", media), "clip-path", String.raw`inset\(50%\)`)).toBe(true);
    expect(read("apps/admin/src/requirements/EventCustomFieldsCard.tsx")).toContain('className="card-actions-icons"');
  });

  it("keeps the header of the legal text editor and of the companion card in one row on a phone", () => {
    expect(readFileSync(join(ROOT, "apps/admin/src/registration/LegalTextEditor.tsx"), "utf8")).toContain('className="card-actions-icons"');
    expect(readFileSync(join(ROOT, "apps/admin/src/attendees/CompanionCard.tsx"), "utf8")).toContain('className="card-actions-icons"');
    const legal = parse(read("apps/admin/src/registration/legal-texts.css"));
    expect(sets(bodyOf(legal, ".legal-editor__header-actions", "@media (max-width: 480px)"), "flex-wrap", "nowrap")).toBe(true);
  });

  it("keeps the label of the legal text and its view switch in one row, the switch at the right", () => {
    const sheet = parse(read("apps/admin/src/registration/legal-editor.css"));
    const head = bodyOf(sheet, ".legal-editor-head");
    expect(sets(head, "display", "flex")).toBe(true);
    expect(sets(head, "justify-content", "space-between")).toBe(true);
  });

  it("fills the state badge of a card header with the colour of its state, like the Live chip, and leaves the badge of a row soft", () => {
    const ui = parse(read("packages/ui/src/styles/components.css"));
    expect(sets(bodyOf(ui, ":is(.at-card__actions, .at-card__meta) .at-badge--ok"), "background", String.raw`#248139`)).toBe(true);
    expect(sets(bodyOf(ui, ":is(.at-card__actions, .at-card__meta) .at-badge--warn"), "background", String.raw`#bc5408`)).toBe(true);
    expect(sets(bodyOf(ui, ":is(.at-card__actions, .at-card__meta) .at-badge:not(.at-badge--outline)"), "color", String.raw`var\(--text-on-primary\)`)).toBe(true);
    // The rule is scoped to the header: the base badge keeps its tint.
    expect(sets(bodyOf(ui, ".at-badge--ok"), "background", String.raw`var\(--status-ok-tint\)`)).toBe(true);
  });

  it("keeps the switch of a settings row at the right on a phone, not under the text", () => {
    const media = "@media (max-width: 640px)";
    const row = bodyOf(staff, ".settings-row--switch:has(.at-switch)", media);
    expect(sets(row, "flex-direction", "row")).toBe(true);
    expect(sets(bodyOf(staff, ".settings-row--switch:has(.at-switch) .settings-row__text", media), "min-width", "0")).toBe(true);
  });

  it("keeps the button of a row that links to another tab at the right on a phone, and two times on one line", () => {
    const media = "@media (max-width: 640px)";
    expect(sets(bodyOf(staff, ".settings-row--go", "@media (max-width: 640px)") ?? bodyOf(staff, ".settings-row--go"), "flex-direction", "row")).toBe(true);
    const times = bodyOf(parse(read("apps/admin/src/pages/event-settings-page.css")), ".settings-field-row--times", media);
    expect(sets(times, "grid-template-columns", String.raw`repeat\(2, minmax\(0, 1fr\)\)`)).toBe(true);
  });

  it("makes each question two lines on a phone (the name over the whole width, then the switch and the two buttons), so the name is never a few letters", () => {
    const media = "@container (max-width: 439px)";
    const row = bodyOf(requirements, ".requirements-section--registration .table tbody tr", media);
    expect(sets(row, "display", "grid")).toBe(true);
    expect(sets(bodyOf(requirements, ".requirements-section--registration .table tbody td:first-child", media), "grid-column", String.raw`1 / -1`)).toBe(true);
    expect(sets(bodyOf(requirements, ".requirements-section--registration .requirements-item-actions", media), "grid-column", "2")).toBe(true);
    // The head of the columns is not drawn, but it is not removed: a screen reader still has it.
    expect(sets(bodyOf(requirements, ".requirements-section--registration .table thead", media), "clip-path", String.raw`inset\(50%\)`)).toBe(true);
  });

  it("scrolls the window of the questions on a screen too short for it, so that its buttons can still be reached", () => {
    const body = bodyOf(suggested, ".confirm-dialog__panel:has(.suggested-questions)");
    expect(sets(body, "max-height", "100%")).toBe(true);
    expect(sets(body, "overflow-y", "auto")).toBe(true);
  });

  it("puts the badge of a question under its words on a phone, as wide as its own words and not as a bar across the row", () => {
    expect(sets(bodyOf(suggested, ".suggested-questions__row", "@media (max-width: 480px)"), "grid-template-columns", String.raw`auto minmax\(0, 1fr\)`)).toBe(true);
    // Under the words, not under the icon: in the second column.
    expect(sets(bodyOf(suggested, ".suggested-questions__row .at-badge", "@media (max-width: 480px)"), "grid-column", "2")).toBe(true);
    expect(sets(bodyOf(suggested, ".suggested-questions__row .at-badge", "@media (max-width: 480px)"), "justify-self", "start")).toBe(true);
  });

  it("wraps the words of a question inside their column instead of cutting them", () => {
    expect(sets(bodyOf(suggested, ".suggested-questions__title"), "overflow-wrap", "anywhere")).toBe(true);
    expect(sets(bodyOf(suggested, ".suggested-questions__text"), "min-width", "0")).toBe(true);
  });
});

describe("Theme by surface (Branding): the controls of the three rows line up and stack", () => {
  const controls = ".theme-surface-rows .settings-row__controls > *";

  it("gives the colour control and the font select of every row the same fixed width, so the rows line up", () => {
    const body = bodyOf(staff, controls);
    expect(sets(body, "width", "220px")).toBe(true);
    expect(sets(body, "flex", "0 0 220px")).toBe(true);
  });

  it("puts the controls under the text below 1024px, the two side by side while they fit, since a 768px screen has about 460px of content", () => {
    const media = "@media (max-width: 1023px)";
    expect(sets(bodyOf(staff, ".theme-surface-rows .settings-row", media), "flex-direction", "column")).toBe(true);
    expect(sets(bodyOf(staff, ".theme-surface-rows .settings-row", media), "align-items", "stretch")).toBe(true);
    expect(sets(bodyOf(staff, ".theme-surface-rows .settings-row__controls", media), "flex-wrap", "wrap")).toBe(true);
  });

  it("gives each control the whole row on a phone", () => {
    expect(sets(bodyOf(staff, controls, "@media (max-width: 640px)"), "width", "100%")).toBe(true);
  });
});

describe("the state of a secret field (Not set, the mask), on Mail and on Guest registration", () => {
  it("is set in the product font and the size of the text of a field, not in monospace: one font on a screen", () => {
    const body = bodyOf(staff, ".mail-secret-field__display-value");
    expect(declares(body, "font-family")).toBe(false);
    expect(sets(body, "font-size", String.raw`var\(--fs-body\)`)).toBe(true);
  });
});

describe("the text area (the description of a question, a long answer, a note)", () => {
  it("is set in the product font and the size of a field, not in monospace: it holds words, and the form had to override it", () => {
    const body = bodyOf(components, ".at-textarea");
    expect(declares(body, "font-family")).toBe(false);
    expect(declares(body, "font-size")).toBe(false);
    expect(sets(bodyOf(components, ".at-input, .at-select, .at-textarea"), "font-family", String.raw`var\(--font-sans\)`)).toBe(true);
  });
});

describe("the window of the field editor", () => {
  it("is wider than the other windows of its shell from a desktop width, and as wide as they are below it", () => {
    expect(sets(bodyOf(requirements, ".event-item-modal__panel"), "width", String.raw`min\(100%, 600px\)`)).toBe(true);
    expect(sets(bodyOf(requirements, ".event-item-modal__panel--wide", "@media (min-width: 1024px)"), "width", String.raw`min\(100%, 720px\)`)).toBe(true);
    expect(requirements.some((r) => r.selector === ".event-item-modal__panel--wide" && r.media === null)).toBe(false);
  });

  it("says the column name at the left of the footer, in a row of its own above the buttons when the window is too narrow for both", () => {
    expect(sets(bodyOf(requirements, ".custom-field-modal__footer"), "flex-wrap", "wrap")).toBe(true);
    const note = bodyOf(requirements, ".custom-field-modal__footer-note");
    expect(sets(note, "flex", "1 1 16rem")).toBe(true);
    expect(sets(note, "min-width", "0")).toBe(true);
  });
});

describe("the spacing of the Import page", () => {
  it("has one gap between its cards, the gap of the page's stack (.settings-sections): a card carries no margin of its own, which doubled it to 32px", () => {
    expect(sets(bodyOf(staff, ".settings-sections"), "gap", String.raw`var\(--space-4\)`)).toBe(true);
    expect(declares(bodyOf(importPage, ".import-card"), "margin-bottom")).toBe(false);
    expect(declares(bodyOf(importPage, ".import-card"), "margin")).toBe(false);
  });

  it("is one column of full-width cards: no grid of two halves, and no table style of its own", () => {
    const selectors = importPage.map((rule) => rule.selector);
    expect(selectors.filter((selector) => /^\.import-(?:two-col|stack)\b/.test(selector))).toEqual([]);
    expect(selectors.filter((selector) => /^\.import-(?:columns|sample|history)-table\b/.test(selector))).toEqual([]);
  });

  it("sets only the widths of the columns of its tables, on the shared box: the columns, the rows that are not imported, the preview and the history", () => {
    const widthOf = (selector: string) => sets(bodyOf(importPage, selector), "width", String.raw`\d+(?:\.\d+)?rem`);
    for (const table of ["columns", "invalid", "skipped", "sample", "history"]) {
      expect(widthOf(`.item-table.import-table--${table} .table th:first-child, .item-table.import-table--${table} .table td:first-child`), table).toBe(true);
    }
  });

  it("gives the date of the history the room of a whole date with its zone, so that it is not cut or run into the file name", () => {
    const body = bodyOf(importPage, ".item-table.import-table--history .table th:first-child, .item-table.import-table--history .table td:first-child");
    expect(sets(body, "width", String.raw`1[2-9](?:\.\d+)?rem`)).toBe(true);
    expect(sets(bodyOf(importPage, ".import-history__date"), "overflow", "hidden")).toBe(true);
    expect(sets(bodyOf(importPage, ".import-history__date"), "text-overflow", "ellipsis")).toBe(true);
  });

  it("scrolls the wide tables (the preview, the history) sideways inside their box, and the long lists (invalid and skipped rows) up and down", () => {
    expect(sets(bodyOf(importPage, `.item-table.import-table--sample .attendees-table-wrap, .item-table.import-table--history .attendees-table-wrap`), "overflow-x", "auto")).toBe(true);
    const lists = bodyOf(importPage, ".item-table.import-table--invalid .attendees-table-wrap, .item-table.import-table--skipped .attendees-table-wrap");
    expect(sets(lists, "max-height", "280px")).toBe(true);
    expect(sets(lists, "overflow-y", "auto")).toBe(true);
  });

  it("keeps every column of a wide table readable when it scrolls: the file name of the history has 14rem, each column of the preview after the email 8rem", () => {
    const rem = (css: string, name: string) => Number(new RegExp(String.raw`(?:^|[;\s])${name}\s*:\s*(\d+(?:\.\d+)?)rem`).exec(css)?.[1]);
    const width = (table: string, nth: string) =>
      rem(bodyOf(importPage, `.item-table.import-table--${table} .table th${nth}, .item-table.import-table--${table} .table td${nth}`), "width");
    // The selector of a minimum is one class longer than the shared `.item-table .attendees-table-wrap .table` (min-width: 0), so the order of the stylesheets does not decide.
    const minimum = (table: string) => bodyOf(importPage, `.item-table.import-table--${table} .attendees-table-wrap .table`);

    // The history: the date, the status and the counts have a width of their own, and the file name (the second column) takes what is left of the minimum.
    const counts = (read("apps/admin/src/import/ImportHistoryCard.tsx").match(/<th>/g) ?? []).length - 3;
    const fixed = width("history", ":first-child") + width("history", ":nth-child(3)") + counts * width("history", ":nth-child(n + 4)");
    expect(counts).toBe(3);
    expect(rem(minimum("history"), "min-width") - fixed).toBeGreaterThanOrEqual(14);

    // The preview: the row number, the name and the email have a width of their own, and each column after them (ImportPage.tsx counts them) has 8rem at least.
    const named = width("sample", ":first-child") + width("sample", ":nth-child(2)") + width("sample", ":nth-child(3)");
    const sample = /min-width:\s*calc\(([\d.]+)rem \+ var\(--import-sample-extra, 0\) \* ([\d.]+)rem\)/.exec(minimum("sample"));
    expect(Number(sample?.[1])).toBe(named);
    expect(Number(sample?.[2])).toBeGreaterThanOrEqual(8);
  });

  it("has no margin around the fold of the columns: the gap of the card stack is the space around it", () => {
    expect(sets(bodyOf(importPage, ".import-columns-info"), "margin", "0")).toBe(true);
  });

  it("keeps the empty state of the history in the padding of its card, with less room of its own, as on the Legal tab", () => {
    expect(sets(bodyOf(importPage, ".import-history__empty"), "padding-block", String.raw`var\(--space-4\)`)).toBe(true);
  });

  it("gives the fieldset of the options no gap and no padding of its own: the rows bring their own", () => {
    const body = bodyOf(importPage, ".import-options");
    expect(declares(body, "gap")).toBe(false);
    expect(sets(body, "padding", "0")).toBe(true);
  });
});

// The box of a table is the screen less the sidebar (256px), the page padding (2 x 24px) and the padding and border of the card: 371px
// (measured in Chrome: 653px at 1024px, 909px at 1280px, 1069px at 1440px). A name needs avatar, gap and a short name: 9rem. An address is cut with
// an ellipsis. `nameRoom` is what a name keeps at a screen width when the other columns of a table have `fixedRem` between them.
const rem = (css: string, name: string) => Number(new RegExp(String.raw`(?:^|[;\s])${name}\s*:\s*(\d+(?:\.\d+)?)rem`).exec(css)?.[1]);
const boxRem = (viewport: number) => (viewport - 371) / 16;
const MIN_NAME = 9;
const nameRoom = (viewport: number, fixedRem: number) => boxRem(viewport) - fixedRem;

describe("the tables of the Users page", () => {
  const usersPage = parse(read("apps/admin/src/pages/users-page.css"));
  const width = (table: string, column: number, media: string | null = null) =>
    rem(bodyOf(usersPage, `.item-table.users-table--${table} .table :is(th, td):nth-child(${column})`, media), "width");
  const sum = (table: string, columns: number[]) => columns.reduce((total, column) => total + width(table, column), 0);

  it("draws the boxed table from 1024px and the cards below it, and keeps what a column folded away out of sight above its ladder", () => {
    // The complement of the query of `useIsDesktop(1024)` (`(min-width: 1024px)`, pinned in the test of the sessions tab): with `max-width: 1023px` a
    // fractional width between 1023px and 1024px matches neither, and a list the code has switched to its cards shows nothing.
    const narrow = "@media not all and (min-width: 1024px)";
    expect(sets(bodyOf(usersPage, ".users-table", narrow), "display", "none")).toBe(true);
    expect(sets(bodyOf(usersPage, ".users-page__cards--narrow", narrow), "display", "flex")).toBe(true);
    expect(sets(bodyOf(usersPage, ".users-table__narrow-only"), "display", "none")).toBe(true);
  });

  it("wraps a long word in any cell of the three tables, where a fixed layout would let an address as a name paint across the next cell", () => {
    expect(sets(bodyOf(usersPage, ".item-table.users-table .table td"), "overflow-wrap", "anywhere")).toBe(true);
  });

  it("folds the sign-in, the two-factor state and the sessions of the staff list below 1280px, and leaves the name room in both forms", () => {
    const fold = bodyOf(usersPage, ".item-table.users-table--staff .table :is(th, td).users-table__wide-only", "@media (max-width: 1279px)");
    expect(sets(fold, "width", "0")).toBe(true);
    expect(sets(bodyOf(usersPage, ".item-table.users-table--staff .users-table__narrow-only", "@media (max-width: 1279px)"), "display", "inline-flex")).toBe(true);
    // All eight columns from 1280px (the name is the first column and takes what is left), five below it, down to 1024px.
    expect(nameRoom(1280, sum("staff", [2, 3, 4, 5, 6, 7, 8]))).toBeGreaterThanOrEqual(MIN_NAME);
    expect(nameRoom(1024, sum("staff", [2, 5, 7, 8]))).toBeGreaterThanOrEqual(MIN_NAME);
  });

  it("folds the grant time of the role assignments below 1180px, and leaves the name room in both forms", () => {
    const fold = bodyOf(usersPage, ".item-table.users-table--roles .table :is(th, td).users-table__wide-only", "@media (max-width: 1179px)");
    expect(sets(fold, "width", "0")).toBe(true);
    // The scope is the first column and the user the second, which takes what is left. From 1180px the role (3), the time (4) and the revoke (5) have their widths.
    const scope = rem(bodyOf(usersPage, ".item-table.users-table--roles .table :is(th, td):first-child"), "width");
    expect(nameRoom(1180, scope + sum("roles", [3, 4, 5]))).toBeGreaterThanOrEqual(MIN_NAME);
    // Below it the role is wider, as it carries the time as a line of its own, and the time has no column.
    expect(nameRoom(1024, scope + width("roles", 3, "@media (max-width: 1179px)") + width("roles", 5))).toBeGreaterThanOrEqual(MIN_NAME);
  });

  it("leaves the name of an active session room at every step of its ladder: eight columns from 1500px, seven from 1280px, six from 1181px, five below", () => {
    const columns = (...except: number[]) => [2, 3, 4, 5, 6, 7, 8].filter((column) => !except.includes(column));
    expect(nameRoom(1500, sum("sessions", columns()))).toBeGreaterThanOrEqual(MIN_NAME);
    expect(nameRoom(1280, sum("sessions", columns(7)))).toBeGreaterThanOrEqual(MIN_NAME);
    expect(nameRoom(1181, sum("sessions", columns(3, 7)))).toBeGreaterThanOrEqual(MIN_NAME);
    expect(nameRoom(1024, sum("sessions", columns(3, 4, 7)))).toBeGreaterThanOrEqual(MIN_NAME);
    // Device goes below 1280px on top of the ladder of staff.css (Device, IP address and Sign-in below 1181px, Sign-in below 1500px).
    expect(sets(bodyOf(usersPage, ".item-table.users-table--sessions .table :is(th, td):nth-child(3)", "@media (max-width: 1279px)"), "display", "none")).toBe(true);
  });
});

describe("the Audit and Security tables of the Logs tab", () => {
  const logs = parse(read("apps/admin/src/settings/audit-log-table.css"));
  const width = (variant: "audit" | "security", column: number, media: string | null = null) =>
    rem(bodyOf(logs, `.item-table.audit-log-box--${variant} .table :is(th, td):nth-child(${column})`, media), "width");
  const audit = (...columns: number[]) => columns.reduce((total, column) => total + width("audit", column), 0);
  const security = (...columns: number[]) => columns.reduce((total, column) => total + width("security", column), 0);

  it("fits the columns of each step in the box of that screen: six at 1280px, five at 1180px and four at 1024px", () => {
    // Audit: Time (1), Action (2), Scope (3), User (4), IP address (5), Details (6). Scope folds below 1280px and the IP address below 1180px.
    expect(audit(1, 2, 3, 4, 5, 6)).toBeLessThanOrEqual(boxRem(1280));
    expect(audit(1, 2, 4, 5, 6)).toBeLessThanOrEqual(boxRem(1180));
    expect(audit(1, 2, 4, 6)).toBeLessThanOrEqual(boxRem(1024));
    // Security: Time (1), Action (2), User (3), IP address (4), Details (5), with Action as wide as Audit's Action and Scope until 1279px.
    expect(security(1, 2, 3, 4, 5)).toBeLessThanOrEqual(boxRem(1280));
    expect(security(1, 3, 4, 5) + width("security", 2, "@media (max-width: 1279px)")).toBeLessThanOrEqual(boxRem(1180));
    expect(security(1, 3, 5) + width("security", 2, "@media (max-width: 1279px)")).toBeLessThanOrEqual(boxRem(1024));
  });

  it("keeps the UTC line of a time on one line: the Time column is at least 12.7rem, the 10.9rem of \"2026-11-25 20:40:14 UTC\" in tabular figures and the padding of the cell", () => {
    expect(width("audit", 1)).toBeGreaterThanOrEqual(12.7);
    expect(width("security", 1)).toBeGreaterThanOrEqual(12.7);
  });

  it("puts Time, the user, the IP address and the details of the two tables at the same x at every step, so the headings do not jump between them", () => {
    // Same sum at every step, and the same widths for the columns that both tables have: a box wider than the sum is shared in the same proportion.
    expect(security(1, 2, 3, 4, 5)).toBeCloseTo(audit(1, 2, 3, 4, 5, 6), 5);
    expect(width("security", 2)).toBeCloseTo(width("audit", 2) + width("audit", 3), 5);
    expect([width("security", 1), width("security", 3), width("security", 4), width("security", 5)]).toEqual([width("audit", 1), width("audit", 4), width("audit", 5), width("audit", 6)]);
    // Without Scope (below 1280px) Security's Action is Audit's Action.
    expect(width("security", 2, "@media (max-width: 1279px)")).toBe(width("audit", 2));
  });

  it("folds Scope and the IP address into a line of another cell below their steps, and shows that line only there", () => {
    for (const [from, below, media] of [
      ["audit-log-table__from-1280", "audit-log-table__below-1280", "@media (max-width: 1279px)"],
      ["audit-log-table__from-1180", "audit-log-table__below-1180", "@media (max-width: 1179px)"],
    ] as const) {
      const fold = bodyOf(logs, `.item-table.audit-log-box .table :is(th, td).${from}`, media);
      expect(sets(fold, "width", "0")).toBe(true);
      // The IP address of a row is a text node, which hiding the children of the cell does not reach: with a size of no height it cannot make the row 200px tall.
      expect(sets(fold, "font-size", "0")).toBe(true);
      expect(sets(fold, "white-space", "nowrap")).toBe(true);
      expect(sets(bodyOf(logs, `.item-table.audit-log-box .${below}`, media), "display", "block")).toBe(true);
    }
    expect(sets(bodyOf(logs, ".audit-log-table__below-1280, .audit-log-table__below-1180"), "display", "none")).toBe(true);
  });

  it("wraps a long word in a card, where an IPv6 address in its foot pushed the details out of it", () => {
    expect(sets(bodyOf(logs, ".audit-log-card"), "overflow-wrap", "anywhere")).toBe(true);
    expect(sets(bodyOf(logs, ".audit-log-card__foot > span"), "min-width", "0")).toBe(true);
  });

  it("gives the address and where it is from the room that View and the copy button leave in the foot of a card, and keeps those two together at the right", () => {
    // The details cell is 100% wide in a table cell; in the foot it took most of the row and left "Internal network" a word a line at 440px.
    const address = bodyOf(logs, ".audit-log-card__foot > span");
    expect(sets(address, "flex", "1 1 0")).toBe(true);
    const actions = bodyOf(logs, ".audit-log-card__foot .audit-log-details-cell");
    expect(sets(actions, "width", "auto")).toBe(true);
    expect(sets(actions, "flex", "none")).toBe(true);
    expect(declares(actions, "gap")).toBe(true);
  });

  it("wraps a long word in any cell, where a fixed layout would let it paint across the next one", () => {
    expect(sets(bodyOf(logs, ".item-table.audit-log-box .table td"), "overflow-wrap", "anywhere")).toBe(true);
  });

  it("draws the action as plain text that wraps like any other, with a dot on its first line, and not as a box", () => {
    const action = bodyOf(logs, ".audit-log-action");
    expect(sets(action, "display", "flex")).toBe(true);
    // A grey box was a heavy rectangle around a long name and said nothing about the many neutral actions: nothing on the element paints, rounds, cuts or keeps its text on one line.
    for (const property of ["background", "border", "border-radius", "white-space", "overflow", "text-overflow"]) {
      expect(declares(action, property), property).toBe(false);
    }
    const dot = bodyOf(logs, ".audit-log-action::before");
    expect(sets(dot, "flex", "none")).toBe(true);
    expect(declares(dot, "margin-top")).toBe(true);
  });

  it("colours the dot by tone with the status colours of the badges, and leaves a neutral one grey", () => {
    expect(sets(bodyOf(logs, ".audit-log-action::before"), "background", String.raw`var\(--text-muted\)`)).toBe(true);
    for (const tone of ["ok", "warn", "error", "info"]) {
      expect(sets(bodyOf(logs, `.audit-log-action--${tone}::before`), "background", String.raw`var\(--status-${tone}\)`), tone).toBe(true);
    }
  });

  it("indents the scope that Scope folds under the action to start under its name and not under its dot, by the dot and its gap", () => {
    expect(sets(bodyOf(logs, ".audit-log-action + .audit-log-table__below-1280"), "padding-left", "1rem")).toBe(true);
    // In rem, so that the dot and the line below it stay level whatever the size of the text beside them.
    expect(rem(bodyOf(logs, ".audit-log-action"), "gap") + rem(bodyOf(logs, ".audit-log-action::before"), "width")).toBe(1);
  });

  it("keeps no rule for a badge in the Logs tab or in the cards of its list: the action is not one any more", () => {
    expect(logs.some((r) => r.selector.includes(".at-badge"))).toBe(false);
    expect(staff.some((r) => r.selector.includes(".audit-log-card__action") && r.selector.includes(".at-badge"))).toBe(false);
  });
});

describe("the Delivery log table", () => {
  const delivery = parse(read("apps/admin/src/communication/delivery-log-table.css"));
  const width = (column: number) => rem(bodyOf(delivery, `.item-table.delivery-log-box .table :is(th, td):nth-child(${column})`), "width");
  const sum = (...columns: number[]) => columns.reduce((total, column) => total + width(column), 0);
  const fold = ".item-table.delivery-log-box .table :is(th, td).delivery-log-table__from-1280";

  it("fits its six columns in the box at 1280px and the four that stay below it in the box at 1024px, since a fixed layout paints past its box when they add up to more", () => {
    expect(sum(1, 2, 3, 4, 5, 6)).toBeLessThanOrEqual(boxRem(1280));
    expect(sum(1, 4, 5, 6)).toBeLessThanOrEqual(boxRem(1024));
  });

  it("gives every column a width, so that a wider box is shared in proportion and no column is handed all of it", () => {
    for (const column of [1, 2, 3, 4, 5, 6]) expect(Number.isFinite(width(column)), `column ${column}`).toBe(true);
  });

  it("leaves the recipient room for a name, and the time the width that its local-time line needs to stay on one line", () => {
    // The first column pads 1rem and 0.75rem; the second line of a recipient is an e-mail address, which wraps.
    expect(width(1) - 1.75).toBeGreaterThanOrEqual(MIN_NAME);
    // "03:05 PM (Europe/Warsaw, UTC+2)" is 222px with its icon, and the cell pads 12px on both sides of it: 14.6rem. (Longer zone names wrap, as data does.)
    expect(width(5)).toBeGreaterThanOrEqual(14.6);
  });

  it("folds Template and Purpose below 1280px into a line under the recipient, and shows that line only there", () => {
    const folded = bodyOf(delivery, fold, "@media (max-width: 1279px)");
    expect(sets(folded, "width", "0")).toBe(true);
    // A hidden cell that kept the size of its text would still be as tall as it, and a second size after the first would win over it.
    expect(sets(folded, "font-size", "0")).toBe(true);
    expect(folded.match(/(?:^|[;\s])font-size\s*:/g)).toHaveLength(1);
    expect(sets(folded, "white-space", "nowrap")).toBe(true);
    expect(sets(bodyOf(delivery, ".item-table.delivery-log-box .delivery-log-table__below-1280", "@media (max-width: 1279px)"), "display", "block")).toBe(true);
    expect(sets(bodyOf(delivery, ".delivery-log-table__below-1280"), "display", "none")).toBe(true);
  });

  it("wraps a long word in any cell, where a fixed layout would let an address with no break in it paint across the next one", () => {
    expect(sets(bodyOf(delivery, ".item-table.delivery-log-box .table td"), "overflow-wrap", "anywhere")).toBe(true);
  });

  it("has no wrapper, edge to edge toolbar or footer inset of its own left in the stylesheet of the page: the card is a padded one", () => {
    const communication = parse(read("apps/admin/src/communication/communication.css"));
    expect(communication.some((r) => r.selector.includes(".communication-table-wrap"))).toBe(false);
    expect(communication.some((r) => r.selector.includes(".communication-log-footer"))).toBe(false);
    const toolbar = bodyOf(communication, ".communication-toolbar");
    expect(declares(toolbar, "padding")).toBe(false);
    expect(declares(toolbar, "border-bottom")).toBe(false);
  });
});

describe("the Admission log table of the Reports page", () => {
  const reportsLog = parse(read("apps/admin/src/pages/reports-log-table.css"));
  const reportsPage = parse(read("apps/admin/src/pages/reports-page.css"));
  const width = (column: number) => rem(bodyOf(reportsLog, `.item-table.reports-log-box .table :is(th, td):nth-child(${column})`), "width");
  const sum = (...columns: number[]) => columns.reduce((total, column) => total + width(column), 0);
  const fold = ".item-table.reports-log-box .table :is(th, td).reports-log-table__from-1180";

  it("fits its five columns in the box at 1180px and the four that stay below it in the box at 1024px, since a fixed layout paints past its box when they add up to more", () => {
    expect(sum(1, 2, 3, 4, 5)).toBeLessThanOrEqual(boxRem(1180));
    expect(sum(1, 2, 3, 4)).toBeLessThanOrEqual(boxRem(1024));
  });

  it("gives every column a width, so that a wider box is shared in proportion and no column is handed all of it", () => {
    for (const column of [1, 2, 3, 4, 5]) expect(Number.isFinite(width(column)), `column ${column}`).toBe(true);
  });

  it("leaves the guest room for a name: the first column pads 1rem and 0.75rem, and the second line of a guest is an e-mail address, which wraps", () => {
    expect(width(1) - 1.75).toBeGreaterThanOrEqual(MIN_NAME);
  });

  it("folds Items below 1180px into a line under the guest, and shows that line only there", () => {
    const folded = bodyOf(reportsLog, fold, "@media (max-width: 1179px)");
    expect(sets(folded, "width", "0")).toBe(true);
    // A hidden cell that kept the size of its text would still be as tall as it, and a second size after the first would win over it.
    expect(sets(folded, "font-size", "0")).toBe(true);
    expect(folded.match(/(?:^|[;\s])font-size\s*:/g)).toHaveLength(1);
    expect(sets(folded, "white-space", "nowrap")).toBe(true);
    expect(sets(bodyOf(reportsLog, ".item-table.reports-log-box .reports-log-table__below-1180", "@media (max-width: 1179px)"), "display", "block")).toBe(true);
    expect(sets(bodyOf(reportsLog, ".reports-log-table__below-1180"), "display", "none")).toBe(true);
  });

  it("wraps a long word in any cell, balances a time that wraps, and lets the label of a ticket type wrap inside its badge in the table and in the cards", () => {
    expect(sets(bodyOf(reportsLog, ".item-table.reports-log-box .table td"), "overflow-wrap", "anywhere")).toBe(true);
    // "Jun 01, 2026, 11:05 AM UTC+2": balanced, it breaks after the date, not between 11:05 and AM.
    expect(sets(bodyOf(reportsLog, ".item-table.reports-log-box .table td.time-text"), "text-wrap", "balance")).toBe(true);
    for (const badge of [bodyOf(reportsLog, ".item-table.reports-log-box .table .at-badge"), bodyOf(reportsPage, ".reports-log-card__meta .at-badge")]) {
      expect(sets(badge, "white-space", "normal")).toBe(true);
      expect(sets(badge, "max-width", "100%")).toBe(true);
    }
  });

  it("has no wrapper or footer inset of its own left, a note that is a box of its own in the padded card, and a placeholder footer the shape of the real one", () => {
    expect(reportsPage.some((r) => r.selector.includes(".reports-log-table-wrap"))).toBe(false);
    expect(reportsPage.some((r) => r.selector.includes(".reports-log-footer"))).toBe(false);
    const note = bodyOf(reportsPage, ".reports-log-truncated");
    expect(declares(note, "border-radius")).toBe(true);
    expect(declares(note, "border-bottom")).toBe(false);
    const footer = bodyOf(reportsPage, ".reports-skeleton__footer");
    for (const property of ["margin-top", "padding-top", "border-top"]) expect(declares(footer, property), property).toBe(true);
  });
});

describe("the table of the Requests tab", () => {
  const box = ".item-table.registration-requests__box";
  const width = (column: number) => rem(bodyOf(requests, `${box} .table :is(th, td):nth-child(${column})`), "width");
  const sum = (...columns: number[]) => columns.reduce((total, column) => total + width(column), 0);
  const CLASSIC_SCROLLBAR = 15 / 16;

  it("fits its six columns in the box at 1360px, the five that stay below it at 1180px and the four that stay below that at 1024px, with the classic scrollbar, since a fixed layout paints past its box when they add up to more", () => {
    // Checkbox, Guest, Company, Status, Last email, Registered.
    expect(sum(1, 2, 3, 4, 5, 6)).toBeLessThanOrEqual(boxRem(1360) - CLASSIC_SCROLLBAR);
    expect(sum(1, 2, 4, 5, 6)).toBeLessThanOrEqual(boxRem(1180) - CLASSIC_SCROLLBAR);
    expect(sum(1, 2, 4, 6)).toBeLessThanOrEqual(boxRem(1024) - CLASSIC_SCROLLBAR);
  });

  it("gives every column a width, so that a wider box is shared in proportion and no column is handed all of it", () => {
    for (const column of [1, 2, 3, 4, 5, 6]) expect(Number.isFinite(width(column)), `column ${column}`).toBe(true);
  });

  it("keeps the guest the widest column, with room for a name after its padding, and gives the status and the last email the room of their longest badge and name", () => {
    for (const column of [3, 4, 5, 6]) expect(width(2), `column ${column}`).toBeGreaterThan(width(column));
    expect(width(2) - 2).toBeGreaterThanOrEqual(MIN_NAME);
    // "Waiting for a decision" is 138px in 12px semibold, "Address confirmation" 132px, and a cell pads about 29px.
    expect(width(4) * 16 - 29).toBeGreaterThanOrEqual(138);
    expect(width(5) * 16 - 29).toBeGreaterThanOrEqual(132);
  });

  it("folds Company below 1360px into a line under the guest and Last email below 1180px into a line under the status, and shows each line only there", () => {
    for (const [from, query, line] of [
      [1360, "@media (max-width: 1359px)", "registration-requests__below-1360"],
      [1180, "@media (max-width: 1179px)", "registration-requests__below-1180"],
    ] as const) {
      const folded = bodyOf(requests, `${box} .table :is(th, td).registration-requests__from-${from}`, query);
      expect(sets(folded, "width", "0"), `${from}`).toBe(true);
      // A hidden cell that kept the size of its text would still be as tall as it, and a second size after the first would win over it.
      expect(sets(folded, "font-size", "0"), `${from}`).toBe(true);
      expect(folded.match(/(?:^|[;\s])font-size\s*:/g), `${from}`).toHaveLength(1);
      expect(sets(folded, "white-space", "nowrap"), `${from}`).toBe(true);
      expect(sets(bodyOf(requests, `${box} .${line}`, query), "display", "block"), `${from}`).toBe(true);
    }
    expect(sets(bodyOf(requests, ".registration-requests__below-1360, .registration-requests__below-1180"), "display", "none")).toBe(true);
  });

  it("keeps the two fold lines as quiet as the address under a name, and a failed email the one red in them", () => {
    const quiet = bodyOf(requests, ".registration-requests__below-1360, .registration-requests__below-1180");
    expect(sets(quiet, "color", "var\\(--text-muted\\)")).toBe(true);
    expect(sets(quiet, "font-size", "var\\(--fs-xs\\)")).toBe(true);
    expect(sets(bodyOf(requests, `${box} .registration-requests__fold-mail--error`), "color", "var\\(--status-error-fg\\)")).toBe(true);
    // The pending and the sent line are grey: a colour that means something is on the one that needs a person.
    expect(requests.some((r) => r.selector.includes("fold-mail--ok") || r.selector.includes("fold-mail--warn"))).toBe(false);
  });

  it("wraps a long word in any cell, and balances a time that does not fit on one line", () => {
    expect(sets(bodyOf(requests, `${box} .table td`), "overflow-wrap", "anywhere")).toBe(true);
    // "Oct 23, 2026, 10:14 AM UTC": balanced, it breaks after the date, not between 10:14 and AM.
    expect(sets(bodyOf(requests, `${box} .time-stack__utc`), "text-wrap", "balance")).toBe(true);
  });
});

describe("the Wallet push history table", () => {
  const wallet = parse(read("apps/admin/src/settings/wallet-push-history-table.css"));
  const settingsPage = parse(read("apps/admin/src/pages/event-settings-page.css"));
  const box = ".item-table.wallet-push-history-box";
  // The three counts share one rule, so a column is found by the selector list that names it.
  const width = (column: number) => {
    const selector = `${box} .table :is(th, td):nth-child(${column})`;
    const rule = wallet.find((r) => r.media === null && r.selector.includes(selector));
    expect(rule, `no rule for column ${column}`).toBeDefined();
    return rem(rule!.body, "width");
  };
  const sum = (...columns: number[]) => columns.reduce((total, column) => total + width(column), 0);
  const CLASSIC_SCROLLBAR = 15 / 16;

  it("fits its six columns in the box at 1180px and the three that stay below it at 1024px, with the classic scrollbar, since a fixed layout paints past its box when they add up to more", () => {
    // Date, Status, Scope, Updated, Skipped, Errored.
    expect(sum(1, 2, 3, 4, 5, 6)).toBeLessThanOrEqual(boxRem(1180) - CLASSIC_SCROLLBAR);
    expect(sum(1, 2, 3)).toBeLessThanOrEqual(boxRem(1024) - CLASSIC_SCROLLBAR);
  });

  it("gives every column a width, so that a wider box is shared in proportion, and the three counts one width so that their headings and numbers line up", () => {
    for (const column of [1, 2, 3, 4, 5, 6]) expect(Number.isFinite(width(column)), `column ${column}`).toBe(true);
    expect(wallet.some((rule) => [4, 5, 6].every((column) => rule.selector.includes(`:nth-child(${column})`)))).toBe(true);
  });

  it("sets the counts at the right of their columns, in digits that line up, under headings that sit there too", () => {
    const counts = bodyOf(wallet, `${box} .table :is(th, td).wallet-push-history__count`);
    expect(sets(counts, "text-align", "right")).toBe(true);
    expect(sets(counts, "font-variant-numeric", "tabular-nums")).toBe(true);
  });

  it("folds the three counts below 1180px into a line under the scope, and shows that line only there", () => {
    const folded = bodyOf(wallet, `${box} .table :is(th, td).wallet-push-history__from-1180`, "@media (max-width: 1179px)");
    expect(sets(folded, "width", "0")).toBe(true);
    // A hidden cell that kept the size of its text would still be as tall as it, and a second size after the first would win over it.
    expect(sets(folded, "font-size", "0")).toBe(true);
    expect(folded.match(/(?:^|[;\s])font-size\s*:/g)).toHaveLength(1);
    expect(sets(folded, "white-space", "nowrap")).toBe(true);
    // The numbers are in the line under the scope: a folded cell that stayed in the accessibility tree would have a screen reader read each of them twice.
    expect(sets(folded, "visibility", "hidden")).toBe(true);
    expect(sets(bodyOf(wallet, `${box} .wallet-push-history__below-1180`, "@media (max-width: 1179px)"), "display", "block")).toBe(true);
    expect(sets(bodyOf(wallet, ".wallet-push-history__below-1180"), "display", "none")).toBe(true);
  });

  it("wraps a long word in any cell, balances a time that does not fit on one line, and keeps the reason of a failed push in the grey of a secondary text", () => {
    expect(sets(bodyOf(wallet, `${box} .table td`), "overflow-wrap", "anywhere")).toBe(true);
    expect(sets(bodyOf(wallet, `${box} .time-stack__utc`), "text-wrap", "balance")).toBe(true);
    expect(sets(bodyOf(wallet, ".wallet-push-history__error"), "color", "var\\(--text-muted\\)")).toBe(true);
  });

  it("keeps the shared fixed layout: no minimum width, no automatic layout and no sideways scroll of its own", () => {
    for (const rule of wallet.filter((r) => r.selector.includes("wallet-push-history-box"))) {
      for (const property of ["min-width", "table-layout", "overflow-x"]) expect(declares(rule.body, property), `${rule.selector} ${property}`).toBe(false);
    }
  });

  it("has a card that is a padded Card with its intro apart from the box, and none of the insets of the unpadded card it was before", () => {
    for (const gone of [".wallet-push-history-table-wrap", ".wallet-push-history-card__body-note", ".wallet-push-history-card__footer"]) {
      expect(settingsPage.some((rule) => rule.selector.includes(gone)), gone).toBe(false);
    }
    const intro = bodyOf(settingsPage, ".event-settings-page .wallet-push-history-card__intro");
    expect(sets(intro, "margin-bottom", "var\\(--space-4\\)")).toBe(true);
    expect(declares(intro, "padding")).toBe(false);
  });

  it("gives the cards a box that looks like the table's: a border, rounded corners and a hairline between the cards", () => {
    const cards = bodyOf(wallet, ".wallet-push-history__cards");
    expect(sets(cards, "border", "1px solid var\\(--border\\)")).toBe(true);
    expect(sets(cards, "overflow", "hidden")).toBe(true);
    expect(sets(bodyOf(wallet, ".wallet-push-history__item"), "border-bottom", "1px solid var\\(--border\\)")).toBe(true);
    expect(sets(bodyOf(wallet, ".wallet-push-history__item:last-child"), "border-bottom", "0")).toBe(true);
  });
});

describe("a column that a narrow screen folds away", () => {
  /** Every stylesheet under a directory, with the path from the root. */
  const stylesheets = (dir: string): string[] =>
    readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? stylesheets(`${dir}/${entry.name}`) : entry.name.endsWith(".css") ? [`${dir}/${entry.name}`] : [],
    );

  it("is out of the accessibility tree as well as out of sight, in every stylesheet of the admin: a folded cell that kept its text would have a screen reader read a number or a name twice, once in its column and once in the line that replaces it", () => {
    // The recipe of a folded cell: no width, no padding, nothing painted outside it. The 15 of the tables that were converted to the boxed standard, and every one that comes.
    const folded = stylesheets("apps/admin/src").flatMap((path) =>
      parse(read(path))
        .filter((rule) => sets(rule.body, "width", "0") && sets(rule.body, "padding", "0") && /(?:^|[;\s])overflow\s*:\s*hidden/.test(rule.body))
        .map((rule) => ({ path, rule })),
    );
    expect(folded.length).toBeGreaterThanOrEqual(15);
    for (const { path, rule } of folded) expect(sets(rule.body, "visibility", "hidden"), `${path}: ${rule.selector}`).toBe(true);
  });
});

describe("the table of the Attendees list", () => {
  const attendees = parse(read("apps/admin/src/attendees/attendees-list-table.css"));
  const box = ".item-table.attendees-list__box";
  const CLASSIC_SCROLLBAR = 15 / 16;
  /** The width a column has at a screen width: the base rule, then each `max-width` step the screen is under, the last one winning. */
  const width = (column: number, viewport: number) => {
    const selector = (r: Rule) => r.selector.includes(`${box} .table :is(th, td):nth-child(${column})`);
    const applies = (r: Rule) => r.media === null || viewport <= Number(/max-width: (\d+)px/.exec(r.media)?.[1] ?? Number.NaN);
    const found = attendees.filter((r) => selector(r) && applies(r) && declares(r.body, "width"));
    expect(found.length, `column ${column} at ${viewport}px`).toBeGreaterThan(0);
    return rem(found.at(-1)!.body, "width");
  };
  /** What the table takes of the box: a folded column takes none (Mail below 1440px, Company below 1180px). */
  const taken = (column: number, viewport: number) =>
    (column === 7 && viewport <= 1439) || (column === 3 && viewport <= 1179) ? 0 : width(column, viewport);
  const others = (viewport: number) => [1, 3, 4, 5, 6, 7, 8, 9].reduce((total, column) => total + taken(column, viewport), 0);
  const sum = (viewport: number) => others(viewport) + width(2, viewport);

  it("fits its columns in the box at the narrowest screen of each step, with the classic scrollbar, since a fixed layout paints past its box when they add up to more", () => {
    for (const viewport of [1440, 1439, 1280, 1279, 1180, 1179, 1024]) {
      expect(sum(viewport), `${viewport}px`).toBeLessThanOrEqual(boxRem(viewport) - CLASSIC_SCROLLBAR);
    }
  });

  it("leaves the attendee, who takes what the others leave, at least 9rem at the narrowest screen of each step", () => {
    for (const viewport of [1440, 1439, 1280, 1279, 1180, 1179, 1024]) {
      expect(boxRem(viewport) - CLASSIC_SCROLLBAR - others(viewport), `${viewport}px`).toBeGreaterThanOrEqual(MIN_NAME);
    }
    expect(width(2, 1440)).toBeGreaterThan(width(3, 1440));
  });

  it("gives the badges the room of their longest label after the padding of the cell (24px, 16px from the step with the 8px padding)", () => {
    // "Confirmed" and "Registered" are 85px, "Delivered" 78px, the one wallet icon 17px, the mail icon 17px and the gap between the kinds 12px.
    expect(width(5, 1440) * 16 - 24).toBeGreaterThanOrEqual(85);
    expect(width(6, 1440) * 16 - 24).toBeGreaterThanOrEqual(85);
    expect(width(7, 1440) * 16 - 24).toBeGreaterThanOrEqual(78);
    expect(width(8, 1440) * 16 - 24).toBeGreaterThanOrEqual(45); // the head "Wallet"
    expect(width(8, 1439) * 16 - 24).toBeGreaterThanOrEqual(17 + 12 + 17);
    expect(width(5, 1279) * 16 - 16).toBeGreaterThanOrEqual(85);
    expect(width(6, 1279) * 16 - 16).toBeGreaterThanOrEqual(85);
    expect(width(8, 1279) * 16 - 16).toBeGreaterThanOrEqual(17 + 12 + 17);
  });

  it("folds Mail below 1440px into an icon, Company to one line and Ticket to an icon below 1280px, and Company away below 1180px, and shows each replacement only there", () => {
    for (const [selector, query] of [
      [`${box} .table :is(th, td).attendees-list__from-1440`, "@media (max-width: 1439px)"],
      [`${box} .table :is(th, td).attendees-list__from-1180`, "@media (max-width: 1179px)"],
      [`${box} .table :is(th, td).attendees-list__delivery--mail-only`, "@media (min-width: 1440px)"],
    ] as const) {
      const folded = bodyOf(attendees, selector, query);
      expect(sets(folded, "width", "0"), selector).toBe(true);
      // A hidden cell that kept the size of its text would still be as tall as it, and a second size after the first would win over it.
      expect(sets(folded, "font-size", "0"), selector).toBe(true);
      expect(folded.match(/(?:^|[;\s])font-size\s*:/g), selector).toHaveLength(1);
      expect(sets(folded, "white-space", "nowrap"), selector).toBe(true);
    }
    expect(sets(bodyOf(attendees, ".attendees-list__mail-icon"), "display", "none")).toBe(true);
    expect(sets(bodyOf(attendees, ".attendees-list__mail-icon", "@media (max-width: 1439px)"), "display", "inline-flex")).toBe(true);
    expect(sets(bodyOf(attendees, ".attendees-list__ticket-icon"), "display", "none")).toBe(true);
    expect(sets(bodyOf(attendees, ".attendees-list__ticket-icon", "@media (max-width: 1279px)"), "display", "inline-flex")).toBe(true);
    expect(sets(bodyOf(attendees, ".attendees-list__ticket-badge", "@media (max-width: 1279px)"), "display", "none")).toBe(true);
    const company = bodyOf(attendees, `${box} .attendees-list__company`, "@media (max-width: 1279px)");
    expect(sets(company, "text-overflow", "ellipsis")).toBe(true);
    expect(sets(company, "white-space", "nowrap")).toBe(true);
    expect(sets(bodyOf(attendees, `${box} .table .attendees-table-v2__department`, "@media (max-width: 1279px)"), "display", "none")).toBe(true);
  });

  it("keeps the mail and wallet icons apart from each other: a gap between the kinds and a smaller one between the wallets", () => {
    expect(sets(bodyOf(attendees, ".attendees-list__delivery-cell"), "gap", String.raw`var\(--space-3\)`)).toBe(true);
    expect(sets(bodyOf(attendees, `${box} .attendees-list__delivery-cell .attendees-table-v2__wallet`), "gap", String.raw`var\(--space-2\)`)).toBe(true);
  });

  it("cuts a long ticket type with an ellipsis instead of painting it across the next cell, and insets the box like the other lists", () => {
    const badge = bodyOf(attendees, ".attendees-list__ticket-badge .at-badge");
    expect(sets(badge, "text-overflow", "ellipsis")).toBe(true);
    expect(sets(badge, "max-width", "100%")).toBe(true);
    expect(sets(bodyOf(attendees, ".attendees-list__box"), "margin", String.raw`var\(--space-4\)`)).toBe(true);
  });
});

describe("the sessions of the Account page", () => {
  const account = parse(read("apps/admin/src/account/account-page.css"));
  const width = (column: number) => rem(bodyOf(account, `.item-table.account-sessions-table .table :is(th, td):nth-child(${column})`), "width");
  const sum = (...columns: number[]) => columns.reduce((total, column) => total + width(column), 0);

  it("fits its columns in the box at the floor of each step and keeps the device 9rem: five columns from 1024px, six from 1181px, where Sign-in joins", () => {
    // Sign-in (5) is hidden from 768px to 1180px by staff.css (pinned above), so five columns remain down to 1024px. In a fixed layout a sum over the box paints past it.
    expect(sum(1, 2, 3, 4, 6)).toBeLessThanOrEqual(boxRem(1024));
    expect(sum(1, 2, 3, 4, 5, 6)).toBeLessThanOrEqual(boxRem(1181));
    expect(width(1)).toBeGreaterThanOrEqual(MIN_NAME);
  });

  it("gives every column a width, the device too, so that a wider box is shared in proportion and a wide screen does not hand all of it to the device", () => {
    // With a device of `auto` the 1310px box of a wide screen gave it 692px and left the address 128px, the login time 192px and Sign-in 112px: lines wrapped for no reason.
    for (const column of [1, 2, 3, 4, 5, 6]) expect(Number.isFinite(width(column)), `column ${column}`).toBe(true);
    expect(account.some((r) => r.selector.includes("account-sessions-table") && /width\s*:\s*auto/.test(r.body))).toBe(false);
  });

  it("wraps a long word in any cell of the table and in a card, where a fixed layout and a narrow card would let it paint past its edge", () => {
    expect(sets(bodyOf(account, ".item-table.account-sessions-table .table td"), "overflow-wrap", "anywhere")).toBe(true);
    // A device label of 120 characters pushed a 390px page to 1064px; an IPv6 address has no break in it either.
    expect(sets(bodyOf(account, ".account-sessions-card__head > :first-child, .account-sessions-card__meta dd"), "overflow-wrap", "anywhere")).toBe(true);
  });

  it("keeps the device and the badge of the current session on one line while they fit and puts the badge under the name when they do not", () => {
    // The badge had no margin and touched the name; under the name always, it made the row of the current session taller than the others.
    const body = bodyOf(account, ".sessions-device");
    expect(sets(body, "display", "flex")).toBe(true);
    expect(sets(body, "flex-wrap", "wrap")).toBe(true);
    expect(declares(body, "column-gap")).toBe(true);
    expect(declares(body, "row-gap")).toBe(true);
  });

  it("has no scroll region or sticky header of its own: a page of the list is as tall as its rows, as in Active sessions on the Users page", () => {
    expect(account.some((r) => r.selector.includes("account-sessions-table-wrap"))).toBe(false);
    expect(account.some((r) => r.selector.includes("account-sessions-table") && declares(r.body, "position"))).toBe(false);
    expect(account.some((r) => r.selector.includes("account-sessions-table") && declares(r.body, "max-height"))).toBe(false);
  });
});

describe("the tables of Organisation settings", () => {
  const archiving = parse(read("apps/admin/src/settings/archiving-table.css"));
  const archivingWidth = (column: number | "last", view = "") =>
    rem(bodyOf(archiving, `.item-table.archiving-table${view} .table :is(th, td):${column === "last" ? "last-child" : `nth-child(${column})`}`), "width");
  const recipientWidth = (column: number | "last") =>
    rem(bodyOf(notifications, `.item-table.notifications-recipients .table :is(th, td):${column === "last" ? "last-child" : `nth-child(${column})`}`), "width");

  it("folds the attendees and the creation of an event below 1440px, and leaves the name room with every column and with the folded ones", () => {
    const fold = "@media (max-width: 1439px)";
    expect(sets(bodyOf(archiving, ".item-table.archiving-table .table :is(th, td).archiving-table__wide-only", fold), "width", "0")).toBe(true);
    expect(sets(bodyOf(archiving, ".item-table.archiving-table .archiving-table__narrow-only", fold), "display", "block")).toBe(true);
    expect(sets(bodyOf(archiving, ".archiving-table__narrow-only"), "display", "none")).toBe(true);
    const date = archivingWidth(2);
    const attendees = archivingWidth(3);
    const created = archivingWidth(4);
    const archived = archivingWidth(5, "--archived");
    const action = archivingWidth("last");
    // From 1440px: every column of the Archived view, which has the most. Below it, down to 1024px: the date, the archiving and the button.
    expect(nameRoom(1440, date + attendees + created + archived + action)).toBeGreaterThanOrEqual(MIN_NAME);
    expect(nameRoom(1024, date + archived + action)).toBeGreaterThanOrEqual(MIN_NAME);
  });

  it("wraps a long word in any cell of the archiving, recipients and matrix tables, where a fixed layout would paint it across the next cell", () => {
    expect(sets(bodyOf(archiving, ".item-table.archiving-table .table td"), "overflow-wrap", "anywhere")).toBe(true);
    expect(sets(bodyOf(notifications, ".item-table.notifications-recipients .table td, .item-table.notifications-matrix .table td"), "overflow-wrap", "anywhere")).toBe(true);
  });

  it("aligns the number of attendees to the right, with its heading, in digits of one width", () => {
    const body = bodyOf(archiving, ".item-table.archiving-table .table :is(th, td):nth-child(3)");
    expect(sets(body, "text-align", "right")).toBe(true);
    expect(sets(body, "font-variant-numeric", "tabular-nums")).toBe(true);
  });

  it("folds the description of a recipient below 1280px and the time it was added below 1024px, and leaves the email room at each step", () => {
    for (const [media, column] of [["@media (max-width: 1279px)", "from-1280"], ["@media (max-width: 1023px)", "from-1024"]] as const) {
      expect(sets(bodyOf(notifications, `.item-table.notifications-recipients .table :is(th, td).notifications-recipients__${column}`, media), "width", "0")).toBe(true);
    }
    expect(sets(bodyOf(notifications, ".notifications-recipients__line"), "display", "none")).toBe(true);
    const description = recipientWidth(2);
    const added = recipientWidth(3);
    const actions = recipientWidth("last");
    expect(nameRoom(1280, description + added + actions)).toBeGreaterThanOrEqual(MIN_NAME);
    expect(nameRoom(1024, added + actions)).toBeGreaterThanOrEqual(MIN_NAME);
    expect(nameRoom(768, actions)).toBeGreaterThanOrEqual(MIN_NAME);
  });

  it("lets the email of a recipient and the lines under it wrap and the row grow: a narrow screen has no tooltip to read a cut address with", () => {
    const body = bodyOf(notifications, ".notifications-recipients__line");
    expect(declares(body, "text-overflow")).toBe(false);
    expect(declares(body, "white-space")).toBe(false);
    expect(declares(body, "overflow")).toBe(false);
    expect(sets(body, "overflow-wrap", "anywhere")).toBe(true);
    // The shared name of an item (requirements.css) is cut with an ellipsis: the email, which is the name here, is not.
    const email = bodyOf(notifications, ".item-table.notifications-recipients .requirements-item-name");
    expect(sets(email, "white-space", "normal")).toBe(true);
    expect(sets(email, "text-overflow", "clip")).toBe(true);
    expect(sets(email, "overflow-wrap", "anywhere")).toBe(true);
  });

  it("leaves the type of a notification room beside its three channels from 1024px, where the matrix is still a table", () => {
    const channel = rem(bodyOf(notifications, ".item-table.notifications-matrix .table :is(th, td):not(:first-child)"), "width");
    expect(nameRoom(1024, 3 * channel)).toBeGreaterThanOrEqual(MIN_NAME);
  });
});


describe("the colour of explanatory text", () => {
  // One colour for the line that explains a card or a row: --text-secondary, not the fainter --text-muted (contrast on the card and on the page).
  const colourOf = (path: string, selector: string) => {
    const body = bodyOf(parse(read(path)), selector);
    return /(?:^|[;\s])color\s*:\s*([^;]+)/.exec(body)?.[1]?.trim();
  };

  it.each([
    ["apps/admin/src/staff.css", ".settings-card-intro"],
    ["apps/admin/src/staff.css", ".settings-row__text p"],
    ["apps/admin/src/staff.css", ".overview-check__detail"],
    ["apps/admin/src/pages/event-settings-page.css", ".event-settings-page .settings-card-intro, .event-settings-page .ticket-types-card__intro, .event-settings-page .mail-test-send__hint"],
    ["apps/admin/src/pages/reports-page.css", ".wallets-description"],
  ])("%s: %s is --text-secondary", (path, selector) => {
    expect(colourOf(path, selector)).toBe("var(--text-secondary)");
  });
});
