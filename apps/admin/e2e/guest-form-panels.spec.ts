import { test, expect, type Locator, type Page } from "@playwright/test";
import { readSeedData } from "./seed.js";

// The calendar, the list of times and the list of countries of the guest form are floating layers (`position: fixed`, placed by
// `place()` in apps/web/src/registration/form-controls-script.ts). The jsdom tests of the web package stub the layout, so they check
// the arithmetic; this runs the real stylesheet and the real viewport of a browser, in a short window like the one a phone has with
// its keyboard up, and checks what a guest sees: the layer stays on the screen, goes above the box when there is no room below,
// follows the box when the page scrolls, and moves nothing of the page when it opens.

interface Panel {
  name: string;
  trigger: (page: Page) => Locator;
  panel: (page: Page) => Locator;
}

const PANELS: Panel[] = [
  { name: "country list", trigger: (page) => page.locator("[data-phone-trigger]").first(), panel: (page) => page.locator("[data-phone-panel]").first() },
  { name: "calendar", trigger: (page) => page.locator("[data-date-trigger]").first(), panel: (page) => page.locator("[data-date-panel]").first() },
  { name: "time list", trigger: (page) => page.locator("[data-time-trigger]").first(), panel: (page) => page.locator("[data-time-panel]").first() },
];

const VIEWPORTS = [
  { name: "390 px", width: 390, height: 420 },
  { name: "1280 px", width: 1280, height: 420 },
];

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("the element has no box");
  return box;
}

/**
 * The layer once it has opened and its short open motion has run. The product's motion (a fade and a rise of a few pixels, the staff app's own) moves
 * the layer while it plays, so a box read at that time is a few pixels off the place the layer ends in, and the test would compare a moving layer with a still box.
 */
async function openedAtRest(panel: Locator): Promise<Box> {
  await expect(panel).toBeVisible();
  await expect.poll(() => panel.evaluate((element) => element.getAnimations().filter((animation) => animation.playState !== "finished").length)).toBe(0);
  return boxOf(panel);
}

/** The place of every label and control of the form on the page itself (not on the screen), so a scroll does not count as a move. The layers are left out: they are what is being opened. */
async function layoutOfForm(page: Page): Promise<number[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll("form label, form input, form select, form textarea, form button"))
      .filter((element) => !element.closest("[hidden], [data-phone-panel], [data-date-panel], [data-time-panel]") && element.getClientRects().length > 0)
      .map((element) => Math.round(element.getBoundingClientRect().top + window.scrollY)),
  );
}

/** Scrolls the page so that the top of the box sits `from` pixels from the top of the screen. */
async function scrollBoxTo(page: Page, trigger: Locator, from: number): Promise<void> {
  const top = (await boxOf(trigger)).y;
  await page.evaluate((delta) => window.scrollBy(0, delta), top - from);
  await expect.poll(async () => Math.round((await boxOf(trigger)).y)).toBeLessThanOrEqual(from + 1);
}

for (const viewport of VIEWPORTS) {
  test.describe(`guest form panels at ${viewport.name}`, () => {
    test.beforeEach(async ({ page }) => {
      const seed = await readSeedData();
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`/r/${seed.registrationSlug}`);
      await expect(page.getByLabel("Email")).toBeVisible();
    });

    for (const item of PANELS) {
      test(`${item.name}: stays on the screen, moves nothing, follows the box`, async ({ page }) => {
        const trigger = item.trigger(page);
        const panel = item.panel(page);
        await trigger.scrollIntoViewIfNeeded();
        // Near the top of the screen there is room below: the layer opens under the box.
        await scrollBoxTo(page, trigger, 120);
        const before = await layoutOfForm(page);

        await trigger.click();
        const opened = await openedAtRest(panel);
        const field = await boxOf(trigger);
        expect(opened.x).toBeGreaterThanOrEqual(-1);
        expect(opened.y).toBeGreaterThanOrEqual(-1);
        expect(opened.x + opened.width).toBeLessThanOrEqual(viewport.width + 1);
        expect(opened.y + opened.height).toBeLessThanOrEqual(viewport.height + 1);
        expect(opened.y).toBeGreaterThanOrEqual(field.y + field.height - 1);
        expect(await layoutOfForm(page)).toEqual(before);

        // The page scrolls with the layer open: the layer keeps its place against the box.
        const gap = opened.y - (await boxOf(trigger)).y;
        await page.evaluate(() => window.scrollBy(0, 30));
        await expect.poll(async () => Math.round((await boxOf(panel)).y - (await boxOf(trigger)).y)).toBe(Math.round(gap));

        await page.keyboard.press("Escape");
        await expect(panel).toBeHidden();
        expect(await layoutOfForm(page)).toEqual(before);
      });

      test(`${item.name}: goes above the box when there is no room below`, async ({ page }) => {
        const trigger = item.trigger(page);
        const panel = item.panel(page);
        await trigger.scrollIntoViewIfNeeded();
        // The box sits near the bottom of the short screen, so the room below is smaller than the room above.
        await scrollBoxTo(page, trigger, viewport.height - 80);
        const field = await boxOf(trigger);
        // The page must be long enough to put the box low on the screen, or the test would not check what it says.
        expect(field.y).toBeGreaterThan(250);

        await trigger.click();
        const opened = await openedAtRest(panel);
        expect(opened.y + opened.height).toBeLessThanOrEqual(field.y + 1);
        expect(opened.y).toBeGreaterThanOrEqual(-1);
      });
    }
  });
}
