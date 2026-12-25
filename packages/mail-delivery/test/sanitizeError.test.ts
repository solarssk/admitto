import { describe, expect, it } from "vitest";
import { clientSafeDeliveryError, sanitizeDeliveryError, transportTestErrorForAdmin, imapTestErrorForAdmin } from "../src/sanitizeError.js";

describe("clientSafeDeliveryError", () => {
  it("returns generic message for Graph OAuth errors", () => {
    expect(
      clientSafeDeliveryError(
        "invalid_client: AADSTS70011 client_id=abc123 graph.microsoft.com",
      ),
    ).toBe("Send failed.");
  });

  it("allows short generic transport errors", () => {
    expect(clientSafeDeliveryError("Mailbox unavailable")).toBe("Mailbox unavailable");
  });

  it("redacts emails before returning", () => {
    const out = clientSafeDeliveryError("Delivery failed for user@example.com");
    expect(out).not.toContain("user@example.com");
    expect(out).toContain("[redacted]");
  });

  it("returns generic message for long errors", () => {
    expect(clientSafeDeliveryError("x".repeat(121))).toBe("Send failed.");
  });

  it("returns generic message for empty input", () => {
    expect(clientSafeDeliveryError("")).toBe("Send failed.");
    expect(clientSafeDeliveryError(undefined)).toBe("Send failed.");
  });

  it("returns generic message for bearer token errors", () => {
    expect(clientSafeDeliveryError("Bearer token expired")).toBe("Send failed.");
    expect(clientSafeDeliveryError("client_secret mismatch")).toBe("Send failed.");
  });

  it("redacts internal URLs", () => {
    expect(clientSafeDeliveryError("http://internal-relay/api failed")).toBe("[redacted] failed");
    expect(clientSafeDeliveryError("https://smtp.corp.local/send failed")).toBe("[redacted] failed");
    expect(clientSafeDeliveryError("HTTPS://smtp.corp.local/send failed")).toBe("[redacted] failed");
  });

  it("redacts host:port patterns", () => {
    expect(clientSafeDeliveryError("Connection refused smtp.corp.local:25")).toBe("Send failed.");
    expect(clientSafeDeliveryError("TLS handshake failed: 10.0.1.15:587")).toBe("Send failed.");
  });

  it("redacts internal mailer implementation errors", () => {
    expect(
      clientSafeDeliveryError("export_only provider requires exportSink in createMailer deps"),
    ).toBe("Send failed.");
  });

  it("allows plain send error without internals", () => {
    expect(clientSafeDeliveryError("Mailbox does not exist")).toBe("Mailbox does not exist");
  });
});

