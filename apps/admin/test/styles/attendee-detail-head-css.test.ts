import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "../../src");
const css = readFileSync(join(SRC, "attendees/attendees.css"), "utf8");

/** jsdom does no layout. `.screen` spaces its children 18px apart, and the page header keeps 24px from what follows, so a notice that
 * was a child of `.screen` sat 24px under the header and 18px above the status strip. `e2e/notice-spacing.spec.ts` measures it in a
 * real browser; this keeps the stack from losing its gap in a refactor. */
describe("The head of the attendee page (attendees.css)", () => {
  const head = css.match(/\.attendee-detail-head\s*\{([^}]*)\}/)?.[1] ?? "";

  it("is a column whose gap is the step the page header keeps from what follows", () => {
    expect(head).toMatch(/display:\s*flex/);
    expect(head).toMatch(/flex-direction:\s*column/);
    expect(head).toMatch(/gap:\s*var\(--space-5\)/);
  });

  it("writes no margin: the stack spaces its notices", () => {
    expect(head).not.toMatch(/margin/);
  });
});
