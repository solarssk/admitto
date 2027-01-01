import { describe, expect, it, vi } from "vitest";

// A cleaner that never settles: whatever it gets, it adds to it.
vi.mock("sanitize-html", () => ({ default: (html: string) => `${html}<p>x</p>` }));

const { sanitizeLegalHtml } = await import("../../src/legal/sanitize-legal-html.js");

describe("sanitizeLegalHtml when cleaning never settles", () => {
  it("refuses the text, with its tables kept or without them", () => {
    expect(sanitizeLegalHtml("<p>a</p>")).toBeNull();
    expect(sanitizeLegalHtml("<table><tr><td>a</td></tr></table>")).toBeNull();
  });
});
