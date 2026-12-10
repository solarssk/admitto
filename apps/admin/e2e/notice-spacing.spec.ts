import { test, expect, type Page } from "@playwright/test";
import { readSeedData, seedCheckinE2eData, E2E_REGISTRATION_EVENT_SLUG } from "./seed.js";
import { signInAsAdmin } from "./admin-login.js";

// A notice carries no margin of its own (`.at-notice` in packages/ui): the stack it sits in spaces it, like any other block. This
// measures the real distance above and below every notice on the screens that show one in the seeded states (the Registration
// pages, a few settings pages and the Communication page with its bounce warning), at a desktop width and at 390 px, and fails
// when a notice is closer to, or further from, its
// neighbours than the rule says: --space-3 (12 px) inside a card or a tab body, --space-4 (16 px) only between the cards of a
// page (a direct child of `.settings-sections`). The rule: standards/admin-spa/ui-gotchas.md.

const IN_A_CARD = 12;
const BETWEEN_CARDS = 16;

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
    ([inACard, betweenCards]) => {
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
          expected: parent.classList.contains("settings-sections") ? betweenCards : inACard,
          above: before ? Math.round(box.top - before.getBoundingClientRect().bottom) : null,
          below: after ? Math.round(after.getBoundingClientRect().top - box.bottom) : null,
          margins: [style.marginTop, style.marginBottom] as [string, string],
        };
      });
    },
    [IN_A_CARD, BETWEEN_CARDS] as const,
  );
}

const SCREENS: { name: string; event: "checkin" | "registration"; path: (id: string) => string; bounced?: true }[] = [
  { name: "Event settings, Registration tab (no way in chosen)", event: "checkin", path: (id) => `/admin/events/${id}/settings?tab=registration` },
  { name: "Event settings, Registration tab (link way in)", event: "registration", path: (id) => `/admin/events/${id}/settings?tab=registration` },
  { name: "Registration, Requests", event: "checkin", path: (id) => `/admin/events/${id}/registration` },
  { name: "Registration, Legal", event: "checkin", path: (id) => `/admin/events/${id}/registration?tab=legal` },
  { name: "Registration, Checklist", event: "checkin", path: (id) => `/admin/events/${id}/registration?tab=checklist` },
  { name: "Registration, Checklist (registration on)", event: "registration", path: (id) => `/admin/events/${id}/registration?tab=checklist` },
  { name: "Communication", event: "checkin", path: (id) => `/admin/events/${id}/communication` },
  // The warning above the tabs shows only when the event has bounced emails, which the seed has none of: the overview says it has.
  { name: "Communication (bounce warning)", event: "checkin", path: (id) => `/admin/events/${id}/communication`, bounced: true },
];

const OVERVIEW = "**/api/admin/events/*/overview";

test("notices sit one standard distance from their neighbours", async ({ page, baseURL }) => {
  // Eight screens at two widths, each waited for.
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
      if (screen.bounced) {
        await page.route(OVERVIEW, async (route) => {
          const response = await route.fetch();
          await route.fulfill({ response, json: { ...(await response.json()), email_bounced: 2 } });
        });
      }
      await page.goto(screen.path(ids[screen.event]));
      await page.locator(".at-notice").first().waitFor();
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
      if (screen.bounced) {
        // The warning is the first block of the stack under the tab strip, so nothing above it is measured above: its step from the strip is.
        const fromTabs = await page.evaluate(() => {
          const notice = document.querySelector(".at-notice")!.getBoundingClientRect();
          return Math.round(notice.top - document.querySelector("[role='tablist']")!.getBoundingClientRect().bottom);
        });
        expect(fromTabs, `${screen.name} at ${width} px: space between the tab strip and the warning`).toBe(IN_A_CARD);
        await page.unroute(OVERVIEW);
      }
    }
  }
});
