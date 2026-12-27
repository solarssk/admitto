import { describe, expect, it } from "vitest";
import { MAX_WORDS, scanAdminCopy } from "./copyLengthScan.js";

/**
 * Drift guard for the length of a notice and of a hint (docs/dev/error-and-notice-copy.md, rule 8): about 25 words at most, and a refusal starts with
 * the reason. The live test of 2026-12-26 found a red notice of 34 words under a field, and a sweep found 18 more over the limit. A reader takes in
 * one short thing at a glance; the rest belongs in the Wiki or in the place where it matters.
 *
 * It reads the static text only. A notice that says `{message}` has none to count, so the words of a lead or an error that is put together in code are
 * for the author to keep short.
 */
describe("the length of a notice and of a hint (apps/admin/src)", () => {
  const copies = scanAdminCopy();

  it("reads the notices and the hints of the admin app", () => {
    expect(copies.filter((copy) => copy.kind === "Notice").length).toBeGreaterThan(60);
    expect(copies.filter((copy) => copy.kind === "hint").length).toBeGreaterThan(100);
  });

  it(`has none over ${MAX_WORDS} words`, () => {
    const tooLong = copies
      .filter((copy) => copy.words > MAX_WORDS)
      .map((copy) => `${copy.file}:${copy.line} ${copy.kind} has ${copy.words} words: "${copy.text.slice(0, 70)}..."`);
    expect(tooLong, `Shorten it to about ${MAX_WORDS} words: say the reason first, then the one thing to do.`).toEqual([]);
  });
});
