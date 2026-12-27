import type { PrismaClient } from "@admitto/db";
import { EMAIL_ASSET_VERSION } from "@admitto/mail-templates";
import { SYNTHETIC_COMPANIES } from "@admitto/shared/synthetic-data";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildNotificationEmailDetails,
  EMAIL_SEND_CONCURRENCY,
  EmailChannel,
} from "../../src/channels/email.js";
import { SEVERITY_COLOR, SEVERITY_LABEL } from "../../src/channels/emailTemplate.js";
import type { DispatchedNotification } from "../../src/types.js";
import { createStubDb } from "../stubDb.js";

const resolveMailConfigForOrg = vi.fn();
vi.mock("@admitto/mailer-config", () => ({
  resolveMailConfigForOrg: (...args: unknown[]) => resolveMailConfigForOrg(...args),
}));

const send = vi.fn();
const closeMailer = vi.fn();
const createMailer = vi.fn();
vi.mock("@admitto/mailer", () => ({
  createMailer: (...args: unknown[]) => createMailer(...args),
  closeMailer: (...args: unknown[]) => closeMailer(...args),
}));

const EVENT: DispatchedNotification = {
  type: "auth.login.new_country",
  severity: "warn",
  organizationId: "org-1",
  title: "Login from a new country",
  body: "admin@example.com logged in from a new country.",
  metadata: { country: "Poland" },
};

const ROLE_GRANT: DispatchedNotification = {
  ...EVENT,
  type: "auth.role.elevated",
  title: "Admin role granted",
  body: "Alex Admin granted Jordan User the administrator role.",
  metadata: {
    actor_user_id: "cuzf65b3c9h6za97zm1zamqx0",
    target_user_id: "cp1itnzv3jvrmg0ne42v4dtqi",
    role: "admin",
    scope_type: "organization",
    scope_id: "org_default",
  },
};

/** The rows of the Details box of a mail, as [label, value] with the text as it stands in the HTML (escaped). */
const detailRows = (html: string): string[][] =>
  [...html.matchAll(/<tr><td valign="top" style="[^"]*color:#6b7280;">([^<]*)<\/td><td valign="top" style="[^"]*color:#111827;[^"]*">([^<]*)<\/td><\/tr>/g)].map(
    (match) => [match[1]!, match[2]!],
  );

/** What an organization name looks like inside HTML text and inside a quoted attribute. */
const inHtmlText = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const inHtmlAttribute = (text: string) => inHtmlText(text).replaceAll('"', "&quot;").replaceAll("'", "&#39;");

