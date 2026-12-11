import { describe, expect, it } from "vitest";
import { MAIL_LINK_NOT_ALLOWED, mailLinkFromInput } from "../../src/communication/write/mailLink.js";

describe("mailLinkFromInput: what a mail may link to", () => {
  it("asks for an address when there is none, or only blanks", () => {
    expect(mailLinkFromInput("")).toEqual({ error: "Enter a link address." });
    expect(mailLinkFromInput("   ")).toEqual({ error: "Enter a link address." });
  });

  it("takes a variable as the address, as it was typed (it is filled in when the mail is sent)", () => {
    expect(mailLinkFromInput("{{ticket_url}}")).toEqual({ href: "{{ticket_url}}" });
    expect(mailLinkFromInput("  {{ticket_url}}  ")).toEqual({ href: "{{ticket_url}}" });
    expect(mailLinkFromInput("{{event_url}}/tickets")).toEqual({ href: "{{event_url}}/tickets" });
  });

  it("refuses an address with a space in it, a variable followed by one included", () => {
    expect(mailLinkFromInput("example.com/a b")).toEqual({ error: "A link address has no spaces." });
    expect(mailLinkFromInput("https://example.com/a b")).toEqual({ error: "A link address has no spaces." });
    expect(mailLinkFromInput("{{ticket_url}}/a b")).toEqual({ error: "A link address has no spaces." });
  });

  it("refuses an address with a hidden character in it, one that a browser drops before the scheme included", () => {
    // A browser reads \u0001javascript:alert(1) as javascript:alert(1).
    for (const address of ["\u0001javascript:alert(1)", "\u007fjavascript:alert(1)", "\u0085https://example.com", "https://example.com/\u0000", "{{ticket_url}}\u0001"]) {
      expect(mailLinkFromInput(address)).toEqual({ error: "A link address has no hidden characters." });
    }
  });

  it("keeps an address that has an allowed scheme, whatever the case of the scheme", () => {
    for (const address of ["https://example.com/terms", "http://example.com", "HTTPS://EXAMPLE.COM", "mailto:help@example.com", "tel:+15550100"]) {
      expect(mailLinkFromInput(address)).toEqual({ href: address });
    }
  });

  it("refuses every other scheme, and says what it may be", () => {
    for (const address of ["javascript:alert(1)", "JavaScript:alert(1)", "data:text/html,x", "ftp://example.com", "file:///etc/hosts", "vbscript:x"]) {
      expect(mailLinkFromInput(address)).toEqual({ error: MAIL_LINK_NOT_ALLOWED });
    }
  });

  it("gives an address without a scheme https://, or mailto: when it is an email address", () => {
    expect(mailLinkFromInput("example.com/terms")).toEqual({ href: "https://example.com/terms" });
    expect(mailLinkFromInput("help@example.com")).toEqual({ href: "mailto:help@example.com" });
  });
});