describe("transportTestErrorForAdmin", () => {
  it("maps connection refused without leaking host", () => {
    expect(transportTestErrorForAdmin("connect ECONNREFUSED smtp.example.com:587")).toBe(
      "Could not connect to the mail server (connection refused). Check host and port.",
    );
  });

  it("maps ssrfGuard private/link-local hostname errors without leaking transport detail", () => {
    const raw = "hostname must not resolve to a private or link-local address (smtp.corp.local)";
    const out = transportTestErrorForAdmin(raw);
    expect(out).toBe(
      "The mail destination host resolves to a private address. Add it to MAIL_PRIVATE_DESTINATION_ALLOWLIST (app and worker), or use a public destination. Local labs can set ALLOW_PRIVATE_MAIL_DESTINATIONS=true when NODE_ENV is not production.",
    );
    expect(out).not.toContain("smtp.corp.local");
    expect(out).not.toContain("link-local");
  });

  it("maps DNS failure", () => {
    expect(transportTestErrorForAdmin("getaddrinfo ENOTFOUND smtp.example.com")).toBe(
      "Mail server hostname could not be resolved. Check the SMTP host.",
    );
  });

  it("maps DNS failure for IMAP bounce test without leaking hostname", () => {
    expect(imapTestErrorForAdmin("getaddrinfo ENOTFOUND dc01.example.com")).toBe(
      "Mail server hostname could not be resolved. Check the IMAP host.",
    );
    expect(imapTestErrorForAdmin("getaddrinfo ENOTFOUND dc01.example.com")).not.toContain(
      "dc01",
    );
  });

  it("maps missing IMAP folder without leaking server chatter", () => {
    expect(
      imapTestErrorForAdmin("Command failed: Mailbox doesn't exist: Admitto (0.001 + 0.000 secs)."),
    ).toBe(
      "That folder was not found on the mailbox. Check Folders to check (names vary by server).",
    );
  });

  it("maps SMTP auth failure", () => {
    expect(transportTestErrorForAdmin("Invalid login: 535 Authentication failed")).toBe(
      "SMTP authentication failed. Check username and password.",
    );
  });

  it("maps TLS hostname mismatch without leaking host or cert names", () => {
    const raw =
      "Hostname/IP does not match certificate's altnames: Host: smartrelay.corp.example.com. is not in the cert's altnames: DNS:relay.vendor.net, DNS:*.relay.vendor.net";
    const out = transportTestErrorForAdmin(raw);
    expect(out).not.toContain("smartrelay");
    expect(out).not.toContain("vendor");
    expect(out).toContain("does not match");
    expect(out).toContain("Verify TLS certificate");
  });

  it("maps self-signed certificate errors", () => {
    expect(transportTestErrorForAdmin("self-signed certificate in certificate chain")).toContain(
      "does not trust",
    );
  });

  it("maps untrusted CA chain errors", () => {
    expect(transportTestErrorForAdmin("unable to verify the first certificate")).toContain(
      "could not be verified",
    );
  });

  it("maps expired certificate errors", () => {
    expect(transportTestErrorForAdmin("certificate has expired")).toBe(
      "The mail server's TLS certificate has expired. Contact your mail administrator.",
    );
  });

  it("maps TLS port/mode mismatch", () => {
    expect(transportTestErrorForAdmin("wrong version number")).toContain("port 587");
    expect(transportTestErrorForAdmin("wrong version number")).toContain("port 465");
  });

  it("maps STARTTLS not supported", () => {
    expect(transportTestErrorForAdmin("STARTTLS not supported by server")).toContain("STARTTLS");
  });

  it("maps generic TLS without leaking internals", () => {
    expect(transportTestErrorForAdmin("TLS handshake failed")).toContain("Verify TLS certificate");
    expect(transportTestErrorForAdmin("TLS handshake failed")).not.toContain("smtp");
  });

  it("maps Graph OAuth without leaking client id", () => {
    expect(
      transportTestErrorForAdmin("invalid_client: AADSTS70011 client_id=abc graph.microsoft.com"),
    ).toBe("Microsoft Graph authentication failed. Check tenant, client ID, and secret.");
  });

  it("maps SMTP relay / PTR rejection without TLS verify hint", () => {
    expect(
      transportTestErrorForAdmin(
        "550 5.7.1 Client host rejected: cannot find your hostname, PTR record required",
      ),
    ).toContain("relay");
    expect(
      transportTestErrorForAdmin(
        "550 5.7.1 Client host rejected: cannot find your hostname, PTR record required",
      ),
    ).not.toContain("Verify TLS certificate");
  });

  it("falls back to actionable generic message", () => {
    expect(transportTestErrorForAdmin("smtp: weird internal failure at smtp.corp:25")).toBe(
      "Send failed. Check transport settings or ask your administrator to review server logs.",
    );
  });

  it("passes through a plain, unmatched send error instead of the generic fallback", () => {
    expect(transportTestErrorForAdmin("Mailbox does not exist")).toBe("Mailbox does not exist");
  });

  it("handles empty input", () => {
    expect(transportTestErrorForAdmin(undefined)).toBe(
      "Send failed. Check transport settings and try again.",
    );
  });
});

describe("sanitizeDeliveryError", () => {
  it("returns undefined for empty input", () => {
    expect(sanitizeDeliveryError(undefined)).toBeUndefined();
  });

  it("redacts URLs before persisting", () => {
    const out = sanitizeDeliveryError(
      "Webhook failed: https://prod-12.westus.logic.azure.com/workflows/abc123/triggers/manual/paths/invoke?api-version=2016",
    );
    expect(out).not.toContain("https://");
    expect(out).toContain("[redacted]");
  });

  it("fully redacts an email whose domain has multiple labels (subdomains)", () => {
    const out = sanitizeDeliveryError("Delivery failed for user@smtp.internal.example.com");
    expect(out).not.toContain("smtp.internal.example.com");
    expect(out).not.toContain("user@");
    expect(out).toBe("Delivery failed for [redacted]");
  });

  it("redacts an email before trailing provider punctuation", () => {
    const out = sanitizeDeliveryError("Delivery failed for admin+eu@relay.example.net.");
    expect(out).toBe("Delivery failed for [redacted].");
  });

  it("preserves an invalid email-like fragment", () => {
    expect(sanitizeDeliveryError("Delivery failed for user@localhost")).toBe(
      "Delivery failed for user@localhost",
    );
  });

  it("redacts an email that crosses the persisted-error boundary before truncating", () => {
    const out = sanitizeDeliveryError(`${"#".repeat(1990)}person@example.com`);

    expect(out).toHaveLength(2000);
    expect(out).toMatch(/\[redacted\]$/);
    expect(out).not.toContain("person");
    expect(out).not.toContain("example.com");
  });
});