describe("EmailChannel", () => {
  beforeEach(() => {
    resolveMailConfigForOrg.mockReset().mockResolvedValue({ provider: "smtp" });
    createMailer.mockReset().mockResolvedValue({ send });
    closeMailer.mockReset().mockResolvedValue(undefined);
    send.mockReset().mockResolvedValue({ status: "sent", provider: "smtp" });
  });

  it("uses designed labels for every notification type with email details", () => {
    const withMetadata = (type: string, metadata: Record<string, unknown>) =>
      buildNotificationEmailDetails({ ...EVENT, type, metadata }, SYNTHETIC_COMPANIES.ampersand).map(
        ({ label, value }) => `${label}: ${value}`,
      );

    expect(withMetadata("auth.login.repeated_failures", { streak: 5 })).toEqual([
      "Failed sign-in attempts: 5",
    ]);
    expect(withMetadata("auth.mfa.break_glass", { action: "reset_mfa" })).toEqual([
      "Action: Two-factor authentication reset",
    ]);
    expect(
      withMetadata("auth.settings.changed", {
        resource: "oidc_provider",
        action: "disable",
        target_label: "Corporate SSO",
        target_id: "provider-opaque-id",
      }),
    ).toEqual([
      "Changed: Single sign-on provider",
      "Action: Disabled",
      "Provider: Corporate SSO",
    ]);
    expect(
      withMetadata("account.login.new_location", {
        country: "Poland",
        city: "Warsaw",
        device: "Chrome / macOS",
        ip: "203.0.113.7",
        time: "2026-09-25 12:00:00 UTC",
      }),
    ).toEqual([
      "Location: Warsaw, Poland",
      "Device: Chrome / macOS",
      "IP address: 203.0.113.7",
      "Time: 2026-09-25 12:00:00 UTC",
    ]);
  });

  it("does not expose arbitrary metadata from an unrecognised notification type", () => {
    const details = buildNotificationEmailDetails(
      { ...EVENT, type: "future.notification", metadata: { target_user_id: "opaque-id" } },
      SYNTHETIC_COMPANIES.oneWord,
    );

    expect(details).toEqual([]);
  });

  it("is a no-op success when there are no resolved recipients and no extra recipients", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([]);
    const channel = new EmailChannel(db as unknown as PrismaClient);

    const result = await channel.send(EVENT, []);

    expect(result).toEqual({ ok: true, noop: true });
    expect(createMailer).not.toHaveBeenCalled();
  });

  it("sends one message per resolved recipient with a rendered, substituted body", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }, { email: "b@example.com" }]);
    const channel = new EmailChannel(db as unknown as PrismaClient);

    const result = await channel.send(EVENT, ["u-a", "u-b"]);

    expect(result).toEqual({ ok: true });
    expect(send).toHaveBeenCalledTimes(2);
    const messages = send.mock.calls.map(([message]) => message);
    expect(messages.map((m) => m.to).toSorted((a, b) => a.localeCompare(b))).toEqual([
      "a@example.com",
      "b@example.com",
    ]);
    // No organization stubbed here - this is buildSystemEmailSubject's own "Admitto" fallback
    // when org.name can't be resolved, not a literal brand prefix - see the dedicated org-name
    // test below for the everyday case.
    expect(messages[0].subject).toBe(`[Admitto] ${EVENT.title}`);
    expect(messages[0].html).toContain(EVENT.title);
    expect(messages[0].html).toContain(EVENT.body);
    expect(detailRows(messages[0].html)).toEqual([["Location", "Poland"]]);
    expect(closeMailer).toHaveBeenCalledTimes(1);
  });

  it("lists when, who, how they signed in and from where first in the mail of a settings change", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    const channel = new EmailChannel(db as unknown as PrismaClient);

    await channel.send(
      {
        ...EVENT,
        type: "auth.settings.changed",
        title: "Login or security settings changed",
        body: 'Jane Admin updated the single sign-on provider "Authentik".',
        metadata: {
          resource: "oidc_provider",
          action: "update",
          target_id: "provider-opaque-id",
          target_label: "Authentik",
          time: "2026-12-27 14:05:12 UTC",
          actor: "Jane Admin (jane.admin@example.com)",
          signed_in_with: "Single sign-on (Authentik)",
          ip: "198.51.100.23",
        },
      },
      ["u-1"],
    );

    const html = send.mock.calls[0]![0].html;
    expect(detailRows(html)).toEqual([
      ["When", "2026-12-27 14:05:12 UTC"],
      ["Made by", "Jane Admin (jane.admin@example.com)"],
      ["Signed in with", "Single sign-on (Authentik)"],
      ["IP address", "198.51.100.23"],
      ["Changed", "Single sign-on provider"],
      ["Action", "Updated"],
      ["Provider", "Authentik"],
    ]);
    expect(html).not.toContain("provider-opaque-id");
  });

  it("renders role-grant details as readable role and scope, never opaque account or scope IDs", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    db.organization.findUnique.mockResolvedValue({ name: SYNTHETIC_COMPANIES.twoWords, logo_url: null });
    const channel = new EmailChannel(db as unknown as PrismaClient);

    await channel.send(ROLE_GRANT, ["u-1"]);

    const html = send.mock.calls[0]![0].html;
    expect(html).toContain("Alex Admin granted Jordan User the administrator role.");
    expect(detailRows(html)).toEqual([
      ["Role", "Administrator"],
      ["Scope", SYNTHETIC_COMPANIES.twoWords],
    ]);
    expect(html).not.toContain("actor_user_id");
    expect(html).not.toContain("target_user_id");
    expect(html).not.toContain("scope_id");
    expect(html).not.toContain("cuzf65b3c9h6za97zm1zamqx0");
    expect(html).not.toContain("cp1itnzv3jvrmg0ne42v4dtqi");
    expect(html).not.toContain("org_default");
  });

  it("includes NotificationSettings.extra_email_recipients (object shape: {email, description}) only when includeExtraRecipients is set", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([]);
    db.notificationSettings.findUnique.mockResolvedValue({
      extra_email_recipients: [
        { email: "ops@example.com", description: "Ops team" },
        { email: "ops@example.com", description: "Ops team" },
      ],
    });
    const channel = new EmailChannel(db as unknown as PrismaClient, { includeExtraRecipients: true });

    const result = await channel.send(EVENT, []);

    expect(result).toEqual({ ok: true });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0].to).toBe("ops@example.com");
  });

  it("opts a resolved staff user's own message into logRecipientUnmasked - already fully visible elsewhere in the admin panel", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    const channel = new EmailChannel(db as unknown as PrismaClient);

    await channel.send(EVENT, ["u-a"]);

    expect(send.mock.calls[0]![0].logRecipientUnmasked).toBe(true);
  });

  it("never inherits the org's configured Reply-To - a self-audience alert sent to the account it concerns would otherwise land with Reply-To == To, a pattern spam filters flag on its own", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    const channel = new EmailChannel(db as unknown as PrismaClient);

    await channel.send(EVENT, ["u-a"]);

    expect(send.mock.calls[0]![0].suppressReplyTo).toBe(true);
  });

  it("keeps extra_email_recipients masked - an admin-typed, arbitrary address list, not a verified staff account", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([]);
    db.notificationSettings.findUnique.mockResolvedValue({
      extra_email_recipients: [{ email: "ops@example.com", description: "Ops team" }],
    });
    const channel = new EmailChannel(db as unknown as PrismaClient, { includeExtraRecipients: true });

    await channel.send(EVENT, []);

    expect(send.mock.calls[0]![0].logRecipientUnmasked).toBe(false);
  });

  it("unmasks a collision in favor of the verified staff account, when the same address is both a resolved user and an extra recipient", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    db.notificationSettings.findUnique.mockResolvedValue({
      extra_email_recipients: [{ email: "a@example.com", description: "Also an admin's own address" }],
    });
    const channel = new EmailChannel(db as unknown as PrismaClient, { includeExtraRecipients: true });

    await channel.send(EVENT, ["u-a"]);

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0].logRecipientUnmasked).toBe(true);
  });

  it("also accepts extra_email_recipients as plain strings - packages/db/prisma/schema.prisma's own column comment documents this shape", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([]);
    db.notificationSettings.findUnique.mockResolvedValue({
      extra_email_recipients: ["ops@example.com", ""],
    });
    const channel = new EmailChannel(db as unknown as PrismaClient, { includeExtraRecipients: true });

    const result = await channel.send(EVENT, []);

    expect(result).toEqual({ ok: true });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0].to).toBe("ops@example.com");
  });

  it("does not query extra recipients when includeExtraRecipients is not set (self-audience safety)", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "u@example.com" }]);
    const channel = new EmailChannel(db as unknown as PrismaClient);

    await channel.send(EVENT, ["u-1"]);

    expect(db.notificationSettings.findUnique).not.toHaveBeenCalled();
  });

  it("returns a sanitized failure when the mailer reports a failed send, without throwing", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    send.mockResolvedValue({
      status: "failed",
      provider: "smtp",
      error: "SMTP said no for secret@internal.example.com https://leak.example.com/x",
    });
    const channel = new EmailChannel(db as unknown as PrismaClient);

    const result = await channel.send(EVENT, ["u-1"]);

    expect(result.ok).toBe(false);
    expect(result.error).not.toContain("secret@internal.example.com");
    expect(result.error).not.toContain("https://leak.example.com");
    expect(closeMailer).toHaveBeenCalledTimes(1);
  });

  it("reports ok:true with a sanitized error (not a clean failure) when some but not all recipients fail, so the throttle claim isn't released and re-sent to those who already got it", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }, { email: "b@example.com" }]);
    send
      .mockResolvedValueOnce({ status: "sent", provider: "smtp" })
      .mockResolvedValueOnce({
        status: "failed",
        provider: "smtp",
        error: "SMTP said no for secret@internal.example.com",
      });
    const channel = new EmailChannel(db as unknown as PrismaClient);

    const result = await channel.send(EVENT, ["u-a", "u-b"]);

    expect(result.ok).toBe(true);
    expect(result.error).toContain("1/2 recipients failed");
    expect(result.error).not.toContain("secret@internal.example.com");
    expect(result.error).not.toContain("a@example.com");
    expect(result.error).not.toContain("b@example.com");
  });

  it("preserves a sibling recipient's already-successful send when another recipient's mailer.send() rejects (e.g. SmtpAdapter's deliberate MailDestinationError rethrow), instead of Promise.all discarding it via fail-fast", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }, { email: "b@example.com" }]);
    send
      .mockResolvedValueOnce({ status: "sent", provider: "smtp" })
      .mockRejectedValueOnce(new Error("destination blocked: DNS rebind detected"));
    const channel = new EmailChannel(db as unknown as PrismaClient);

    const result = await channel.send(EVENT, ["u-a", "u-b"]);

    expect(result.ok).toBe(true);
    expect(result.error).toContain("1/2 recipients failed");
  });

  it("bounds concurrent sends to EMAIL_SEND_CONCURRENCY instead of firing every recipient at once", async () => {
    const db = createStubDb();
    const recipientCount = EMAIL_SEND_CONCURRENCY + 2; // more recipients than the concurrency cap
    db.user.findMany.mockResolvedValue(
      Array.from({ length: recipientCount }, (_, i) => ({ email: `u${i}@example.com` })),
    );
    let inFlight = 0;
    let maxInFlight = 0;
    let pending: Array<() => void> = [];
    send.mockImplementation(
      () =>
        new Promise((resolve) => {
          inFlight++;
          maxInFlight = Math.max(maxInFlight, inFlight);
          pending.push(() => {
            inFlight--;
            resolve({ status: "sent", provider: "smtp" });
          });
        }),
    );
    const channel = new EmailChannel(db as unknown as PrismaClient);
    const recipientIds = Array.from({ length: recipientCount }, (_, i) => `u-${i}`);

    const sendPromise = channel.send(EVENT, recipientIds);

    while (send.mock.calls.length < recipientCount) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      const toResolve = pending;
      pending = [];
      toResolve.forEach((resolveOne) => resolveOne());
    }

    await sendPromise;
    expect(maxInFlight).toBe(EMAIL_SEND_CONCURRENCY);
    expect(send).toHaveBeenCalledTimes(recipientCount);
  });

  it("reports a clean failure (not partial) when every recipient's send rejects", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }, { email: "b@example.com" }]);
    send.mockRejectedValue(new Error("destination blocked: DNS rebind detected"));
    const channel = new EmailChannel(db as unknown as PrismaClient);

    const result = await channel.send(EVENT, ["u-a", "u-b"]);

    expect(result).toEqual({ ok: false, error: "destination blocked: DNS rebind detected" });
  });

  it("stringifies a non-Error rejection reason before sanitizing it", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    send.mockRejectedValue("not an Error instance");
    const channel = new EmailChannel(db as unknown as PrismaClient);

    const result = await channel.send(EVENT, ["u-1"]);

    expect(result).toEqual({ ok: false, error: "not an Error instance" });
  });

  it("bounds the mailer round-trip and returns a failure instead of hanging when the send itself never settles", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    send.mockImplementation(() => new Promise(() => undefined)); // never resolves/rejects
    const channel = new EmailChannel(db as unknown as PrismaClient, { timeoutMs: 20 });

    const result = await channel.send(EVENT, ["u-1"]);

    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
    // closeMailer is NOT asserted here: the timeout races the whole attempt rather than
    // cancelling it, so the abandoned attempt's own cleanup (including closeMailer) only runs
    // once/if the underlying mock ever actually settles - which this specific mock deliberately
    // never does. See EMAIL_SEND_TIMEOUT_MS's own doc comment for that tradeoff.
  });

  it("passes exportSink through to createMailer() - required for export_only providers", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    const exportSink = vi.fn();
    const channel = new EmailChannel(db as unknown as PrismaClient, { exportSink });

    await channel.send(EVENT, ["u-1"]);

    expect(createMailer).toHaveBeenCalledWith(expect.anything(), { exportSink });
  });

  it("sanitizes createMailer's own internal 'requires exportSink' guard message instead of leaking it, e.g. when the org is export_only and no exportSink was wired in", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    createMailer.mockRejectedValue(new Error("export_only provider requires exportSink in createMailer deps"));
    const channel = new EmailChannel(db as unknown as PrismaClient);

    const result = await channel.send(EVENT, ["u-1"]);

    expect(result).toEqual({ ok: false, error: "Send failed." });
  });

  it("bounds createMailer() itself, not just the later send - e.g. SmtpAdapter resolving its destination at construction time", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    createMailer.mockImplementation(() => new Promise(() => undefined)); // never resolves/rejects
    const channel = new EmailChannel(db as unknown as PrismaClient, { timeoutMs: 20 });

    const result = await channel.send(EVENT, ["u-1"]);

    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
  });

  it("catches an unexpected throw (e.g. mail config resolution failure) and returns a sanitized failure", async () => {
    resolveMailConfigForOrg.mockRejectedValue(new Error("Cannot resolve mail provider"));
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    const channel = new EmailChannel(db as unknown as PrismaClient);

    const result = await channel.send(EVENT, ["u-1"]);

    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
  });

  it("renders with an empty metadata line when the event carries no metadata", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    const channel = new EmailChannel(db as unknown as PrismaClient);

    await channel.send({ ...EVENT, metadata: undefined }, ["u-1"]);

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0].html).not.toContain("country:");
  });

  it("shows the organization's own logo in the email header when the org has one set", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    db.organization.findUnique.mockResolvedValue({
      name: "Acme",
      logo_url: "https://cdn.example.com/logo.png",
    });
    const channel = new EmailChannel(db as unknown as PrismaClient);

    await channel.send(EVENT, ["u-1"]);

    const html = send.mock.calls[0]![0].html;
    expect(html).toContain('src="https://cdn.example.com/logo.png"');
    expect(html).toContain('alt="Acme"');
  });

  it("uses the organization's name (not the product name) as the Subject prefix - the recipient already knows this is Admitto, they need which org the alert concerns", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    db.organization.findUnique.mockResolvedValue({ name: "Acme", logo_url: null });
    const channel = new EmailChannel(db as unknown as PrismaClient);

    await channel.send(EVENT, ["u-1"]);

    expect(send.mock.calls[0]![0].subject).toBe(`[Acme] ${EVENT.title}`);
  });

  it.each(Object.entries(SYNTHETIC_COMPANIES))(
    "shows an organization name of this shape in the Subject, the logo text and the scope line, escaped where it must be (%s)",
    async (_shape, name) => {
      const db = createStubDb();
      db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
      db.organization.findUnique.mockResolvedValue({ name, logo_url: "https://cdn.example.com/logo.png" });
      const channel = new EmailChannel(db as unknown as PrismaClient);

      await channel.send(ROLE_GRANT, ["u-1"]);

      const message = send.mock.calls[0]![0];
      expect(message.subject).toBe(`[${name}] ${ROLE_GRANT.title}`);
      expect(message.html).toContain(`alt="${inHtmlAttribute(name)}"`);
      expect(detailRows(message.html)).toContainEqual(["Scope", inHtmlText(name)]);
    },
  );

  it("falls back to the bundled Admitto PNG logo when the org has no logo - the SVG wordmark can't render as an <img> in classic Outlook", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    db.organization.findUnique.mockResolvedValue({ name: "Acme", logo_url: null });
    const channel = new EmailChannel(db as unknown as PrismaClient);

    await channel.send(EVENT, ["u-1"]);

    const html = send.mock.calls[0]![0].html;
    expect(html).toContain(
      `src="https://admitto.example.com/assets/admitto-logo.png?v=${EMAIL_ASSET_VERSION}"`,
    );
    expect(html).toContain('alt="Admitto"');
  });

  it.each(["info", "warn", "error"] as const)(
    "renders the %s severity's color, label, and badge image",
    async (severity) => {
      const db = createStubDb();
      db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
      const channel = new EmailChannel(db as unknown as PrismaClient);

      await channel.send({ ...EVENT, severity }, ["u-1"]);

      const html = send.mock.calls[0]![0].html;
      expect(html).toContain(SEVERITY_COLOR[severity]);
      expect(html).toContain(SEVERITY_LABEL[severity]);
      expect(html).toContain(
        `src="https://admitto.example.com/assets/notification-badge-${severity}.png?v=${EMAIL_ASSET_VERSION}"`,
      );
    },
  );

  describe("through a transport that carries pictures inside the message (SMTP, Graph)", () => {
    beforeEach(() => {
      createMailer.mockReset().mockResolvedValue({ send, capabilities: { supportsInlineImages: true } });
    });

    it.each(["info", "warn", "error"] as const)(
      "puts the Admitto logo and the %s badge inside the mail, named by content id, so they show when this server is not on the internet",
      async (severity) => {
        const db = createStubDb();
        db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
        db.organization.findUnique.mockResolvedValue({ name: "Acme", logo_url: null });
        const channel = new EmailChannel(db as unknown as PrismaClient);

        await channel.send({ ...EVENT, severity }, ["u-1"]);

        const message = send.mock.calls[0]![0];
        expect(message.html).toContain('src="cid:system-logo"');
        expect(message.html).toContain('src="cid:system-badge"');
        expect(message.html).not.toContain("/assets/");
        expect(message.inlineImages.map((image: { contentId: string; contentType: string }) => [image.contentId, image.contentType])).toEqual([
          ["system-logo", "image/png"],
          ["system-badge", "image/png"],
        ]);
      },
    );

    it("sends every recipient's message with its pictures", async () => {
      const db = createStubDb();
      db.user.findMany.mockResolvedValue([{ email: "a@example.com" }, { email: "b@example.com" }]);
      const channel = new EmailChannel(db as unknown as PrismaClient);

      await channel.send(EVENT, ["u-1", "u-2"]);

      expect(send).toHaveBeenCalledTimes(2);
      for (const [message] of send.mock.calls) expect(message.inlineImages).toHaveLength(2);
    });

    it("keeps a logo at another address as a link, and still sends the badge inside the mail", async () => {
      const db = createStubDb();
      db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
      db.organization.findUnique.mockResolvedValue({ name: "Acme", logo_url: "https://cdn.example.com/logo.png" });
      const channel = new EmailChannel(db as unknown as PrismaClient);

      await channel.send(EVENT, ["u-1"]);

      const message = send.mock.calls[0]![0];
      expect(message.html).toContain('src="https://cdn.example.com/logo.png"');
      expect(message.html).toContain('src="cid:system-badge"');
      expect(message.inlineImages.map((image: { contentId: string }) => image.contentId)).toEqual(["system-badge"]);
    });
  });

  it("sends no pictures inside the message through a transport that cannot carry them, and keeps every link", async () => {
    createMailer.mockReset().mockResolvedValue({ send, capabilities: { supportsInlineImages: false } });
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    const channel = new EmailChannel(db as unknown as PrismaClient);

    await channel.send(EVENT, ["u-1"]);

    const message = send.mock.calls[0]![0];
    expect(message.inlineImages).toBeUndefined();
    expect(message.html).not.toContain("cid:");
    expect(message.html).toContain("/assets/admitto-logo.png");
    expect(message.html).toContain("/assets/notification-badge-warn.png");
  });

  it("renders the CTA button linking to /account, not the superadmin-only org settings page - org-staff recipients include plain admins too", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    const channel = new EmailChannel(db as unknown as PrismaClient);

    await channel.send(EVENT, ["u-1"]);

    const html = send.mock.calls[0]![0].html;
    expect(html).toContain("Manage notifications");
    expect(html).toMatch(/href="[^"]*\/account"/);
    expect(html).not.toContain("/admin/settings?tab=notifications");
  });

  it("renders truthful self-audience copy for account.auth_factor.changed - not the org-staff role claim or a 'manage' CTA for a type with nothing to manage (bot review finding, PR #1304)", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    const channel = new EmailChannel(db as unknown as PrismaClient);

    await channel.send(
      { ...EVENT, type: "account.auth_factor.changed", title: "Your password was changed", body: "..." },
      ["u-1"],
    );

    const html = send.mock.calls[0]![0].html;
    expect(html).toContain("sent because this concerns your own account");
    expect(html).not.toContain("admin or superadmin role");
    expect(html).toContain("Review your account");
    expect(html).not.toContain("Manage notifications");
  });

  it("keeps the org-staff footer/CTA for an org-staff type even when its type string isn't the literal one hardcoded elsewhere in tests", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    const channel = new EmailChannel(db as unknown as PrismaClient);

    await channel.send({ ...EVENT, type: "auth.settings.changed" }, ["u-1"]);

    const html = send.mock.calls[0]![0].html;
    expect(html).toContain("admin or superadmin role");
    expect(html).toContain("Manage notifications");
  });

  it("treats a non-array extra_email_recipients as none configured", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([]);
    db.notificationSettings.findUnique.mockResolvedValue({ extra_email_recipients: null });
    const channel = new EmailChannel(db as unknown as PrismaClient, { includeExtraRecipients: true });

    const result = await channel.send(EVENT, []);

    expect(result).toEqual({ ok: true, noop: true });
    expect(createMailer).not.toHaveBeenCalled();
  });

  it("falls back to a generic failure message when the mailer error has nothing to sanitize", async () => {
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    send.mockResolvedValue({ status: "failed", provider: "smtp", error: "" });
    const channel = new EmailChannel(db as unknown as PrismaClient);

    const result = await channel.send(EVENT, ["u-1"]);

    expect(result).toEqual({ ok: false, error: "Send failed." });
  });

  it("stringifies a non-Error thrown value before sanitizing it", async () => {
    resolveMailConfigForOrg.mockRejectedValue("not an Error instance");
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    const channel = new EmailChannel(db as unknown as PrismaClient);

    const result = await channel.send(EVENT, ["u-1"]);

    expect(result).toEqual({ ok: false, error: "not an Error instance" });
  });

  it("falls back to a generic failure message when an unexpected throw has nothing to sanitize", async () => {
    resolveMailConfigForOrg.mockRejectedValue(new Error("")); // NOSONAR - deliberately empty, exercises the "nothing to sanitize" fallback
    const db = createStubDb();
    db.user.findMany.mockResolvedValue([{ email: "a@example.com" }]);
    const channel = new EmailChannel(db as unknown as PrismaClient);

    const result = await channel.send(EVENT, ["u-1"]);

    expect(result).toEqual({ ok: false, error: "Send failed." });
  });

  describe("sendToAddress", () => {
    it("sends directly to the given address without any user lookup", async () => {
      const db = createStubDb();
      const channel = new EmailChannel(db as unknown as PrismaClient);

      const result = await channel.sendToAddress(EVENT, "ops@example.com");

      expect(result).toEqual({ ok: true });
      expect(db.user.findMany).not.toHaveBeenCalled();
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0]![0].to).toBe("ops@example.com");
    });

    it("never includes NotificationSettings.extra_email_recipients, even when includeExtraRecipients is set - a one-off test must not cc the real team distro", async () => {
      const db = createStubDb();
      const channel = new EmailChannel(db as unknown as PrismaClient, { includeExtraRecipients: true });

      await channel.sendToAddress(EVENT, "ops@example.com");

      expect(db.notificationSettings.findUnique).not.toHaveBeenCalled();
      expect(send).toHaveBeenCalledTimes(1);
    });

    it("also suppresses the org's configured Reply-To - same reasoning as send()", async () => {
      const db = createStubDb();
      const channel = new EmailChannel(db as unknown as PrismaClient);

      await channel.sendToAddress(EVENT, "ops@example.com");

      expect(send.mock.calls[0]![0].suppressReplyTo).toBe(true);
    });

    it("returns a sanitized failure when the mailer reports a failed send, without throwing", async () => {
      const db = createStubDb();
      send.mockResolvedValue({
        status: "failed",
        provider: "smtp",
        error: "SMTP said no for secret@internal.example.com",
      });
      const channel = new EmailChannel(db as unknown as PrismaClient);

      const result = await channel.sendToAddress(EVENT, "ops@example.com");

      expect(result.ok).toBe(false);
      expect(result.error).not.toContain("secret@internal.example.com");
    });

    it("returns a sanitized failure instead of throwing when something upstream of the actual send rejects", async () => {
      const db = createStubDb();
      resolveMailConfigForOrg.mockRejectedValue(
        new Error("Cannot resolve mail provider for https://leak.example.com/secret-org-id"),
      );
      const channel = new EmailChannel(db as unknown as PrismaClient);

      const result = await channel.sendToAddress(EVENT, "ops@example.com");

      expect(result.ok).toBe(false);
      expect(result.error).not.toContain("leak.example.com");
      expect(send).not.toHaveBeenCalled();
    });
  });
});
