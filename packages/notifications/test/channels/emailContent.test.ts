import { describe, expect, it } from "vitest";
import { buildNotificationEmailBodyHtml } from "../../src/channels/emailContent.js";
import { SEVERITY_COLOR, SEVERITY_LABEL } from "../../src/channels/emailTemplate.js";

function baseParams(overrides: Partial<Parameters<typeof buildNotificationEmailBodyHtml>[0]> = {}) {
  return {
    severity: "warn" as const,
    title: "Something happened",
    body: "A description of what happened.",
    details: [],
    ctaUrl: "https://tickets.example.com/account",
    ctaLabel: "Manage notifications",
    badgeImageUrl: "https://tickets.example.com/assets/notification-badge-warn.png",
    ...overrides,
  };
}

describe("buildNotificationEmailBodyHtml", () => {
  it("escapes title and body", () => {
    const html = buildNotificationEmailBodyHtml(
      baseParams({ title: "<script>alert(1)</script>", body: "A & B" }),
    );
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("A &amp; B");
  });

  it("omits the Details box entirely when there are no rows", () => {
    const html = buildNotificationEmailBodyHtml(baseParams({ details: [] }));
    expect(html).not.toContain("Details");
  });

  it("shows the Details box as a two-column list, each row with its label in grey and its value in black", () => {
    const html = buildNotificationEmailBodyHtml(
      baseParams({
        details: [
          { label: "IP address", value: "203.0.113.7" },
          { label: "Location", value: "Poland" },
        ],
      }),
    );
    expect(html).toContain("Details");
    expect(html).toContain('<table role="presentation"');
    const rows = [...html.matchAll(/<tr><td valign="top" style="[^"]*color:#6b7280;">([^<]*)<\/td><td valign="top" style="[^"]*color:#111827;[^"]*">([^<]*)<\/td><\/tr>/g)].map(
      (match) => [match[1], match[2]],
    );
    expect(rows).toEqual([
      ["IP address", "203.0.113.7"],
      ["Location", "Poland"],
    ]);
  });

  it("escapes a label and a value, so a name that looks like markup is text", () => {
    const html = buildNotificationEmailBodyHtml(
      baseParams({ details: [{ label: "Made by", value: '<img src=x onerror=alert(1)> "Jane" & Co' }] }),
    );
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("&amp; Co");
  });

  it("allows long unbroken text in the message and details to wrap instead of overflowing", () => {
    const html = buildNotificationEmailBodyHtml(
      baseParams({ body: "x".repeat(240), details: [{ label: "Made by", value: "y".repeat(240) }] }),
    );

    expect(html).toContain("overflow-wrap:anywhere;word-break:break-word;");
  });

  it("renders the CTA link, attribute-escaped, with the given label", () => {
    const html = buildNotificationEmailBodyHtml(
      baseParams({ ctaUrl: 'https://x.example.com/?a="b', ctaLabel: "Manage notifications" }),
    );
    expect(html).toContain("href=\"https://x.example.com/?a=&quot;b\"");
    expect(html).toContain(">Manage notifications<");
  });

  it.each(["info", "warn", "error"] as const)(
    "renders the %s severity's color and label",
    (severity) => {
      const html = buildNotificationEmailBodyHtml(baseParams({ severity }));
      expect(html).toContain(SEVERITY_COLOR[severity]);
      expect(html).toContain(SEVERITY_LABEL[severity]);
    },
  );

  it("renders the badge as an <img> at the given URL, not a CSS circle/glyph", () => {
    const html = buildNotificationEmailBodyHtml(
      baseParams({ badgeImageUrl: "https://tickets.example.com/assets/notification-badge-error.png" }),
    );
    expect(html).toContain('src="https://tickets.example.com/assets/notification-badge-error.png"');
    expect(html).not.toContain("border-radius:22px");
  });
});
