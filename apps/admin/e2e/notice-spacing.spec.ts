import { test, expect, type Page } from "@playwright/test";
import { readSeedData, seedCheckinE2eData, E2E_REGISTRATION_EVENT_SLUG, type SeedResult } from "./seed.js";
import { signInAsAdmin } from "./admin-login.js";

// A notice carries no margin of its own (`.at-notice` in packages/ui): the stack it sits in spaces it, like any other block. This
// measures the real distance above and below every notice on the screens that show one in the seeded states (the Registration
// pages, a few settings pages, the Communication page with its bounce warning and the attendee page with a warning or erased),
// at a desktop width and at 390 px, and fails when a notice is closer to, or further from, its
// neighbours than the rule says: --space-3 (12 px) inside a card or a tab body, --space-4 (16 px) only between the cards of a
// page (a direct child of `.settings-sections`), --space-5 (24 px) in the head of the attendee page, the step its page header
// keeps from what follows. The rule: standards/admin-spa/ui-gotchas.md.

const IN_A_CARD = 12;
const BETWEEN_CARDS = 16;
const UNDER_A_PAGE_HEADER = 24;

interface Measured {
  text: string;
  parent: string;
  expected: number;
  above: number | null;
  below: number | null;
  margins: [string, string];
}

async function measureNotices(page: Page): Promise<Measured[]> {
  return page.evaluate(
    ([inACard, betweenCards, underAPageHeader]) => {
      const visible = (element: Element) => {
        const box = element.getBoundingClientRect();
        return box.width > 0 && box.height > 0;
      };
      return [...document.querySelectorAll(".at-notice")].filter(visible).map((notice) => {
        // A notice that a Reveal opens and closes sits in the Reveal's own box: that box is what the stack spaces.
        const block = notice.parentElement?.hasAttribute("data-reveal") ? notice.parentElement : notice;
        const parent = block.parentElement!;
        const siblings = [...parent.children];
        const index = siblings.indexOf(block);
        const before = siblings.slice(0, index).reverse().find(visible);
        const after = siblings.slice(index + 1).find(visible);
        const box = block.getBoundingClientRect();
        const style = getComputedStyle(notice);
        return {
          text: (notice.textContent ?? "").trim().slice(0, 40),
          parent: `${parent.tagName.toLowerCase()}.${String(parent.className).split(" ")[0]}`,
          expected: parent.classList.contains("settings-sections")
            ? betweenCards
            : parent.classList.contains("attendee-detail-head")
              ? underAPageHeader
              : inACard,
          above: before ? Math.round(box.top - before.getBoundingClientRect().bottom) : null,
          below: after ? Math.round(after.getBoundingClientRect().top - box.bottom) : null,
          margins: [style.marginTop, style.marginBottom] as [string, string],
        };
      });
    },
    [IN_A_CARD, BETWEEN_CARDS, UNDER_A_PAGE_HEADER] as const,
  );
}

// A state the seed lacks is asked of a faked server answer: a JSON answer patched, or an answer that fails.
interface Fake {
  url: string | RegExp;
  patch?: (body: Record<string, unknown>) => Record<string, unknown>;
  fail?: true;
}

interface Screen {
  name: string;
  event: "checkin" | "registration";
  path: (id: string, seed: SeedResult) => string;
  fake?: Fake;
  /** The text of the notice that the faked answer brings. The page can show another notice that does not wait for that answer
   * (the default template banner of the Communication page), so the first notice in the page is not necessarily this one. */
  notice?: string;
  /** The first notice opens its stack, so nothing above it is measured above: its step from this element is measured instead. */
  under?: { selector: string; step: number };
}

const OVERVIEW = "**/api/admin/events/*/overview";
const CUSTOM_FIELDS = "**/api/admin/events/*/custom-fields*";
const REGISTRATION_SETTINGS = "**/api/admin/events/*/registration/settings";
const ATTENDEE = /\/api\/admin\/events\/[^/]+\/attendees\/[^/?]+(\?.*)?$/;

