/**
 * Shared mailer contract. The rest of Admitto depends ONLY on these types,
 * never on a concrete transport (Graph / SMTP / Power Automate).
 */

export type MailerProvider = "graph" | "smtp" | "powerautomate" | "export_only";

export type SendResultStatus = "accepted" | "sent" | "failed" | "rejected";

export type DeliveryResultSemantics = "accepted_only" | "sent_items" | "delivery_events";

/** Per-provider feature flags — UI and callers must not assume Graph-like behaviour. */
export interface EmailProviderCapabilities {
  supportsAttachments: boolean;
  /** Can carry an image that the HTML shows as `cid:<contentId>` inside the message (see {@link InlineImage}). */
  supportsInlineImages: boolean;
  supportsCustomHeaders: boolean;
  supportsSentItems: boolean;
  supportsDeliveryEvents: boolean;
  supportsBounceMailbox: boolean;
  supportsEnvelopeFrom: boolean;
  supportsTestConnection: boolean;
  deliveryResultSemantics: DeliveryResultSemantics;
}

/**
 * An image that travels inside the message, and that the HTML shows as `<img src="cid:<contentId>">`. It needs no request to a server, so it
 * shows when the server is down and in a mail client that blocks remote pictures by default (Outlook does). Only a transport with
 * `capabilities.supportsInlineImages` carries it; the caller keeps the link of the picture for the others.
 */
export interface InlineImage {
  /** The name the HTML uses for it: lower-case letters, digits and hyphens, up to 40 characters. */
  contentId: string;
  /** The three types that an uploaded logo can have; the bytes must be what the type says (see `validateMailMessage`). */
  contentType: "image/png" | "image/jpeg" | "image/webp";
  content: Buffer;
}

/** Sender identity — distinct from per-message overrides in MailMessage. */
export interface MailSender {
  fromAddress: string;
  fromName?: string;
  replyTo?: string;
  /** Return-Path / bounce address where the transport supports it. */
  envelopeFrom?: string;
}

/**
 * A single message — already RENDERED by Admitto (personalisation,
 * QR codes, Wallet links arrive here as final HTML). The transport only sends it.
 */
export interface MailMessage {
  /** Recipient address. One message = one recipient (per-person personalisation). */
  to: string;
  subject: string;
  /** Final, Outlook-safe HTML. */
  html: string;
  /** Pictures the HTML names as `cid:<contentId>` (see {@link InlineImage}). Left out for a transport that cannot carry them. */
  inlineImages?: readonly InlineImage[];
  /** Optional CC (comma-separated address list). */
  cc?: string;
  /** Optional Reply-To (overrides config replyTo when set). */
  replyTo?: string;
  /**
   * When true, send with no Reply-To header at all - not even the org's configured default
   * (MailSenderConfig.replyTo, resolveReplyTo's own fallback). For an automated system alert
   * (e.g. `@admitto/notifications`' EmailChannel) sent to the same address the org's Reply-To is
   * configured to, an inherited Reply-To leaves Reply-To == To, a pattern spam filters commonly
   * flag on its own (SpamAssassin's REPLYTO_EQ_TO_ADDR) - and "reply to this" makes no sense for
   * a notice nobody is meant to answer anyway. Distinct from simply omitting `replyTo` above,
   * which still falls back to the config default.
   */
  suppressReplyTo?: boolean;
  /**
   * Optional idempotency key (e.g. EmailDelivery record id or attendee token).
   * Dedup is the caller's responsibility; this field is used for log correlation.
   */
  idempotencyKey?: string;
  /**
   * Log the real recipient address in `mail_sent` (System logs live view + stdout) instead of
   * the default `redactEmail()`-masked form. Off by default because most callers of this
   * interface send to attendees/external recipients - people who aren't the instance's own
   * staff, sent in bulk (hundreds per send), where GDPR's data-minimization principle argues for
   * keeping full addresses out of an operational log whose purpose (confirming sends succeed)
   * doesn't need them. `@admitto/notifications`' EmailChannel sets this to `true` only for a
   * resolved `User.email` — a verified instance admin/superadmin, already fully visible to
   * whichever Superadmin can see this log via the rest of the admin panel (Users & roles, the
   * Attendees list, etc. - masking here added no real privacy protection, only made verifying a
   * security alert actually reached the right person harder). It stays `false` for
   * `extra_email_recipients` and the "Send test" caller-supplied address: admin-typed, arbitrary
   * addresses with no relationship to a real Admitto account, same as any other externally-
   * supplied recipient. See that package's own email.ts for the fuller reasoning.
   */
  logRecipientUnmasked?: boolean;
}

export interface SendResult {
  status: SendResultStatus;
  provider: MailerProvider;
  /** Provider-assigned identifier, if available (messageId / request-id). */
  providerMessageId?: string;
  /** Human-readable error message (no secrets). */
  error?: string;
  /** Idempotency key echoed from the message, for correlation. */
  idempotencyKey?: string;
  /** Whether the caller should retry (transient failures). */
  retryable?: boolean;
}

/** Payload handed to exportSink by the export_only provider. */
export interface ExportPayload {
  message: MailMessage;
  sender: MailSender;
}

/** Every transport implements this interface and nothing more. */
export interface MailerAdapter {
  readonly provider: MailerProvider;
  readonly capabilities: EmailProviderCapabilities;
  /**
   * Sends one message. Does NOT throw on send failure —
   * returns SendResult with status "failed" or "rejected". Exceptions are reserved for
   * configuration / programming errors.
   */
  send(message: MailMessage): Promise<SendResult>;
  /** Release transport resources (e.g. SMTP connection pool). Safe to call multiple times. */
  close(): Promise<void>;
}

/** Injectable fetch (for tests without real network). Defaults to global fetch. */
export type FetchFn = typeof fetch;

/** True when the provider accepted the message for delivery (not necessarily delivered). */
export function isSendSuccess(status: SendResultStatus): boolean {
  return status === "accepted" || status === "sent";
}