const SCREENS: Screen[] = [
  // The Company SSO card is on the tab only for an event whose way in is Company SSO, and the seed has none: the settings are patched to one whose
  // provider is not chosen yet, which brings the card with its notice (and the notices of the Access method card for Company SSO).
  {
    name: "Event settings, Registration tab (company SSO, no provider chosen)",
    event: "checkin",
    path: (id) => `/admin/events/${id}/settings?tab=registration`,
    fake: {
      url: REGISTRATION_SETTINGS,
      patch: (body) => ({
        ...body,
        access_methods: ["sso"],
        sso_provider_id: null,
        sso_provider: null,
        sso_providers: [{ id: "e2e-idp", display_name: "Company directory", kind: "generic" }],
      }),
    },
    notice: "Choose an identity provider",
  },
  { name: "Event settings, Registration tab (link way in)", event: "registration", path: (id) => `/admin/events/${id}/settings?tab=registration` },
  { name: "Registration, Requests", event: "checkin", path: (id) => `/admin/events/${id}/registration` },
  { name: "Registration, Legal", event: "checkin", path: (id) => `/admin/events/${id}/registration?tab=legal` },
  { name: "Registration, Checklist", event: "checkin", path: (id) => `/admin/events/${id}/registration?tab=checklist` },
  { name: "Registration, Checklist (registration on)", event: "registration", path: (id) => `/admin/events/${id}/registration?tab=checklist` },
  // The warning above the tabs shows only when the event has bounced emails, which the seed has none of: the overview says it has.
  {
    name: "Communication (bounce warning)",
    event: "checkin",
    path: (id) => `/admin/events/${id}/communication`,
    fake: { url: OVERVIEW, patch: (body) => ({ ...body, email_bounced: 2 }) },
    notice: "2 emails bounced",
    under: { selector: "[role='tablist']", step: IN_A_CARD },
  },
  // The attendee page shows a notice when the answer fields fail to load, and for a person who was erased: the seed has neither.
  {
    name: "Attendee (answer fields failed)",
    event: "checkin",
    path: (id, seed) => `/admin/events/${id}/attendees/${seed.attendeeId}`,
    fake: { url: CUSTOM_FIELDS, fail: true },
    under: { selector: ".at-pageheader", step: UNDER_A_PAGE_HEADER },
  },
  {
    name: "Attendee (erased)",
    event: "checkin",
    path: (id, seed) => `/admin/events/${id}/attendees/${seed.attendeeId}`,
    fake: { url: ATTENDEE, patch: (body) => ({ ...body, erased_at: "2026-12-01T10:00:00.000Z" }) },
    under: { selector: ".at-pageheader", step: UNDER_A_PAGE_HEADER },
  },
];

async function installFake(page: Page, fake: Fake) {
  await page.route(fake.url, async (route) => {
    if (fake.fail) return route.fulfill({ status: 500, json: { error: "internal_error" } });
    if (route.request().method() !== "GET" || !fake.patch) return route.continue();
    const response = await route.fetch();
    return route.fulfill({ response, json: fake.patch((await response.json()) as Record<string, unknown>) });
  });
}

test("notices sit one standard distance from their neighbours", async ({ page, baseURL }) => {
  // Ten screens at two widths, each waited for.
  test.setTimeout(180_000);
  await seedCheckinE2eData();
  const seed = await readSeedData();
  await signInAsAdmin(page, baseURL!, seed.adminEmail, seed.adminPassword);
  const events = (await (await page.request.get(`${baseURL}/api/admin/events`)).json()) as
    | { id: string; slug: string }[]
    | { events: { id: string; slug: string }[] };
  const registrationEvent = (Array.isArray(events) ? events : events.events).find((event) => event.slug === E2E_REGISTRATION_EVENT_SLUG);
  expect(registrationEvent, "the seeded registration event").toBeDefined();
  const ids = { checkin: seed.eventId, registration: registrationEvent!.id };

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const screen of SCREENS) {
      if (screen.fake) await installFake(page, screen.fake);
      await page.goto(screen.path(ids[screen.event], seed));
      await page.locator(".at-notice", screen.notice ? { hasText: screen.notice } : undefined).first().waitFor();
      // The notice slides in (450 ms): measure after the animation of every notice has finished
      // (not of the whole page: a spinner or a skeleton elsewhere can run for ever).
      await page.waitForFunction(() =>
        [...document.querySelectorAll(".at-notice")].every((notice) => notice.getAnimations().every((animation) => animation.playState !== "running")),
      );
      const notices = await measureNotices(page);
      expect(notices.length, `${screen.name} at ${width} px shows a notice`).toBeGreaterThan(0);
      for (const notice of notices) {
        const label = `${screen.name} at ${width} px, "${notice.text}" in ${notice.parent}`;
        expect(notice.margins, `${label}: no margin of its own`).toEqual(["0px", "0px"]);
        if (notice.above !== null) expect(notice.above, `${label}: space above`).toBe(notice.expected);
        if (notice.below !== null) expect(notice.below, `${label}: space below`).toBe(notice.expected);
      }
      if (screen.under) {
        const step = await page.evaluate(
          ([selector, text]) => {
            const notice = [...document.querySelectorAll(".at-notice")].find((n) => (n.textContent ?? "").includes(text))!.getBoundingClientRect();
            return Math.round(notice.top - document.querySelector(selector)!.getBoundingClientRect().bottom);
          },
          [screen.under.selector, screen.notice ?? ""] as const,
        );
        expect(step, `${screen.name} at ${width} px: space between ${screen.under.selector} and the first notice`).toBe(screen.under.step);
      }
      if (screen.fake) await page.unroute(screen.fake.url);
    }
  }
});
